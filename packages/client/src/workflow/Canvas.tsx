import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BaseEdge,
  type EdgeProps,
  Controls,
  Handle,
  Position,
  MarkerType,
  useReactFlow,
  type NodeProps,
  type Connection,
} from '@xyflow/react';
import type { Graph, Node, Edge, Workflow, Shape, Ports, PublicFrame, Values } from '@weave/core/public';
import { status, type NodeCatalog } from '../api/index';
import PanelResize from '../layout/PanelResize';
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
    return { inputs: config.inputs as Ports, outputs: { ...(config.inputs as Ports), result: 'Boolean' } };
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
export function checkEdge(g: Graph, e: Edge, types: NodeCatalog) {
  const a = g.nodes.find((n) => n.id === from(e)),
    b = g.nodes.find((n) => n.id === to(e));
  if (!a || !b || a === b || a.type === 'end' || b.type === 'start')
    throw Error('请选择有效的起点和终点。');
  if (e.kind === 'data') {
    const output = ports(a, types).outputs[e.from[1]],
      input = ports(b, types).inputs[e.to[1]];
    if (!input || !output || output.replace(/\?$/, '') !== input.replace(/\?$/, ''))
      throw Error(e.from.join('.') + ' 输出为 ' + output + '，' + e.to.join('.') + ' 需要 ' + input);
    if (g.edges.some((edge) => edge.kind === 'data' && edge.to[0] === b.id && edge.to[1] === e.to[1]))
      throw Error('该输入已连接，请先移除原连线。');
  }
  if (e.kind === 'feedback' && a.type !== 'condition') throw Error('仅条件节点可以返回上一轮。');
  if (e.kind !== 'feedback') {
    const seen = new Set([b.id]);
    for (const id of seen)
      for (const edge of g.edges) if (edge.kind !== 'feedback' && from(edge) === id) seen.add(to(edge));
    if (seen.has(a.id)) throw Error('普通连线不能形成环。');
  }
  if (g.edges.some((edge) => JSON.stringify(edge) === JSON.stringify(e))) throw Error('连线已存在。');
}
type Card = {
  id: string;
  round?: number;
  reason?: string;
  name: string;
  kind: string;
  shape: Shape;
  state?: string;
  label: string;
  selected: boolean;
  compatible?: string[];
};
function PortCard({ data }: NodeProps) {
  const { id, name, kind, shape, state, label, selected, round, reason, compatible } = data as Card;
  if (state)
    return (
      <div className={'node-card compact ' + (selected ? 'selected ' : '') + state}>
        <Handle type="target" position={Position.Top} id="in" />
        <header>
          <span>{id}</span>
          <small>
            {label} · 第 {round} 轮
          </small>
        </header>
        <strong title={name}>{name}</strong>
        <small title={reason}>
          ● {status(state)}
          {reason ? ' · ' + reason : ''}
        </small>
        <Handle type="source" position={Position.Bottom} id="out" />
      </div>
    );
  function handles(ports: Ports, input: boolean) {
    return (
      <div className="ports">
        {Object.entries(ports ?? {}).map(([k, t]) => (
          <div className="port" key={k}>
            <Handle
              type={input ? 'target' : 'source'}
              position={input ? Position.Left : Position.Right}
              id={k}
              className={'data-port' + (input && compatible?.includes(k) ? ' compatible' : '')}
            />
            <b>{k}</b>
            <small>
              {String(t)}
              {!String(t).endsWith('?') ? ' *' : ''}
            </small>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={'node-card ' + (selected ? 'selected ' : '') + (state ?? '')}>
      {kind !== 'start' && (
        <Handle type="target" position={Position.Top} id="$control" className="control-port" />
      )}
      <header>
        <span>{label || kind}</span>
        <small>{state ? status(state) : '控制'}</small>
      </header>
      <strong>{name}</strong>
      <div className="port-grid">
        {handles(shape.inputs, true)}
        {handles(shape.outputs, false)}
      </div>
      {kind !== 'end' && (
        <Handle type="source" position={Position.Bottom} id="$control" className="control-port" />
      )}
    </div>
  );
}
const nodeTypes = { card: PortCard };
function Bypass({
  sourceX: x,
  sourceY: y,
  targetX: tx,
  targetY: ty,
  style,
  markerEnd,
  data,
  id,
}: EdgeProps) {
  const lane = Number(data?.lane);
  return (
    <BaseEdge
      id={id}
      style={style}
      markerEnd={markerEnd}
      path={['M', x, y, 'V', y + 15, 'H', lane, 'V', ty - 15, 'H', tx, 'V', ty].join(' ')}
    />
  );
}
const edgeTypes = { bypass: Bypass };
function place(g: Graph, types: NodeCatalog, runtime: boolean) {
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
      return [n.id, { x, y: top.get(level)! }];
    }),
  );
}
type Props = {
  graph: Graph;
  types: NodeCatalog;
  layout?: Workflow['layout'];
  frame?: PublicFrame;
  selected?: string;
  onSelect: (id?: string) => void;
  onMove?: (positions: NonNullable<Workflow['layout']>) => void;
  onLink?: (e: Edge) => void;
  onAdd?: (i: number, pos: { x: number; y: number }) => void;
  onError?: (message: string) => void;
  children?: ReactNode;
};
function View(props: Props) {
  const { types, graph: g, layout, frame, selected, onSelect, onMove, onLink, onAdd } = props;
  const [list, setList] = useState(matchMedia('(max-width:700px)').matches);
  const [local, setLocal] = useState<Workflow['layout']>({});
  useEffect(() => {
    const media = matchMedia('(max-width:700px)');
    const change = () => setList(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const [source, connecting] = useState<[string, string]>();
  const [edge, setEdge] = useState<number>();
  const panel = useRef<HTMLElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const previous = useRef<string>(undefined);
  useEffect(() => {
    if (previous.current && !selected && frame) {
      const name = CSS.escape(previous.current);
      board.current?.querySelector<HTMLElement>('[data-id="' + name + '"]')?.focus();
    }
    previous.current = selected;
  }, [selected, frame]);
  const flow = useReactFlow();
  const positions = useMemo(() => place(g, types, !!frame), [g, types, !!frame]);
  const chosen = edge !== undefined ? g.edges[edge] : undefined;
  const nodes = g.nodes.map((n) => {
    const meta = types.nodes.find(
      (t) => t.type === n.type && ((n.type !== 'module' && n.type !== 'tool') || n.config.name === t.name),
    );
    const slot = frame?.slots.find((s) => s.node === n.id);
    const state = slot?.status;
    const data: Card = {
      id: n.id,
      round: slot?.round,
      reason: slot?.reason,
      label: meta?.title ?? n.type,
      name: n.label || n.id,
      kind: n.type,
      state,
      shape: ports(n, types),
      compatible: source
        ? Object.keys(ports(n, types).inputs ?? {}).filter((port) => {
            try {
              checkEdge(g, { kind: 'data', from: source, to: [n.id, port] }, types);
              return true;
            } catch {
              return false;
            }
          })
        : undefined,
      selected: n.id === selected || (!!chosen && [from(chosen), to(chosen)].includes(n.id)),
    };
    return {
      id: n.id,
      type: 'card',
      data: { ...data },
      position: local?.[n.id] ?? layout?.[n.id] ?? positions[n.id],
      ariaLabel: data.name,
    };
  });
  const positionsById = new Map(nodes.map((n) => [n.id, n.position]));
  const right = Math.max(...nodes.map((n) => n.position.x)) + 250;
  const paths = new Set<string>();
  let lane = 0;
  const edges = g.edges.flatMap((e, i) => {
    const key = JSON.stringify([e.kind, from(e), to(e), e.when]);
    if (frame && paths.has(key)) return [];
    paths.add(key);
    const bypass = frame && Math.abs(positionsById.get(from(e))!.y - positionsById.get(to(e))!.y) > 200;
    return [
      {
        id: String(i),
        source: from(e),
        target: to(e),
        type: bypass ? 'bypass' : 'smoothstep',
        data: bypass ? { lane: right + 12 * lane++ } : undefined,
        sourceHandle: frame ? 'out' : e.kind === 'data' ? e.from[1] : '$control',
        targetHandle: frame ? 'in' : e.kind === 'data' ? e.to[1] : '$control',
        markerEnd: { type: MarkerType.ArrowClosed },
        label:
          frame && e.kind === 'data' && e.when === undefined
            ? ''
            : (e.kind === 'data' ? e.from[1] : e.kind === 'feedback' ? '反馈' : '控制') +
              (e.when === undefined ? '' : e.when ? ' · 是' : ' · 否'),
        style: {
          strokeWidth: edge === i ? 3 : 1.5,
          stroke: edge === i ? '#0F766E' : e.kind === 'feedback' ? '#96530E' : '#93a7a5',
          strokeDasharray: e.kind === 'control' ? '6 4' : undefined,
        },
      },
    ];
  });
  const connect = (c: Connection) => {
    if (!c.sourceHandle || !c.targetHandle) return;
    if ((c.sourceHandle === '$control') !== (c.targetHandle === '$control'))
      return props.onError?.('数据与控制端口不能互连。');
    onLink?.(
      c.sourceHandle === '$control'
        ? { kind: 'control', from: c.source, to: c.target }
        : { kind: 'data', from: [c.source, c.sourceHandle], to: [c.target, c.targetHandle] },
    );
  };
  useEffect(() => {
    if (!list) requestAnimationFrame(() => void flow.fitView({ padding: 0.2, maxZoom: 1 }));
  }, [list, g.nodes.length, flow]);
  return (
    <div className="board" ref={board}>
      <section className="graph-area">
        <div className="graph-bar">
          <div className="switch">
            <button aria-pressed={!list} onClick={() => setList(false)}>
              画布
            </button>
            <button aria-pressed={list} onClick={() => setList(true)}>
              列表
            </button>
          </div>
          <small>
            {g.nodes.length} 个节点 · {g.edges.length} 条连线
          </small>
          {frame && !list && <small className="graph-key">实线 数据　虚线 控制</small>}
          {!list && (
            <div className="row">
              {selected && (
                <button
                  onClick={() => flow.fitView({ nodes: [{ id: selected }], maxZoom: 1.25, padding: 0.15 })}
                >
                  定位
                </button>
              )}
              <button
                onClick={() => {
                  setLocal(positions);
                  onMove?.(positions);
                  requestAnimationFrame(() => void flow.fitView({ maxZoom: 1 }));
                }}
              >
                重新布局
              </button>
              <button onClick={() => flow.fitView({ maxZoom: 1 })}>适应</button>
            </div>
          )}
        </div>
        {list ? (
          <div className="node-list">
            {nodes.map((n) => (
              <button
                data-id={n.id}
                className={n.data.selected ? 'picked' : 'node-item'}
                key={n.id}
                onClick={() => onSelect(n.id)}
              >
                <span>
                  {n.data.label} · {n.data.name}
                </span>
                <small>
                  {n.data.state && '第 ' + n.data.round + ' 轮 · ' + status(n.data.state) + '　'}
                  {g.edges.some((e) => to(e) === n.id) && '依赖 '}
                  {g.edges
                    .filter((e) => to(e) === n.id)
                    .map(from)
                    .join('、')}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <div
            className="flow"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const index = e.dataTransfer.getData('application/weave');
              if (index && types.nodes[Number(index)])
                onAdd?.(Number(index), flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
            }}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
              minZoom={0.1}
              maxZoom={2}
              nodesConnectable={!!onLink}
              onConnectStart={(_, p) => {
                if (p.nodeId && p.handleType === 'source' && p.handleId && p.handleId !== '$control')
                  connecting([p.nodeId, p.handleId]);
              }}
              onConnectEnd={() => connecting(undefined)}
              onConnect={connect}
              deleteKeyCode={null}
              onNodeClick={(_, n) => {
                setEdge(undefined);
                onSelect(n.id);
              }}
              onEdgeClick={(_, e) => setEdge(Number(e.id))}
              onNodesChange={(changes) => {
                for (const c of changes)
                  if (c.type === 'position' && c.position)
                    setLocal((old) => ({ ...old, [c.id]: c.position! }));
              }}
              onNodeDragStop={(_, node) => onMove?.({ ...layout, ...local, [node.id]: node.position })}
              onPaneClick={() => {
                setEdge(undefined);
                onSelect();
              }}
            >
              <Background gap={22} size={1.2} color="#dfe8e5" />
              <Controls
                position={frame ? 'bottom-right' : 'bottom-left'}
                orientation={frame ? 'horizontal' : 'vertical'}
                showInteractive={false}
              />
            </ReactFlow>
          </div>
        )}
      </section>
      {props.children && (
        <aside id="detail" ref={panel} className="details">
          <PanelResize
            controls="detail"
            className="left-resize"
            side="left"
            panel={panel}
            widthProperty="--panel"
            label="调整详情宽度"
            minWidth={200}
            maxWidth={(el) => Math.min(480, (el.parentElement?.offsetWidth ?? 700) - 220)}
          />
          <div className="detail-scroll">{props.children}</div>
        </aside>
      )}
    </div>
  );
}
export default function Canvas(p: Props) {
  return (
    <ReactFlowProvider>
      <View {...p} />
    </ReactFlowProvider>
  );
}
