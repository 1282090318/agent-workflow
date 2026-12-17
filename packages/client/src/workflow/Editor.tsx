import { useEffect, useRef, useState } from 'react';
import type { Catalog, Workflow, Node, Edge, Graph, Resource, NodeType, Values } from '@weave/core/public';
import { request, type NodeCatalog } from '../api/index';
import Canvas, { type CanvasMemory } from './Canvas';
import {
  from,
  to,
  checkEdge,
  layerLayout,
  copyNodes,
  pasteNodes,
  removeNodes,
  place,
  subgraph,
  titleFor,
  type Selection,
} from './graph';
import { useEditorHistory } from './useEditorHistory';
import { LinkForm } from './LinkForm';
import { Properties } from './Properties';
import Icon from '../primitives/Icon';

export const blank = (): Graph => ({
  nodes: [
    { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
    { id: 'out', type: 'end', config: { inputs: { task: 'String' } } },
  ],
  edges: [{ kind: 'data', from: ['in', 'task'], to: ['out', 'task'] }],
});
export type EditorProject = {
  validate: (graph: Graph) => Promise<void>;
  save: (value: Workflow, expectedVersion: number) => Promise<Resource<Workflow>>;
  copy: (value: Workflow) => Promise<Resource<Workflow>>;
  reload: () => Promise<void>;
  saved: (resource: Resource<Workflow>, kind: 'save' | 'copy') => void;
};
// Project workflow files only store name, graph and layout; builtIn belongs to the legacy library.
function projectWorkflow(value: Workflow): Workflow {
  return {
    name: value.name,
    graph: value.graph,
    ...(value.layout != null ? { layout: value.layout } : {}),
  };
}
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
  return { id: type + '-' + crypto.randomUUID().slice(0, 6), type, label: titleFor(t), config };
}
export default function Editor({
  initial,
  catalog,
  types,
  done,
  project,
  onDirty,
  bindSave,
}: {
  initial: Resource<Workflow>;
  catalog: Catalog;
  types: NodeCatalog;
  done?: () => void;
  project?: EditorProject;
  onDirty?: (dirty: boolean) => void;
  bindSave?: (save: () => Promise<boolean>) => void;
}) {
  const { draft, commit, path, navigate, selection, select, travel, canUndo, canRedo } = useEditorHistory(
    initial.value,
  );
  const selected = selection.at(-1);
  const views = useRef(new Map<string, CanvasMemory>());
  const clipboard = useRef<Selection>(undefined);
  const pasteOffset = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const insertion = useRef<{ x: number; y: number }>(undefined);
  const [edge, setEdge] = useState<number>();
  const [error, problem] = useState(''),
    [notice, info] = useState(''),
    [conflict, setConflict] = useState(''),
    [query, filter] = useState(''),
    [panel, show] = useState<'add' | 'link' | 'edit'>('add');
  const [busy, pending] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial.value);
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  saveRef.current = () => save('save');
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    if (!bindSave) return;
    bindSave(() => saveRef.current());
    return () => {
      bindSave(async () => false);
    };
  }, [bindSave]);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const nested = (w: Workflow) => subgraph(w, path);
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
  }
  function reset() {
    setEdge(undefined);
    problem('');
    info('');
    insertion.current = undefined;
  }
  function set(next: Workflow) {
    commit(next);
    reset();
  }
  function chooseMany(ids: string[]) {
    setEdge(undefined);
    select(ids);
    show(ids.length ? 'edit' : 'add');
    insertion.current = undefined;
  }
  function choose(id?: string) {
    chooseMany(id ? [id] : []);
  }
  function enter(id: string) {
    navigate([...path, id]);
    choose();
    reset();
  }
  function addMenu(pos?: { x: number; y: number }) {
    choose();
    filter('');
    insertion.current = pos;
    requestAnimationFrame(() => search.current?.focus());
  }
  function restore(redo: boolean) {
    const entry = travel(redo);
    if (!entry) return;
    show(entry.selection.length ? 'edit' : 'add');
    reset();
  }
  function copy() {
    clipboard.current = copyNodes(draft, path, selection, place(g, types, false));
    pasteOffset.current = 0;
  }
  function paste() {
    if (!clipboard.current) return;
    const next = structuredClone(draft);
    pasteOffset.current += 40;
    chooseMany(pasteNodes(next, path, clipboard.current, pasteOffset.current));
    set(next);
  }
  function remove() {
    if (edge !== undefined) {
      update((v) => v.edges.splice(edge, 1));
      return;
    }
    if (!selection.length) return;
    const affected = g.edges.filter((e) => selection.includes(from(e)) || selection.includes(to(e)));
    if (
      affected.length &&
      !confirm('以下连线会被移除\n' + affected.map((e) => from(e) + ' → ' + to(e)).join('\n'))
    )
      return;
    const next = structuredClone(draft);
    removeNodes(next, path, selection);
    set(next);
    choose();
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        busy ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        (event.target as HTMLElement).closest('input,textarea,select,[contenteditable],dialog')
      )
        return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key === 'z' || key === 'y') restore(event.shiftKey || key === 'y');
        else if (key === 'c' && selection.length && !window.getSelection()?.toString()) {
          copy();
          info('已复制 ' + selection.length + ' 个节点，可在当前工作流中粘贴');
        } else if (key === 'v' && clipboard.current) paste();
        else return;
      } else if (key === 'delete' || key === 'backspace') remove();
      else if (key === 'escape') choose();
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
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
  async function save(action: 'check' | 'copy' | 'save'): Promise<boolean> {
    pending(true);
    problem('');
    info('');
    setConflict('');
    try {
      if (document.querySelector('.code-field + [role=alert]')) throw Error('请先修正配置格式。');
      if (project) await project.validate(draft.graph);
      else await request('workflows/validate', { graph: draft.graph });
      if (action === 'check') {
        info('定义校验通过');
        return true;
      }
      if (project) {
        if (action === 'save') {
          const saved = await project.save(projectWorkflow(draft), initial.version);
          project.saved(saved, 'save');
          info('已保存版本 v' + saved.version);
          return true;
        }
        const name = prompt('副本名称', draft.name + ' 副本');
        if (!name) return false;
        const saved = await project.copy(projectWorkflow({ ...draft, name }));
        project.saved(saved, 'copy');
        return true;
      }
      const copy = action === 'copy' || initial.value.builtIn || !initial.id;
      const name = action === 'copy' ? prompt('副本名称', draft.name + ' 副本') : draft.name;
      if (!name) return false;
      await request('workflows', {
        value: { ...draft, name, builtIn: false },
        ...(copy ? {} : { id: initial.id, expectedVersion: initial.version }),
      });
      done?.();
      return true;
    } catch (e) {
      const failure = e as Error & { code?: string; currentVersion?: number };
      if (project && failure.code === 'VERSION_CONFLICT') {
        setConflict(
          '版本已发生变化，另一处保存了更新的内容。' +
            (failure.currentVersion != null ? `最新版本为 v${failure.currentVersion}。` : '') +
            '请重新载入或另存为副本。',
        );
        return false;
      }
      problem(failure.message);
      return false;
    } finally {
      pending(false);
    }
  }
  async function reload() {
    if (!project) return;
    if (!confirm('重新载入会放弃本地未保存的更改，继续？')) return;
    pending(true);
    problem('');
    info('');
    try {
      await project.reload();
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
        {done && (
          <button
            onClick={() => {
              if (!dirty || confirm('放弃未保存的更改并离开？')) done();
            }}
          >
            返回
          </button>
        )}
        <input
          aria-label="工作流名称"
          value={draft.name}
          onChange={(e) => set({ ...draft, name: e.target.value })}
        />
        <button
          title="撤销（Ctrl / ⌘ + Z）"
          aria-label="撤销"
          disabled={!canUndo || busy}
          onClick={() => restore(false)}
        >
          <Icon name="arrow-counterclockwise" size={15} />
        </button>
        <button
          title="重做（Ctrl / ⌘ + Shift + Z）"
          aria-label="重做"
          disabled={!canRedo || busy}
          onClick={() => restore(true)}
        >
          <Icon name="arrow-clockwise" size={15} />
        </button>
        <button onClick={() => addMenu()}>添加节点</button>
        <button onClick={() => show('link')}>连线</button>
        <button onClick={exportJson}>导出 JSON</button>
        <button onClick={() => void save('check')}>校验</button>
        {(project || (initial.id && !initial.value.builtIn)) && (
          <button disabled={busy} onClick={() => void save('copy')}>
            另存副本
          </button>
        )}
        <button className="primary" disabled={busy} onClick={() => void save('save')}>
          {!project && initial.value.builtIn ? '保存副本' : '保存版本'}
        </button>
      </div>
      {!!path.length && (
        <div className="toolbar">
          {[
            draft.name,
            ...path.map(
              (id, i) => subgraph(draft, path.slice(0, i)).nodes.find((n) => n.id === id)?.label || id,
            ),
          ].map((name, i) => (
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
      {conflict && (
        <div className="notice editor-conflict" role="alert">
          <span>{conflict}</span>
          <span className="row">
            <button disabled={busy} onClick={() => void reload()}>
              重新载入
            </button>
            <button disabled={busy} onClick={() => void save('copy')}>
              另存为副本
            </button>
            <button disabled={busy} onClick={() => setConflict('')}>
              关闭
            </button>
          </span>
        </div>
      )}
      {notice && <p className="notice">{notice}</p>}
      <Canvas
        key={path.join('/')}
        graph={g}
        revision={draft}
        layout={layerLayout(draft.layout, path)}
        types={types}
        selected={selected}
        memory={views.current}
        layer={path.join('/')}
        selection={selection}
        onSelection={chooseMany}
        onSearch={addMenu}
        onEnter={enter}
        edge={edge}
        onEdge={(i) => {
          choose();
          setEdge(i);
        }}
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
              ref={search}
              aria-label="搜索节点"
              type="search"
              placeholder="搜索节点"
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
            <small>拖入画布或点击添加。按住 Shift 框选，Ctrl / ⌘ 点选多个节点。</small>
            {types.nodes.map(
              (t, i) =>
                (titleFor(t) + ' ' + t.name + ' ' + t.type).toLowerCase().includes(query.toLowerCase()) && (
                  <button
                    key={i}
                    className="palette"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('application/weave', String(i))}
                    onClick={() => add(i, insertion.current)}
                  >
                    {titleFor(t)}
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
              {selection.length > 1 ? (
                <h3>已选 {selection.length} 个节点</h3>
              ) : (
                <>
                  <h3>节点属性</h3>
                  <Properties
                    node={node}
                    types={types}
                    catalog={catalog}
                    enter={() => enter(node.id)}
                    change={(value) =>
                      update((v) => (v.nodes[v.nodes.findIndex((n) => n.id === node.id)] = value))
                    }
                  />
                </>
              )}
              <div className="row">
                <button
                  onClick={() => {
                    copy();
                    paste();
                  }}
                >
                  复制节点
                </button>
                <button className="danger" onClick={remove}>
                  删除节点
                </button>
              </div>
            </div>
          )
        )}
        <h4>连线 · {g.edges.length}</h4>
        {g.edges.map((e, i) => (
          <div className={edge === i ? 'connection picked' : 'connection'} key={i}>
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
