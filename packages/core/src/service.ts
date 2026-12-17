import { inspectGit, verifyTree, type Tree } from '@weave/workflow-modules/task-execution';
import { ok, type Finished } from '@weave/tool';
import { Documents } from './documents';
import type { Document, Ref } from '@weave/workflow-modules/shared';
import { Database, Conflict } from '@weave/dao';
import {
  createWorkflow,
  endpoints,
  prepareRun,
  terminal,
  frames,
  slots,
  type Graph,
  type Slot,
  type Values,
} from '@weave/workflow';
import { invalidate, submit, choose, consume, type Answer } from '@weave/tool';
import { WriteCoordinator } from '@weave/tool-file';
import { redactor } from '@weave/log';
import { Library, item } from './catalog';
import { Runtime, Limiter, allSlots, evidence, type Config, type Job } from './runtime';
import { handlers, checkGraphMode, type Extensions } from './handlers';
import { canReconcile, summary, trace, snapshot } from './projection';
import { Events } from './events';
import { Repositories } from './repositories';
import { install, business } from './templates';
import { LocalState } from './local-state';
import { Projects } from './projects';
import type {
  Catalog,
  ProjectRunStart,
  Summary,
  Handoff,
  Workspace,
  ShellPolicy,
  ShellDecision,
} from './public';

export type Options = {
  filename?: string;
  templates?: string;
  stateDir?: string;
  worktrees?: string;
  defaults?: ConstructorParameters<typeof Library>[1];
  client?: Config['client'];
  extensions?: Extensions;
  active?: number;
  nodes?: number;
  models?: number;
  feedbackLimit?: number;
  log?: (event: string, fields: Record<string, string | number>) => void;
};
type Session = { job: Job; rt: Runtime; engine: ReturnType<typeof createWorkflow> };
type Prepared = { graph: Graph; input: Values; resolved: Values };
type Start = {
  handoff?: Handoff;
  workflowId: string;
  workspaceId: string;
  version?: number;
  inputs: Values;
  title?: string;
};
const format = 'weave/1;engine/1;agent/1;tool/1;presenters/lines-v1,search-v1,shell-v1';
export class Service {
  readonly db: Database;
  readonly repositories: Repositories;
  readonly library: Library;
  readonly events: Events;
  readonly documents: Documents;
  readonly ext: Extensions;
  readonly local: LocalState;
  readonly projects: Projects;
  private config: Config;
  private live = new Map<string, Session>();
  private pending = new Set<string>();
  private active = new Map<string, Promise<void>>();
  private stopping = false;
  private broken = new WeakSet<Job>();
  private shutdown = new AbortController();
  constructor(private options: Options = {}) {
    this.db = new Database(options.filename);
    this.local = new LocalState(options.stateDir);
    this.library = new Library(this.db, options.defaults, this.local);
    this.ext = options.extensions ?? (options.templates ? business : {});
    if (options.templates) install(this.db, options.templates);
    this.events = new Events(this.db);
    this.repositories = new Repositories(
      this.library,
      (id) => this.load(id),
      (id) => this.events.publish({ runId: id, type: 'delivery.changed', payload: {} }),
    );
    this.config = {
      library: this.library,
      events: this.events,
      shutdown: this.shutdown.signal,
      limit: new Limiter(options.models),
      client: options.client,
      locks: new WriteCoordinator(),
      worktrees: options.worktrees,
    };
    this.documents = new Documents(this.db, this.library, this.config.locks, (runId) =>
      this.events.publish({ runId, type: 'artifact.changed', payload: {} }),
    );
    this.projects = new Projects({
      library: this.library,
      db: this.db,
      local: this.local,
      templates: options.templates,
      extensions: this.ext,
      log: options.log,
      hasClientFixture: () => !!options.client,
      validate: (projectId, graph, mode) => {
        this.validateProject(projectId, graph, mode);
      },
      workspacePolicyChanged: (id) => this.workspacePolicyChanged(id),
    });
  }
  get hasClientFixture() {
    return !!this.options.client;
  }
  get filter() {
    return redactor(this.library.secrets());
  }
  private persist(job: Job, event: string, slot?: Slot) {
    if (this.broken.has(job)) throw Error('CHECKPOINT_FAILED');
    const { run } = job;
    if (slot?.reason === 'feedback_limit' && slot.status === 'waiting' && !job.interactions[slot.id]) {
      this.live
        .get(run.id)!
        .rt.prompt(slot, slot.id, choose('feedback_limit', '已达到反馈轮次上限', ['增加额度', '终止']));
    }
    if (terminal(run.status))
      for (const item of Object.values(job.interactions)) invalidate(item, run.status === 'cancelled');
    const before = job.version;
    const updatedAt = new Date().toISOString();
    const next = { ...job, version: before + 1, seq: job.seq + 1, updatedAt };
    const ready = terminal(run.status)
      ? []
      : allSlots(job)
          .filter((s) => s.status === 'pending' || s.status === 'running')
          .map((s) => s.id + '/' + s.revision);
    if (['running', 'pausing', 'cancelling'].includes(run.status)) ready.push('root');
    for (const item of Object.values(job.interactions)) if (item.status === 'Answered') ready.push(item.id);
    const links: [string, string][] = [
      ...Object.keys(job.interactions).map((id) => ['interaction', id] as [string, string]),
      ...Object.keys(job.operations).map((id) => ['operation', id] as [string, string]),
    ];
    const savedSummary = this.filter.clean(summary(next));
    const result = this.db.transaction(() => {
      if (event === 'document.published' && slot?.state.document)
        this.documents.register(job, slot.state.document as Document);
      const handoff = job.handoff;
      if (event === 'run.completed' && handoff && !handoff.runId && !handoff.error) {
        const source = job.run.root.output?.[handoff.output] as Ref | undefined;
        try {
          if (!source) throw Error('MISSING_DESIGN');
          this.documents.design(job.workspaceId, source);
          const project = this.projects.isProjectWorkspace(job.workspaceId);
          const explicit = project ? this.projectCatalog(job.workspaceId) : undefined;
          handoff.runId = this.db.savepoint(
            () =>
              this.start(
                {
                  workflowId: handoff.workflowId,
                  workspaceId: job.workspaceId,
                  version: handoff.version,
                  title: job.title + ' · 执行',
                  inputs: { [handoff.input]: { id: source.id, version: source.version } },
                },
                explicit?.catalog,
                explicit?.protectedRoles,
              ).id,
          );
        } catch (e) {
          handoff.error = (e as Error).message;
        }
      }
      return this.db.save({
        id: run.id,
        expectedVersion: before,
        status: run.status,
        summary: savedSummary,
        snapshot: next,
        links,
        ready,
        type: event,
        payload: { nodeInvocationId: slot?.id, version: next.version, status: run.status },
      });
    });
    job.version = result.version;
    job.seq = result.event.seq;
    job.updatedAt = updatedAt;
    this.db.afterCommit(() => {
      this.events.publish(result.event);
      this.options.log?.(event, { run: run.id, seq: job.seq, status: run.status });
      try {
        this.projects.writeRun(next, savedSummary);
      } catch (error) {
        this.options.log?.('project.run.mirror_failed', {
          run: run.id,
          code: String((error as Error)?.message ?? error).slice(0, 120),
        });
      }
    });
  }
  private build(job: Job) {
    const rt = new Runtime(job, this.config);
    const engine = createWorkflow({
      handlers: handlers(job.catalog, this.ext, rt),
      records: this.ext.records,
      concurrency: this.options.nodes,
      feedbackLimit: this.options.feedbackLimit,
      stopping: () => this.stopping,
      afterCommit: (fn) => this.db.afterCommit(fn),
      store: { save: (_, event, s) => this.persist(job, event, s) },
      onCheckpointFailure: () => this.broken.add(job),
      onEnd: async () => {
        job.cleanup = await rt.close(true);
      },
    });
    rt.setSave(() => this.persist(job, 'agent.injection'));
    return { rt, job, engine };
  }
  private session(id: string) {
    const live = this.live.get(id);
    if (live) return live;
    const job = this.load(id);
    if (job.format !== format) throw Error('INCOMPATIBLE_CHECKPOINT');
    const s = this.build(job);
    if (!terminal(job.run.status)) s.engine.restore(job.run);
    this.live.set(id, s);
    return s;
  }
  load(id: string) {
    const row = this.db.load<Job>(id);
    if (!row) throw Error('RUN_NOT_FOUND');
    return row.snapshot;
  }
  recover() {
    const rows = this.db.runs<Summary>();
    for (const { id } of rows) {
      const j = this.load(id);
      for (const op of Object.values(j.operations))
        if (op.status === 'unknown' && op.kind === 'files')
          this.config.locks.hold(op.intent.paths as string[]);
    }
    this.documents.recover();
    for (const row of rows) {
      if (terminal(row.status)) continue;
      try {
        const { job, engine } = this.session(row.id);
        if (
          Object.values(job.operations).some(
            (o) =>
              o.kind === 'shell' &&
              o.intent.background &&
              o.status === 'unknown' &&
              (o.evidence as Values)?.status === 'success',
          )
        ) {
          job.run.status = 'failed';
          job.run.reason = 'BACKGROUND_EXIT_UNKNOWN';
          this.persist(job, 'run.failed');
          this.live.delete(row.id);
          continue;
        }
        for (const q of Object.values(job.interactions))
          if (q.status === 'Answered') engine.wake(job.run, q.id);
        if (job.run.status !== 'paused' && job.run.status !== 'waiting') this.schedule(row.id);
      } catch (e) {
        const job = this.load(row.id);
        job.run.status = 'failed';
        const cause = (e as Error).message;
        job.run.reason = /REVOKED|MISSING_CREDENTIAL|RESOURCE_NOT_FOUND/.test(cause)
          ? cause
          : 'INCOMPATIBLE_CHECKPOINT ' + cause;
        this.persist(job, 'run.failed');
      }
    }
  }
  private projectCatalog(projectId: string) {
    return {
      catalog: this.projects.catalog(projectId),
      protectedRoles: this.projects.roleIds(projectId),
    };
  }
  private permissiveRecords() {
    return Object.fromEntries(Object.keys(this.ext.records ?? {}).map((key) => [key, () => true] as const));
  }
  start(input: Start, explicit?: Catalog, protectedRoles?: Set<string>, prepared?: Prepared) {
    const catalog = explicit ?? this.library.catalog();
    const workspace = item(catalog, 'workspaces', input.workspaceId);
    const workflow = item(catalog, 'workflows', input.workflowId);
    this.library.pinRoles(catalog, workflow.value.graph, protectedRoles);
    if (input.version != null && input.version !== workflow.version)
      throw new Conflict('VERSION_CONFLICT', workflow.version);
    const graph = prepared?.graph ?? workflow.value.graph;
    const now = new Date().toISOString();
    const titleInputs = prepared ? prepared.resolved : input.inputs;
    const title = String(input.title || titleInputs?.task || titleInputs?.brief || workflow.value.name)
      .trim()
      .slice(0, 160);
    const job: Job = {
      format,
      workflowId: workflow.id,
      workflowVersion: workflow.version,
      workflow: prepared ? { ...workflow.value, graph } : workflow.value,
      workspaceId: workspace.id,
      version: 0,
      seq: 0,
      interactions: {},
      agents: {},
      operations: {},
      trace: [],
      startInputs: structuredClone(prepared ? prepared.resolved : (input.inputs ?? {})),
      catalog,
      createdAt: now,
      updatedAt: now,
      title,
      run: undefined!,
    };
    if (input.handoff) {
      const { workflowId, version, input: port, output } = input.handoff;
      const target = item(catalog, 'workflows', workflowId);
      const shape = endpoints(target.value.graph);
      if (
        target.version !== version ||
        endpoints(graph).outputs[output] !== 'DesignSpec' ||
        shape.inputs[port] !== 'DesignSpec' ||
        Object.entries(shape.inputs).some(([k, t]) => k !== port && !t.endsWith('?'))
      )
        throw Error('INVALID_HANDOFF');
      job.handoff = { workflowId, version, input: port, output };
    }
    const s = this.build(job);
    s.rt.current();
    const inputs = structuredClone(prepared ? prepared.input : (input.inputs ?? {}));
    const fields = graph.nodes.find((n) => n.type === 'start')?.config.outputs as Record<string, string>;
    for (const [name, type] of Object.entries(fields ?? {})) {
      if (['RepositoryBase', 'TaskPlan'].includes(type.replace(/\?$/, '')) && inputs[name] != null)
        throw Error('INTERNAL_PORT');
      if (type.replace(/\?$/, '') === 'DesignSpec' && inputs[name] != null)
        inputs[name] = this.documents.design(input.workspaceId, inputs[name] as Ref);
      if (type.replace(/\?$/, '') === 'RequirementSpec' && inputs[name] != null) {
        const doc = this.documents.read(input.workspaceId, inputs[name] as Ref);
        if (doc.kind !== 'requirement') throw Error('INVALID_REQUIREMENT');
        inputs[name] = doc.value;
      }
    }
    job.run = s.engine.create(graph, inputs);
    this.persist(job, 'run.created');
    this.db.afterCommit(() => {
      this.live.set(job.run.id, s);
      this.schedule(job.run.id);
    });
    return { ...summary(job), runId: job.run.id };
  }
  startProject(projectId: string, input: ProjectRunStart) {
    this.projects.ensureWorkspace(projectId);
    const { catalog, protectedRoles } = this.projectCatalog(projectId);
    const workflow = item(catalog, 'workflows', input.workflowId);
    if (input.version != null && input.version !== workflow.version)
      throw new Conflict('VERSION_CONFLICT', workflow.version);
    const manifest = this.projects.manifest(projectId);
    const prepared = prepareRun(
      workflow.value.graph,
      handlers(catalog, this.ext),
      this.permissiveRecords(),
      input.inputs ?? {},
    );
    const handoffRow = manifest.handoffs.find((handoff) => handoff.from === input.workflowId);
    let handoff: Handoff | undefined;
    if (handoffRow) {
      const target = catalog.workflows.find((row) => row.id === handoffRow.to);
      if (!target) throw Error('INVALID_HANDOFF');
      handoff = {
        workflowId: handoffRow.to,
        version: target.version,
        input: handoffRow.input,
        output: handoffRow.output,
      };
    }
    return this.start(
      {
        workflowId: input.workflowId,
        version: input.version,
        workspaceId: projectId,
        inputs: input.inputs ?? {},
        title: input.title,
        ...(handoff ? { handoff } : {}),
      },
      catalog,
      protectedRoles,
      prepared,
    );
  }
  rerun(id: string, expected: number) {
    const job = this.load(id);
    if (job.version !== expected) throw new Conflict('VERSION_CONFLICT', job.version);
    if (
      job.run.status !== 'failed' ||
      !job.startInputs ||
      job.cleanup?.length ||
      Object.values(job.operations).some((op) => op.status === 'unknown')
    )
      throw Error('RERUN_UNAVAILABLE');
    if (this.projects.isProjectWorkspace(job.workspaceId))
      return this.startProject(job.workspaceId, {
        workflowId: job.workflowId,
        inputs: job.startInputs,
        title: job.title,
      });
    return this.start({
      workflowId: job.workflowId,
      workspaceId: job.workspaceId,
      inputs: job.startInputs,
      title: job.title,
      handoff: job.handoff && {
        workflowId: job.handoff.workflowId,
        version: job.handoff.version,
        output: job.handoff.output,
        input: job.handoff.input,
      },
    });
  }
  validate(graph: Graph, catalog?: Catalog, mode: 'run' | 'draft' = 'run') {
    const target = catalog ?? this.library.catalog();
    this.library.pinRoles(target, graph);
    checkGraphMode(target, graph, this.ext, undefined, mode);
    return { valid: true };
  }
  validateProject(projectId: string, graph: Graph, mode: 'run' | 'draft' = 'run') {
    const catalog = this.projects.catalog(projectId);
    this.library.pinRoles(catalog, graph, this.projects.roleIds(projectId));
    checkGraphMode(catalog, graph, this.ext, undefined, mode);
    return { valid: true };
  }
  private schedule(id: string) {
    if (this.stopping) return;
    this.pending.add(id);
    setImmediate(() => this.drain());
  }
  private drain() {
    if (this.stopping) return;
    for (const id of this.pending) {
      if (this.active.size >= (this.options.active ?? 4)) return;
      if (this.active.has(id)) continue;
      this.pending.delete(id);
      const current = this.live.get(id);
      if (!current) continue;
      const { job, engine } = current;
      const task = engine
        .pump(job.run)
        .then(() => {
          if (terminal(job.run.status)) this.live.delete(id);
          else if (job.run.status === 'waiting') {
            for (const q of Object.values(job.interactions))
              if (q.status === 'Answered' && engine.wake(job.run, q.id)) this.schedule(id);
          }
        })
        .catch(async (error) => {
          this.broken.add(job);
          await current.rt.close(false);
          this.options.log?.('scheduler.error', { run: id, code: String((error as Error).message) });
          this.live.delete(id);
        })
        .finally(() => {
          this.active.delete(id);
          this.drain();
        });
      this.active.set(id, task);
    }
  }
  async idle() {
    while (this.pending.size || this.active.size) {
      this.drain();
      await Promise.all(this.active.values());
    }
    await this.documents.idle();
  }
  snapshot(id: string) {
    const job = this.load(id);
    const view = snapshot(job);
    const workspace = this.db.resource<Workspace>('workspaces', job.workspaceId);
    const mode =
      !workspace || workspace.deleted || workspace.value.path !== view.workspace.path
        ? 'deny'
        : (workspace.value.grants.shell ?? 'ask');
    const override = job.shellPolicy ?? 'workspace';
    view.shell = {
      override,
      effective: !terminal(job.run.status) && mode !== 'deny' && override !== 'workspace' ? override : mode,
    };
    view.artifacts = this.db.list<Values>('artifacts').filter((a) => a.value.runId === id);
    return this.filter.clean(view);
  }
  trace(id: string, after = 0, limit = 100, slot?: string, invocation?: string, evidenceRef?: string) {
    const all = trace(this.load(id)).filter(
      (r) =>
        (!slot || r.nodeInvocationId === slot) &&
        (!evidenceRef ||
          ((r.detail as Values)?.tools as Values[] | undefined)?.some(
            (t) => t.evidenceRef === evidenceRef,
          )) &&
        (!invocation || r.id === invocation || (r.detail as Values)?.invocationId === invocation),
    );
    const entries = all.slice(after, after + limit);
    return this.filter.clean({
      entries,
      more: after + entries.length < all.length,
      next: after + entries.length,
    });
  }
  // A command can touch a live slot while an independent branch is awaiting I/O.
  // Restore the same objects on rollback so that those pending callbacks keep valid references.
  private change<T>(id: string, fn: (session: Session) => T) {
    return this.db.transaction(() => {
      const session = this.session(id);
      const { job } = session,
        run = job.run;
      const fields = { version: job.version, seq: job.seq, updatedAt: job.updatedAt };
      const runFields = { status: run.status, revision: run.revision, feedbackLimit: run.feedbackLimit };
      const states = allSlots(job).map((s) => [s, { status: s.status, revision: s.revision }] as const);
      const shellPolicy = job.shellPolicy;
      const interactions = structuredClone(job.interactions);
      const operations = { ...job.operations };
      this.db.afterRollback(() => {
        Object.assign(job, fields, { interactions, operations, shellPolicy });
        Object.assign(run, runFields);
        for (const [s, prev] of states) Object.assign(s, prev);
      });
      return fn(session);
    });
  }
  control(id: string, expected: number, action: 'pause' | 'resume' | 'cancel') {
    return this.change(id, ({ job, engine }) => {
      if (job.version !== expected) throw new Conflict('VERSION_CONFLICT', job.version);
      engine.command(job.run, action);
      this.db.afterCommit(() => this.schedule(id));
      return summary(job);
    });
  }
  workspacePolicyChanged(id: string) {
    this.db.afterCommit(() => {
      for (const { job } of this.live.values()) {
        if (job.workspaceId === id && !terminal(job.run.status))
          this.events.publish({ runId: job.run.id, type: 'workspace.policy', payload: {} });
      }
    });
  }
  setShellPolicy(id: string, expected: number, mode: ShellPolicy) {
    return this.change(id, ({ job, rt }) => {
      if (job.version !== expected) throw new Conflict('VERSION_CONFLICT', job.version);
      if (!['ask', 'allow', 'workspace'].includes(mode)) throw Error('INVALID_SHELL_POLICY');
      if (terminal(job.run.status) || job.run.status === 'cancelling') throw Error('RUN_TERMINAL');
      if (mode === 'allow' && rt.current().grants.shell === 'deny') throw Error('SHELL_FORBIDDEN');
      job.shellPolicy = mode;
      this.persist(job, 'run.updated');
      return { ...summary(job), shell: rt.shellPolicy() };
    });
  }
  answer(id: string, expected: number, answer: Answer, draft = false, decision?: ShellDecision) {
    const runId = this.db.lookup('interaction', id);
    if (!runId) throw Error('INTERACTION_NOT_FOUND');
    return this.change(runId, ({ job, engine, rt }) => {
      const item = job.interactions[id];
      if (
        !item ||
        item.status !== 'Pending' ||
        item.revision !== expected ||
        terminal(job.run.status) ||
        job.run.status === 'cancelling'
      )
        throw new Conflict('INTERACTION_CONFLICT', item?.revision);
      const slot = allSlots(job).find((s) => s.id === item.source);
      const frame = [...frames(job.run.root)].find((f) => slots(f).includes(slot!));
      if (
        !slot ||
        !frame ||
        frame.status !== 'running' ||
        (frame.draining && !frame.draining.includes(slot.node)) ||
        slot.status !== 'waiting' ||
        !slot.waits?.includes(id)
      )
        throw new Conflict('STALE_INTERACTION');
      if (decision !== undefined) {
        if (
          draft ||
          item.kind !== 'shell_approval' ||
          !['approve', 'reject', 'approve_run'].includes(decision)
        )
          throw Error('INVALID_SHELL_DECISION');
        if (decision !== 'reject' && rt.current().grants.shell === 'deny') throw Error('SHELL_FORBIDDEN');
        const question = item.questions[0];
        const option = question.options.find((o) => o.label === (decision === 'reject' ? '拒绝' : '允许'))!;
        answer = { [question.id]: { selected: [option.id] } };
        if (decision === 'approve_run') job.shellPolicy = 'allow';
      } else if (item.kind === 'shell_approval') throw Error('SHELL_DECISION_REQUIRED');
      if (item.kind === 'model_interrupted' && item.questions[1]) {
        const raw = answer?.[item.questions[1].id]?.text?.trim();
        const maximum = Number((item.details as Values)?.maxOutput);
        if (raw && (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > maximum))
          throw Error('INVALID_OUTPUT_LIMIT 1-' + maximum);
      }
      submit(item, expected, answer, draft);
      if (!draft) {
        if (item.kind === 'feedback_limit' && consume(item)[0][0] === '终止')
          engine.command(job.run, 'cancel');
        else engine.wake(job.run, id);
      }
      this.persist(job, draft ? 'interaction.draft' : 'interaction.answered', slot);
      if (!draft) this.db.afterCommit(() => this.schedule(runId));
      return this.filter.clean(item);
    });
  }
  async prepareReconciliation(id: string, opId: string, expected: number, remark?: unknown) {
    const job = this.load(id);
    const op = job.operations[opId];
    if (!op || op.version !== expected || !canReconcile(job, op)) throw new Conflict('INVALID_STATE');
    if (remark !== undefined && (typeof remark !== 'string' || remark.length > 4096))
      throw Error('INVALID_REMARK');
    const note = typeof remark === 'string' ? this.filter.text(remark.trim()) : '';
    const ws = this.library.current('workspaces', job.workspaceId);
    const current = new Runtime(job, this.config).current();
    let proof: Finished | undefined;
    try {
      if (op.kind === 'git') {
        const result = await inspectGit(op.intent, current.path);
        if (result) proof = ok(result);
      } else if (op.kind === 'files' && op.cwd && op.cwd !== current.path) {
        const creation = Object.values(job.operations).find(
          (x) =>
            x.kind === 'git' &&
            x.status === 'confirmed' &&
            x.intent.step === 'create' &&
            (x.intent.tree as Tree)?.path === op.cwd,
        );
        const tree = creation?.intent.tree as Tree | undefined;
        if (tree && tree.repo.root === current.path) {
          await verifyTree(tree);
          proof = evidence(op, { ...current, path: tree.path, roots: [] });
        }
      } else proof = evidence(op, current);
    } catch {
      // Missing or replaced worktrees cannot supply evidence.
    }
    return () =>
      this.change(id, ({ job, rt }) => {
        const next = structuredClone(job.operations[opId]);
        if (!next || next.version !== expected || !canReconcile(job, next))
          throw new Conflict('INVALID_STATE');
        if (this.library.current('workspaces', job.workspaceId).version !== ws.version)
          throw new Conflict('VERSION_CONFLICT');
        rt.current();
        if (!proof && !note) throw Error('INSUFFICIENT_EVIDENCE');
        if (note) (next.remarks ??= []).push(note);
        if (proof) {
          next.status =
            proof.status === 'success' ? 'confirmed' : proof.code === 'NOT_APPLIED' ? 'absent' : 'partial';
          next.evidence = proof;
          if (next.kind === 'files' && Array.isArray(next.intent.paths))
            this.db.afterCommit(() => this.config.locks.clear(next.intent.paths as string[]));
        }
        next.version++;
        job.operations[opId] = next;
        this.persist(job, 'operation.reconciled');
        if (terminal(job.run.status)) this.db.afterCommit(() => this.live.delete(id));
        return { ...next, canReconcile: canReconcile(job, next) };
      });
  }
  remove(id: string, expected: number) {
    const job = this.load(id);
    const view = this.snapshot(id);
    if (!view.actions.includes('delete')) throw new Conflict('RUN_ACTIVE');
    this.db.remove(id, expected);
    this.db.afterCommit(() => {
      this.live.delete(id);
      this.projects.removeRunFile(job.workspaceId, id);
    });
    return { id, deleted: true };
  }
  async close() {
    this.stopping = true;
    this.events.close();
    this.shutdown.abort();
    this.pending.clear();
    await Promise.all([...this.live.values()].map(({ rt }) => rt.stopProcesses()));
    await Promise.all([...this.active.values()]);
    for (const { rt } of this.live.values()) await rt.close(false);
    await this.documents.idle();
    await this.repositories.close();
    this.db.close();
  }
}
