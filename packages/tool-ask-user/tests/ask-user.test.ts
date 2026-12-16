import assert from 'node:assert/strict';
import test from 'node:test';
import { Registry, batch, dispatch } from '@weave/tool';
import { askUser } from '@weave/tool-ask-user';

test('正式提问通过公开入口产生业务等待', async () => {
  const tools = new Registry([askUser()]);
  const request = batch(tools, [{
    id: 'question',
    name: 'ask_user',
    arguments: { questions: [{ type: 'text', question: '是否保留空标题？' }] },
  }], null);
  assert.equal(await dispatch(request, tools), 'waiting');
  const result = request.entries[0].result;
  assert.equal(result?.status === 'waiting' && result.wait.kind, 'interaction');
});
