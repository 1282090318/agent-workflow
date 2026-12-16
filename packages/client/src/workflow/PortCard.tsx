import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import Icon from '../primitives/Icon';
import type { Shape, Ports, Kind } from '@weave/core/public';
import { status } from '../api/index';

export type Card = {
  id: string;
  round?: number;
  reason?: string;
  name: string;
  kind: Kind;
  shape: Shape;
  state?: string;
  label: string;
  selected: boolean;
  compatible?: string[];
  activeInput?: string;
  activeOutput?: string;
};

const icons = {
  start: 'play-fill',
  end: 'stop-fill',
  agent: 'person',
  tool: 'wrench',
  module: 'boxes',
  condition: 'signpost-split',
  subgraph: 'diagram-3',
} as const;
export function portColor(type: string) {
  switch (String(type).replace(/\?$/, '')) {
    case 'String':
      return 'var(--accent)';
    case 'Number':
      return 'var(--port-number)';
    case 'Boolean':
      return 'var(--amber)';
    case 'JSON':
      return 'var(--port-json)';
    default:
      return 'var(--port-record)';
  }
}

export function PortCard({ data }: NodeProps) {
  const {
    id,
    name,
    kind,
    shape,
    state,
    label,
    selected,
    round,
    reason,
    compatible,
    activeInput,
    activeOutput,
  } = data as Card;
  const update = useUpdateNodeInternals();
  const portNames = JSON.stringify([Object.keys(shape.inputs ?? {}), Object.keys(shape.outputs ?? {})]);
  const previous = useRef(portNames);
  useEffect(() => {
    if (previous.current !== portNames) update(id);
    previous.current = portNames;
  }, [update, id, portNames]);
  const title = (
    <span className="node-kind">
      <Icon name={icons[kind]} size={14} />
      {name === label
        ? kind === 'start'
          ? '输入'
          : kind === 'end'
            ? '结果'
            : kind === 'module'
              ? '业务模块'
              : kind === 'tool'
                ? '工具'
                : kind === 'agent'
                  ? '智能体'
                  : kind === 'condition'
                    ? '分支'
                    : '嵌套工作流'
        : label}
    </span>
  );
  if (state)
    return (
      <div className={'node-card compact ' + (selected ? 'selected ' : '') + state}>
        <Handle type="target" position={Position.Top} id="in" />
        <header>
          {title}
          <small>第 {round} 轮</small>
        </header>
        <strong title={name}>{name}</strong>
        <small title={reason}>
          {state === 'completed' ? '✓' : state === 'failed' ? '⚠' : '●'} {status(state)}
          {reason ? ' · ' + reason : ''}
        </small>
        <Handle type="source" position={Position.Bottom} id="out" />
      </div>
    );
  function handles(ports: Ports, input: boolean) {
    return (
      <div className="ports">
        {Object.entries(ports ?? {}).map(([k, t]) => (
          <div className="port" key={k} title={k + ' · ' + String(t)}>
            <Handle
              type={input ? 'target' : 'source'}
              position={input ? Position.Left : Position.Right}
              id={k}
              style={{ background: portColor(t) }}
              className={
                'data-port' +
                ((input && compatible?.includes(k)) || (input ? activeInput : activeOutput) === k
                  ? ' compatible'
                  : '')
              }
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
    <div className={'node-card ' + (selected ? 'selected' : '')}>
      {kind !== 'start' && (
        <Handle
          type="target"
          position={Position.Top}
          id="$control"
          className="control-port"
          title="控制输入"
        />
      )}
      <header>
        {title}
        <small>{kind === 'subgraph' ? '双击进入' : '■ 控制'}</small>
      </header>
      <strong title={name}>{name}</strong>
      <div className="port-grid">
        {handles(shape.inputs, true)}
        {handles(shape.outputs, false)}
      </div>
      {kind !== 'end' && (
        <Handle
          type="source"
          position={Position.Bottom}
          id="$control"
          className="control-port"
          title="控制输出"
        />
      )}
    </div>
  );
}
