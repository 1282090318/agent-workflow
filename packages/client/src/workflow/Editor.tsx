import { useEffect, useRef, useState } from 'react';
import type { Catalog, Workflow, Node, Edge, Graph, Resource, NodeType, Values } from '@weave/core/public';
import { request, toText, type NodeCatalog } from '../api/index';
import Canvas, { from, to, checkEdge, ports, layerLayout } from './Canvas';
import { LinkForm } from './LinkForm';
import { Properties } from './Properties';

export const blank = (): Graph => ({
  nodes: [
    { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
    { id: 'out', type: 'end', config: { inputs: { task: 'String' } } },
  ],
  edges: [{ kind: 'data', from: ['in', 'task'], to: ['out', 'task'] }],
});
function newNode(t: NodeType, c: Catalog): Node {
  const type = t.type;
  const config: Values =
    type === 'agent'
      ? {
          definition: { name: '分析员', systemPrompt: '根据输入给出分析结论。' },
          model: c.models[0]?.id,
          tools: [],
        }
      : type === 'tool'
        ? { name: t.name, inputs: {}, arguments: {} }
        : type === 'module'
          ? { name: t.name, implementation: t.version, ...t.defaults }
          : type === 'subgraph'
            ? { graph: blank() }
            : type === 'condition'
              ? { inputs: { value: 'Boolean' }, predicate: { op: 'eq', input: 'value', value: true } }
              : type === 'start'
                ? { outputs: { task: 'String' } }
                : { inputs: { text: 'String' } };
  return { id: type + '-' + crypto.randomUUID().slice(0, 6), type, label: t.title, config };
}
export default function Editor({
  initial,
  catalog,
  types,
  done,
}: {
  initial: Resource<Workflow>;
  catalog: Catalog;
  types: NodeCatalog;
  done: () => void;
}) {
  const [draft, set] = useState<Workflow>(() => structuredClone(initial.value));
  const [selected, select] = useState<string>(),
    [path, navigate] = useState<string[]>([]);
  const [error, problem] = useState(''),
    [notice, info] = useState(''),
    [query, filter] = useState(''),
    [panel, show] = useState<'add' | 'link' | 'edit'>('add');
  const [busy, pending] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial.value);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const nested = (w: Workflow) =>
    path.reduce((g, id) => g.nodes.find((n) => n.id === id)!.config.graph as Graph, w.graph);
  const g = nested(draft),
    node = g.nodes.find((n) => n.id === selected);
  const layoutKey = (id: string) => [...path, id].join('/');
  function locate() {
    const [root, ...tokens] = error.split(' ');
    const ids = root.split('/').slice(1);
    let graph = draft.graph;
    for (const id of ids) {
      const child = graph.nodes.find((n) => n.id === id && n.type === 'subgraph');
      if (!child) return;
      graph = child.config.graph as Graph;
    }
    const target = graph.nodes.find((n) =>
      tokens.some((t) => t === n.id || t.startsWith(n.id + '.') || t.startsWith('["' + n.id + '",')),
    );
    navigate(ids);
    choose(target?.id);
  }
  function update(change: (graph: Graph) => void) {
    const next = structuredClone(draft);
    change(nested(next));
    set(next);
    problem('');
    info('');
  }
  function choose(id?: string) {
    select(id);
    show(id ? 'edit' : 'add');
  }
  function add(index: number, position?: { x: number; y: number }) {
    const n = newNode(types.nodes[index], catalog);
    const next = structuredClone(draft);
    nested(next).nodes.push(n);
    if (position) next.layout = { ...draft.layout, [layoutKey(n.id)]: position };
    set(next);
    choose(n.id);
  }
  function link(e: Edge) {
    try {
      checkEdge(g, e, types);
      update((v) => v.edges.push(e));
    } catch (err) {
      problem((err as Error).message);
    }
  }
  async function save(action: 'check' | 'copy' | 'save') {
    pending(true);
    problem('');
    info('');
    try {
      if (document.querySelector('.code-field + [role=alert]')) throw Error('请先修正配置格式。');
      await request('workflows/validate', { graph: draft.graph });
      if (action === 'check') {
        info('定义校验通过');
        return;
      }
      const copy = action === 'copy' || initial.value.builtIn || !initial.id;
      const name = action === 'copy' ? prompt('副本名称', draft.name + ' 副本') : draft.name;
      if (!name) return;
      await request('workflows', {
        value: { ...draft, name, builtIn: false },
        ...(copy ? {} : { id: initial.id, expectedVersion: initial.version }),
      });
      done();
    } catch (e) {
      problem((e as Error).message);
    } finally {
      pending(false);
    }
  }
  const exportJson = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
    a.download = draft.name + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <>
      <div className="toolbar">
        <button
          onClick={() => {
            if (!dirty || confirm('放弃未保存的更改并离开？')) done();
          }}
        >
          返回
        </button>
        <input
          aria-label="工作流名称"
          value={draft.name}
          onChange={(e) => set({ ...draft, name: e.target.value })}
        />
        <button onClick={() => show('add')}>添加节点</button>
        <button onClick={() => show('link')}>连线</button>
        <button onClick={exportJson}>导出 JSON</button>
        <button onClick={() => save('check')}>校验</button>
        {initial.id && !initial.value.builtIn && (
          <button disabled={busy} onClick={() => save('copy')}>
            另存副本
          </button>
        )}
        <button className="primary" disabled={busy} onClick={() => save('save')}>
          {initial.value.builtIn ? '保存副本' : '保存版本'}
        </button>
      </div>
      {!!path.length && (
        <div className="toolbar">
          {[draft.name, ...path].map((name, i) => (
            <button
              key={i}
              onClick={() => {
                navigate(path.slice(0, i));
                choose();
              }}
            >
              {name} /
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="notice" role="alert">
          {error} {/^root[ /]/.test(error) && <button onClick={locate}>定位问题</button>}
        </p>
      )}
      {notice && <p className="notice">{notice}</p>}
      <Canvas
        key={path.join('/')}
        graph={g}
        layout={layerLayout(draft.layout, path)}
        types={types}
        selected={selected}
        onSelect={choose}
        onMove={(layer) =>
          set({
            ...draft,
            layout: {
              ...draft.layout,
              ...Object.fromEntries(Object.entries(layer).map(([id, pos]) => [layoutKey(id), pos])),
            },
          })
        }
        onAdd={add}
        onError={problem}
        onLink={link}
      >
        {panel === 'add' ? (
          <div className="stack">
            <h3>添加节点</h3>
            <input
              type="search"
              placeholder="搜索节点"
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
            {types.nodes.map(
              (t, i) =>
                (t.title + ' ' + t.name).toLowerCase().includes(query.toLowerCase()) && (
                  <button
                    key={i}
                    className="palette"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('application/weave', String(i))}
                    onClick={() => add(i)}
                  >
                    {t.title}
                    <small>{t.type}</small>
                  </button>
                ),
            )}
          </div>
        ) : panel === 'link' ? (
          <div className="stack">
            <h3>连接端口</h3>
            <LinkForm types={types} graph={g} add={link} />
          </div>
        ) : (
          node && (
            <div className="stack" key={node.id}>
              <h3>节点属性</h3>
              <Properties
                node={node}
                types={types}
                catalog={catalog}
                enter={() => {
                  navigate([...path, node.id]);
                  choose();
                }}
                change={(value) =>
                  update((v) => (v.nodes[v.nodes.findIndex((n) => n.id === node.id)] = value))
                }
              />
              <div className="row">
                <button
                  onClick={() => {
                    const clone = {
                      ...structuredClone(node),
                      id: node.type + '-' + crypto.randomUUID().slice(0, 6),
                    };
                    update((v) => v.nodes.push(clone));
                    choose(clone.id);
                  }}
                >
                  复制节点
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    const keep = (e: Edge) => from(e) !== node.id && to(e) !== node.id;
                    const affected = g.edges.filter((e) => !keep(e));
                    if (
                      affected.length &&
                      !confirm(
                        '以下连线会被移除\n' + affected.map((e) => from(e) + ' → ' + to(e)).join('\n'),
                      )
                    )
                      return;
                    const key = layoutKey(node.id);
                    const next = structuredClone(draft);
                    const current = nested(next);
                    current.nodes = current.nodes.filter((n) => n.id !== node.id);
                    current.edges = current.edges.filter(keep);
                    for (const k of Object.keys(next.layout ?? {}))
                      if (k === key || k.startsWith(key + '/')) delete next.layout![k];
                    set(next);
                    problem('');
                    info('');
                    choose();
                  }}
                >
                  删除节点
                </button>
              </div>
            </div>
          )
        )}
        <h4>连线 · {g.edges.length}</h4>
        {g.edges.map((e, i) => (
          <div className="connection" key={i}>
            <small>
              {e.kind === 'data'
                ? e.from.join('.') + ' → ' + e.to.join('.')
                : e.from + ' → ' + e.to + ' · ' + e.kind}
            </small>
            <button aria-label={'移除连线 ' + (i + 1)} onClick={() => update((v) => v.edges.splice(i, 1))}>
              移除
            </button>
          </div>
        ))}
      </Canvas>
    </>
  );
}
