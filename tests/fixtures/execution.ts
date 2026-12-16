import type { Request, Reply } from '@weave/llm-api';
import { answer, call } from './model';
import { taskData } from './business';
export function material(r: Request) {
  const m = r.messages.find((x) => x.role === 'user' && x.content[0].text.startsWith('{'));
  if (!m || m.role !== 'user') throw Error('MISSING_TASK');
  return JSON.parse(m.content[0].text);
}
export function executionModel(
  opts: { reject?: number; block?: number; delay?: boolean; one?: boolean; stale?: boolean } = {},
) {
  const failures: string[] = [];
  const visits: string[] = [];
  function send(r: Request): Reply {
    const input = material(r);
    const tool = (name: string) => r.tools!.some((t) => t.name === name);
    const previous = r.messages.at(-1)!;
    const last = previous.role === 'tool' ? previous.content : [];
    for (const item of last) if (item.status === 'error') failures.push(item.content);
    if (tool('finalize_plan')) {
      if (last.length) return answer('计划完成');
      visits.push('plan-' + input.version);
      if (input.draft.length)
        return answer(
          '',
          call('update_task', { id: 'T1', description: '修订保存逻辑' }),
          call('finalize_plan'),
        );
      const jobs = [taskData('save.ts')];
      if (!opts.one) jobs.push(taskData('guide.md'), taskData('test.ts', ['T1', 'T2']));
      return answer('', ...jobs.map((t, i) => call('create_task', t, 'make' + i)), call('finalize_plan'));
    }
    const review = tool('submit_review');
    if (tool('submit_integration'))
      return last.length
        ? answer('汇总完成')
        : answer('', call('submit_integration', { summary: '已合并', files: [], evidenceRefs: [] }));
    if (!last.length) {
      if (!review) {
        const t = input.task;
        visits.push(t.id);
        if (opts.block && t.id === 'T1') {
          opts.block--;
          return answer(
            '',
            call('report_blocker', {
              affected: [t.id],
              reason: '接口变更',
              evidence: ['接口缺失'],
              progress: '未开始',
            }),
          );
        }
        const path = t.title;
        const content = path === 'save.ts' ? 'export const save = (s: string) => s.trim() || null' : '内容';
        return answer(
          '',
          ...(t.id === 'T3'
            ? [
                call('read_file', { path: 'save.ts' }, 'read-code'),
                call('read_file', { path: 'guide.md' }, 'read-guide'),
              ]
            : []),
          call('write_file', { path, content }),
          call('read_file', { path }),
          call('list_evidence'),
        );
      }
      visits.push('review-' + input.plan.version);
      return answer('', call('read_file', { path: 'save.ts' }), call('list_evidence'));
    }
    const evidence = last.find((t) => t.callId === 'list_evidence');
    if (!evidence) return answer('结束');
    const refs = JSON.parse(evidence.content).map((x: any) => x.ref);
    const passed = !(review && opts.reject && opts.reject-- > 0);
    const checks = [{ criterion: 'AC-1', passed, summary: '核验标题', evidenceRefs: refs }];
    if (review) {
      const report = { checks, summary: '验收记录', candidate: input.candidate, passed };
      const issue = { criterion: 'AC-1', blocking: true, reason: '遗漏空白' };
      return answer(
        '',
        ...(!passed ? [call('report_issue', issue)] : []),
        ...(opts.stale
          ? [
              call('submit_review', { ...report, candidate: 'old' }, 'stale'),
              call('submit_review', { ...report, checks: [] }, 'missing'),
            ]
          : []),
        call('submit_review', report),
        ...(opts.stale ? [call('report_issue', issue, 'late')] : []),
      );
    }
    return answer('', call('submit_task_result', { files: [input.task.title], checks, summary: '已保存' }));
  }
  return { send, visits, failures };
}
