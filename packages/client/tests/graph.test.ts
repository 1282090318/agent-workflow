import assert from 'node:assert/strict';
import test from 'node:test';
import type { Graph, Workflow } from '@weave/core/public';
import { copyNodes, pasteNodes, removeNodes, subgraph, layerLayout } from '../src/workflow/graph';

test('跨层复制保留子图内的坐标和端口，重写所选节点之间的连线，删除只影响副本', () => {
  const inner: Graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      { id: 'out', type: 'end', config: { inputs: { task: 'String' } } },
    ],
    edges: [{ kind: 'data', from: ['in', 'task'], to: ['out', 'task'] }],
  };
  const draft: Workflow = {
    name: '嵌套任务',
    graph: {
      nodes: [
        { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
        { id: 'a', type: 'subgraph', config: { graph: inner } },
        { id: 'b', type: 'subgraph', config: { graph: structuredClone(inner) } },
        { id: 'out', type: 'end', config: { inputs: { task: 'String' } } },
      ],
      edges: [
        { kind: 'data', from: ['in', 'task'], to: ['a', 'task'] },
        { kind: 'data', from: ['a', 'task'], to: ['b', 'task'] },
        { kind: 'control', from: 'a', to: 'b' },
        { kind: 'data', from: ['b', 'task'], to: ['out', 'task'] },
      ],
    },
    layout: {
      a: { x: 10, y: 25 },
      'a/in': { x: -5, y: 16 },
      'b/in': { x: 25, y: 80 },
      in: { x: 50, y: 50 },
    },
  };
  const original = structuredClone(draft);
  const selection = copyNodes(draft, [], ['a', 'b'], { b: { x: 360, y: 0 } });
  const [a, b] = pasteNodes(draft, ['b'], selection, 40);
  const target = subgraph(draft, ['b']);
  assert.deepEqual(target.edges.slice(1), [
    { kind: 'data', from: [a, 'task'], to: [b, 'task'] },
    { kind: 'control', from: a, to: b },
  ]);
  assert.deepEqual(layerLayout(draft.layout, ['b']), {
    [a]: { x: 50, y: 65 },
    [b]: { x: 400, y: 40 },
    in: { x: 25, y: 80 },
  });
  assert.deepEqual(layerLayout(draft.layout, ['b', a]), { in: { x: -5, y: 16 } });
  assert.deepEqual(subgraph(draft, ['b', b]), inner);
  removeNodes(draft, ['b'], [a, b]);
  assert.deepEqual(draft, original);
});
