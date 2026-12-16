import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validate,
  createWorkflow,
  memoryStore,
  type Node,
  type Graph,
  type Handler,
  type Edge,
  type Values,
} from '@weave/workflow';
const node = (id: string, type: Node['type'], config: Values = {}): Node => ({ id, type, config });
const data = (a: string, b: string, port = 'task', to = port): Edge => ({
  kind: 'data',
  from: [a, port],
  to: [b, to],
});
const begin = node('in', 'start', { outputs: { task: 'String' } });
const end = node('out', 'end', { inputs: { task: 'String' } });
const base = (): Graph => ({
  nodes: [begin, node('save', 'agent'), node('display', 'agent'), node('join', 'module'), end],
  edges: [
    data('in', 'save'),
    data('in', 'display'),
    data('save', 'join', 'task', 'a'),
    data('display', 'join', 'task', 'b'),
    data('join', 'out'),
  ],
});
const input = { task: '保存笔记时去掉标题首尾空格' };
function handler(execute: Handler['execute']): (n: Node) => Handler {
  return (n) => ({
    version: 1,
    ports: () => ({
      inputs:
        n.id === 'join' ? ({ a: 'String', b: 'String' } as Record<string, string>) : { task: 'String' },
      outputs: { task: 'String' },
    }),
    execute,
  });
}
const pass = handler(({ input }) => ({ status: 'completed', output: { task: input.task ?? input.a } }));
test('模板独立、单名额等待让出、重复通知只汇合一次、暂停期间可保存答案', async () => {
  let joined = 0,
    displayed = 0;
  const store = memoryStore();
  const opts = {
    store,
    concurrency: 1,
    handlers: handler(({ node, input, slot }) => {
      if (node.id === 'save' && !slot.state.ask) {
        slot.state.ask = true;
        return { status: 'waiting', waits: ['answer'] };
      }
      if (node.id === 'join') joined++;
      if (node.id === 'display') displayed++;
      return { status: 'completed', output: { task: input.task ?? input.a } };
    }),
  };
  const engine = createWorkflow(opts);
  const graph = base();
  const run = await engine.start(graph, input);
  graph.nodes[1].config.changed = true;
  assert.equal(run.root.graph.nodes[1].config.changed, undefined);
  assert.equal(run.status, 'waiting');
  assert.equal(displayed, 1);
  engine.command(run, 'pause');
  await engine.pump(run);
  assert.equal(engine.wake(run, 'answer'), true);
  assert.equal(engine.wake(run, 'answer'), false);
  const next = createWorkflow(opts);
  const restored = next.restore(store.load(run.id)!);
  await next.pump(restored);
  assert.equal(joined, 0);
  next.command(restored, 'resume');
  await Promise.all([next.pump(restored), next.pump(restored)]);
  assert.equal(restored.status, 'completed');
  assert.deepEqual(restored.root.output, input);
  assert.equal(joined, 1);
  assert.equal(displayed, 1);
});
test('图拒绝脚本、错误端口、活引用、环和重复来源', () => {
  for (const change of [
    (g: Graph) => (g.nodes[1].config.script = 'bad'),
    (g: Graph) => (g.nodes[1].config.instanceId = 'bad'),
    (g: Graph) => g.edges.push(data('in', 'save')),
    (g: Graph) => g.edges.push({ kind: 'control', from: 'join', to: 'save' }),
    (g: Graph) => (g.nodes[1].type = 'bad' as Node['type']),
    (g: Graph) => g.edges.pop(),
  ]) {
    const g = structuredClone(base());
    change(g);
    assert.throws(() => validate(g, pass));
  }
});
test('失败和迟到完成的顺序不影响汇合，缺输出直接失败', async () => {
  for (const first of ['save', 'display']) {
    let joined = 0;
    const engine = createWorkflow({
      handlers: handler(async ({ node, input }) => {
        if (node.id === 'join') joined++;
        if (node.id !== first) await new Promise((r) => setImmediate(r));
        return { status: 'completed', output: node.id === 'save' ? {} : input };
      }),
    });
    const run = await engine.start(base(), input);
    assert.equal(run.status, 'failed');
    assert.match(run.reason!, /MISSING_REQUIRED_OUTPUT/);
    assert.equal(joined, 0);
    assert.equal(run.root.slots.display.status, 'completed');
  }
});
test('条件反馈替换调用，额度等待，退出只激活一次', async () => {
  const graph: Graph = {
    nodes: [
      begin,
      node('edit', 'tool'),
      node('if', 'condition', {
        inputs: { task: 'String' },
        predicate: { op: 'ne', input: 'task', value: 'xxx' },
      }),
      end,
    ],
    edges: [
      data('in', 'edit'),
      data('edit', 'if'),
      { kind: 'feedback', from: 'if', to: 'edit', map: { task: 'task' }, when: true },
      { ...data('if', 'out'), when: false },
    ],
  };
  const engine = createWorkflow({
    feedbackLimit: 1,
    handlers: handler(({ input }) => ({ status: 'completed', output: { task: input.task + 'x' } })),
  });
  const run = await engine.start(graph, { task: '' });
  assert.equal(run.status, 'waiting');
  engine.wake(run, run.root.slots.if.id);
  await engine.pump(run);
  assert.equal(run.status, 'completed');
  assert.equal(run.root.output?.task, 'xxx');
  assert.equal(new Set(run.root.history.map((x) => x.id)).size, 4);
});
test('两个子图共享根额度，父节点让出，动态轮次保留历史', async () => {
  let active = 0,
    peak = 0;
  const graph = base();
  for (const n of graph.nodes.slice(1, 3)) {
    n.type = 'subgraph';
    n.config.graph = base();
  }
  const engine = createWorkflow({
    concurrency: 2,
    handlers: handler(async ({ slot, node, input }) => {
      if (node.id === 'join' && slot.state.dynamic !== false && !slot.child && input.a === 'expand')
        return { status: 'expand', graph: base(), input: { task: 'normal' }, version: 1 };
      if (slot.version === 1)
        return { status: 'expand', graph: base(), input: { task: 'again' }, version: 2 };
      peak = Math.max(peak, ++active);
      await new Promise((r) => setImmediate(r));
      active--;
      return { status: 'completed', output: { task: input.task ?? input.a } };
    }),
  });
  const run = await engine.start(graph, input);
  assert.equal(run.status, 'completed');
  assert.equal(peak, 2);
  const dynamic = await engine.start(base(), { task: 'expand' });
  assert.equal(dynamic.status, 'completed');
  assert.equal(dynamic.root.slots.join.version, 2);
  assert.equal(dynamic.root.slots.join.past?.[0].status, 'superseded');
});
test('取消传给活动处理器，迟到答案不能推进', async () => {
  let started!: () => void;
  const ready = new Promise<void>((r) => (started = r));
  const engine = createWorkflow({
    handlers: handler(async ({ signal }) => {
      started();
      await new Promise((r) => signal.addEventListener('abort', r, { once: true }));
      return { status: 'completed', output: input };
    }),
  });
  const run = engine.create(base(), input);
  const pending = engine.pump(run);
  await ready;
  engine.command(run, 'cancel');
  await pending;
  assert.equal(run.status, 'cancelled');
  assert.equal(engine.wake(run, 'answer'), false);
});

test('单次检查点写入失败中断同根并发分支并等待退出，恢复时重读最后提交', async () => {
  const store = memoryStore();
  let once = true,
    stopped = false;
  const engine = createWorkflow({
    store: {
      save(run, event) {
        if (event === 'uncommitted' && once) {
          once = false;
          throw Error('STORE_OFFLINE');
        }
        store.save(run);
      },
    },
    handlers: handler(async ({ node, signal, save, slot, input }) => {
      if (node.id === 'save') {
        await new Promise((r) => setImmediate(r));
        slot.state.bad = true;
        save('uncommitted');
      } else if (node.id === 'display') {
        await new Promise((r) => signal.addEventListener('abort', r, { once: true }));
        await new Promise((r) => setImmediate(r));
        stopped = true;
        save('late');
      }
      return { status: 'completed', output: input };
    }),
  });
  const run = engine.create(base(), input);
  await assert.rejects(engine.pump(run), /STORE_OFFLINE/);
  assert.ok(stopped);
  const snapshot = store.load(run.id)!;
  assert.equal(snapshot.status, 'running');
  assert.equal(snapshot.root.slots.save.state.bad, undefined);
  assert.equal(snapshot.root.slots.display.status, 'running');
  const restart = createWorkflow({ handlers: pass, store });
  assert.equal((await restart.pump(restart.restore(snapshot))).status, 'completed');
});
