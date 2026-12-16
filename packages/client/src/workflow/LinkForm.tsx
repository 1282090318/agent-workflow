import { useState } from 'react';
import type { Edge, Graph } from '@weave/core/public';
import type { NodeCatalog } from '../api/index';
import { JsonField } from '../primitives/JsonField';
import { checkEdge, ports } from './graph';

export function LinkForm({
  graph,
  types,
  add,
}: {
  graph: Graph;
  types: NodeCatalog;
  add: (edge: Edge) => void;
}) {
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
