import assert from 'node:assert/strict';
import test from 'node:test';
import { Registry, batch, dispatch } from '@weave/tool';
import { agentManagement } from '@weave/tool-agent-manage';

test('模块内角色只回收一次并保留成员身份', async () => {
  let releases = 0;
  const members: string[] = [];
  const released: string[] = [];
  const tools = new Registry(agentManagement({
    owner: 'host', templates: ['reader'], members, released,
    create: () => 'member', stop: () => {}, release: () => { releases++; },
  }));
  const calls = [
    { name: 'create_agent', arguments: { template: 'reader' } },
    { name: 'stop_agent', arguments: { id: 'member' } },
    { name: 'release_agent', arguments: { id: 'member' } },
    { name: 'release_agent', arguments: { id: 'member' } },
  ];
  const request = batch(tools, calls.map((call, index) => ({ ...call, id: String(index) })), null);
  assert.equal(await dispatch(request, tools), 'completed');
  assert.deepEqual(members, ['member']);
  assert.deepEqual(released, ['member']);
  assert.equal(releases, 1);
});
