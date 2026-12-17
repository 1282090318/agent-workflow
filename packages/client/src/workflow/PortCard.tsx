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

const categories: Record<Kind, string> = {
  start: '输入',
  end: '结果',
  module: '业务模块',
  tool: '工具',
  agent: '智能体',
  condition: '分支',
  subgraph: '嵌套工作流',
  input: '用户输入',
  file: '文件',
  directory: '目录',
  text: '文本',
  template: '模板',
  result: '结果展示',
  concat: '拼接',
  extract: '提取',
  branch: '分支',
  merge: '合并',
  wait: '等待',
  loop: '循环',
  question: '提问',
  confirm: '确认',
};
const icons = {
  start: 'play-fill',
  end: 'stop-fill',
  agent: 'person',
  tool: 'wrench',
  module: 'boxes',
  condition: 'signpost-split',
  subgraph: 'diagram-3',
  input: 'arrow-right',
  file: 'file-earmark-text',
  directory: 'folder2',
  text: 'file-earmark-text',
  template: 'collection',
  result: 'display',
  concat: 'plus-lg',
  extract: 'search',
  branch: 'signpost-split',
  merge: 'arrow-down',
  wait: 'clock-history',
  loop: 'arrow-clockwise',
  question: 'chat-square-text',
  confirm: 'check-lg',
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
      {name === label ? categories[kind] : label}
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
