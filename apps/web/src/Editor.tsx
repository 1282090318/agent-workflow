import { useEffect, useRef, useState } from 'react';
import type { Catalog, Workflow, Node, Edge, Graph, Resource, NodeType, Values } from '@weave/core/public';
import { request, toText, type NodeCatalog } from './api';
import Canvas, { from, to, checkEdge, ports, layerLayout } from './Canvas';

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
export function JsonField({
  label,
  value,
  change,
}: {
  label: string;
  value: unknown;
  change: (value: any) => void;
}) {
  const [text, setText] = useState(toText(value)),
    [error, setError] = useState('');
  const current = useRef(toText(value));
  useEffect(() => {
    const next = toText(value);
    if (next !== current.current) {
      current.current = next;
      setText(next);
      setError('');
    }
  }, [value]);
  return (
    <label>
      {label}
      <textarea
        rows={Math.min(15, Math.max(3, text?.split('\n').length ?? 3))}
        spellCheck={false}
        className="code-field"
        value={text ?? ''}
        onChange={(e) => {
          setText(e.target.value);
          try {
            const data = JSON.parse(e.target.value);
            current.current = toText(data);
            change(data);
            setError('');
          } catch {
            setError('JSON 格式错误，已保留上次有效值。');
          }
        }}
      />
      {error && <small role="alert">{error}</small>}
    </label>
  );
}
function LinkForm({ graph, types, add }: { graph: Graph; types: NodeCatalog; add: (edge: Edge) => void }) {
  const [a, setA] = useState(''),
    [b, setB] = useState(''),
    [kind, setKind] = useState('data'),
    [when, setWhen] = useState('');
  function options(output: boolean) {
    return graph.nodes
      .filter((n) => n.type !== (output ? 'end' : 'start'))
      .flatMap((n) => {
        const p = ports(n, types);
        return kind === 'data'
          ? Object.entries((output ? p.outputs : p.inputs) ?? {}).map(([k, v]) => (
              <option key={n.id + '/' + k} value={n.id + '/' + k}>
                {n.label ?? n.id} · {k} ({v})
              </option>
            ))
          : [
              <option key={n.id} value={n.id}>
                {n.label ?? n.id}
              </option>,
            ];
      });
  }
  const src = graph.nodes.find((n) => n.id === a.split('/')[0]),
    dst = graph.nodes.find((n) => n.id === b.split('/')[0]);
  const [map, setMap] = useState<Record<string, string>>({});
  const branch = when === '' ? {} : { when: when === 'true' };
  return (
    <div className="stack">
      <select
        aria-label="连线类型"
        value={kind}
        onChange={(e) => {
          setKind(e.target.value);
          setA('');
          setB('');
          setWhen('');
        }}
      >
        <option value="data">数据</option>
        <option value="control">控制</option>
        <option value="feedback">反馈</option>
      </select>
      <select
        aria-label="连线起点"
        value={a}
        onChange={(e) => {
          setA(e.target.value);
          setWhen('');
        }}
      >
        <option value="">起点</option>
        {options(true)}
      </select>
      <select aria-label="连线终点" value={b} onChange={(e) => setB(e.target.value)}>
        <option value="">终点</option>
        {options(false)}
      </select>
      {src?.type === 'condition' && (
        <label>
          分支
          <select value={when} onChange={(e) => setWhen(e.target.value)}>
            <option value="">全部</option>
            <option value="true">是</option>
            <option value="false">否</option>
          </select>
        </label>
      )}
      {kind === 'feedback' && (
        <JsonField label="下一轮输入名到条件输出名的映射" value={map} change={setMap} />
      )}
      <button
        disabled={!src || !dst || (kind === 'feedback' && when === '')}
        onClick={() =>
          add(
            kind === 'data'
              ? {
                  kind,
                  from: a.split('/') as [string, string],
                  to: b.split('/') as [string, string],
                  ...branch,
                }
              : kind === 'control'
                ? { kind, from: a, to: b, ...branch }
                : { kind: 'feedback', from: a, to: b, when: when === 'true', map },
          )
        }
      >
        连接
      </button>
    </div>
  );
}
function Properties({
  node: n,
  catalog,
  types,
  change,
  enter,
}: {
  node: Node;
  catalog: Catalog;
  types: NodeCatalog;
  change: (node: Node) => void;
  enter: () => void;
}) {
  const c = n.config;
  const patch = (v: Values) => change({ ...n, config: { ...c, ...v } });
  const meta = types.nodes.find((t) => t.name === c.name && t.type === n.type);
  return (
    <>
      <label>
        显示名称
        <input value={n.label ?? ''} onChange={(e) => change({ ...n, label: e.target.value })} />
      </label>
      <small>{n.id}</small>
      {n.type === 'agent' && (
        <>
          <label>
            角色模板
            <select
              value={
                c.template &&
                c.version != null &&
                c.version !== catalog['agent-templates'].find((r) => r.id === c.template)?.version
                  ? 'pinned/' + String(c.template)
                  : String(c.template ?? '')
              }
              onChange={(e) => {
                if (e.target.value.startsWith('pinned/')) return;
                const row = catalog['agent-templates'].find((r) => r.id === e.target.value);
                change({
                  ...n,
                  config: row
                    ? { template: row.id, version: row.version }
                    : { definition: { name: '临时角色', systemPrompt: '请完成所给任务。' } },
                });
              }}
            >
              <option value="">临时角色</option>
              {!!c.template &&
                c.version != null &&
                c.version !== catalog['agent-templates'].find((r) => r.id === c.template)?.version && (
                  <option value={'pinned/' + String(c.template)}>
                    {catalog['agent-templates'].find((r) => r.id === c.template)?.value.name ??
                      String(c.template)}{' '}
                    · 固定 v{String(c.version)}
                  </option>
                )}
              {catalog['agent-templates'].map((r) => (
                <option key={r.id} value={r.id}>
                  {r.value.name} v{r.version}
                </option>
              ))}
            </select>
          </label>
          {!c.template && (
            <label>
              系统提示词
              <textarea
                value={String((c.definition as Values)?.systemPrompt ?? '')}
                onChange={(e) =>
                  patch({ definition: { ...(c.definition as Values), systemPrompt: e.target.value } })
                }
              />
            </label>
          )}
          <label>
            模型
            <select
              value={String(c.model ?? '')}
              onChange={(e) => patch({ model: e.target.value || undefined })}
            >
              <option value="">角色默认</option>
              {catalog.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.value.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>可用工具</legend>
            {types.tools.map((tool) => {
              const bound =
                (c.tools as string[]) ??
                catalog['agent-templates'].find((t) => t.id === c.template)?.value.tools ??
                [];
              return (
                <label className="choice" key={tool}>
                  <input
                    type="checkbox"
                    checked={bound.includes(tool)}
                    onChange={(e) =>
                      patch({
                        tools: e.target.checked ? [...bound, tool] : bound.filter((v) => v !== tool),
                      })
                    }
                  />
                  {tool}
                </label>
              );
            })}
          </fieldset>
        </>
      )}
      {n.type === 'module' && meta && (
        <>
          <strong>
            {meta.title} · v{meta.version}
          </strong>
          {Object.entries(meta.form ?? {}).map(([key, field]) => {
            const f = field as Values,
              value = c[key] ?? f.default,
              title = String(f.title ?? key);
            if (f.type === 'boolean')
              return (
                <label key={key} className="choice">
                  <input
                    type="checkbox"
                    checked={value === true}
                    onChange={(e) => patch({ [key]: e.target.checked })}
                  />
                  {title}
                </label>
              );
            if (f.type === 'integer')
              return (
                <label key={key}>
                  {title}
                  <input
                    type="number"
                    min={Number(f.minimum ?? 1)}
                    step={1}
                    value={String(value)}
                    onChange={(e) => patch({ [key]: e.target.value === '' ? '' : Number(e.target.value) })}
                  />
                </label>
              );
            if (f.resource !== 'agent-templates')
              return (
                <JsonField key={key} label={title} value={value} change={(v) => patch({ [key]: v })} />
              );
            if (f.type === 'array')
              return (
                <fieldset key={key}>
                  <legend>{title}</legend>
                  {catalog['agent-templates'].map((row) => {
                    const selected = Array.isArray(value) ? value : [];
                    return (
                      <label key={row.id} className="choice">
                        <input
                          type="checkbox"
                          checked={selected.includes(row.id)}
                          onChange={(e) =>
                            patch({
                              [key]: e.target.checked
                                ? [...selected, row.id]
                                : selected.filter((id) => id !== row.id),
                            })
                          }
                        />
                        {row.value.name}
                      </label>
                    );
                  })}
                </fieldset>
              );
            return (
              <label key={key}>
                {title}
                <select value={String(value)} onChange={(e) => patch({ [key]: e.target.value })}>
                  {catalog['agent-templates'].map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.value.name} · v{row.version}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <small>
            输入{' '}
            {Object.entries(meta.inputs)
              .map(([key, type]) => key + ' · ' + type)
              .join('，')}
          </small>
          <small>
            输出{' '}
            {Object.entries(meta.outputs)
              .map(([key, type]) => key + ' · ' + type)
              .join('，')}
          </small>
        </>
      )}
      {n.type === 'tool' && (
        <>
          <small>参数名 · {Object.keys(meta?.form?.properties ?? {}).join('、')}</small>
          <JsonField label="固定参数" value={c.arguments ?? {}} change={(v) => patch({ arguments: v })} />
          <JsonField
            label="由连线提供的输入端口"
            value={c.inputs ?? {}}
            change={(v) => patch({ inputs: v })}
          />
        </>
      )}
      {n.type === 'condition' && (
        <>
          <small>可用运算符 · {types.operators.join('、')}</small>
          <JsonField label="比较条件" value={c.predicate} change={(v) => patch({ predicate: v })} />
        </>
      )}
      {n.type === 'subgraph' ? (
        <button onClick={enter}>进入子图</button>
      ) : (
        <JsonField
          label="节点配置 JSON"
          value={c}
          change={(v) => {
            if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error();
            for (const p of [v.inputs, v.outputs])
              if (
                p != null &&
                (!p ||
                  typeof p !== 'object' ||
                  Array.isArray(p) ||
                  Object.values(p).some((t) => typeof t !== 'string'))
              )
                throw Error();
            if (v.tools !== undefined && !Array.isArray(v.tools)) throw Error();
            change({ ...n, config: v });
          }}
        />
      )}
    </>
  );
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
