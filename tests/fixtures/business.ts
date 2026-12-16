import type { TestContext } from 'node:test';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Service, defaultGrants, type Options } from '@weave/core';
import type { Interaction } from '@weave/core/public';
import { model, scripted, answer, call } from './model';
export function environment(t: TestContext, responses: Parameters<typeof scripted>, options: Options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'weave test ')),
    dir = join(root, '笔记');
  mkdirSync(dir);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { client, requests } = scripted(...responses);
  const create = () =>
    new Service({
      templates: resolve('templates'),
      filename: join(root, 'db'),
      worktrees: join(root, 'worktrees'),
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
      },
      ...options,
    });
  const s = create(),
    workspaceId = s.library.publish('workspaces', { name: '测试', path: dir, grants: defaultGrants }).id;
  const input = {
    workspaceId,
    workflowId: 'requirement-analysis',
    inputs: { brief: '保存笔记时去掉标题首尾空格' },
  };
  return { root, dir, create, s, requests, input, workspaceId };
}
export function reply(s: Service, q: Interaction, label: string, text?: string) {
  const [first, next] = q.questions,
    option = first.options.find((o) => o.label === label);
  return s.answer(q.id, q.revision, {
    [first.id]: option ? { selected: [option.id] } : { text: label },
    ...(text ? { [next.id]: { text } } : {}),
  });
}
export const selection = () =>
  call('select_speaker', { topic: 'T1', member: 'P1', question: '空白标题应如何处理？' });
export const startDebate = () =>
  answer(
    '',
    call('create_topic', { title: '标题' }),
    call('create_participant', { role: '测试' }),
    selection(),
  );
export const closeTopic = () =>
  call('finish_topic', { topic: 'T1', converged: true, conclusion: '拒绝保存' });
export const finishDiscussion = (issues: unknown[] = []) =>
  call('finish_discussion', { summary: '已核对', issues });
export function candidate(update = false) {
  return [
    startDebate(),
    answer('拒绝保存'),
    answer(
      '拒绝空白标题',
      closeTopic(),
      finishDiscussion(),
      update ? call('update_section', { id: 'S1' }) : call('submit_section', { title: '标题' }),
      call('add_requirement', {
        text: '去空格，拒绝全空白',
        sectionId: 'S1',
        ...(update ? { id: 'R-1' } : {}),
      }),
      call('finalize_requirement_spec', { title: '笔记' }),
    ),
    answer('已提交'),
  ];
}
export const review = (issues: unknown[] = []) => [
  startDebate(),
  answer('独立测试'),
  answer('', closeTopic(), finishDiscussion(issues)),
  answer('审查完成'),
];
export const design = () => [
  answer(
    '在保存前执行 trim()',
    call('submit_section', { title: '实现' }),
    call('add_acceptance_criterion', { text: '输入全空格时拒绝保存', requirementIds: ['R-1'] }),
    call('finalize_design_spec', { title: '笔记' }),
  ),
  answer('已提交'),
];

export const taskData = (title: string, dependencies: string[] = [], criteria = ['AC-1']) => ({
  title,
  description: '执行 ' + title,
  deliverables: [title],
  dependencies,
  agent: { type: 'template', templateId: 'executor' },
  acceptanceCriteria: criteria,
  verification: ['核查文件内容'],
});
export const planResponse = (...tasks: unknown[]) => [
  answer('', ...tasks.map((task, i) => call('create_task', task, 'create' + i)), call('finalize_plan')),
  answer('已提交计划'),
];
