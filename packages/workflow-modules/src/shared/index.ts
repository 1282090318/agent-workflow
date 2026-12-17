import type { AgentDefinition, Instance, Invocation } from '@weave/agent-node';
import type { Finished, Prompt, Wait, Tool } from '@weave/tool';
import type { Execution, Graph, Outcome, Slot, FramePolicy } from '@weave/workflow';
export type Partner = { agent: Instance; inv: Invocation; outcome: Outcome };
export type TeamMemberView = {
  id: string;
  role: string;
  template?: string;
  status: 'idle' | 'running' | 'released';
  tools: string[];
  model?: string;
  latest?: { id: string; task: string; status: string; text?: string; error?: string };
};
export type Effect = {
  kind: string;
  intent: Record<string, unknown>;
  status: 'unknown' | 'confirmed' | 'partial' | 'absent';
  evidence?: unknown;
};
export interface ModuleRuntime {
  workspace(): string;
  worktrees?: string;
  canClean(path: string): boolean;
  operation(key: string, value?: Effect): Effect | undefined;
  invalidate(slots: string[]): Promise<void>;

  document(ctx: Execution, doc: import('./export').Document): void;
  checkRole(d: AgentDefinition): void;
  roles(): string[];
  role(template: string): AgentDefinition;
  agent(
    ctx: Execution,
    o: {
      key: string;
      task: string;
      definition: AgentDefinition;
      cwd?: string;
      reuse?: string;
      publicSpeaker?: { discussion: string; topic: string };
      extra?: (agent: Instance, inv: Invocation) => Tool[];
      settle?: (wait: Wait) => Finished | undefined;
      blocked?: () => string | undefined;
      /** Management scope for member tools; defaults to the current frame. */
      scope?: string;
      /** Limits used when the management scope is created. */
      policy?: FramePolicy;
      /** Set to false to withhold graph editing tools from this call. */
      graph?: boolean;
    },
  ): Promise<Partner>;
  createRole(slot: Slot, definition: AgentDefinition): string;
  releaseRole(id: string, scope: string): Promise<void>;
  log(slot: Slot, type: string, detail: unknown): void;
  result(slot: Slot, id: string, prompt: Prompt): string[][] | undefined;
  validateGraph(graph: Graph): void;
  team(scope: string): TeamMemberView[];
  teams(): Record<string, TeamMemberView[]>;
}
export const nonempty = { type: 'string', pattern: '\\S' };
export const strings = { type: 'array', items: nonempty, uniqueItems: true };
export const missing: Outcome = { status: 'failed', reason: 'MISSING_REQUIRED_OUTPUT' };
export const waiting = (id: string, reason: string): Outcome => ({
  status: 'waiting',
  waits: [id],
  reason,
});
export function count(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw Error('INVALID_LIMIT');
  return value;
}
export function readonlyRole(role: AgentDefinition, ask = true) {
  const allowed = ['read_file', 'glob', 'grep', ...(ask ? ['ask_user'] : [])];
  return { ...role, tools: (role.tools ?? []).filter((x) => allowed.includes(x)), optionalTools: [] };
}
export * from './spec';
export * from './export';
