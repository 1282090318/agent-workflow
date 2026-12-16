import { terminal, frames, slots, type Frame, type Slot } from '@weave/workflow';
import { usage } from '@weave/log';
import { getWorkspace, type Job } from './runtime';
import type { PublicFrame, PublicSlot, Summary, Snapshot, Trace } from './public';
export function graph(f: Frame): PublicFrame {
  const project = (s: Slot): PublicSlot => ({
    node: s.node,
    id: s.id,
    status: s.status,
    round: s.round,
    reason: s.reason,
    input: s.input,
    output: s.output,
    version: s.version,
    child: s.child ? graph(s.child) : undefined,
    past: s.past?.map(graph),
  });
  return {
    id: f.id,
    status: f.status,
    graph: f.graph,
    slots: slots(f).map(project),
    history: f.history.map(project),
    reason: f.reason,
  };
}
export function summary(j: Job): Summary {
  return {
    id: j.run.id,
    version: j.version,
    lastEventSeq: j.seq,
    status: j.run.status,
    title: j.title,
    workspaceId: j.workspaceId,
    workflowId: j.workflowId,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
    pending: Object.values(j.interactions).filter((i) => i.status === 'Pending').length,
  };
}
export function snapshot(j: Job): Snapshot {
  const status = j.run.status;
  const enabled = new Set(
    [...frames(j.run.root)]
      .filter((f) => f.status === 'running')
      .flatMap((f) =>
        slots(f)
          .filter((s) => s.status === 'waiting' && (!f.draining || f.draining.includes(s.node)))
          .flatMap((s) => s.waits ?? []),
      ),
  );
  return {
    ...summary(j),
    workflow: j.workflow,
    workflowVersion: j.workflowVersion,
    workspace: getWorkspace(j),
    graph: graph(j.run.root),
    interactions: Object.values(j.interactions).filter((i) => i.status !== 'Pending' || enabled.has(i.id)),
    operations: Object.values(j.operations),
    actions: terminal(status)
      ? j.cleanup?.length || Object.values(j.operations).some((o) => o.status === 'unknown')
        ? []
        : ['delete']
      : status === 'paused'
        ? ['resume', 'cancel']
        : status === 'pausing'
          ? ['cancel']
          : status === 'cancelling'
            ? []
            : ['pause', 'cancel'],
    output: j.run.root.output,
    reason: j.run.reason,
    artifacts: [],
  };
}
export function trace(j: Job) {
  const rows: Trace[] = [...j.trace];
  for (const a of Object.values(j.agents)) {
    for (const i of a.invocations) {
      const requests = i.requests.map((s) => ({ usage: s.reply?.usage }));
      rows.push({
        id: i.id,
        nodeInvocationId: a.scope,
        type: 'invocation',
        time: i.requests[0]?.startedAt ?? j.createdAt,
        detail: {
          agent: a.definition.name,
          instance: a.id,
          systemPrompt: a.definition.systemPrompt,
          task: i.input,
          status: i.status,
          output: i.output,
          reason: i.reason,
          steps: i.steps,
          usage: usage(requests),
          completion: i.completion,
          injections: a.injections,
        },
      });
      for (const s of i.requests) {
        const { batch, ...request } = s;
        rows.push({
          id: s.requestId,
          nodeInvocationId: a.scope,
          type: s.kind,
          time: s.startedAt,
          detail: {
            ...request,
            agent: a.definition.name,
            invocationId: i.id,
            tools: batch?.entries.map((e) => ({
              id: e.call.id,
              evidenceRef: e.key,
              name: e.call.name,
              arguments: e.call.arguments,
              status: e.result?.status,
              modelContent: e.modelContent,
            })),
          },
        });
      }
    }
  }
  for (const f of frames(j.run.root))
    for (const s of slots(f))
      if (s.state.batch)
        rows.push({
          id: s.id,
          nodeInvocationId: s.id,
          type: 'tool',
          time: j.updatedAt,
          detail: s.state.batch,
        });
  return rows.sort((a, b) => a.time.localeCompare(b.time));
}
