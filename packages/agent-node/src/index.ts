import { randomUUID } from 'node:crypto';
import {
  sourceOf,
  type Model,
  type Client,
  type Request,
  type Reply,
  type Message,
  type Progress,
} from '@weave/llm-api';
import {
  memory,
  task,
  accept,
  prepare,
  inject,
  budget,
  type Policy,
  type Memory,
  type Prepared,
  type Injection,
} from '@weave/context';
import {
  Registry,
  batch,
  choose,
  dispatch,
  ok,
  fail,
  schema,
  define,
  type Batch,
  type Host,
  type Prompt,
  type Wait,
  type Finished,
} from '@weave/tool';
export type AgentDefinition = {
  name: string;
  description?: string;
  tags?: string[];
  systemPrompt: string;
  model?: string;
  tools?: string[];
  optionalTools?: string[];
  maxSteps?: number;
  enableFinishTask?: boolean;
  maxOutput?: number;
  temperature?: number;
  context?: Policy;
  resultBudget?: number;
  parallel?: number;
};
export type AgentSource =
  | { type: 'temporary'; definition: AgentDefinition }
  | { type: 'template'; templateId: string; overrides?: Partial<AgentDefinition> };
export function resolveDefinition(
  source: AgentSource,
  catalog: Record<string, AgentDefinition>,
): AgentDefinition {
  if (source.type === 'temporary') return structuredClone(source.definition);
  if (!Object.hasOwn(catalog, source.templateId)) throw Error('UNKNOWN_AGENT_TEMPLATE');
  return structuredClone({ ...catalog[source.templateId], ...source.overrides });
}
export type Step = {
  requestId: string;
  kind: 'business' | 'summary';
  step?: number;
  retryOf?: string;
  maxOutput?: number;
  startedAt: string;
  endedAt?: string;
  firstEventMs?: number;
  firstTextTokenMs?: number;
  retries: Progress[];
  reply?: Reply;
  batch?: Batch;
  estimate?: Prepared['estimate'];
  compression?: Prepared['compression'];
  segment?: unknown;
  accepted?: boolean;
};
type Control = { id: string; prompt: Prompt };
export type Decision = 'retry' | 'end' | 'unlimited' | { add: number } | { output: number };
export type Invocation = {
  id: string;
  input: string;
  steps: number;
  limit?: number;
  requests: Step[];
  status: 'running' | 'waiting' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'blocked';
  pending?: { requestId: string; request: Prepared };
  control?: Control;
  force?: boolean;
  exceeded?: boolean;
  retryOf?: string;
  retryOutput?: number;
  output?: { text: string; data?: unknown };
  reason?: string;
  completion?: 'natural' | 'explicit';
  commits: Record<string, { key: string; value: unknown }>;
};
export type Instance = {
  id: string;
  scope: string;
  definition: AgentDefinition;
  model: Model;
  memory: Memory;
  invocations: Invocation[];
  state: 'idle' | 'busy' | 'faulted' | 'disposed';
  injections: Injection[];
};
export type Bindings = {
  client: Client;
  tools: Registry;
  additionalTools?: string[];
  host?: Host;
  save?: () => void;
  stream?: boolean;
  decide?: (control: Control) => Decision | undefined;
  progress?: (event: Progress, step: Step) => void;
  beforeRequest?: () => void;
  close?: () => Promise<boolean>;
  blocked?: () => string | undefined;
};
export function binding(def: AgentDefinition, model: Model, tools: Registry) {
  if (
    !def.name?.trim() ||
    !def.systemPrompt?.trim() ||
    [def.tools, def.optionalTools].some(
      (list) =>
        list !== undefined &&
        (!Array.isArray(list) || list.some((k) => typeof k !== 'string' || !k.trim())),
    ) ||
    (def.parallel !== undefined && (!Number.isSafeInteger(def.parallel) || def.parallel < 1)) ||
    (def.resultBudget !== undefined &&
      def.resultBudget !== null &&
      (!Number.isSafeInteger(def.resultBudget) || def.resultBudget < 0)) ||
    (def.temperature !== undefined && !Number.isFinite(def.temperature)) ||
    (def.enableFinishTask !== undefined && typeof def.enableFinishTask !== 'boolean') ||
    (def.maxSteps !== undefined && (!Number.isSafeInteger(def.maxSteps) || def.maxSteps < 1))
  )
    throw Error('INVALID_AGENT');
  budget(model, def.maxOutput ?? model.maxOutput, def.context);
  if (model.tools === false && def.tools?.length) throw Error('TOOLS_NOT_SUPPORTED');
  return tools.bind(def.tools ?? [], model.tools === false ? [] : def.optionalTools);
}
export function createInstance(
  scope: string,
  definition: AgentDefinition,
  model: Model,
  environment: string[] = [],
): Instance {
  return {
    id: randomUUID(),
    scope,
    definition: structuredClone(definition),
    model: structuredClone(model),
    state: 'idle',
    memory: memory(definition.systemPrompt, environment),
    invocations: [],
    injections: [],
  };
}
export function enqueue(a: Instance, event: Injection) {
  if (!a.injections.some((e) => e.id === event.id)) {
    a.injections.push(structuredClone(event));
    inject(a.memory, event);
  }
}
export function invoke(a: Instance, input: string, id: string = randomUUID()): Invocation {
  if (a.state !== 'idle') throw Error('INSTANCE_' + a.state.toUpperCase());
  if (!input.trim() || a.invocations.some((i) => i.id === id)) throw Error('INVALID_INVOCATION');
  const inv: Invocation = {
    id,
    input,
    steps: 0,
    requests: [],
    status: 'running',
    limit: a.definition.maxSteps,
    commits: {},
  };
  task(a.memory, input);
  a.invocations.push(inv);
  a.state = 'busy';
  return inv;
}
export function commit(inv: Invocation, slot: string, key: string, value: unknown): Finished {
  if (Object.hasOwn(inv.commits, slot)) {
    const prior = inv.commits[slot];
    return prior.key === key ? ok(prior.value) : fail('ALREADY_COMMITTED');
  }
  if (inv.status !== 'running' || !/^[a-zA-Z][\w-]*$/.test(slot) || value === undefined)
    return fail('INVALID_COMMIT');
  inv.commits[slot] = { key, value: structuredClone(value) };
  return ok(value);
}
export function waits(inv: Invocation): Wait[] {
  if (inv.control) return [{ kind: 'interaction', next: 'settle', ...inv.control }];
  const current = inv.requests.find((s) => s.requestId === inv.pending?.requestId);
  return (
    current?.batch?.entries.flatMap((e) => (e.result?.status === 'waiting' ? [e.result.wait] : [])) ?? []
  );
}
export function terminal(i: Invocation) {
  return ['failed', 'completed', 'cancelled', 'blocked'].includes(i.status);
}
function end(a: Instance, i: Invocation, status: Invocation['status'], reason?: string) {
  i.status = status;
  i.reason = reason;
  delete i.control;
  const unresolved = i.requests.some((s) =>
    s.batch?.entries.some((e) => e.intent !== undefined && (!e.result || e.result.status === 'waiting')),
  );
  a.state =
    unresolved || (!!i.pending && !!i.requests.at(-1)?.batch && !i.requests.at(-1)?.accepted)
      ? 'faulted'
      : 'idle';
  return i;
}
export function cancel(a: Instance) {
  const inv = a.invocations.at(-1);
  if (!inv || terminal(inv)) return;
  const step = inv.requests.at(-1);
  if (step?.batch && step.reply && inv.pending && !step.accepted) {
    for (const e of step.batch.entries) {
      if (!e.result || e.result.status === 'waiting') {
        if (e.intent !== undefined) continue;
        e.result = fail('CANCELLED');
      }
    }
    if (step.batch.entries.every((e) => e.result && e.result.status !== 'waiting')) append(a, inv, step);
  }
  end(a, inv, 'cancelled', 'CANCELLED');
}
export async function dispose(a: Instance, scope: string, close?: Bindings['close']) {
  if (a.scope !== scope) throw Error('FOREIGN_INSTANCE');
  if (a.state === 'disposed') return true;
  cancel(a);
  const confirmed = await (close?.() ?? true);
  a.state = confirmed ? 'disposed' : 'faulted';
  return confirmed;
}
function append(a: Instance, i: Invocation, step: Step) {
  const messages: Message[] = step.batch
    ? [
        {
          role: 'tool',
          content: step.batch.entries.map((e) => {
            const status = e.result?.status === 'success' ? 'success' : 'error';
            const content =
              e.modelContent ??
              (e.result && 'modelContent' in e.result ? e.result.modelContent : 'CANCELLED');
            return { type: 'tool-result', callId: e.call.id, status, content };
          }),
        },
      ]
    : [];
  accept(a.memory, i.pending!.request, a.model, step.requestId, step.reply!, messages);
  step.accepted = true;
  delete i.pending;
}
function control(i: Invocation, kind: string, title: string, options: string[], details?: unknown) {
  i.control = { id: randomUUID(), prompt: choose(kind, title, options, details) };
  i.status = 'waiting';
  i.reason = kind;
  return i;
}
function interrupted(a: Instance, i: Invocation, code: string, step?: Step) {
  const current = i.retryOutput ?? a.definition.maxOutput ?? a.model.maxOutput;
  const budgetLimit = Math.min(a.model.maxOutput, a.definition.maxOutput ?? Infinity);
  control(i, 'model_interrupted', '需要处理模型请求', ['重新请求', '结束调用'], {
    code,
    requestId: step?.requestId,
    fragment: step?.reply?.text,
    stopReason: step?.reply?.stopReason,
    role: a.definition.name,
    model: a.model.id,
    output: current,
    maxOutput: budgetLimit,
    usage: step?.reply?.usage,
  });
  i.control!.prompt.questions.push({
    type: 'text',
    question: '重试的单次输出额度（Token，可选）',
    required: false,
  });
  return i;
}
function registry(a: Instance, i: Invocation, b: Bindings) {
  if (sourceOf(b.client.model) !== sourceOf(a.model)) throw Error('MODEL_CHANGED');
  const tools = binding(
    { ...a.definition, tools: [...(a.definition.tools ?? []), ...(b.additionalTools ?? [])] },
    a.model,
    b.tools,
  );
  if (a.definition.enableFinishTask !== false && a.model.tools !== false)
    tools.add(
      define(
        'finish_task',
        '确认工具实际结果后，作为本响应唯一的工具调用结束当前任务。可同时发送正文。',
        schema({}),
        () => {
          const items = i.requests.at(-1)?.batch?.entries;
          return items?.length === 1 ? ok({ finished: true }) : fail('FINISH_MUST_BE_ONLY_CALL');
        },
      ),
    );
  return tools;
}
const active = new WeakSet<Instance>();
export async function advance(a: Instance, invocationId: string, b: Bindings): Promise<Invocation> {
  const i = a.invocations.find((inv) => inv.id === invocationId);
  if (!i) throw Error('UNKNOWN_INVOCATION');
  if (terminal(i)) return i;
  if (active.has(a) || a.state !== 'busy' || a.invocations.at(-1) !== i) throw Error('INSTANCE_BUSY');
  active.add(a);
  try {
    return await run(a, i, b);
  } finally {
    active.delete(a);
    b.save?.();
  }
}
async function run(a: Instance, i: Invocation, b: Bindings): Promise<Invocation> {
  const tools = registry(a, i, b);
  const signal = b.host?.signal;
  const stop = () => {
    cancel(a);
    return i;
  };
  const request = async (kind: Step['kind'], r: Request, prepared?: Prepared, segment?: unknown) => {
    b.beforeRequest?.();
    const step: Step = {
      kind,
      requestId: randomUUID(),
      startedAt: new Date().toISOString(),
      retries: [],
      maxOutput: r.maxOutput,
      segment,
    };
    if (prepared) {
      step.step = ++i.steps;
      step.estimate = prepared.estimate;
      step.compression = prepared.compression;
      step.retryOf = i.retryOf;
      delete i.retryOf;
      i.pending = { requestId: step.requestId, request: prepared };
    }
    i.requests.push(step);
    b.save?.();
    const start = performance.now();
    try {
      const reply = await b.client[kind === 'summary' || b.stream === false ? 'complete' : 'stream']({
        ...r,
        signal,
        onEvent: (e) => {
          if (e.type === 'retry') step.retries.push(e);
          else if (e.type !== 'usage') {
            step.firstEventMs ??= performance.now() - start;
            if (e.type === 'text') step.firstTextTokenMs ??= performance.now() - start;
          }
          b.progress?.(e, step);
        },
      });
      step.reply = reply;
      return reply;
    } finally {
      step.endedAt = new Date().toISOString();
    }
  };
  for (;;) {
    if (signal?.aborted || i.status === 'cancelled') return stop();
    if (b.host?.paused?.()) {
      i.status = 'paused';
      return i;
    }
    if (i.control) {
      const decision = b.decide?.(i.control);
      if (!decision) return i;
      if (decision === 'end')
        return end(a, i, 'failed', (i.control.prompt.details as { code?: string })?.code ?? i.reason);
      if (i.control.prompt.kind === 'step_limit') {
        if (decision === 'unlimited') delete i.limit;
        else if (typeof decision === 'object' && 'add' in decision && Number.isSafeInteger(decision.add) && decision.add > 0)
          i.limit = i.steps + decision.add;
        else throw Error('INVALID_DECISION');
      } else if (decision === 'retry' || (typeof decision === 'object' && 'output' in decision)) {
        if (typeof decision === 'object') {
          if (decision.output > (a.definition.maxOutput ?? a.model.maxOutput))
            throw Error('INVALID_OUTPUT_LIMIT');
          budget(a.model, decision.output, a.definition.context);
          i.retryOutput = decision.output;
        }
        const prior = i.pending?.requestId ?? i.requests.at(-1)?.requestId;
        if (prior) i.retryOf = prior;
        i.exceeded = false;
        i.force = false;
        delete i.pending;
      } else throw Error('INVALID_DECISION');
      delete i.control;
    }
    i.status = 'running';
    delete i.reason;
    if (!i.pending) {
      const output = i.retryOutput ?? a.definition.maxOutput ?? a.model.maxOutput;
      if (i.limit !== undefined && i.steps >= i.limit)
        return control(
          i,
          'step_limit',
          '本次调用已到步骤上限',
          ['增加 10 步', '解除本次限制', '结束调用'],
          { steps: i.steps },
        );
      let prepared: Prepared;
      try {
        prepared = await prepare(a.memory, b.client, {
          tools: tools.definitions(),
          output,
          policy: a.definition.context,
          signal,
          force: i.force,
          summary: (r, trace) => request('summary', r, undefined, trace),
        });
      } catch (e) {
        if (signal?.aborted) return stop();
        if (!(e instanceof Error) || !/^CONTEXT_CAPACITY|^NO_INPUT_BUDGET|^CANCELLED/.test(e.message))
          throw e;
        return interrupted(a, i, e.message, i.requests.at(-1));
      }
      if (signal?.aborted) return stop();
      i.force = false;
      if (b.host?.paused?.()) {
        i.status = 'paused';
        return i;
      }
      const reply = await request(
        'business',
        {
          messages: prepared.messages,
          tools: tools.definitions(),
          maxOutput: output,
          temperature: a.definition.temperature,
        },
        prepared,
      );
      if (signal?.aborted || reply.status === 'cancelled') return stop();
      if (reply.status === 'failed' && reply.code === 'CONTEXT_LENGTH_EXCEEDED') {
        if (i.exceeded) return interrupted(a, i, 'CONTEXT_CAPACITY', i.requests.at(-1));
        i.force = true;
        i.exceeded = true;
        i.retryOf = i.requests.at(-1)!.requestId;
        delete i.pending;
        b.save?.();
        continue;
      }
      if (reply.status === 'failed') return interrupted(a, i, reply.code, i.requests.at(-1));
      if (reply.status === 'completed') {
        i.exceeded = false;
        const calls = reply.blocks.filter((c) => c.type === 'tool-call');
        if (calls.length)
          i.requests.at(-1)!.batch = batch(tools, calls, a.definition.resultBudget, a.definition.parallel);
        b.save?.();
      }
    }
    const step = i.requests.at(-1)!;
    const reply = step.reply;
    if (!reply || reply.status === 'incomplete')
      return interrupted(a, i, reply?.code ?? 'CHECKPOINT_INTERRUPTED', step);
    if (reply.status !== 'completed') return end(a, i, 'failed', reply.code);
    if (step.batch) {
      const status = await dispatch(step.batch, tools, {
        ...b.host,
        save: (e) => {
          if (b.host?.save) b.host.save(e);
          else b.save?.();
        },
      });
      if (signal?.aborted || status === 'cancelled') return stop();
      if (status !== 'completed') {
        i.status = status;
        i.reason = waits(i)[0]?.kind;
        return i;
      }
    }
    append(a, i, step);
    const blocked = b.blocked?.();
    if (blocked) return end(a, i, 'blocked', blocked);
    const only = step.batch?.entries[0];
    if (
      !step.batch ||
      (step.batch.entries.length === 1 &&
        only?.call.name === 'finish_task' &&
        only.result?.status === 'success')
    ) {
      i.completion = step.batch ? 'explicit' : 'natural';
      i.output = {
        text: reply.text,
        data: Object.fromEntries(Object.entries(i.commits).map(([k, v]) => [k, v.value])),
      };
      return end(a, i, 'completed');
    }
    b.save?.();
  }
}
