import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkflow,
  prepareRun,
  runInputs,
  type Graph,
  type Handler,
  type Node,
} from '@weave/workflow';

const node = (id: string, type: Node['type'], config: Record<string, unknown> = {}): Node => ({
  id,
  type,
  config,
});
const describe = (n: Node): Handler => {
  if (n.type === 'start')
    return {
      version: 1,
      ports: () => ({ inputs: {}, outputs: (n.config.outputs as Record<string, string>) ?? {} }),
      execute: () => ({ status: 'completed', output: {} }),
    };
  if (n.type === 'input')
    return {
      version: 1,
      ports: () => ({ inputs: {}, outputs: { value: String(n.config.inputType ?? 'String') } }),
      execute: () => ({
        status: 'completed',
        output: { value: n.config.value ?? n.config.defaultValue ?? '' },
      }),
    };
  if (n.type === 'file')
    return {
      version: 1,
      ports: () => ({ inputs: {}, outputs: { value: 'File' } }),
      execute: () => ({ status: 'completed', output: { value: n.config.value ?? '' } }),
    };
  if (n.type === 'directory')
    return {
      version: 1,
      ports: () => ({ inputs: {}, outputs: { value: 'Directory' } }),
      execute: () => ({ status: 'completed', output: { value: n.config.value ?? '' } }),
    };
  if (n.type === 'result')
    return {
      version: 1,
      ports: () => ({ inputs: { text: 'String' }, outputs: {} }),
      execute: () => ({ status: 'completed', output: {} }),
    };
  throw Error('UNKNOWN_HANDLER ' + n.id);
};

test('表单汇总入口端口和公开输入并区分重名', () => {
  const graph: Graph = {
    nodes: [
      node('start', 'start', { outputs: { task: 'String', note: 'String?' } }),
      node('n1', 'input', { name: '标题' }),
      node('n2', 'input', { name: '标题', defaultValue: '默认' }),
      node('n3', 'file', { name: '附件', required: false }),
      node('n4', 'directory', { name: 'task' }),
    ],
    edges: [],
  };
  const form = runInputs(graph, describe);
  assert.deepEqual(
    form.map((f) => [f.key, f.name, f.type, f.required, f.source]),
    [
      ['task', 'task', 'String', true, 'start'],
      ['note', 'note', 'String?', false, 'start'],
      ['n1.标题', '标题', 'String', true, 'input'],
      ['n2.标题', '标题', 'String', true, 'input'],
      ['附件', '附件', 'File', false, 'input'],
      ['n4.task', 'task', 'Directory', true, 'input'],
    ],
  );
});

test('表单值校验必填、默认值、类型和未声明字段', () => {
  const graph: Graph = {
    nodes: [
      node('n1', 'input', { name: '标题', defaultValue: '未命名' }),
      node('n2', 'input', { name: '要求' }),
      node('n3', 'file', { name: '附件', required: false }),
    ],
    edges: [],
  };
  const defaults = prepareRun(graph, describe, {}, { 要求: 'y' });
  assert.deepEqual(defaults.resolved, { 标题: '未命名', 要求: 'y' });
  assert.equal(defaults.graph.nodes[0].config.value, '未命名');
  assert.equal(graph.nodes[0].config.value, undefined);
  assert.throws(() => prepareRun(graph, describe, {}, {}), /MISSING_REQUIRED_INPUT 要求/);
  assert.throws(() => prepareRun(graph, describe, {}, { 要求: '' }), /MISSING_REQUIRED_INPUT 要求/);
  assert.throws(() => prepareRun(graph, describe, {}, { 要求: 3 }), /PORT_TYPE 要求 String/);
  assert.throws(() => prepareRun(graph, describe, {}, { 要求: 'x', 未声明: 'y' }), /UNDECLARED_PORT 未声明/);
  const typed = prepareRun(
    graph,
    describe,
    {},
    { 要求: 'x', 附件: '/tmp/a.txt' },
  );
  assert.deepEqual(typed.resolved, { 标题: '未命名', 要求: 'x', 附件: '/tmp/a.txt' });
  const optional = prepareRun(graph, describe, {}, { 要求: 'x' });
  assert.deepEqual(optional.resolved, { 标题: '未命名', 要求: 'x' });
});

test('入口端口与公开输入同名时只区分公开输入', () => {
  const graph: Graph = {
    nodes: [node('start', 'start', { outputs: { name: 'String' } }), node('n1', 'input', { name: 'name' })],
    edges: [],
  };
  const form = prepareRun(graph, describe, {}, { name: 'A', 'n1.name': 'B' });
  assert.deepEqual(form.input, { name: 'A' });
  assert.deepEqual(form.resolved, { name: 'A', 'n1.name': 'B' });
  assert.equal(form.graph.nodes[1].config.value, 'B');
});

test('注入后的图可以被图引擎直接运行', async () => {
  const graph: Graph = {
    nodes: [node('n1', 'input', { name: '标题', defaultValue: '旧标题' }), node('show', 'result')],
    edges: [{ kind: 'data', from: ['n1', 'value'], to: ['show', 'text'] }],
  };
  let seen = '';
  const handlers = (n: Node): Handler => {
    if (n.type === 'result')
      return {
        version: 1,
        ports: () => ({ inputs: { text: 'String' }, outputs: {} }),
        execute: ({ input }) => {
          seen = String(input.text);
          return { status: 'completed', output: {} };
        },
      };
    return describe(n);
  };
  const prepared = prepareRun(graph, handlers, {}, { 标题: '新标题' });
  const run = await createWorkflow({ handlers }).start(prepared.graph, prepared.input);
  assert.equal(run.status, 'completed');
  assert.equal(seen, '新标题');
  assert.equal(graph.nodes[0].config.value, undefined);
});
