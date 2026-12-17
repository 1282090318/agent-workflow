import type { Graph, Node, Edge, Workflow, Shape, Ports } from '@weave/core/public';
import type { NodeCatalog } from '../api/index';
export function layerLayout(layout: Workflow['layout'], path: string[]) {
  const prefix = path.length ? path.join('/') + '/' : '';
  return Object.fromEntries(
    Object.entries(layout ?? {})
      .filter(([id]) => id.startsWith(prefix) && !id.slice(prefix.length).includes('/'))
      .map(([id, pos]) => [id.slice(prefix.length), pos]),
  );
}
export const from = (e: Edge) => (e.kind === 'data' ? e.from[0] : e.from);
export const to = (e: Edge) => (e.kind === 'data' ? e.to[0] : e.to);
export function ports(n: Node, types: NodeCatalog): Shape {
  const config = n.config;
  if (n.type === 'agent' && config.execution)
    return { inputs: { work: 'JSON' }, outputs: { submission: 'JSON' } };
  if (n.type === 'module' && config.name === 'task-prepare')
    return {
      inputs: {
        base: 'String',
        ...Object.fromEntries(((config.dependencies as string[]) ?? []).map((id) => [id, 'JSON'])),
      },
      outputs: { work: 'JSON' },
    };
  if (n.type === 'module' && config.name === 'task-collect')
    return { inputs: { submission: 'JSON' }, outputs: { result: 'JSON' } };
  if (n.type === 'start') return { inputs: {}, outputs: (config.outputs as Ports) ?? {} };
  if (n.type === 'end') return { inputs: (config.inputs as Ports) ?? {}, outputs: {} };
  if (n.type === 'condition')
    return {
      inputs: (config.inputs as Ports) ?? {},
      outputs: { ...(config.inputs as Ports), result: 'Boolean' },
    };
  if (n.type === 'subgraph') {
    const g = config.graph as Graph;
    return {
      inputs: (g?.nodes?.find((n) => n.type === 'start')?.config.outputs as Ports) ?? {},
      outputs: (g?.nodes?.find((n) => n.type === 'end')?.config.inputs as Ports) ?? {},
    };
  }
  const meta = types.nodes.find(
    (t) => t.type === n.type && (n.type === 'agent' || t.name === n.config.name),
  );
  return {
    inputs: n.type === 'tool' ? ((config.inputs as Ports) ?? {}) : (meta?.inputs ?? {}),
    outputs: meta?.outputs ?? {},
  };
}
export function checkEdge(g: Graph, e: Edge, types: NodeCatalog, ignore?: number) {
  const a = g.nodes.find((n) => n.id === from(e)),
    b = g.nodes.find((n) => n.id === to(e));
  if (!a || !b || a === b || a.type === 'end' || b.type === 'start')
    throw Error('请选择有效的起点和终点。');
  const edges = ignore === undefined ? g.edges : g.edges.filter((_, index) => index !== ignore);
  if (e.kind !== 'feedback' && e.when !== undefined && a.type !== 'condition')
    throw Error('仅条件节点可以设置分支。');
  if (e.kind === 'data') {
    const output = ports(a, types).outputs[e.from[1]],
      input = ports(b, types).inputs[e.to[1]];
    if (!input || !output || output.replace(/\?$/, '') !== input.replace(/\?$/, ''))
      throw Error(e.from.join('.') + ' 输出为 ' + output + '，' + e.to.join('.') + ' 需要 ' + input);
    if (edges.some((edge) => edge.kind === 'data' && edge.to[0] === b.id && edge.to[1] === e.to[1]))
      throw Error('该输入已连接，请先移除原连线。');
  }
  if (e.kind === 'feedback' && a.type !== 'condition') throw Error('仅条件节点可以返回上一轮。');
  if (e.kind !== 'feedback') {
    const seen = new Set([b.id]);
    for (const id of seen)
      for (const edge of edges) if (edge.kind !== 'feedback' && from(edge) === id) seen.add(to(edge));
    if (seen.has(a.id)) throw Error('普通连线不能形成环。');
  }
  if (edges.some((edge) => JSON.stringify(edge) === JSON.stringify(e))) throw Error('连线已存在。');
}
export type EdgeConnection = {
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};
export function reconnectEdge(
  g: Graph,
  index: number,
  connection: EdgeConnection,
  types: NodeCatalog,
): Edge {
  const old = g.edges[index];
  if (!old) throw Error('连线不存在。');
  if (old.kind === 'feedback') throw Error('反馈连线请在连接面板中修改。');
  if (!connection.source || !connection.target) throw Error('请选择有效的起点和终点。');
  const when = old.when === undefined ? {} : { when: old.when };
  let next: Edge;
  if (old.kind === 'control') {
    if (connection.sourceHandle !== '$control' || connection.targetHandle !== '$control')
      throw Error('控制连线只能连接控制端口。');
    next = { kind: 'control', from: connection.source, to: connection.target, ...when };
  } else {
    const { sourceHandle, targetHandle } = connection;
    if (!sourceHandle || !targetHandle || sourceHandle === '$control' || targetHandle === '$control')
      throw Error('数据连线只能连接数据端口。');
    next = {
      kind: 'data',
      from: [connection.source, sourceHandle],
      to: [connection.target, targetHandle],
      ...when,
    };
  }
  checkEdge(g, next, types, index);
  return next;
}
export function place(g: Graph, types: NodeCatalog, runtime: boolean) {
  const depth = new Map<string, number>();
  for (let i = 0; i < g.nodes.length; i++) {
    let changed = false;
    for (const e of g.edges)
      if (e.kind !== 'feedback') {
        const next = (depth.get(from(e)) ?? 0) + 1;
        if ((depth.get(to(e)) ?? 0) < next) {
          depth.set(to(e), next);
          changed = true;
        }
      }
    if (!changed) break;
  }
  const widths = new Map<number, number>(),
    heights = new Map<number, number>(),
    top = new Map<number, number>();
  for (const n of g.nodes) {
    const level = depth.get(n.id) ?? 0;
    widths.set(level, (widths.get(level) ?? 0) + 1);
    const p = ports(n, types);
    heights.set(
      level,
      Math.max(
        heights.get(level) ?? 0,
        runtime
          ? 152
          : 150 + Math.max(Object.keys(p.inputs ?? {}).length, Object.keys(p.outputs ?? {}).length) * 42,
      ),
    );
  }
  let y = 0;
  for (const l of [...widths.keys()].sort((a, b) => a - b)) {
    top.set(l, y);
    y += heights.get(l)!;
  }
  const offsets = new Map<number, number>();
  return Object.fromEntries(
    g.nodes.map((n) => {
      const level = depth.get(n.id) ?? 0;
      const step = runtime ? 288 : 340;
      const x = offsets.get(level) ?? (-(widths.get(level)! - 1) * step) / 2;
      offsets.set(level, x + step);
      const pos = runtime
        ? { x, y: top.get(level)! }
        : { x: level * 370, y: (x / step) * heights.get(level)! };
      return [n.id, pos];
    }),
  );
}

export type Layout = NonNullable<Workflow['layout']>;
export type Selection = { graph: Graph; layout: Layout };

export function subgraph(draft: Workflow, path: string[]) {
  return path.reduce((g, id) => g.nodes.find((n) => n.id === id)!.config.graph as Graph, draft.graph);
}

export function copyNodes(draft: Workflow, path: string[], ids: string[], positions: Layout): Selection {
  const current = subgraph(draft, path);
  const graph = {
    nodes: current.nodes.filter((n) => ids.includes(n.id)),
    edges: current.edges.filter((e) => ids.includes(from(e)) && ids.includes(to(e))),
  };
  const prefix = path.length ? path.join('/') + '/' : '';
  const layout: Layout = {};
  for (const [key, pos] of Object.entries(draft.layout ?? {})) {
    if (!key.startsWith(prefix)) continue;
    const local = key.slice(prefix.length);
    if (ids.includes(local.split('/')[0])) layout[local] = pos;
  }
  for (const id of ids) layout[id] ??= positions[id];
  return structuredClone({ graph, layout });
}

// Only top-level IDs change. A child graph owns its own IDs, edges and coordinates.
export function pasteNodes(draft: Workflow, path: string[], selection: Selection, offset: number) {
  const { graph, layout } = structuredClone(selection);
  const current = subgraph(draft, path);
  const ids = new Map(graph.nodes.map((n) => [n.id, n.type + '-' + crypto.randomUUID().slice(0, 8)]));
  for (const n of graph.nodes) n.id = ids.get(n.id)!;
  for (const e of graph.edges) {
    if (e.kind === 'data') {
      e.from[0] = ids.get(e.from[0])!;
      e.to[0] = ids.get(e.to[0])!;
    } else {
      e.from = ids.get(e.from)!;
      e.to = ids.get(e.to)!;
    }
  }
  current.nodes.push(...graph.nodes);
  current.edges.push(...graph.edges);
  draft.layout ??= {};
  for (const [key, pos] of Object.entries(layout)) {
    const [top, ...rest] = key.split('/');
    draft.layout[[...path, ids.get(top), ...rest].join('/')] = rest.length
      ? pos
      : { x: pos.x + offset, y: pos.y + offset };
  }
  return [...ids.values()];
}

export function removeNodes(draft: Workflow, path: string[], ids: string[]) {
  const current = subgraph(draft, path);
  current.nodes = current.nodes.filter((n) => !ids.includes(n.id));
  current.edges = current.edges.filter((e) => !ids.includes(from(e)) && !ids.includes(to(e)));
  const keys = ids.map((id) => [...path, id].join('/'));
  for (const key of Object.keys(draft.layout ?? {}))
    if (keys.some((k) => key === k || key.startsWith(k + '/'))) delete draft.layout![key];
}

const toolTitles: Record<string, string> = {
  read_file: '读取文件',
  write_file: '写入文件',
  glob: '查找文件',
  grep: '搜索内容',
  apply_patch: '应用补丁',
  ask_user: '询问用户',
  shell: '终端命令',
};
export function titleFor(t: { type: string; title: string; name: string }) {
  return t.type === 'tool' ? (toolTitles[t.name] ?? t.title) : t.title;
}

export function nodeKind(n: Node, types: NodeCatalog) {
  const meta = types.nodes.find(
    (t) => t.type === n.type && ((n.type !== 'module' && n.type !== 'tool') || n.config.name === t.name),
  );
  return meta
    ? titleFor(meta)
    : ({ 'task-prepare': '准备任务', 'task-collect': '收集成果' }[String(n.config.name)] ?? '模块');
}

export function nodeTitle(n: Node, types: NodeCatalog) {
  return n.label || String((n.config.definition as Record<string, unknown>)?.name || nodeKind(n, types));
}
