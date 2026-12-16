import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import {
  advance,
  binding,
  createInstance,
  dispose,
  enqueue,
  invoke,
  terminal as ended,
  waits,
  type AgentDefinition,
  type Instance,
  type Invocation,
  type Step,
} from '@weave/agent-node';
import { createClient, validateModel, type Model, type Client, type Request } from '@weave/llm-api';
import { redactor } from '@weave/log';
import {
  Registry,
  interaction,
  invalidate,
  consume,
  labels,
  choose,
  ok,
  fail,
  batch,
  dispatch,
  type Host,
  type Batch,
  type Entry,
  type Tool,
  type Prompt,
  type Wait,
  type Finished,
  type Settlement,
} from '@weave/tool';
import { askUser } from '@weave/tool-ask-user';
import { createShellTools, interpreter } from '@weave/tool-shell';
import { createFileTools, digest, WriteCoordinator } from '@weave/tool-file';
import {
  frames,
  slots,
  type Run,
  type Slot,
  type Execution,
  type Values,
  type Outcome,
} from '@weave/workflow';
import type { Catalog, Interaction, Operation, Workspace, Workflow, Trace, ShellPolicy } from './public';
import { Library, item, resolveModel, builtins } from './catalog';
import type { Events } from './events';

export type Job = {
  format: string;
  version: number;
  seq: number;
  createdAt: string;
  updatedAt: string;
  run: Run;
  workflowId: string;
  workflow: Workflow;
  workflowVersion: number;
  workspaceId: string;
  catalog: Catalog;
  interactions: Record<string, Interaction>;
  agents: Record<string, Instance>;
  operations: Record<string, Operation>;
  trace: Trace[];
  title: string;
  startInputs?: Values;
  shellPolicy?: ShellPolicy;
  handoff?: import('./public').Snapshot['handoff'];
  cleanup?: string[];
};
export type Config = {
  library: Library;
  events: Events;
  client?: (model: Model) => Client;
  limit: Limiter;
  shutdown: AbortSignal;
  locks: WriteCoordinator;
  worktrees?: string;
};
export class Limiter {
  private queue: (() => void)[] = [];
  private used = 0;
  constructor(readonly max = 4) {
    if (max < 1 || !Number.isSafeInteger(max)) throw Error('INVALID_LIMIT');
  }
  async call<T>(fn: () => Promise<T>) {
    if (this.used >= this.max) await new Promise<void>((resolve) => this.queue.push(resolve));
    else this.used++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.used--;
    }
  }
}
export const allSlots = (job: Job) => [...frames(job.run.root)].flatMap((f) => [...slots(f), ...f.history]);
export function getWorkspace(job: Job) {
  return item(job.catalog, 'workspaces', job.workspaceId).value;
}
export function modelFor(c: Catalog, d: AgentDefinition) {
  const m = item(c, 'models', d.model ?? 'default').value;
  return resolveModel(m, item(c, 'providers', m.providerId).value);
}
export function definition(c: Catalog, config: Values): AgentDefinition {
  const row = config.template
    ? config.version == null
      ? item(c, 'agent-templates', String(config.template))
      : c['agent-templates'].find((r) => r.id === config.template && r.version === config.version)
    : undefined;
  if (config.template && !row) throw Error('VERSION_UNAVAILABLE ' + config.template);

  const def = structuredClone((row?.value ?? config.definition) as AgentDefinition);
  if (!def) throw Error('MISSING_AGENT');
  for (const key of [
    'tools',
    'model',
    'temperature',
    'maxOutput',
    'context',
    'maxSteps',
    'enableFinishTask',
    'resultBudget',
    'parallel',
  ] as const)
    if (Object.hasOwn(config, key)) Object.assign(def, { [key]: config[key] });
  return def;
}
function paths(intent: Values) {
  return (intent.paths ?? []) as string[];
}
export function evidence(op: Operation, workspace: Workspace): Finished | undefined {
  if (op.kind === 'shell' && op.exit?.confirmed && op.exit.process_id === op.intent.process_id) {
    if (op.intent.background)
      return ok({ process_id: op.exit.process_id, cwd: op.exit.cwd, status: 'exited', exit: op.exit });
    return op.exit.reason === 'exit' && op.exit.code === 0
      ? ok(op.exit)
      : fail(op.exit.reason === 'timeout' ? 'TIMEOUT' : 'COMMAND_FAILED', op.exit);
  }
  if (op.kind !== 'files') return;
  const changes = op.intent.changes as { path: string; dest: string; before?: string; after?: string }[];
  const inspect = (path: string) => {
    try {
      if (realpathSync(path) !== path) return 'UNKNOWN';
      return digest(readFileSync(path));
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'UNKNOWN';
    }
  };
  const roots = [workspace.path, ...(workspace.roots?.map((r) => r.path) ?? [])];
  const rows = changes.map((c) => {
    if (
      ![c.path, c.dest].every((p) =>
        roots.some((root) => p.startsWith(root + (process.platform === 'win32' ? '\\' : '/'))),
      )
    )
      return 'unknown';
    const current = inspect(c.path),
      dest = inspect(c.dest);
    if (dest === c.after && (c.path === c.dest || current === undefined)) return 'changed';
    if (current === c.before && (c.path === c.dest || dest === undefined)) return 'absent';
    return 'unknown';
  });
  if (rows.includes('unknown')) return;
  return rows.every((x) => x === 'changed')
    ? ok({ verified: rows })
    : fail(rows.every((x) => x === 'absent') ? 'NOT_APPLIED' : 'PARTIAL', rows);
}
type AgentOptions = {
  key: string;
  task: string;
  definition: AgentDefinition;
  cwd?: string;
  extra?: (agent: Instance, inv: Invocation) => Tool[];
  settle?: (wait: Wait) => Finished | undefined;
  blocked?: () => string | undefined;
  reuse?: string;
  publicSpeaker?: { discussion: string; topic: string };
};
export class Runtime {
  private shells = new Map<string, ReturnType<typeof createShellTools>>();
  private flush?: () => void;
  constructor(
    readonly job: Job,
    readonly config: Config,
  ) {}
  setSave(fn: () => void) {
    this.flush = fn;
  }
  get redact() {
    return redactor(this.config.library.secrets());
  }
  get ws() {
    return getWorkspace(this.job);
  }
  current() {
    const w = this.config.library.current('workspaces', this.job.workspaceId).value;
    if (w.path !== this.ws.path || realpathSync(w.path) !== w.path) throw Error('WORKSPACE_REVOKED');
    return w;
  }
  shellPolicy() {
    const current = this.current().grants.shell ?? 'ask';
    const override = this.job.shellPolicy ?? 'workspace';
    return {
      override,
      effective: current === 'deny' ? 'deny' as const : override === 'workspace' ? current : override,
    };
  }
  policy(name: string) {
    if (name === 'shell') return this.shellPolicy().effective;
    if (!builtins.includes(name)) return 'allow';
    if (
      ['write_file', 'apply_patch'].includes(name) &&
      (this.current().write === false || this.ws.write === false)
    )
      return 'deny';
    const a = this.ws.grants[name] ?? 'deny',
      b = this.current().grants[name] ?? 'deny';
    return a === 'deny' || b === 'deny' ? 'deny' : a === 'ask' || b === 'ask' ? 'ask' : 'allow';
  }
  private client(model: Model) {
    const id = model.credential!;
    const provider = item(this.job.catalog, 'providers', id).value;
    const fixture = this.config.client?.(model);
    const run = (r: Request, stream: boolean) =>
      this.config.limit.call(async () => {
        this.checkModel(model);
        const client =
          fixture ?? createClient(model, { apiKey: this.config.library.credential(id, provider) });
        const stop = this.config.shutdown;
        const signal = r.signal ? AbortSignal.any([r.signal, stop]) : stop;
        const reply = await client[stream ? 'stream' : 'complete']({ ...r, signal });
        if (stop.aborted && !r.signal?.aborted && reply.status === 'cancelled')
          return { ...reply, status: 'incomplete' as const, code: 'SERVICE_STOPPED' };
        return reply;
      });
    return { model, stream: (r: Request) => run(r, true), complete: (r: Request) => run(r, false) };
  }
  checkModel(m: Model) {
    validateModel(m);
    const id = m.credential!;
    const provider = item(this.job.catalog, 'providers', id).value;
    const current = this.config.library.current('providers', id).value;
    if (current.baseURL !== provider.baseURL || current.protocol !== provider.protocol)
      throw Error('PROVIDER_REVOKED');
    if (!this.config.client && !this.config.library.credential(id, provider))
      throw Error('MISSING_CREDENTIAL ' + id);
  }
  private tools(ctx: Execution, cwd: string, agent?: Instance, extra: Tool[] = []) {
    const current = this.current();
    const roots =
      cwd !== this.ws.path
        ? []
        : this.ws.roots?.filter((r) =>
            current.roots?.some((x) => x.path === r.path && (!r.write || x.write)),
          );
    const key = agent?.id ?? ctx.slot.id;
    let shell = this.shells.get(key);
    if (!shell) {
      shell = createShellTools({
        cwd,
        stream: this.redact.stream,
        onExit: (exit) => {
          const op = Object.values(this.job.operations).find(
            (o) => o.kind === 'shell' && o.intent.process_id === exit.process_id,
          );
          if (!op) return;
          op.exit = { ...exit };
          if (op.intent.background && exit.confirmed && op.evidence) op.status = 'confirmed';
          op.version++;
          if (!op.intent.background) this.recordExit();
        },
        owner: agent
          ? {
              id: agent.id,
              notify: (exit) => {
                if (agent.state === 'disposed') return;
                enqueue(agent, { id: exit.process_id!, source: 'shell.exit', text: JSON.stringify(exit) });
                this.recordExit();
              },
            }
          : undefined,
      });
      this.shells.set(key, shell);
    }
    const files = createFileTools(
      { cwd, roots, writable: this.ws.write !== false && current.write !== false },
      this.config.locks,
    );
    return new Registry([...files, askUser(), ...shell.tools, ...extra]);
  }
  private recordExit() {
    // An exit event runs outside dispatch. Keep the in-memory evidence for the next checkpoint on I/O failure.
    try {
      this.flush?.();
    } catch {
      this.job.cleanup = [...new Set([...(this.job.cleanup ?? []), 'EXIT_CHECKPOINT_FAILED'])];
    }
  }
  private proof(op: Operation, cwd: string) {
    const ws = this.current();
    if (cwd === ws.path) return evidence(op, ws);
    if (
      cwd !== op.cwd ||
      !Object.values(this.job.operations).some(
        (x) =>
          x.kind === 'git' &&
          x.status === 'confirmed' &&
          x.intent.step === 'create' &&
          (x.intent.tree as Values)?.path === cwd,
      )
    )
      return;
    return evidence(op, { ...ws, path: cwd, roots: [] });
  }
  log(slot: Slot, type: string, detail: unknown) {
    this.job.trace.push({
      id: randomUUID(),
      nodeInvocationId: slot.id,
      time: new Date().toISOString(),
      type,
      detail: this.redact.clean(detail),
    });
  }
  prompt(slot: Slot, id: string, prompt: Prompt) {
    const map = this.job.interactions;
    if (!Object.hasOwn(map, id)) map[id] = interaction(slot.id, this.redact.clean(prompt), id);
    const item = map[id];
    if (
      item.source !== slot.id ||
      item.kind !== prompt.kind ||
      ['Invalidated', 'Cancelled'].includes(item.status)
    )
      throw Error('STALE_INTERACTION');
    return item;
  }
  result(slot: Slot, id: string, prompt: Prompt) {
    const item = this.prompt(slot, id, prompt);
    if (item.status === 'Pending') return;
    if (item.status === 'Consumed') return labels(item);
    return consume(item);
  }
  waiting(ctx: Execution, items: Wait[], role?: string): Outcome {
    const ids: string[] = [];
    for (const wait of items) {
      if (wait.kind === 'childInvocation') {
        ids.push(wait.id);
        continue;
      }
      if (wait.kind === 'interaction') {
        const prompt = wait.prompt.kind === 'shell_approval' ? {
          ...wait.prompt,
          details: {
            ...(wait.prompt.details as Values),
            node: ctx.node.id,
            role,
          },
        } : wait.prompt;
        this.prompt(ctx.slot, wait.id, prompt);
        ids.push(wait.id);
      } else {
        const op = this.job.operations[wait.id];
        if (!op) throw Error('MISSING_INTENT');
        const id = op.id + '-' + op.version;
        this.prompt(ctx.slot, id, {
          ...choose('reconciliation', '外部操作结果未知', ['提交核对依据', '终止'], op),
          questions: [
            ...choose('reconciliation', '如何处理？', ['提交核对依据', '终止']).questions,
            { question: '核对依据', type: 'text', required: false },
          ],
        });
        ids.push(id);
      }
    }
    return { status: 'waiting', waits: ids, reason: items[0]?.kind };
  }
  private settle(ctx: Execution, wait: Wait, entry: Entry, cwd: string): Settlement | undefined {
    if (wait.kind === 'childInvocation') return;
    if (wait.kind === 'reconciliation') {
      const op = this.job.operations[wait.id];
      const question = this.job.interactions[op.id + '-' + op.version];
      if (question?.status === 'Answered') {
        const answer = consume(question);
        if (answer[0][0] === '终止') throw Error('UNRESOLVED_EFFECT');
        if (answer[1]?.[0]?.trim()) (op.remarks ??= []).push(this.redact.text(answer[1][0].trim()));
        op.version++;
      }
      const result = this.proof(op, cwd);
      if (result) {
        op.status =
          result.status === 'success' ? 'confirmed' : result.code === 'NOT_APPLIED' ? 'absent' : 'partial';
        op.evidence = result;
        op.version++;
        entry.result = result;
        ctx.save('operation.reconciled');
        this.config.locks.clear(paths(op.intent));
      }
      return result;
    }
    const item = this.prompt(ctx.slot, wait.id, wait.prompt);
    if (item.status === 'Pending') return;
    const answers = item.status === 'Consumed' ? labels(item) : consume(item);
    if (wait.next === 'authorize') return { approved: answers[0][0] === '允许' };
    return ok(
      item.answer,
      item.questions.map((q, i) => q.question + ' ' + (answers[i].join('、') || '已跳过')).join('\n'),
    );
  }
  private host(ctx: Execution, cwd: string, invocationId: string, settle?: AgentOptions['settle']): Host {
    const filter = this.redact;
    return {
      cwd,
      signal: ctx.signal,
      paused: ctx.paused,
      policy: (call) => this.policy(call.name),
      emit: (payload) =>
        this.config.events.publish({
          runId: this.job.run.id,
          type: 'stream.delta',
          payload: filter.clean({ invocationId, payload }),
        }),
      settle: (wait, entry) => settle?.(wait) ?? this.settle(ctx, wait, entry, cwd),
      save: (entry) => {
        if (entry?.intent !== undefined) {
          const intent = entry.intent as Values;
          const op = (this.job.operations[entry.key] ??= {
            id: entry.key,
            source: ctx.slot.id,
            cwd,
            kind: String(intent.kind),
            intent,
            status: 'unknown',
            version: 1,
          });
          if (
            entry.result &&
            entry.result.status !== 'waiting' &&
            entry.result.status !== 'cancelled' &&
            op.status === 'unknown'
          ) {
            op.status =
              entry.result.status === 'success'
                ? 'confirmed'
                : entry.result.code === 'SPAWN_FAILED'
                  ? 'absent'
                  : 'partial';
            if (
              op.kind === 'shell' &&
              op.intent.background &&
              entry.result.status === 'success' &&
              !op.exit?.confirmed
            )
              op.status = 'unknown';
            op.evidence = entry.result;
            op.version++;
          }
        }
        ctx.save(entry?.intent !== undefined && !entry.result ? 'operation.intent' : 'tool.checkpoint');
      },
    };
  }
  async independent(ctx: Execution): Promise<Outcome> {
    const state = ctx.slot.state as { batch?: Batch };
    const name = String(ctx.node.config.name);
    const cwd = this.ws.path;
    const registry = this.tools(ctx, cwd).bind([name]);
    const args = { ...(ctx.node.config.arguments as Values), ...ctx.input };
    const b = (state.batch ??= batch(registry, [{ id: ctx.slot.id, name, arguments: args }], null));
    const host = this.host(ctx, cwd, ctx.slot.id);
    let status = await dispatch(b, registry, host);
    const first = b.entries[0];
    if (first.result?.status === 'waiting' && first.result.wait.kind === 'reconciliation')
      status = await dispatch(b, registry, host);
    if (status === 'waiting' && first.result?.status === 'waiting')
      return this.waiting(ctx, [first.result.wait]);
    if (status === 'paused') return { status };
    if (first.result?.status !== 'success')
      return {
        status: 'failed',
        reason: first.result?.status === 'error' ? first.result.code : 'CANCELLED',
      };
    return { status: 'completed', output: { result: first.result.data, text: first.modelContent ?? '' } };
  }
  document(ctx: Execution, doc: import('@weave/workflow-modules/shared').Document) {
    if (ctx.signal.aborted) throw Error('CANCELLED');
    ctx.slot.state.document = doc;
    ctx.save('document.published');
    delete ctx.slot.state.document;
  }
  canClean(path: string) {
    return !Object.values(this.job.operations).some(
      (o) =>
        o.status === 'unknown' &&
        (o.cwd === path ||
          (o.kind === 'git' && o.intent.step !== 'remove' && (o.intent.tree as Values)?.path === path)),
    );
  }
  get worktrees() {
    return this.config.worktrees;
  }
  workspace() {
    const w = this.current();
    if (w.write === false || this.ws.write === false) throw Error('WORKSPACE_READ_ONLY');
    return w.path;
  }
  operation(key: string, value?: import('@weave/workflow-modules/shared').Effect) {
    if (value)
      this.job.operations[key] = {
        id: key,
        version: (this.job.operations[key]?.version ?? 0) + 1,
        ...value,
      };
    return this.job.operations[key];
  }
  async invalidate(ids: string[]) {
    for (const q of Object.values(this.job.interactions)) if (ids.includes(q.source)) invalidate(q);
    for (const a of Object.values(this.job.agents))
      if (ids.includes(a.scope)) await this.releaseRole(a.id, a.scope);
  }
  roles() {
    return [...new Set(this.job.catalog['agent-templates'].map((r) => r.id))];
  }
  checkRole(d: AgentDefinition) {
    const model = modelFor(this.job.catalog, d);
    this.checkModel(model);
    if (model.tools === false) throw Error('TOOLS_NOT_SUPPORTED');
    if (!d.name?.trim() || !d.systemPrompt?.trim()) throw Error('INVALID_ROLE');
    for (const name of d.tools ?? [])
      if (!builtins.includes(name) || this.policy(name) === 'deny') throw Error('TOOL_REVOKED ' + name);
  }
  role(template: string) {
    const d = definition(this.job.catalog, { template });
    const model = modelFor(this.job.catalog, d);
    this.checkModel(model);
    if (model.tools === false) throw Error('TOOLS_NOT_SUPPORTED');
    return d;
  }
  createRole(slot: Slot, d: AgentDefinition) {
    const model = modelFor(this.job.catalog, d);
    this.checkModel(model);
    const agent = createInstance(slot.id, d, model, [process.platform, this.ws.path]);
    this.job.agents[agent.id] = agent;
    return agent.id;
  }
  async releaseRole(id: string, scope: string) {
    const a = this.job.agents[id];
    if (!a || !(await this.release(a, scope))) throw Error('CLEANUP_UNCONFIRMED');
  }
  async agent(
    ctx: Execution,
    o: AgentOptions,
  ): Promise<{ agent: Instance; inv: Invocation; outcome: Outcome }> {
    const state = ctx.slot.state;
    const map = (state.calls ??= {}) as Record<string, { id: string; invocation: string }>;
    let ref = map[o.key];
    const cwd = o.cwd ?? this.ws.path;
    if (!ref) {
      const model = modelFor(this.job.catalog, o.definition);
      this.checkModel(model);
      const env = [process.platform, cwd];
      if (o.definition.tools?.includes('shell')) env.push(interpreter());
      const a = o.reuse ? this.job.agents[o.reuse] : createInstance(ctx.slot.id, o.definition, model, env);
      if (!a || a.scope !== ctx.slot.id) throw Error('FOREIGN_INSTANCE');
      this.job.agents[a.id] = a;
      const inv = invoke(a, o.task);
      ref = map[o.key] = { id: a.id, invocation: inv.id };
      ctx.save('agent.created');
    }
    const agent = this.job.agents[ref.id];
    if (agent.scope !== ctx.slot.id) throw Error('FOREIGN_INSTANCE');
    const inv = agent.invocations.find((i) => i.id === ref.invocation)!;
    if (!ended(inv)) {
      const extra = o.extra?.(agent, inv) ?? [];
      const tools = this.tools(ctx, cwd, agent, extra);
      const host = this.host(ctx, cwd, inv.id, o.settle);
      const policy = host.policy!;
      host.policy = (call) =>
        (inv.commits.result || inv.commits.blocker || inv.commits.review) &&
        ['shell', 'write_file', 'apply_patch'].includes(call.name)
          ? 'deny'
          : policy(call);
      const streams = new Map<string, ReturnType<Runtime['redact']['stream']>>();
      const publish = (requestId: string, type: string, text: string) => {
        const speaker = o.publicSpeaker && type === 'text' &&
          inv.requests.some((s) => s.requestId === requestId && s.kind === 'business')
          ? { ...o.publicSpeaker, role: agent.definition.name, nodeInvocationId: ctx.slot.id }
          : undefined;
        host.emit?.({ requestId, type, text, ...(speaker && { publicSpeaker: speaker }) });
      };
      const progress = (step: Step, type: string, text: string) => {
        const key = step.requestId + '/' + type;
        let stream = streams.get(key);
        if (!stream) {
          stream = this.redact.stream();
          streams.set(key, stream);
        }
        const value = stream.write(text);
        if (value) publish(step.requestId, type, value);
      };
      const advanceOnce = () =>
        advance(agent, inv.id, {
          client: this.client(agent.model),
          tools,
          additionalTools: extra.map((t) => t.definition.name),
          host,
          save: ctx.save,
          blocked: o.blocked,
          beforeRequest: () => {
            this.current();
            for (const name of agent.definition.tools ?? [])
              if (this.policy(name) === 'deny') throw Error('TOOL_REVOKED ' + name);
          },
          progress: (e, s) => {
            if (e.type === 'text' || e.type === 'reasoning-summary') progress(s, e.type, e.text);
          },
          decide: (control) => {
            const response = this.result(ctx.slot, control.id, control.prompt);
            const answer = response?.[0][0];
            const output = response?.[1]?.[0];
            if (answer === '重新请求' && output) return { output: Number(output) };
            return !answer
              ? undefined
              : answer === '增加 10 步'
                ? { add: 10 }
                : answer === '解除本次限制'
                  ? 'unlimited'
                  : answer === '重新请求'
                    ? 'retry'
                    : 'end';
          },
        });
      await advanceOnce();
      if (waits(inv).some((w) => w.kind === 'reconciliation' && this.proof(this.job.operations[w.id], cwd)))
        await advanceOnce();
      for (const [key, s] of streams) {
        const text = s.end();
        if (text) {
          const [requestId, type] = key.split('/');
          publish(requestId, type, text);
        }
      }
    }
    let outcome: Outcome;
    if (inv.status === 'completed')
      outcome = { status: 'completed', output: { text: inv.output!.text, data: inv.output!.data ?? {} } };
    else if (inv.status === 'waiting') outcome = this.waiting(ctx, waits(inv), agent.definition.name);
    else if (inv.status === 'paused') outcome = { status: 'paused' };
    else
      outcome = {
        status: inv.status === 'blocked' ? 'blocked' : 'failed',
        reason: inv.reason ?? inv.status,
      };
    return { agent, inv, outcome };
  }
  async release(a: Instance, scope: string) {
    return dispose(a, scope, this.shells.get(a.id)?.close);
  }
  async stopProcesses() {
    await Promise.all([...this.shells.values()].map((s) => s.close()));
  }
  async close(final: boolean) {
    const failed: string[] = [];
    for (const [key, s] of this.shells) if (!(await s.close())) failed.push(key);
    if (final) {
      for (const a of Object.values(this.job.agents))
        if (!(await this.release(a, a.scope))) failed.push(a.id);
    }
    return failed;
  }
}
