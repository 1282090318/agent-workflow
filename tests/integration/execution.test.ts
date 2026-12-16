import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repositoryFixture } from '../fixtures/git';
import { environment, candidate, design, review, reply } from '../fixtures/business';
import { executionModel } from '../fixtures/execution';
import type { Service } from '@weave/core';
import type { Ref } from '@weave/workflow-modules/shared';
const start = (
  s: Service,
  workspaceId: string,
  design = s.documents.import(workspaceId, '标题', '去空格', ['全空白拒绝']),
) => s.start({ workspaceId, workflowId: 'task-execution', inputs: { design } }).id;
const pending = (s: Service, id: string) => {
  const v = s.snapshot(id),
    q = v.interactions.find((q) => q.status === 'Pending');
  assert.ok(q, JSON.stringify([v.status, v.reason, v.graph.slots.map((s) => [s.node, s.reason])]));
  return q;
};
test('从需求版本交接，脏仓库仅使用 HEAD，批准后并行执行并独立审查，固定 SHA 交付', async (t) => {
  const m = executionModel({ stale: true });
  const { s, create, workspaceId, dir, input, root } = environment(t, [
    ...candidate(),
    ...review(),
    ...design(),
    ...Array(50).fill(m.send),
  ]);
  const { git, base } = repositoryFixture(dir);
  writeFileSync(join(dir, 'note.txt'), '未提交');
  const source = s.start(input).id;
  await s.idle();
  const spec = s.snapshot(source).output!.design as Ref;
  const id = start(s, workspaceId, spec);
  await s.idle();
  assert.equal(pending(s, id).kind, 'baseline');
  reply(s, pending(s, id), '仅使用已提交的 HEAD');
  await s.idle();
  const plan = pending(s, id);
  assert.equal(plan.kind, 'plan');
  assert.ok(!existsSync(join(root, 'worktrees')));
  const path = s.snapshot(id).artifacts[0].value.path as string;
  writeFileSync(path, '划掉 T2');
  await s.close();
  const second = create();
  second.recover();
  reply(second, plan, '批准');
  await second.idle();
  const view = second.snapshot(id);
  assert.equal(view.status, 'completed', JSON.stringify([view.reason, m.visits, m.failures]));
  const d = view.output!.delivery as any;
  assert.equal(git('rev-parse', d.branch), d.sha);
  assert.equal(d.review.candidate, d.sha);
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.equal(git('show', d.sha + ':note.txt'), '旧标题');
  assert.equal(readFileSync(join(dir, 'note.txt'), 'utf8'), '未提交');
  assert.equal(git('show', d.sha + ':guide.md'), '内容');
  assert.equal(git('show', d.sha + ':test.ts'), '内容');
  assert.equal(readFileSync(path, 'utf8'), '划掉 T2');
  assert.deepEqual(d.retained, []);
  assert.equal(Object.keys(d.results).length, 3);
  assert.equal(d.results.T3.dependencies.length, 2);
  assert.equal(view.operations.filter((o) => o.status === 'unknown').length, 0);
  assert.ok(m.failures.some((s) => s.includes('STALE_CANDIDATE')));
  assert.ok(m.failures.some((s) => s.includes('INVALID_REVIEW')));
  assert.ok(m.failures.some((s) => s.includes('REVIEW_CLOSED')));
  assert.equal(m.failures.length, 3);
  await second.close();
});
test('用户修订与业务返工分开计数，旧授权失效，阻塞与审查未过各换一个编排器', async (t) => {
  const m = executionModel({ one: true, block: 1, reject: 1 });
  const { s, workspaceId, dir } = environment(t, Array(100).fill(m.send));
  repositoryFixture(dir);
  const id = start(s, workspaceId);
  await s.idle();
  const q = pending(s, id);
  reply(s, q, '提出修改', '修改保存逻辑');
  await s.idle();
  assert.throws(() => reply(s, q, '批准'), /CONFLICT/);
  for (const version of [2, 3, 4]) {
    const q = pending(s, id);
    assert.equal((q.details as any).plan.version, version);
    reply(s, q, '批准');
    await s.idle();
  }
  const v = s.snapshot(id);
  assert.equal(v.status, 'completed', JSON.stringify([v.reason, m.visits, m.failures]));
  assert.equal((v.output!.delivery as any).repairs, 2);
  assert.equal(v.graph.slots.find((s) => s.node === 'execute')?.past?.length, 2);
  assert.equal(
    Object.values(s.load(id).agents).filter((a) => a.definition.name === '任务编排器').length,
    4,
  );
  await s.close();
});

test('冻结等待独立任务，重启后只收集原任务，下一轮按证据复用且不启动旧后继', async (t) => {
  const { material } = await import('../fixtures/execution');
  const { answer, call } = await import('../fixtures/model');
  const { taskData } = await import('../fixtures/business');
  const m = executionModel({ block: 1 });
  let ready!: () => void;
  const waiting = new Promise<void>((done) => (ready = done));
  let asked = false,
    blocked = false;
  const send = async (r: Parameters<typeof m.send>[0]) => {
    const v = material(r);
    if (v.task?.id === 'T1' && !blocked) {
      blocked = true;
      await waiting;
    }
    if (v.task?.id === 'T2' && !asked) {
      asked = true;
      setImmediate(ready);
      return answer(
        '',
        call('ask_user', { questions: [{ type: 'text', question: '文档放在哪里？' }] }),
        call('write_file', { path: 'guide.md', content: '文档' }),
        call('read_file', { path: 'guide.md' }),
        call('list_evidence'),
      );
    }
    if (v.version === 2 && r.messages.at(-1)?.role !== 'tool') {
      const prev = v.reason.results.T2;
      return answer(
        '',
        call('create_task', taskData('save.ts'), 'a'),
        call(
          'create_task',
          {
            ...taskData('guide.md'),
            reuse: {
              planVersion: 1,
              taskId: 'T2',
              commit: prev.commit,
              evidenceRefs: prev.checks[0].evidenceRefs,
            },
          },
          'b',
        ),
        call('finalize_plan'),
      );
    }
    return m.send(r);
  };
  const { s, create, workspaceId, dir } = environment(t, Array(80).fill(send));
  const { git } = repositoryFixture(dir);
  const id = start(s, workspaceId);
  await s.idle();
  reply(s, pending(s, id), '批准');
  await s.idle();
  assert.equal(pending(s, id).kind, 'freeze');
  reply(s, pending(s, id), '等待独立任务');
  await s.idle();
  const q = pending(s, id);
  assert.equal(q.kind, 'business');
  await s.close();
  const next = create();
  next.recover();
  reply(next, q, 'guide.md');
  await next.idle();
  assert.equal(pending(next, id).kind, 'plan');
  reply(next, pending(next, id), '批准');
  await next.idle();
  const v = next.snapshot(id);
  assert.equal(v.status, 'completed', JSON.stringify([v.reason, m.visits, m.failures]));
  const d = v.output!.delivery as any;
  assert.equal(d.results.T2.reuse.planVersion, 1);
  assert.equal(git('show', d.sha + ':guide.md'), '文档');
  assert.ok(!m.visits.includes('T3'));
  assert.equal(v.graph.slots.find((s) => s.node === 'execute')?.past?.[0].status, 'superseded');
  await next.close();
});
test('耗尽修复次数后，每次用户决定只允许一个新版本', async (t) => {
  const m = executionModel({ one: true, block: 3 });
  const { s, dir, workspaceId } = environment(t, Array(60).fill(m.send));
  repositoryFixture(dir);
  const flow = s.library.current('workflows', 'task-execution').value;
  Object.assign(flow.graph.nodes.find((n) => n.id === 'execute')!.config, { repairs: 1, confirm: false });
  const workflowId = s.library.publish('workflows', flow).id;
  const id = s.start({
    workspaceId,
    workflowId,
    inputs: { design: s.documents.import(workspaceId, '保存', '标题', ['拒绝全空白']) },
  }).id;
  await s.idle();
  assert.equal(pending(s, id).kind, 'repair');
  assert.equal(m.visits.filter((v) => v.startsWith('plan-')).length, 2);
  reply(s, pending(s, id), '再编排一次');
  await s.idle();
  assert.equal(pending(s, id).kind, 'repair');
  assert.equal(m.visits.filter((v) => v.startsWith('plan-')).length, 3);
  reply(s, pending(s, id), '取消');
  await s.idle();
  assert.equal(s.snapshot(id).status, 'cancelled');
  await s.close();
});

for (const step of ['commit', 'remove'])
  test('工作树' + step + '后丢失确认记录，重启核对并交付原受审版本', async (t) => {
    const { s, create, dir, workspaceId } = environment(
      t,
      Array(50).fill(executionModel({ one: true }).send),
    );
    const { git } = repositoryFixture(dir);
    const id = start(s, workspaceId);
    await s.idle();
    let cut = false;
    const save = s.db.save.bind(s.db);
    s.db.save = (w) => {
      if (
        !cut &&
        w.type === 'operation.confirmed' &&
        Object.values((w.snapshot as ReturnType<Service['load']>).operations).some(
          (o) => o.intent.step === step && o.status === 'confirmed',
        )
      ) {
        cut = true;
        throw Error('POWER_LOSS');
      }
      return save(w);
    };
    reply(s, pending(s, id), '批准');
    await s.idle();
    assert.ok(cut);
    const old = s.snapshot(id).operations.find((o) => o.intent.step === step && o.status === 'unknown')!;
    assert.ok(old);
    assert.equal(old.canReconcile, false);
    const tree = old.intent.tree as { path: string; branch: string };
    const original = git('rev-parse', tree.branch);
    assert.equal(existsSync(tree.path), step === 'commit');
    await s.close();
    const next = create();
    t.after(() => next.close());
    next.recover();
    await next.idle();
    const v = next.snapshot(id);
    assert.equal(v.status, 'completed', v.reason);
    assert.equal(v.operations.find((o) => o.id === old.id)?.status, 'confirmed');
    assert.equal(git('rev-parse', tree.branch), original);
    const delivery = v.delivery as any;
    assert.equal(delivery.sha, delivery.review.candidate);
    assert.deepEqual(delivery.retained, []);
  });
