import assert from 'node:assert/strict';
import test from 'node:test';
import type { Trace } from '@weave/core/public';
import { api } from '../src/api/index';
import { loadDiscussionTools } from '../src/conversation/Discussion';

const row: Trace = {
  id: 'tool-1',
  nodeInvocationId: 'slot-a',
  time: '2026-12-18T00:00:00.000Z',
  type: 'business',
  detail: { tools: [{ name: 'read_file', status: 'success' }] },
};

test('Discussion 传入 fetchTrace 时使用项目轨迹回调，不调用全局 api.trace', async () => {
  const original = api.trace;
  let globalCalls = 0;
  api.trace = async () => {
    globalCalls += 1;
    return { entries: [], more: false, next: 0 };
  };
  try {
    const calls: [string, string][] = [];
    const result = await loadDiscussionTools('run-1', 'slot-a', 'inv-1', async (node, invocation) => {
      calls.push([node, invocation]);
      return { entries: [row], more: true };
    });
    assert.deepEqual(calls, [['slot-a', 'inv-1']]);
    assert.equal(globalCalls, 0);
    assert.deepEqual(result, { entries: [row], more: true });
  } finally {
    api.trace = original;
  }
});

test('Discussion 未传 fetchTrace 时保持全局 api.trace 调用', async () => {
  const original = api.trace;
  const calls: unknown[][] = [];
  api.trace = async (id: string, after?: number, node?: string, invocation?: string, evidence?: string) => {
    calls.push([id, after, node, invocation, evidence]);
    return { entries: [row], more: false, next: 1 };
  };
  try {
    const result = await loadDiscussionTools('run-1', 'slot-a', 'inv-1');
    assert.deepEqual(calls, [['run-1', 0, 'slot-a', 'inv-1', undefined]]);
    assert.deepEqual(result, { entries: [row], more: false });
  } finally {
    api.trace = original;
  }
});
