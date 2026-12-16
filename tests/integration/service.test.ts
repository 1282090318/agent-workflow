import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { Service, createHttp, defaultGrants } from '@weave/core';
import type { Graph, Interaction } from '@weave/core/public';
import { model, scripted, answer, call } from '../fixtures/model';
const graph: Graph = {
  nodes: [
    { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
    {
      id: 'agent',
      type: 'agent',
      config: {
        definition: {
          name: 'editor',
          systemPrompt: '编辑标题',
          tools: ['read_file', 'ask_user', 'write_file'],
        },
      },
    },
    { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
  ],
  edges: [
    { kind: 'data', from: ['in', 'task'], to: ['agent', 'task'] },
    { kind: 'data', from: ['agent', 'text'], to: ['out', 'text'] },
  ],
};
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'weave service '));
  const filename = join(dir, 'state.db');
  const path = '笔记.txt';
  writeFileSync(join(dir, path), ' title ');
  const { client, requests } = scripted(
    answer(
      '操作',
      call('read_file', { path }),
      call('ask_user', { questions: [{ type: 'text', question: '如何处理？' }] }),
      call('write_file', { path, content: 'title' }),
    ),
    answer('好了', call('finish_task')),
  );
  const create = () =>
    new Service({
      filename,
      client: (m) => ({ ...client, model: m }),
      defaults: {
        provider: { name: 'fixture', baseURL: model.baseURL, protocol: 'chat' },
        model: {
          name: 'fixture',
          providerId: 'default',
          id: 'fixture',
          window: model.window,
          maxOutput: model.maxOutput,
        },
        key: 'fixture-key',
      },
    });
  const s = create();
  const w = s.library.publish('workspaces', { name: '笔记', path: dir, grants: defaultGrants });
  const flow = s.library.publish('workflows', { name: '保存标题', graph });
  const input = {
    workflowId: flow.id,
    workspaceId: w.id,
    version: 1,
    inputs: { task: '去掉标题首尾空格' },
  };
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { s, input, create, requests, dir, path: join(dir, path) };
}
const replies = (q: Interaction) => ({ [q.questions[0].id]: { text: '拒绝保存' } });
test('跨进程检查点，提交回答后丢通知，禁止重复消费和重放，重启沿用模板', async (t) => {
  const { s, input, requests, create, path } = setup(t);
  const id = s.start(input).id;
  await s.idle();
  const view = s.snapshot(id);
  assert.equal(view.status, 'waiting', view.reason);
  assert.equal(requests.length, 1);
  const q = view.interactions[0];
  s.answer(q.id, 1, replies(q), true);
  assert.throws(() => s.answer(q.id, 1, replies(q)));
  await s.close();
  const second = create();
  second.recover();
  second.answer(q.id, 2, replies(q));
  assert.throws(() => second.answer(q.id, 3, replies(q)));
  await second.close();
  const third = create();
  third.recover();
  await third.idle();
  const final = third.snapshot(id);
  assert.equal(final.status, 'completed', final.reason);
  assert.equal(final.interactions[0].status, 'Consumed');
  assert.equal(requests.length, 2);
  assert.equal(readFileSync(path, 'utf8'), 'title');
  assert.equal(final.operations[0].status, 'confirmed');
  assert.doesNotMatch(JSON.stringify(third.trace(id)), /fixture-key/);
  await third.close();
});
test('故障注入：写入后终态落库前断电，恢复只读核对', async (t) => {
  const { s, input, create, path } = setup(t);
  const id = s.start(input).id;
  await s.idle();
  const q = s.snapshot(id).interactions[0];
  const save = s.db.save.bind(s.db);
  let interrupted = false;
  s.db.save = (w) => {
    if (readFileSync(path, 'utf8') === 'title') {
      interrupted = true;
      throw Error('POWER_LOSS');
    }
    return save(w);
  };
  s.answer(q.id, 1, replies(q));
  await s.idle();
  assert.equal(interrupted, true);
  assert.equal(s.load(id).run.status, 'running');
  const inode = statSync(path).ino;
  await s.close();
  const second = create();
  second.recover();
  await second.idle();
  const final = second.snapshot(id);
  assert.equal(final.status, 'completed', final.reason);
  assert.equal(statSync(path).ino, inode);
  assert.equal(final.operations[0].status, 'confirmed');
  await second.close();
});
test('HTTP 来源、会话、重复启动、暂停期间提交、游标补读与冲突', async (t) => {
  const { s, input } = setup(t);
  const server = createHttp(s).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await s.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error();
  const base = 'http://127.0.0.1:' + address.port + '/api/v1/';
  assert.equal((await fetch(base + 'runs')).status, 403);
  assert.equal((await fetch(base + 'session', { headers: { Origin: 'http://example.org' } })).status, 403);
  const auth = await fetch(base + 'session');
  const headers = {
    Cookie: auth.headers.get('set-cookie')!.split(';')[0],
    'X-Weave-CSRF': (await auth.json()).csrf,
    'Content-Type': 'application/json',
  };
  const post = (route: string, key: string, body: unknown) =>
    fetch(base + route, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  const started = await (await post('runs', 'start', input)).json();
  assert.ok(started.id, JSON.stringify(started));
  await s.idle();
  assert.deepEqual(await (await post('runs', 'start', input)).json(), started);
  assert.equal((await post('runs', 'start', { ...input, title: 'other' })).status, 409);
  const id = started.id,
    view = s.snapshot(id),
    q = view.interactions[0];
  const res = await fetch(base + 'runs/' + id + '/events?after=0', {
    headers: { ...headers, 'Last-Event-ID': '1' },
  });
  const reader = res.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /^id: 2\n/);
  await reader.cancel();
  assert.equal(
    (await post('runs/' + id + '/pause', 'pause', { expectedVersion: view.version })).status,
    200,
  );
  await s.idle();
  assert.equal(
    (await post('interactions/' + q.id + '/answer', 'answer', { expectedVersion: 1, answers: replies(q) }))
      .status,
    200,
  );
  await s.idle();
  const paused = s.snapshot(id);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.interactions[0].status, 'Answered');
  await post('runs/' + id + '/resume', 'resume', { expectedVersion: paused.version });
  await s.idle();
  assert.equal(s.snapshot(id).status, 'completed');
});

test('回答和控制命令写入后回执失败，原内存实例仍可按原版本答复', async (t) => {
  const { s, input, requests, path } = setup(t);
  t.after(() => s.close());
  const id = s.start(input).id;
  await s.idle();
  const view = s.snapshot(id),
    q = view.interactions[0];
  for (const action of ['draft', 'answer', 'pause', 'cancel'] as const) {
    assert.throws(
      () =>
        s.db.command({ subject: 'test', command: action, key: action, target: id, body: {} }, () => {
          if (action === 'draft' || action === 'answer') s.answer(q.id, 1, replies(q), action === 'draft');
          else s.control(id, view.version, action);
          throw Error('RECEIPT_FAILED');
        }),
      /RECEIPT_FAILED/,
    );
    await s.idle();
    assert.deepEqual(s.snapshot(id), view);
    assert.equal(requests.length, 1);
  }
  s.answer(q.id, 1, replies(q));
  await s.idle();
  assert.equal(s.snapshot(id).status, 'completed');
  assert.equal(readFileSync(path, 'utf8'), 'title');
  assert.equal(requests.length, 2);
});
test('四次运行全等待后第五次运行仍可推进', async (t) => {
  const { s, input } = setup(t);
  t.after(() => s.close());
  const flow = s.library.publish('workflows', {
    name: '等回答',
    graph: {
      nodes: [
        { id: 'in', type: 'start', config: { outputs: {} } },
        {
          id: 'q',
          type: 'tool',
          config: { name: 'ask_user', arguments: { questions: [{ question: '空标题？', type: 'text' }] } },
        },
        { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
      ],
      edges: [
        { kind: 'control', from: 'in', to: 'q' },
        { kind: 'data', from: ['q', 'text'], to: ['out', 'text'] },
      ],
    },
  });
  const ids = Array.from({ length: 5 }, () => s.start({ ...input, workflowId: flow.id, inputs: {} }).id);
  await s.idle();
  assert.deepEqual(
    ids.map((id) => s.snapshot(id).status),
    Array(5).fill('waiting'),
  );
  const q = s.snapshot(ids[4]).interactions[0];
  s.answer(q.id, 1, replies(q));
  await s.idle();
  assert.equal(s.snapshot(ids[4]).status, 'completed');
});
