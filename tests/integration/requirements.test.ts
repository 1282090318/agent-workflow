import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, call } from '../fixtures/model';
import {
  candidate,
  review,
  design,
  environment,
  reply,
  selection,
  startDebate,
  closeTopic,
  finishDiscussion,
} from '../fixtures/business';
import {
  checkSpec,
  importDesign,
  type DesignSpec,
  type RequirementSpec,
} from '@weave/workflow-modules/shared';
const issue = { item: 'R-1', reason: '缺少空白行为', blocking: true };
test('需求退回两次保持主持人，独立审查后只交付获准版本', async (t) => {
  const { s, input } = environment(t, [
    ...candidate(),
    ...review([issue]),
    ...candidate(true),
    ...review([issue]),
    ...candidate(true),
    ...review(),
    ...design(),
  ]);
  const id = s.start(input).id;
  await s.idle();
  const view = s.snapshot(id);
  assert.equal(view.status, 'completed', view.reason);
  const agents = Object.values(s.load(id).agents);
  const hosts = agents.filter((a) => a.definition.name === '需求主持人');
  assert.equal(hosts.length, 1);
  assert.equal(hosts[0].invocations.length, 3);
  assert.equal(agents.filter((a) => a.definition.name === '需求审查主持人').length, 3);
  assert.ok(agents.every((a) => a.state === 'disposed'));
  const req = view.output!.requirement as RequirementSpec,
    d = view.output!.design as DesignSpec;
  assert.equal(req.version, 3);
  assert.equal(d.requirementSpec!.version, 3);
  assert.equal(d.sections[0].markdown, '在保存前执行 trim()');
  assert.equal(view.interactions.length, 0);
  checkSpec(d, req);
  assert.throws(() => checkSpec({ ...d, acceptanceCriteria: [] }, req), /MISSING_ACCEPTANCE/);
  assert.throws(() => checkSpec(d, { ...req, version: 1 }), /WRONG_REQUIREMENT/);
  await s.close();
});
test('讨论忽略空白发言，重启时恢复原发言调用，末轮只裁决一次', async (t) => {
  const { s, create, workspaceId, requests } = environment(t, [
    startDebate(),
    answer('   '),
    answer('', selection()),
    { status: 'incomplete', code: 'INCOMPLETE', text: '部分', blocks: [] },
    answer('仍有争议'),
    answer('', call('finish_topic', { topic: 'T1', converged: false, conclusion: '是否拒绝？' })),
    answer('', closeTopic(), finishDiscussion()),
    answer('完成'),
  ]);
  const workflowId = s.library.publish('workflows', {
    name: '讨论',
    graph: {
      nodes: [
        { id: 'a', type: 'start', config: { outputs: { goal: 'String' } } },
        { id: 'b', type: 'module', config: { name: 'multi-agent-debate', rounds: 1 } },
        { id: 'c', type: 'end', config: { inputs: { discussion: 'JSON' } } },
      ],
      edges: [
        { kind: 'data', from: ['a', 'goal'], to: ['b', 'goal'] },
        { kind: 'data', from: ['b', 'discussion'], to: ['c', 'discussion'] },
      ],
    },
  }).id;
  const id = s.start({ workspaceId, workflowId, inputs: { goal: '标题' } }).id;
  await s.idle();
  const v = s.snapshot(id);
  assert.equal(v.status, 'waiting', v.reason);
  assert.equal(v.interactions[0].kind, 'model_interrupted');
  assert.equal(requests.length, 4);
  await s.close();
  const next = create();
  next.recover();
  reply(next, v.interactions[0], '重新请求');
  await next.idle();
  const q = next.snapshot(id).interactions[1];
  assert.equal(q.kind, 'arbitration');
  assert.equal(requests.length, 6);
  reply(next, q, '拒绝保存');
  await next.idle();
  const final = next.snapshot(id);
  assert.equal(final.status, 'completed', final.reason);
  assert.equal(final.interactions.length, 2);
  const d = final.output!.discussion as any;
  assert.equal(d.speeches.length, 1);
  assert.equal(d.topics[0].round, 1);
  assert.equal(d.decisions[0].answerRef, q.id);
  assert.equal(next.load(id).trace.filter((e) => e.type === 'discussion.speech').length, 1);
  assert.equal(requests.length, 8);
  await next.close();
});
test('第三次退回有阻塞问题时不能直接接受，取消不调用设计者', async (t) => {
  const { s, input } = environment(t, [
    ...candidate(),
    ...review([issue]),
    ...candidate(true),
    ...review([issue]),
    ...candidate(true),
    ...review([issue]),
  ]);
  const id = s.start(input).id;
  await s.idle();
  const q = s.snapshot(id).interactions[0];
  assert.equal(q.kind, 'revision');
  assert.ok(!q.questions[0].options.some((o) => o.label.includes('接受')));
  reply(s, q, '取消');
  await s.idle();
  assert.equal(s.snapshot(id).status, 'cancelled');
  await s.close();
});
test('导入外部设计要求正文与可验收条件，内部引用只能来自固定版本', () => {
  assert.throws(() => importDesign('空白', ' ', ['拒绝保存']));
  assert.throws(() => importDesign('空白', '设计', []));
  const spec = importDesign('标题', '保存前检查', ['输入全空白时拒绝']);
  assert.equal(spec.acceptanceCriteria[0].requirementIds.length, 0);
  spec.acceptanceCriteria[0].requirementIds.push('R-1');
  assert.throws(() => checkSpec(spec), /UNKNOWN_REQUIREMENT/);
});

test('同次响应缺少正文或同时提交多章时保留草稿，单章成功后只发布一次', async (t) => {
  const [open, speech, , finish] = candidate();
  const { s, input } = environment(t, [
    open,
    speech,
    answer('旧正文', closeTopic(), finishDiscussion()),
    answer('', call('submit_section', { title: '空白' })),
    answer(
      '归属不明',
      call('submit_section', { title: '甲' }, 'a'),
      call('submit_section', { title: '乙' }, 'b'),
    ),
    answer(
      '唯一有效章节',
      call('submit_section', { title: '保存' }),
      call('add_requirement', { text: '拒绝空白标题', sectionId: 'S1' }),
      call('finalize_requirement_spec', { title: '笔记' }),
    ),
    finish,
    ...review(),
    ...design(),
  ]);
  t.after(() => s.close());
  const id = s.start(input).id;
  await s.idle();
  const result = s.snapshot(id);
  assert.equal(result.status, 'completed', result.reason);
  const req = result.output!.requirement as RequirementSpec;
  assert.deepEqual(
    req.sections.map((x) => x.markdown),
    ['唯一有效章节'],
  );
  const calls = Object.values(s.load(id).agents)
    .find((a) => a.definition.name === '需求主持人')!
    .invocations[0].requests.flatMap((r) => r.batch?.entries ?? [])
    .filter((e) => e.call.name === 'submit_section');
  assert.deepEqual(
    calls.map((c) => (c.result?.status === 'error' ? c.result.code : c.result?.status)),
    ['EMPTY_SECTION_BODY', 'AMBIGUOUS_SECTION_BODY', 'AMBIGUOUS_SECTION_BODY', 'success'],
  );
  assert.match(calls[0].modelContent!, /同一条回复/);
});

test('无凭据仍可检查角色目录，拒绝未知模板及未声明模块字段', async (t) => {
  const { s } = environment(t, []);
  t.after(() => s.close());
  const g = s.library.current('workflows', 'requirement-analysis').value.graph;
  s.validate(g);
  const c = g.nodes[1].config;
  c.host = 'missing';
  assert.throws(() => s.validate(g), /RESOURCE_NOT_FOUND/);
  c.host = 'analyst';
  c.participants = ['missing'];
  assert.throws(() => s.validate(g), /RESOURCE_NOT_FOUND/);
  c.participants = [];
  c.runtime = { candidate: 'fake' };
  assert.throws(() => s.validate(g), /INVALID_MODULE_FIELD/);
});
