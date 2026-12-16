import type { Catalog, Handoff, Ports } from '@weave/core/public';
import { targets } from '../delivery/Specifications';
import { needsGit } from './GitGuide';

export const modes = [
  ['project', '完成项目', 'kanban', '需求分析 → 设计 → 任务编排 → 执行与验收'],
  ['analysis', '仅分析需求', 'chat-square-text', '讨论并审查需求，交付需求与设计规格'],
  ['custom', '自定义工作流', 'diagram-3-fill', '选择已有工作流，或从工作流库创建新图'],
] as const;
export type Mode = (typeof modes)[number][0];

export function launchPlan(catalog: Catalog | undefined, preferred: Mode, flow: string, custom?: Handoff) {
  const builtIn = (module: string) =>
    catalog?.workflows.find(
      (w) =>
        w.value.builtIn && w.value.graph.nodes.some((n) => n.type === 'module' && n.config.name === module),
    );
  const analysis = builtIn('requirement-analysis');
  const execution = builtIn('task-execution');
  const fields = analysis?.value.graph.nodes.find((n) => n.type === 'end')?.config.inputs as
    Ports | undefined;
  const output = Object.keys(fields ?? {}).find((k) => fields?.[k] === 'DesignSpec');
  const target = catalog && targets(catalog).find((t) => t.workflowId === execution?.id);
  const project =
    output && target
      ? { output, input: target.input, workflowId: target.workflowId, version: target.version }
      : undefined;
  const mode =
    !analysis || preferred === 'custom'
      ? 'custom'
      : preferred === 'project' && project
        ? 'project'
        : 'analysis';
  const wf =
    mode === 'custom'
      ? flow
        ? catalog?.workflows.find((w) => w.id === flow)
        : catalog?.workflows[0]
      : analysis;
  const handoff = mode === 'project' ? project : mode === 'custom' ? custom : undefined;
  const downstream = catalog?.workflows.find((w) => w.id === handoff?.workflowId);
  return {
    analysis,
    project,
    mode,
    wf,
    handoff,
    requiresGit: needsGit(wf?.value.graph) || needsGit(downstream?.value.graph),
  };
}
