import type { Graph, Workflow } from '@weave/core/public';
import type {
  ContextCompression,
  ContextEntry,
  ContextEntrySource,
  ContextInjection,
  ContextReadRule,
  ContextResource,
  ContextRules,
  ContextScope,
  ContextWriteTrigger,
  ProjectContext,
  ContextSaveValue,
} from '../api/projects';

export const CONTEXT_SCOPE_OPTIONS: {
  value: ContextScope;
  label: string;
  description: string;
}[] = [
  {
    value: 'project',
    label: '工程',
    description: '同一工程的所有运行共享，重开工程后仍保留。',
  },
  { value: 'workflow', label: '工作流', description: '当前工作流范围内共享。' },
  { value: 'run', label: '本次运行', description: '仅本次运行可见；新运行会重置。' },
  { value: 'subgraph', label: '当前子图', description: '仅当前子图展开范围内共享。' },
];

export const CONTEXT_READ_RULE_OPTIONS: {
  value: ContextReadRule;
  label: string;
  description: string;
}[] = [
  { value: 'first', label: '首次请求', description: '首个模型请求注入池中已有条目。' },
  { value: 'each', label: '每次请求', description: '每次模型请求注入新条目。' },
  { value: 'manual', label: '仅主动读取', description: '不自动注入，只通过上下文工具读取。' },
];

export const CONTEXT_WRITE_TRIGGER_OPTIONS: { value: ContextWriteTrigger; label: string }[] = [
  { value: 'user_input', label: '用户输入' },
  { value: 'final_reply', label: '最终回复' },
  { value: 'intermediate_reply', label: '中间回复' },
  { value: 'tool_call', label: '工具调用' },
  { value: 'tool_result', label: '工具结果' },
];

export const CONTEXT_ENTRY_SOURCE_LABELS: Record<ContextEntrySource, string> = {
  initial: '初始内容',
  manual: '手动',
  user_input: '用户输入',
  final_reply: '最终回复',
  intermediate_reply: '中间回复',
  tool_call: '工具调用',
  tool_result: '工具结果',
  summary: '压缩摘要',
};

const scopeValues = new Set<string>(CONTEXT_SCOPE_OPTIONS.map((item) => item.value));
const readRuleValues = new Set<string>(CONTEXT_READ_RULE_OPTIONS.map((item) => item.value));
const writeTriggerValues = new Set<string>(CONTEXT_WRITE_TRIGGER_OPTIONS.map((item) => item.value));

export const DEFAULT_CONTEXT_CAPACITY = 4000;
export const DEFAULT_CONTEXT_SCOPE: ContextScope = 'run';
export const DEFAULT_CONTEXT_RULES: ContextRules = {
  read: 'each',
  write: ['user_input', 'final_reply'],
};

export function contextScopeLabel(scope: unknown): string {
  return CONTEXT_SCOPE_OPTIONS.find((item) => item.value === scope)?.label ?? String(scope ?? '未知');
}

export function contextReadRuleLabel(rule: unknown): string {
  return CONTEXT_READ_RULE_OPTIONS.find((item) => item.value === rule)?.label ?? String(rule ?? '未知');
}

export function contextWriteTriggerLabel(trigger: unknown): string {
  return (
    CONTEXT_WRITE_TRIGGER_OPTIONS.find((item) => item.value === trigger)?.label ?? String(trigger ?? '未知')
  );
}

export function contextEntrySourceLabel(source: unknown): string {
  return CONTEXT_ENTRY_SOURCE_LABELS[source as ContextEntrySource] ?? String(source ?? '未知来源');
}

const CONTEXT_WARNING_LABELS: Record<string, string> = {
  OVER_CAPACITY: '当前内容已超出容量，请在压缩区压缩或调整容量。',
  COMPRESSION_FAILED: '上次压缩失败，原文已保留；可检查压缩模型凭据或提示词后重试。',
};

const CONTEXT_ISSUE_LABELS: Record<string, string> = {
  MISSING_CREDENTIAL: '缺少凭据：请在模型库中为供应商设置凭据。',
  AUTH_FAILED: '认证失败：请检查供应商凭据。',
  MODEL_NOT_FOUND: '找不到压缩使用的模型，请检查压缩模型配置。',
  PROVIDER_NOT_FOUND: '模型引用的供应商不存在，请在模型库中修复。',
  PROVIDER_REVOKED: '供应商配置已变化，请重新检查模型与凭据。',
  COMPRESSION_FAILED: '压缩失败，原文已保留。',
  NO_COMPRESSIBLE_ENTRIES: '没有可压缩的条目（固定条目或空池无需压缩）。',
  OVER_CAPACITY: '当前内容已超出容量。',
};

/** Translate backend warning markers such as OVER_CAPACITY for display. */
export function contextWarningText(warning: unknown): string | undefined {
  if (typeof warning !== 'string' || !warning) return undefined;
  return CONTEXT_WARNING_LABELS[warning] ?? warning;
}

/** Translate a compression reason/message for display. */
export function contextIssueText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  if (!text) return '';
  const code = /^([A-Z][A-Z0-9_]{2,})(?=\s|:|$)/.exec(text)?.[1];
  if (!code) return text;
  const friendly = CONTEXT_ISSUE_LABELS[code];
  if (!friendly) return text;
  const detail = text
    .slice(code.length)
    .replace(/^[\s:]+/, '')
    .trim();
  return detail ? `${friendly}（${detail}）` : friendly;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asScope(value: unknown): ContextScope {
  return typeof value === 'string' && scopeValues.has(value)
    ? (value as ContextScope)
    : DEFAULT_CONTEXT_SCOPE;
}

function asReadRule(value: unknown): ContextReadRule {
  return typeof value === 'string' && readRuleValues.has(value)
    ? (value as ContextReadRule)
    : DEFAULT_CONTEXT_RULES.read;
}

export function normalizeWriteTriggers(value: unknown): ContextWriteTrigger[] {
  if (!Array.isArray(value)) return [...DEFAULT_CONTEXT_RULES.write];
  const valid = value.filter(
    (item): item is string => typeof item === 'string' && writeTriggerValues.has(item),
  );
  const selected = new Set<string>(valid.length ? valid : value.length ? DEFAULT_CONTEXT_RULES.write : []);
  return CONTEXT_WRITE_TRIGGER_OPTIONS.map((item) => item.value).filter((item) => selected.has(item));
}

function asCapacity(value: unknown): number {
  const capacity = Number(value);
  return Number.isSafeInteger(capacity) && capacity > 0 ? capacity : DEFAULT_CONTEXT_CAPACITY;
}

function asCompression(value: unknown): ContextCompression | undefined {
  if (!isRecord(value)) return undefined;
  const compression: ContextCompression = {};
  if (typeof value.model === 'string' && value.model.trim()) compression.model = value.model.trim();
  if (typeof value.prompt === 'string' && value.prompt.trim()) compression.prompt = value.prompt;
  return compression.model || compression.prompt ? compression : undefined;
}

export function defaultContextPool(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    name: '新上下文池',
    scope: DEFAULT_CONTEXT_SCOPE,
    capacity: DEFAULT_CONTEXT_CAPACITY,
    initial: '',
    rules: { read: DEFAULT_CONTEXT_RULES.read, write: [...DEFAULT_CONTEXT_RULES.write] },
    entries: [],
    ...overrides,
  };
}

export function newContextPoolConfig(): Record<string, unknown> {
  return {
    poolId: 'context-' + crypto.randomUUID(),
    name: '新上下文池',
    scope: DEFAULT_CONTEXT_SCOPE,
    capacity: DEFAULT_CONTEXT_CAPACITY,
    initial: '',
    rules: { read: DEFAULT_CONTEXT_RULES.read, write: [...DEFAULT_CONTEXT_RULES.write] },
  };
}

/** Fill a missing/invalid context node config with the documented pool defaults. */
export function contextPoolFromNodeConfig(
  config: Record<string, unknown>,
  fallbackWorkflowId?: string,
): ProjectContext {
  const pool: ProjectContext = defaultContextPool();
  if (typeof config.name === 'string' && config.name.trim()) pool.name = config.name.trim();
  if (typeof config.description === 'string' && config.description.trim())
    pool.description = config.description;
  pool.scope = asScope(config.scope);
  pool.capacity = asCapacity(config.capacity);
  pool.initial = typeof config.initial === 'string' ? config.initial : '';
  pool.rules = {
    read: asReadRule(isRecord(config.rules) ? config.rules.read : undefined),
    write: normalizeWriteTriggers(isRecord(config.rules) ? config.rules.write : undefined),
  };
  const workflowId =
    typeof config.workflowId === 'string' && config.workflowId.trim()
      ? config.workflowId.trim()
      : fallbackWorkflowId?.trim();
  if (workflowId) pool.workflowId = workflowId;
  const compression = asCompression(config.compression);
  if (compression) pool.compression = compression;
  return pool;
}

export type ContextSettingsForm = {
  name: string;
  description: string;
  scope: ContextScope;
  workflowId: string;
  capacity: string;
  initial: string;
  read: ContextReadRule;
  write: ContextWriteTrigger[];
  compressionModel: string;
  compressionPrompt: string;
};

export function blankContextSettingsForm(fallbackWorkflowId = ''): ContextSettingsForm {
  return {
    name: '',
    description: '',
    scope: DEFAULT_CONTEXT_SCOPE,
    workflowId: fallbackWorkflowId,
    capacity: String(DEFAULT_CONTEXT_CAPACITY),
    initial: '',
    read: DEFAULT_CONTEXT_RULES.read,
    write: [...DEFAULT_CONTEXT_RULES.write],
    compressionModel: '',
    compressionPrompt: '',
  };
}

export function contextSettingsFromPool(
  value: ProjectContext,
  fallbackWorkflowId?: string,
): ContextSettingsForm {
  return {
    name: value.name ?? '',
    description: value.description ?? '',
    scope: asScope(value.scope),
    workflowId: fallbackWorkflowId?.trim() || value.workflowId || '',
    capacity: String(asCapacity(value.capacity)),
    initial: value.initial ?? '',
    read: asReadRule(value.rules?.read),
    write: normalizeWriteTriggers(value.rules?.write),
    compressionModel: value.compression?.model ?? '',
    compressionPrompt: value.compression?.prompt ?? '',
  };
}

export function contextSettingsFromNodeConfig(
  config: Record<string, unknown>,
  fallbackWorkflowId?: string,
): ContextSettingsForm {
  return contextSettingsFromPool(contextPoolFromNodeConfig(config, fallbackWorkflowId), fallbackWorkflowId);
}

export function contextSettingsToValue(form: ContextSettingsForm): ContextSaveValue {
  const capacity = Number(form.capacity);
  const value: ContextSaveValue = {
    name: form.name.trim(),
    description: form.description,
    scope: form.scope,
    capacity: Number.isSafeInteger(capacity) && capacity > 0 ? capacity : DEFAULT_CONTEXT_CAPACITY,
    initial: form.initial,
    rules: { read: form.read, write: normalizeWriteTriggers(form.write) },
  };
  if (form.scope === 'workflow' && form.workflowId.trim()) value.workflowId = form.workflowId.trim();
  const compression = asCompression({
    model: form.compressionModel,
    prompt: form.compressionPrompt,
  });
  // Send an explicit empty object so clearing compression on an existing pool
  // does not fall back to the previous settings on the server.
  value.compression = compression ?? {};
  return value;
}

export function contextSettingsErrors(form: ContextSettingsForm): string[] {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('请输入上下文池名称。');
  const capacity = Number(form.capacity);
  if (form.capacity.trim() === '' || !Number.isSafeInteger(capacity) || capacity < 1)
    errors.push('容量需要是大于 0 的整数（字符数）。');
  if (!scopeValues.has(form.scope)) errors.push('作用范围无效。');
  if (!readRuleValues.has(form.read)) errors.push('自动读取规则无效。');
  if (form.write.some((item) => !writeTriggerValues.has(item))) errors.push('自动写入规则包含未知触发项。');
  if (form.scope === 'workflow' && !form.workflowId.trim()) errors.push('工作流范围需要绑定当前工作流。');
  return errors;
}

export function contextSettingsEqual(a: ContextSettingsForm, b: ContextSettingsForm): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function contextCompressionBody(form: ContextSettingsForm): { model?: string; prompt?: string } {
  const model = form.compressionModel.trim();
  const prompt = form.compressionPrompt;
  return {
    ...(model ? { model } : {}),
    ...(prompt.trim() ? { prompt } : {}),
  };
}

export type ContextStats = { entries: number; chars: number; pinned: number; over: boolean };

export function contextEntryStats(entries: ContextEntry[] | undefined, capacity: number): ContextStats {
  const list = Array.isArray(entries) ? entries : [];
  let chars = 0;
  let pinned = 0;
  for (const entry of list) {
    if (typeof entry.text === 'string') chars += Array.from(entry.text).length;
    if (entry.pinned === true) pinned++;
  }
  const cap = Number.isFinite(capacity) && capacity > 0 ? capacity : 0;
  return { entries: list.length, chars, pinned, over: cap > 0 ? chars > cap : chars > 0 };
}

export function contextEntriesSorted(entries: ContextEntry[] | undefined): ContextEntry[] {
  return [...(Array.isArray(entries) ? entries : [])].sort(
    (a, b) =>
      String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) ||
      String(a.id).localeCompare(String(b.id)),
  );
}

export type ContextNodeStats = {
  poolId: string;
  name: string;
  scope: ContextScope;
  scopeLabel: string;
  entries: number;
  chars: number;
  capacity: number;
  pinned: number;
  over: boolean;
  warning?: string;
  pending: boolean;
};

const emptyContextResources: ContextResource[] = [];

export function contextNodeStats(
  config: Record<string, unknown>,
  resources: readonly ContextResource[] = emptyContextResources,
): ContextNodeStats {
  const poolId = typeof config.poolId === 'string' ? config.poolId : '';
  const resource = poolId ? resources.find((item) => item.id === poolId) : undefined;
  const fallback = contextPoolFromNodeConfig(config);
  if (resource) {
    const value = resource.value;
    const stats = contextEntryStats(value.entries, value.capacity);
    return {
      poolId,
      name: value.name || fallback.name || '上下文池',
      scope: value.scope,
      scopeLabel: contextScopeLabel(value.scope),
      entries: stats.entries,
      chars: stats.chars,
      capacity: value.capacity,
      pinned: stats.pinned,
      over: stats.over,
      ...(value.warning ? { warning: contextWarningText(value.warning) } : {}),
      pending: false,
    };
  }
  const initialChars = Array.from(fallback.initial ?? '').length;
  return {
    poolId,
    name: fallback.name || '上下文池',
    scope: fallback.scope,
    scopeLabel: contextScopeLabel(fallback.scope),
    entries: 0,
    chars: initialChars,
    capacity: fallback.capacity,
    pinned: 0,
    over: fallback.capacity > 0 ? initialChars > fallback.capacity : initialChars > 0,
    pending: true,
  };
}

export function contextResources(project: { contexts?: unknown }): ContextResource[] {
  return Array.isArray(project.contexts) ? (project.contexts as ContextResource[]) : [];
}

export type ContextPlaceholder = {
  poolId: string;
  nodeId: string;
  config: Record<string, unknown>;
};

function collectContextPlaceholders(
  graph: Graph | undefined,
  out: ContextPlaceholder[],
  seen: Set<string>,
) {
  if (!Array.isArray(graph?.nodes)) return;
  for (const node of graph.nodes) {
    if (String(node.type) === 'context') {
      const config = isRecord(node.config) ? node.config : {};
      const poolId = typeof config.poolId === 'string' ? config.poolId.trim() : '';
      if (poolId && !seen.has(poolId)) {
        seen.add(poolId);
        out.push({ poolId, nodeId: node.id, config });
      }
    } else if (String(node.type) === 'subgraph' && isRecord(node.config.graph)) {
      collectContextPlaceholders(node.config.graph as Graph, out, seen);
    }
  }
}

/** Context node pools that have not yet been saved as project resources. */
export function contextPlaceholdersFromWorkflow(workflow: Workflow | undefined): ContextPlaceholder[] {
  const out: ContextPlaceholder[] = [];
  collectContextPlaceholders(workflow?.graph, out, new Set());
  return out;
}

export function workflowHasContextNode(workflow: Workflow | undefined): boolean {
  return contextPlaceholdersFromWorkflow(workflow).length > 0;
}

export type ContextInjectionGroup = {
  key: string;
  invocationId: string;
  agent: string;
  requestId: string;
  step: number;
  at: string;
  estimate?: unknown;
  texts: string[];
};

/** Requests of one run that injected text from a particular pool. */
export function contextInjectionsForPool(
  injections: ContextInjection[] | undefined,
  poolId: string,
): ContextInjectionGroup[] {
  const groups = new Map<string, ContextInjectionGroup>();
  for (const injection of Array.isArray(injections) ? injections : []) {
    const texts = (Array.isArray(injection.entries) ? injection.entries : [])
      .filter((entry) => entry.poolId === poolId && typeof entry.text === 'string')
      .map((entry) => entry.text);
    if (!texts.length) continue;
    const key = `${injection.invocationId}:${injection.requestId}`;
    const group = groups.get(key);
    if (group) group.texts.push(...texts);
    else
      groups.set(key, {
        key,
        invocationId: injection.invocationId,
        agent: injection.agent,
        requestId: injection.requestId,
        step: injection.step,
        at: injection.at,
        ...(injection.estimate !== undefined ? { estimate: injection.estimate } : {}),
        texts: [...texts],
      });
  }
  return [...groups.values()];
}
