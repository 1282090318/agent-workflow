import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentDefinition, Graph, Node, Workflow } from '@weave/core/public';
import type { NodeCatalog } from '../src/api/index';
import {
  projects,
  type ContextEntry,
  type ContextInjection,
  type ContextResource,
  type ProjectContext,
} from '../src/api/projects';
import { RESOURCE_PORT_TYPES, isResourcePortType } from '../src/library/agentLogic';
import {
  blankContextSettingsForm,
  contextCompressionBody,
  contextEntriesSorted,
  contextEntrySourceLabel,
  contextEntryStats,
  contextInjectionsForPool,
  contextIssueText,
  contextNodeStats,
  contextPlaceholdersFromWorkflow,
  contextResources,
  contextScopeLabel,
  contextSettingsEqual,
  contextSettingsErrors,
  contextSettingsFromNodeConfig,
  contextSettingsFromPool,
  contextSettingsToValue,
  contextWarningText,
  defaultContextPool,
  newContextPoolConfig,
  normalizeWriteTriggers,
  workflowHasContextNode,
} from '../src/projects/contextLogic';
import { checkEdge, nodeKind, ports } from '../src/workflow/graph';

const emptyCatalog = { nodes: [], operators: [], tools: [] } as unknown as NodeCatalog;
const node = (id: string, type: string, config: Record<string, unknown> = {}): Node =>
  ({ id, type: type as unknown as Node['type'], config }) as Node;
const entry = (id: string, text: string, overrides: Partial<ContextEntry> = {}): ContextEntry => ({
  id,
  version: 1,
  text,
  writer: '手动',
  source: 'manual',
  createdAt: '2026-12-17T10:00:00.000Z',
  ...overrides,
});

test('上下文节点端口与 Agent 上下文接口按访问权映射', () => {
  assert.deepEqual(ports(node('ctx', 'context'), emptyCatalog), {
    inputs: {},
    outputs: { read: 'ContextRead', write: 'ContextWrite', readwrite: 'ContextReadWrite' },
  });
  assert.equal(nodeKind(node('ctx', 'context'), emptyCatalog), '上下文池');

  const definition: AgentDefinition = {
    name: '上下文角色',
    systemPrompt: '读写上下文',
    inputs: [{ name: 'task', type: 'String' }],
    contexts: [
      { name: 'readPool', access: 'read' },
      { name: 'writePool', access: 'write' },
      { name: 'bothPool' },
      { name: 'rwPool', access: 'readwrite' },
      { name: 'plain' },
    ],
  };
  const shape = ports(node('agent', 'agent', { definition }), emptyCatalog);
  assert.deepEqual(shape.inputs, {
    task: 'String',
    readPool: 'ContextRead?',
    writePool: 'ContextWrite?',
    bothPool: 'ContextReadWrite?',
    rwPool: 'ContextReadWrite?',
    plain: 'ContextReadWrite?',
  });
  assert.deepEqual(shape.outputs, { text: 'String', data: 'JSON' });
});

test('资源端口类型过滤包含 ContextRead / ContextWrite / ContextReadWrite', () => {
  for (const type of [
    'Context',
    'ContextRead',
    'ContextWrite',
    'ContextReadWrite',
    'ContextRead?',
    'ContextWrite?',
    'ContextReadWrite?',
    'Model',
    'Tool',
    'Agent',
    'Subgraph',
    'GitWorktree',
  ]) {
    assert.equal(isResourcePortType(type), true, type);
  }
  for (const type of ['String', 'Number', 'Boolean', 'JSON', 'File', 'Directory']) {
    assert.equal(isResourcePortType(type), false, type);
  }
  for (const type of ['ContextRead', 'ContextWrite', 'ContextReadWrite']) {
    assert.ok(RESOURCE_PORT_TYPES.has(type));
  }
});

test('上下文池输出与 Agent 上下文接口按访问权连线，权限不匹配时拒绝', () => {
  const pool = node('pool', 'context');
  const agent = node('agent', 'agent', {
    definition: {
      name: '分析者',
      systemPrompt: '读写上下文',
      contexts: [
        { name: 'shared', access: 'read' },
        { name: 'writing', access: 'write' },
        { name: 'both' },
      ],
    } satisfies AgentDefinition,
  });
  const graph: Graph = { nodes: [pool, agent], edges: [] };
  assert.doesNotThrow(() =>
    checkEdge(graph, { kind: 'data', from: ['pool', 'read'], to: ['agent', 'shared'] }, emptyCatalog),
  );
  assert.doesNotThrow(() =>
    checkEdge(graph, { kind: 'data', from: ['pool', 'write'], to: ['agent', 'writing'] }, emptyCatalog),
  );
  assert.doesNotThrow(() =>
    checkEdge(graph, { kind: 'data', from: ['pool', 'readwrite'], to: ['agent', 'both'] }, emptyCatalog),
  );
  assert.throws(
    () =>
      checkEdge(
        graph,
        { kind: 'data', from: ['pool', 'readwrite'], to: ['agent', 'shared'] },
        emptyCatalog,
      ),
    /输出为 ContextReadWrite/,
  );
  assert.throws(
    () =>
      checkEdge(graph, { kind: 'data', from: ['pool', 'read'], to: ['agent', 'writing'] }, emptyCatalog),
    /输出为 ContextRead/,
  );
});

test('上下文池默认值与节点配置转换', () => {
  const pool = defaultContextPool();
  assert.equal(pool.scope, 'run');
  assert.equal(pool.capacity, 4000);
  assert.deepEqual(pool.rules, { read: 'each', write: ['user_input', 'final_reply'] });
  assert.deepEqual(pool.entries, []);
  assert.equal(pool.initial, '');
  assert.equal(contextScopeLabel('project'), '工程');
  assert.equal(contextScopeLabel('workflow'), '工作流');
  assert.equal(contextScopeLabel('run'), '本次运行');
  assert.equal(contextScopeLabel('subgraph'), '当前子图');
  assert.equal(contextScopeLabel('unknown'), 'unknown');

  const generated = newContextPoolConfig();
  assert.match(String(generated.poolId), /^context-/);
  assert.equal(generated.name, '新上下文池');
  assert.equal(generated.scope, 'run');
  assert.equal(generated.capacity, 4000);
  assert.equal(generated.initial, '');
  assert.deepEqual(generated.rules, { read: 'each', write: ['user_input', 'final_reply'] });

  const fromNode = contextSettingsFromNodeConfig(
    {
      poolId: 'context-a',
      name: '共享规则',
      description: '规则说明',
      scope: 'workflow',
      capacity: 9000,
      initial: '初始',
      rules: { read: 'manual', write: ['tool_result', 'final_reply', 'unknown'] },
      compression: { model: 'model-a', prompt: '压缩提示' },
    },
    'workflow-1',
  );
  assert.equal(fromNode.name, '共享规则');
  assert.equal(fromNode.description, '规则说明');
  assert.equal(fromNode.scope, 'workflow');
  assert.equal(fromNode.workflowId, 'workflow-1');
  assert.equal(fromNode.capacity, '9000');
  assert.equal(fromNode.initial, '初始');
  assert.equal(fromNode.read, 'manual');
  assert.deepEqual(fromNode.write, ['final_reply', 'tool_result']);
  assert.equal(fromNode.compressionModel, 'model-a');
  assert.equal(fromNode.compressionPrompt, '压缩提示');

  // Invalid/missing config values fall back to the documented defaults.
  const fallback = contextSettingsFromNodeConfig({});
  assert.deepEqual(fallback, { ...blankContextSettingsForm(), name: '新上下文池' });
  // The active workflow is the binding for workflow-scoped pools.
  assert.equal(
    contextSettingsFromPool(
      defaultContextPool({ scope: 'workflow', workflowId: 'old-workflow' }),
      'current-workflow',
    ).workflowId,
    'current-workflow',
  );
  const invalid = contextSettingsFromPool(
    defaultContextPool({
      scope: 'bogus' as never,
      capacity: -1,
      rules: { read: 'bogus' as never, write: ['bogus' as never] },
    }),
  );
  assert.equal(invalid.scope, 'run');
  assert.equal(invalid.capacity, '4000');
  assert.equal(invalid.read, 'each');
  assert.deepEqual(invalid.write, ['user_input', 'final_reply']);
});

test('设置表单转换为保存值：省略 entries，按作用域与压缩字段裁剪', () => {
  const form = {
    ...contextSettingsFromPool(
      defaultContextPool({
        name: '规则池',
        description: '说明',
        scope: 'workflow',
        workflowId: 'workflow-1',
        capacity: 9000,
        initial: '初始内容',
        rules: { read: 'first', write: ['final_reply', 'tool_input' as never] },
      }),
      'workflow-1',
    ),
  };
  form.write = ['final_reply', 'user_input'];
  form.compressionModel = 'model-1';
  form.compressionPrompt = '请总结';
  const value = contextSettingsToValue(form);
  assert.deepEqual(value, {
    name: '规则池',
    description: '说明',
    scope: 'workflow',
    workflowId: 'workflow-1',
    capacity: 9000,
    initial: '初始内容',
    rules: { read: 'first', write: ['user_input', 'final_reply'] },
    compression: { model: 'model-1', prompt: '请总结' },
  });
  assert.equal('entries' in value, false);

  const projectScoped = contextSettingsToValue({
    ...form,
    scope: 'project',
    description: '',
    compressionModel: '',
    compressionPrompt: '',
  });
  assert.equal(projectScoped.workflowId, undefined);
  assert.equal(projectScoped.description, '');
  assert.deepEqual(projectScoped.compression, {});
  assert.equal('entries' in projectScoped, false);
  assert.deepEqual(projectScoped.rules, { read: 'first', write: ['user_input', 'final_reply'] });

  assert.deepEqual(contextCompressionBody(form), {
    model: 'model-1',
    prompt: '请总结',
  });
  assert.deepEqual(contextCompressionBody({ ...form, compressionModel: ' ', compressionPrompt: '' }), {});
});

test('设置表单校验与写触发项规范顺序', () => {
  const valid = contextSettingsFromPool(defaultContextPool({ name: '有效池', scope: 'project' }));
  assert.deepEqual(contextSettingsErrors(valid), []);
  assert.deepEqual(contextSettingsErrors({ ...valid, workflowId: 'workflow-1', scope: 'workflow' }), []);
  const errors = contextSettingsErrors({
    ...valid,
    name: ' ',
    capacity: '0',
    scope: 'workflow',
    workflowId: '',
    read: 'bogus' as never,
    write: ['bogus' as never],
  }).join(' ');
  assert.match(errors, /请输入上下文池名称/);
  assert.match(errors, /容量需要是大于 0 的整数/);
  assert.match(errors, /自动读取规则无效/);
  assert.match(errors, /自动写入规则包含未知触发项/);
  assert.match(errors, /工作流范围需要绑定当前工作流/);

  assert.deepEqual(normalizeWriteTriggers(['tool_result', 'user_input', 'tool_result']), [
    'user_input',
    'tool_result',
  ]);
  assert.deepEqual(normalizeWriteTriggers(undefined), ['user_input', 'final_reply']);
  assert.equal(contextSettingsEqual(valid, { ...valid }), true);
  assert.equal(contextSettingsEqual(valid, { ...valid, name: '改变' }), false);
});

test('上下文告警与压缩问题文案映射', () => {
  assert.match(contextWarningText('OVER_CAPACITY') ?? '', /超出容量/);
  assert.match(contextWarningText('COMPRESSION_FAILED') ?? '', /原文已保留/);
  assert.equal(contextWarningText('自定义告警'), '自定义告警');
  assert.equal(contextWarningText(undefined), undefined);
  assert.match(contextIssueText('MISSING_CREDENTIAL default'), /缺少凭据/);
  assert.match(contextIssueText('COMPRESSION_FAILED'), /原文已保留/);
  assert.match(contextIssueText('NO_COMPRESSIBLE_ENTRIES'), /没有可压缩/);
  assert.equal(contextIssueText('custom reason'), 'custom reason');
  assert.equal(contextIssueText(undefined), '');
});

test('条目统计、排序、来源标签与节点统计', () => {
  const entries: ContextEntry[] = [
    entry('e3', '333', { createdAt: '2026-12-17T12:00:00.000Z', pinned: true, source: 'final_reply' }),
    entry('e1', '1', { createdAt: '2026-12-17T10:00:00.000Z', source: 'user_input' }),
    entry('e2', '22', { createdAt: '2026-12-17T11:00:00.000Z', source: 'manual', pinned: true }),
  ];
  assert.deepEqual(contextEntryStats(entries, 10), {
    entries: 3,
    chars: 6,
    pinned: 2,
    over: false,
  });
  assert.deepEqual(contextEntryStats(entries, 5), {
    entries: 3,
    chars: 6,
    pinned: 2,
    over: true,
  });
  assert.deepEqual(
    contextEntriesSorted(entries).map((item) => item.id),
    ['e1', 'e2', 'e3'],
  );
  assert.equal(contextEntrySourceLabel('manual'), '手动');
  assert.equal(contextEntrySourceLabel('summary'), '压缩摘要');
  assert.equal(contextEntrySourceLabel('other'), 'other');

  const pool: ProjectContext = defaultContextPool({
    name: '工程知识',
    scope: 'project',
    capacity: 8,
    entries,
    warning: '容量偏紧',
  });
  const resource: ContextResource = { id: 'pool-1', version: 3, value: pool };
  const stats = contextNodeStats({ poolId: 'pool-1', name: '节点名' }, [resource]);
  assert.equal(stats.poolId, 'pool-1');
  assert.equal(stats.name, '工程知识');
  assert.equal(stats.scope, 'project');
  assert.equal(stats.scopeLabel, '工程');
  assert.equal(stats.entries, 3);
  assert.equal(stats.chars, 6);
  assert.equal(stats.capacity, 8);
  assert.equal(stats.pinned, 2);
  assert.equal(stats.over, false);
  assert.equal(stats.pending, false);
  assert.equal(stats.warning, '容量偏紧');
  assert.equal(contextNodeStats({ poolId: 'pool-1', name: '节点名' }, [resource]).over, false);

  const pending = contextNodeStats(
    {
      poolId: 'pool-2',
      name: '未保存池',
      scope: 'workflow',
      capacity: 8,
      initial: '初始内容',
      rules: { read: 'each', write: [] },
    },
    [],
  );
  assert.equal(pending.pending, true);
  assert.equal(pending.name, '未保存池');
  assert.equal(pending.scope, 'workflow');
  assert.equal(pending.entries, 0);
  assert.equal(pending.chars, 4);
  assert.equal(pending.capacity, 8);
  assert.equal(pending.over, false);
});

test('工作流上下文节点占位递归扫描', () => {
  const workflow: Workflow = {
    name: '带上下文的主流程',
    graph: {
      nodes: [
        node('ctx-1', 'context', { poolId: 'pool-a', name: '池 A' }),
        node('ctx-2', 'context', { poolId: 'pool-a', name: '重复池' }),
        node('sub', 'subgraph', {
          graph: {
            nodes: [
              node('ctx-3', 'context', { poolId: 'pool-b', name: '子图池' }),
              node('start', 'start', { outputs: { task: 'String' } }),
            ],
            edges: [],
          },
        }),
      ],
      edges: [],
    },
  };
  const placeholders = contextPlaceholdersFromWorkflow(workflow);
  assert.deepEqual(
    placeholders.map((item) => [item.poolId, item.nodeId]),
    [
      ['pool-a', 'ctx-1'],
      ['pool-b', 'ctx-3'],
    ],
  );
  assert.equal(workflowHasContextNode(workflow), true);
  assert.equal(workflowHasContextNode({ name: '普通', graph: { nodes: [], edges: [] } }), false);
  assert.deepEqual(contextPlaceholdersFromWorkflow(undefined), []);
});

test('实际注入按池过滤并按请求分组', () => {
  const injections: ContextInjection[] = [
    {
      invocationId: 'inv-1',
      agent: '开发者',
      requestId: 'req-1',
      step: 1,
      at: '2026-12-17T10:00:00.000Z',
      estimate: 120,
      entries: [
        { poolId: 'pool-a', text: '第一条' },
        { poolId: 'pool-b', text: '其他池' },
      ],
    },
    {
      invocationId: 'inv-1',
      agent: '开发者',
      requestId: 'req-2',
      step: 2,
      at: '2026-12-17T10:01:00.000Z',
      entries: [{ poolId: 'pool-a', text: '第二条' }],
    },
    {
      invocationId: 'inv-2',
      agent: '审查者',
      requestId: 'req-3',
      step: 1,
      at: '2026-12-17T10:02:00.000Z',
      entries: [{ poolId: 'pool-b', text: '不相关' }],
    },
    {
      invocationId: 'inv-2',
      agent: '审查者',
      requestId: 'req-4',
      step: 2,
      at: '2026-12-17T10:03:00.000Z',
      entries: [],
    },
  ];
  const groups = contextInjectionsForPool(injections, 'pool-a');
  assert.deepEqual(
    groups.map((group) => [group.requestId, group.agent, group.step, group.texts]),
    [
      ['req-1', '开发者', 1, ['第一条']],
      ['req-2', '开发者', 2, ['第二条']],
    ],
  );
  assert.equal(groups[0].estimate, 120);
  assert.deepEqual(contextInjectionsForPool(injections, 'missing'), []);
  assert.deepEqual(contextInjectionsForPool(undefined, 'pool-a'), []);
});

test('工程上下文资源读取兼容旧结构占位', () => {
  const resource: ContextResource = {
    id: 'pool-1',
    version: 1,
    value: defaultContextPool({ name: '工程池' }),
  };
  assert.deepEqual(contextResources({ contexts: [resource] }), [resource]);
  assert.deepEqual(contextResources({ contexts: undefined }), []);
  assert.deepEqual(contextResources({ contexts: 'bad' }), []);
});

test('上下文 API 使用约定路径、方法与请求体', async () => {
  const storage = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    clear: () => storage.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  const originalStorage = (globalThis as { sessionStorage?: Storage }).sessionStorage;
  const originalFetch = globalThis.fetch;
  let calls: { url: string; init?: RequestInit }[] = [];
  let reply: { status: number; body: unknown } = { status: 200, body: {} };
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (url.endsWith('/session')) return { ok: true, status: 200, json: async () => ({ csrf: 'csrf' }) };
    return {
      ok: reply.status < 400,
      status: reply.status,
      json: async () => structuredClone(reply.body),
    };
  };
  (globalThis as { sessionStorage?: Storage }).sessionStorage = fakeStorage;
  globalThis.fetch = fakeFetch as typeof fetch;
  try {
    const last = () => calls.filter((call) => !call.url.endsWith('/session')).at(-1)!;
    const call = async (invoke: () => Promise<unknown>) => {
      calls = [];
      reply = { status: 200, body: {} };
      await invoke();
      return last();
    };
    const value = contextSettingsToValue(
      contextSettingsFromPool(defaultContextPool({ name: '池', scope: 'project' })),
    );
    let hit = await call(() => projects.contexts('p 1'));
    assert.equal(hit.url, '/api/v1/projects/p%201/contexts');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => projects.context('p1', 'pool 1'));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => projects.saveContext('p1', 'pool 1', { value, expectedVersion: 2 }));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201');
    assert.equal(hit.init?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { value, expectedVersion: 2 });
    hit = await call(() => projects.contextAddEntry('p1', 'pool 1', { text: '手动内容', pinned: true }));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201/entries');
    assert.equal(hit.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { text: '手动内容', pinned: true });
    hit = await call(() =>
      projects.contextUpdateEntry('p1', 'pool 1', 'entry 1', {
        text: '修改',
        pinned: false,
        expectedVersion: 3,
      }),
    );
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201/entries/entry%201');
    assert.equal(hit.init?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), {
      text: '修改',
      pinned: false,
      expectedVersion: 3,
    });
    hit = await call(() => projects.contextDeleteEntry('p1', 'pool 1', 'entry 1', 3));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201/entries/entry%201?expectedVersion=3');
    assert.equal(hit.init?.method, 'DELETE');
    hit = await call(() => projects.clearContext('p1', 'pool 1', { confirm: true, scope: 'project' }));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201/clear');
    assert.equal(hit.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { confirm: true, scope: 'project' });
    hit = await call(() => projects.contextPreview('p1', 'pool 1'));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201/preview');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => projects.contextCompress('p1', 'pool 1', { model: 'model-1', prompt: '总结' }));
    assert.equal(hit.url, '/api/v1/projects/p1/contexts/pool%201/compress');
    assert.equal(hit.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { model: 'model-1', prompt: '总结' });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
    else (globalThis as { sessionStorage?: Storage }).sessionStorage = originalStorage;
  }
});
