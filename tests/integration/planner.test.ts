import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answer, call } from '../fixtures/model';
import { environment, taskData } from '../fixtures/business';
import { order, toGraph, checkPlan, type TaskPlan } from '@weave/workflow-modules/task-planning';
import type { Service } from '@weave/core';
function start(s: Service, workspaceId: string) {
  const workflowId = s.library.publish('workflows', {
    name: '独立编排',
    graph: {
      nodes: [
        { id: 'a', type: 'start', config: { outputs: { design: 'DesignSpec' } } },
        { id: 'b', type: 'module', config: { name: 'task-planning' } },
        { id: 'c', type: 'end', config: { inputs: { plan: 'TaskPlan' } } },
      ],
      edges: [
        { kind: 'data', from: ['a', 'design'], to: ['b', 'design'] },
        { kind: 'data', from: ['b', 'plan'], to: ['c', 'plan'] },
      ],
    },
  }).id;
  const design = s.documents.import(workspaceId, '标题', '去空格', ['拒绝空白']);
  return s.start({ workflowId, workspaceId, inputs: { design } }).id;
}
test('草稿循环可局部修复，发布后封闭，按稳定拓扑生成三步任务和依赖端口', async (t) => {
  const { s, workspaceId } = environment(t, [
    answer(
      '',
      call('create_task', taskData('保存', ['T2']), 'c1'),
      call('create_task', taskData('测试', ['T1']), 'c2'),
      call('finalize_plan'),
    ),
    answer(
      '',
      call('update_task', { id: 'T1', dependencies: [] }),
      call('finalize_plan'),
      call('remove_task', { id: 'T1' }),
    ),
    answer('完成'),
  ]);
  const id = start(s, workspaceId);
  await s.idle();
  const view = s.snapshot(id);
  assert.equal(view.status, 'completed', view.reason);
  const plan = view.output!.plan as TaskPlan;
  const trace = JSON.stringify(s.trace(id));
  assert.match(trace, /CYCLE T1 T2/);
  assert.match(trace, /PLAN_SEALED/);
  assert.equal(plan.tasks.length, 2);
  const graph = toGraph(plan);
  assert.equal(graph.nodes.length, 8);
  assert.ok(
    graph.edges.some(
      (e) =>
        e.kind === 'data' && e.from[0] === 'collect-T1' && e.to[0] === 'prepare-T2' && e.to[1] === 'T1',
    ),
  );
  const md = readFileSync(view.artifacts[0].value.path as string, 'utf8');
  assert.match(md, /T2 测试/);
  assert.throws(() => order([plan.tasks[1]]), /INVALID_DEPENDENCY/);
  const d = s.documents.design(workspaceId, plan.design);
  for (const t of plan.tasks) t.acceptanceCriteria = [];
  assert.throws(() => checkPlan(plan, d, () => {}), /UNCOVERED_CRITERIA/);
  plan.deferred = [{ criterion: 'AC-1', owner: '审查人', reason: '集成后检查' }];
  checkPlan(plan, d, () => {});
  await s.close();
});
test('模型只声称完成不产生正式计划，授权之外的角色不能使用', async (t) => {
  const { s, workspaceId } = environment(t, [
    answer(
      '',
      call('create_task', { ...taskData('保存'), agent: { type: 'template', templateId: 'no-agent' } }),
      call('finalize_plan'),
    ),
    answer('完成'),
  ]);
  const id = start(s, workspaceId);
  await s.idle();
  const view = s.snapshot(id);
  assert.equal(view.status, 'failed');
  assert.equal(view.reason, 'MISSING_REQUIRED_OUTPUT');
  assert.equal(view.artifacts.length, 0);
  assert.match(JSON.stringify(s.trace(id)), /INVALID_PLAN/);
  await s.close();
});
