import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, invoke, createInstance, commit, cancel } from '@weave/agent-node';
import { define, Registry, schema } from '@weave/tool';
import { answer, call, model, scripted } from '../../../tests/fixtures/model';
test('混合完成报错但有效提交保留，中断后显式重发计新步且不重放工具', async () => {
  const a = createInstance('test', { name: 'a', systemPrompt: 'x', tools: ['submit'] }, model);
  const i = invoke(a, '修订标题');
  let n = 0;
  const tools = new Registry([
    define('submit', '提交', schema({}), (_, ctx) => commit(i, 'spec', ctx.key, ++n)),
  ]);
  const { client, requests } = scripted(
    answer('此前正文', call('submit'), call('finish_task')),
    { status: 'incomplete', text: '断流', blocks: [], code: 'DISCONNECTED' },
    answer('', call('finish_task')),
  );
  await advance(a, i.id, { client, tools });
  assert.equal(i.reason, 'model_interrupted');
  assert.equal(i.output, undefined);
  assert.equal(i.requests[0].batch!.entries[1].result?.status, 'error');
  await advance(a, i.id, { client, tools, decide: () => ({ output: 4000 }) });
  assert.equal(requests[2].maxOutput, 4000);
  assert.ok(!JSON.stringify(requests[2].messages).includes('断流'));
  assert.equal(n, 1);
  assert.equal(i.steps, 3);
  assert.equal(i.requests[2].retryOf, i.requests[1].requestId);
  assert.deepEqual((await advance(a, i.id, { client, tools })).output, { text: '', data: { spec: 1 } });
});
test('连续超窗只自动压缩一次，随后可降低输出预留并从检查点重试', async () => {
  const a = createInstance('test', { name: 'a', systemPrompt: 'x' }, model);
  const tools = new Registry();
  const rejected = { status: 'failed' as const, code: 'CONTEXT_LENGTH_EXCEEDED', text: '', blocks: [] };
  const { client, requests } = scripted(answer('很长'.repeat(5000)), rejected, answer('摘要'), rejected, answer('结果'));
  await advance(a, invoke(a, '初次').id, { client, tools });
  const i = await advance(a, invoke(a, '接续').id, { client, tools });
  assert.equal(i.status, 'waiting');
  assert.equal((i.control?.prompt.details as { code: string }).code, 'CONTEXT_CAPACITY');
  assert.equal(i.steps, 2);
  assert.equal(i.requests.filter((s) => s.kind === 'summary').length, 1);
  const resumed = await advance(a, i.id, { client, tools, decide: () => ({ output: 4000 }) });
  assert.equal(resumed.status, 'completed');
  assert.equal(requests.at(-1)?.maxOutput, 4000);
});
test('取消时中止未派发工具，实例不继承半步', async () => {
  const a = createInstance('test', { name: 'a', systemPrompt: 'x' }, model);
  const i = invoke(a, '检查');
  const { client } = scripted({ status: 'incomplete', code: 'TRUNCATED', blocks: [], text: 'x' });
  await advance(a, i.id, { client, tools: new Registry() });
  cancel(a);
  assert.equal(i.status, 'cancelled');
  assert.equal(a.memory.groups.length, 0);
  assert.equal(a.state, 'idle');
});
