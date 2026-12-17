import { baseline, execution } from './task-execution';
export { stages } from './task-execution';
import { planning } from './task-planning';
import { debate } from './multi-agent-debate';
import { agentExecution } from './agent-execution';
import { groupChat } from './group-chat';
import { requirements, design } from './requirement-analysis';
import { validRef, checkSpec, type ModuleRuntime } from './shared';
export function modules(rt?: ModuleRuntime) {
  return {
    'multi-agent-debate': debate(rt),
    'agent-execution': agentExecution(rt),
    'group-chat': groupChat(rt),
    'requirement-analysis': requirements(rt),
    'design-spec': design(rt),
    'task-planning': planning(rt),
    'git-baseline': baseline(rt),
    'task-execution': execution(rt),
  };
}
export const records = {
  RepositoryBase: (v: any) =>
    typeof v?.root === 'string' && typeof v?.common === 'string' && typeof v?.sha === 'string',
  TaskPlan: (v: unknown) => validRef(v) && 'tasks' in v && Array.isArray(v.tasks) && v.tasks.length > 0,
  RequirementSpec: (v: any) => {
    try {
      checkSpec(v);
      return v.kind === 'requirement';
    } catch {
      return false;
    }
  },
  DesignSpec: (v: any) =>
    validRef(v) &&
    'kind' in v &&
    v.kind === 'design' &&
    'acceptanceCriteria' in v &&
    Array.isArray(v.acceptanceCriteria) &&
    !!v.acceptanceCriteria.length,
};
