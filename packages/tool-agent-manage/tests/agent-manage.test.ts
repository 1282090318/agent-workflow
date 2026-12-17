import assert from 'node:assert/strict';
import test from 'node:test';
import { Registry, batch, dispatch } from '@weave/tool';
import { ok } from '@weave/tool';
import { agentManagement, agentTeam } from '@weave/tool-agent-manage';

test('模块内角色只回收一次并保留成员身份', async () => {
  let releases = 0;
  const members: string[] = [];
  const released: string[] = [];
  const tools = new Registry(
    agentManagement({
      owner: 'host',
      templates: ['reader'],
      members,
      released,
      create: () => 'member',
      stop: () => {},
      release: () => {
        releases++;
      },
    }),
  );
  const calls = [
    { name: 'create_agent', arguments: { template: 'reader' } },
    { name: 'stop_agent', arguments: { id: 'member' } },
    { name: 'release_agent', arguments: { id: 'member' } },
    { name: 'release_agent', arguments: { id: 'member' } },
  ];
  const request = batch(
    tools,
    calls.map((call, index) => ({ ...call, id: String(index) })),
    null,
  );
  assert.equal(await dispatch(request, tools), 'completed');
  assert.deepEqual(members, ['member']);
  assert.deepEqual(released, ['member']);
  assert.equal(releases, 1);
});

test('成员管理工具集：列表、创建、分派等待、取回、停止与移除', async () => {
  const calls: string[] = [];
  const tools = new Registry(
    agentTeam({
      owner: 'host',
      list: () => [{ id: 'M1', role: '成员', status: 'idle', tools: ['read_file'] }],
      create: (input) => {
        calls.push('create:' + (input.template ?? input.role));
        return ok({ id: 'M1', role: '成员' });
      },
      assign: (input, call) => {
        calls.push('assign:' + input.id + ':' + call.key);
        return {
          status: 'waiting',
          wait: { kind: 'childInvocation', next: 'settle', id: call.key },
        };
      },
      collect: () => ok({ id: 'M1', status: 'completed', text: '成员结论' }),
      stop: async () => {
        calls.push('stop');
        return ok({ id: 'M1', stopped: [] });
      },
      remove: async () => {
        calls.push('remove');
        return ok({ id: 'M1', released: true, stopped: [] });
      },
    }),
  );
  const first = batch(tools, [
    { id: '1', name: 'list_agents', arguments: {} },
    { id: '2', name: 'create_agent', arguments: { template: 'worker' } },
    { id: '3', name: 'assign_agent', arguments: { id: 'M1', task: '核对' } },
  ]);
  assert.equal(await dispatch(first, tools), 'waiting');
  const listed = first.entries[0].result as { status: string; data: unknown };
  assert.deepEqual(listed.data, {
    self: 'host',
    members: [{ id: 'M1', role: '成员', status: 'idle', tools: ['read_file'] }],
  });
  const assigned = first.entries[2].result as {
    status: string;
    wait: { kind: string; next: string; id: string };
  };
  assert.equal(assigned.wait.kind, 'childInvocation');
  assert.equal(assigned.wait.next, 'settle');
  assert.equal(assigned.wait.id, first.entries[2].key);
  assert.deepEqual(calls, ['create:worker', 'assign:M1:' + first.entries[2].key]);
  const second = batch(tools, [
    { id: '4', name: 'collect_agent', arguments: { id: 'M1' } },
    { id: '5', name: 'stop_agent', arguments: { id: 'M1' } },
    { id: '6', name: 'remove_agent', arguments: { id: 'M1' } },
  ]);
  assert.equal(await dispatch(second, tools), 'completed');
  assert.deepEqual(calls, ['create:worker', 'assign:M1:' + first.entries[2].key, 'stop', 'remove']);
  assert.equal((second.entries[0].result as { data: { text: string } }).data.text, '成员结论');
});
