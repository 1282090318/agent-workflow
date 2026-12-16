import { debate } from './multi-agent-debate';
import { requirements, design } from './requirement-analysis';
import { validRef, checkSpec, type ModuleRuntime } from './shared';
export function modules(rt?: ModuleRuntime) {
  return {
    'multi-agent-debate': debate(rt),
    'requirement-analysis': requirements(rt),
    'design-spec': design(rt),
  };
}
export const records = {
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
