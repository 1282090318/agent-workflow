import assert from 'node:assert/strict';
import test from 'node:test';
import type { Catalog, ModelResource, ProjectInfo, Provider, Resource } from '@weave/core/public';
import { libraryApi, modelApi, providerApi } from '../src/api/library';
import {
  agentScopeLabel,
  filterRuns,
  groupByScope,
  moduleScopeLabel,
  normalizeProviderTest,
  pendingTotal,
  providerTestCategory,
  providerTestFromError,
  providerTestRequestText,
  referenceLabel,
  referenceSummary,
  runStatusGroup,
  versionList,
} from '../src/library/logic';
import {
  describeProjectError,
  formatDateTime,
  mergeProjectCatalog,
  missingDependencyText,
  missingKindLabel,
} from '../src/projects/logic';

test('合并工程目录：工程角色/工作流覆盖同名全局与内置资源', () => {
  const base = {
    providers: [],
    models: [],
    workspaces: [],
    'agent-templates': [
      { id: 'shared', version: 1, value: { name: '全局角色', systemPrompt: '全局', model: 'default' } },
      { id: 'global-only', version: 1, value: { name: '仅全局', systemPrompt: '全局' } },
    ],
    workflows: [
      { id: 'shared-flow', version: 1, value: { name: '全局流程', graph: { nodes: [], edges: [] } } },
      { id: 'global-flow', version: 1, value: { name: '仅全局流程', graph: { nodes: [], edges: [] } } },
    ],
  } as unknown as Catalog;
  const project = {
    id: 'p1',
    name: '工程',
    path: '/tmp/p1',
    createdAt: '',
    updatedAt: '',
    handoffs: [],
    agents: [
      { id: 'shared', version: 3, value: { name: '工程角色', systemPrompt: '工程', model: 'default' } },
      { id: 'project-only', version: 1, value: { name: '仅工程', systemPrompt: '工程' } },
    ],
    modules: [],
    contexts: [],
    workflows: [
      { id: 'shared-flow', version: 2, value: { name: '工程流程', graph: { nodes: [], edges: [] } } },
      { id: 'project-flow', version: 1, value: { name: '仅工程流程', graph: { nodes: [], edges: [] } } },
    ],
    runs: [],
    missing: [],
    workspaceVersion: 1,
  } as ProjectInfo;
  const merged = mergeProjectCatalog(base, project);
  const agents = merged['agent-templates'];
  assert.equal(agents.find((row) => row.id === 'shared')?.value.name, '工程角色');
  assert.equal(agents.find((row) => row.id === 'shared')?.version, 3);
  assert.equal(agents.filter((row) => row.id === 'shared').length, 1);
  assert.ok(agents.some((row) => row.id === 'project-only'));
  assert.ok(agents.some((row) => row.id === 'global-only'));
  const workflows = merged.workflows;
  assert.equal(workflows.find((row) => row.id === 'shared-flow')?.value.name, '工程流程');
  assert.equal(workflows.filter((row) => row.id === 'shared-flow').length, 1);
  assert.ok(workflows.some((row) => row.id === 'project-flow'));
  assert.ok(workflows.some((row) => row.id === 'global-flow'));
});

test('缺失依赖与时间展示有稳定的中文说明', () => {
  assert.equal(missingKindLabel('model'), '模型');
  assert.equal(missingKindLabel('credential'), '凭据');
  assert.equal(missingKindLabel('agent'), '角色');
  assert.equal(missingKindLabel('module'), '模块');
  assert.equal(missingKindLabel('git'), 'Git');
  assert.equal(missingKindLabel('unknown'), 'unknown');
  assert.equal(
    missingDependencyText({ kind: 'model', id: 'analyst', reason: 'MODEL_NOT_FOUND analyst' }),
    '模型不存在（analyst）',
  );
  assert.equal(
    missingDependencyText({
      kind: 'model',
      id: 'model-1',
      reason: 'MODEL_TOOLS_UNSUPPORTED analyst',
    }),
    '模型不支持工具调用（analyst）',
  );
  assert.equal(
    missingDependencyText({ kind: 'credential', id: 'default', reason: 'MISSING_CREDENTIAL default' }),
    '供应商缺少凭据（default）',
  );
  assert.equal(
    missingDependencyText({ kind: 'agent', id: 'reviewer', reason: 'AGENT_NOT_FOUND' }),
    '找不到角色',
  );
  assert.equal(
    missingDependencyText({ kind: 'agent', id: 'reviewer', reason: 'AGENT_VERSION_MISSING v2' }),
    '找不到指定版本的角色（v2）',
  );
  assert.equal(
    missingDependencyText({ kind: 'git', id: 'repo', reason: 'SOMETHING_NEW detail' }),
    '依赖缺失（detail）',
  );
  const now = new Date(2026, 11, 17, 9, 5, 0);
  assert.equal(formatDateTime(now.toISOString()), '2026-12-17 09:05');
  assert.equal(formatDateTime('invalid'), '时间未知');
});

test('库与迁移错误码映射为可操作的中文提示', () => {
  const code = (value: string, extra: Record<string, unknown> = {}) =>
    Object.assign(new Error(value), { code: value, ...extra });
  assert.match(describeProjectError(code('AGENT_EXISTS'), 'library'), /相同 ID/);
  assert.match(describeProjectError(code('NAME_CONFLICT'), 'library'), /同名/);
  assert.match(describeProjectError(code('GLOBAL_EXISTS'), 'library'), /全局已存在/);
  assert.match(describeProjectError(code('AGENT_REFERENCED'), 'library'), /仍被工作流引用/);
  assert.match(describeProjectError(code('BUILTIN_READ_ONLY'), 'library'), /内置资源只读/);
  assert.match(describeProjectError(code('COPY_VERIFY_FAILED'), 'move'), /复制校验失败/);
  assert.match(describeProjectError(code('RUN_ACTIVE'), 'move'), /运行中的任务/);
  assert.match(describeProjectError(code('PROJECT_EXISTS'), 'move'), /已有.*Weave 工程/);
  assert.match(describeProjectError(code('ENDPOINT_NOT_FOUND'), 'library'), /尚未提供该接口/);
  assert.equal(
    describeProjectError(code('SOME_NEW_CODE', {}), 'move'),
    '迁移工程失败，请重试。（SOME_NEW_CODE）',
  );
});

test('连接测试结果按后端 code 分类，并展示请求发送情况', () => {
  assert.deepEqual(
    normalizeProviderTest({ ok: true, message: '连接成功', requestSent: true, durationMs: 42 }),
    {
      ok: true,
      category: 'ok',
      label: '连接成功',
      message: '连接成功',
      requestSent: true,
      durationMs: 42,
    },
  );
  assert.equal(
    normalizeProviderTest({
      ok: false,
      code: 'MISSING_CREDENTIAL',
      message: '缺少凭据',
      requestSent: false,
    }).category,
    'credential',
  );
  const table: [string, string][] = [
    ['AUTH_FAILED', 'auth'],
    ['MODEL_OR_ADDRESS_NOT_FOUND', 'model_address'],
    ['ADDRESS_UNREACHABLE', 'address'],
    ['CAPABILITY_MISMATCH', 'capability'],
    ['PROVIDER_ERROR', 'provider'],
  ];
  for (const [code, category] of table) {
    const result = normalizeProviderTest({ ok: false, code, message: '失败', requestSent: true });
    assert.equal(result.category, category);
    assert.equal(result.ok, false);
    assert.equal(result.requestSent, true);
  }
  assert.equal(providerTestCategory('UNKNOWN_CODE', false), 'provider');
  assert.equal(providerTestCategory(undefined, true), 'ok');
  assert.equal(providerTestRequestText(true), '已向供应商发送一次最小模型请求');
  assert.equal(providerTestRequestText(false), '未向供应商发送模型请求');
  assert.equal(providerTestRequestText(undefined), '未提供请求发送情况');

  const missing = providerTestFromError(
    Object.assign(new Error('MISSING_CREDENTIAL'), { code: 'MISSING_CREDENTIAL' }),
  );
  assert.equal(missing.category, 'credential');
  assert.equal(missing.requestSent, false);
  assert.equal(missing.label, '缺少凭据');
  const endpoint = providerTestFromError(
    Object.assign(new Error('ENDPOINT_NOT_FOUND'), { code: 'ENDPOINT_NOT_FOUND' }),
  );
  assert.equal(endpoint.category, 'endpoint');
  assert.equal(endpoint.requestSent, false);
  assert.match(endpoint.message, /尚未提供连接测试接口/);
  const auth = providerTestFromError(Object.assign(new Error('AUTH_FAILED'), { code: 'AUTH_FAILED' }));
  assert.equal(auth.category, 'auth');
  assert.equal(auth.requestSent, true);
  const offline = providerTestFromError(new TypeError('Failed to fetch'));
  assert.equal(offline.category, 'address');
  assert.equal(offline.requestSent, false);
});

test('角色/模块分组、引用摘要与版本列表', () => {
  assert.equal(agentScopeLabel('builtin'), '内置');
  assert.equal(agentScopeLabel('global'), '用户全局');
  assert.equal(agentScopeLabel('project'), '工程专属');
  assert.equal(agentScopeLabel('other'), 'other');
  assert.equal(moduleScopeLabel('builtin'), '内置');
  assert.equal(moduleScopeLabel('project'), '工程专属');
  const groups = groupByScope(
    [
      { scope: 'project', id: 'p' },
      { scope: 'builtin', id: 'b' },
      { scope: 'project', id: 'p2' },
      { scope: 'custom', id: 'x' },
    ],
    ['builtin', 'global', 'project'],
    agentScopeLabel,
  );
  assert.deepEqual(
    groups.map((group) => [group.scope, group.label, group.items.map((item) => item.id)]),
    [
      ['builtin', '内置', ['b']],
      ['project', '工程专属', ['p', 'p2']],
      ['custom', 'custom', ['x']],
    ],
  );
  const reference = {
    workflowId: 'main',
    workflowName: '主流程',
    nodeId: 'agent-1',
    label: '分析员',
    version: 2,
  };
  assert.equal(referenceLabel(reference), '主流程 · 分析员 · 固定 v2');
  assert.equal(referenceSummary([]), '未被工作流引用');
  assert.match(referenceSummary([reference, { workflowId: 'other', nodeId: 'n2' }]), /被 2 处引用/);
  assert.deepEqual(versionList({ version: 2, versions: [1, 2, 3] }), [3, 2, 1]);
  assert.deepEqual(versionList({ version: 4 }), [4]);
});

test('运行过滤与待处理汇总', () => {
  const runs = [
    { id: 'a', status: 'running', pending: 2 },
    { id: 'b', status: 'waiting', pending: 1 },
    { id: 'c', status: 'completed', pending: 0 },
    { id: 'd', status: 'failed', pending: 0 },
    { id: 'e', status: 'cancelled', pending: 0 },
    { id: 'f', status: 'blocked', pending: 0 },
  ];
  assert.equal(runStatusGroup('running'), 'active');
  assert.equal(runStatusGroup('pending'), 'active');
  assert.equal(runStatusGroup('completed'), 'completed');
  assert.equal(runStatusGroup('failed'), 'failed');
  assert.equal(runStatusGroup('blocked'), 'failed');
  assert.equal(runStatusGroup('cancelled'), 'cancelled');
  assert.deepEqual(
    filterRuns(runs, 'active').map((run) => run.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    filterRuns(runs, 'failed').map((run) => run.id),
    ['d', 'f'],
  );
  assert.equal(filterRuns(runs, 'all').length, 6);
  assert.equal(pendingTotal(runs), 3);
  assert.equal(pendingTotal([]), 0);
});

test('模型库/角色库/模块库/连接测试 API 使用约定路径', async () => {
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
    let hit = await call(() => libraryApi.agents('p 1'));
    assert.equal(hit.url, '/api/v1/projects/p%201/library/agents');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => libraryApi.agentReferences('p1', 'a b'));
    assert.equal(hit.url, '/api/v1/projects/p1/library/agents/a%20b/references');
    hit = await call(() => libraryApi.modules('p1'));
    assert.equal(hit.url, '/api/v1/projects/p1/library/modules');
    hit = await call(() =>
      libraryApi.importAgent('p1', { id: 'a', scope: 'global', targetId: 'b', name: '名称' }),
    );
    assert.equal(hit.url, '/api/v1/projects/p1/library/agents/import');
    assert.equal(hit.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), {
      id: 'a',
      scope: 'global',
      targetId: 'b',
      name: '名称',
    });
    hit = await call(() =>
      libraryApi.publishAgent('p1', { agentId: 'a', version: 2, globalId: 'g', expectedVersion: 3 }),
    );
    assert.equal(hit.url, '/api/v1/projects/p1/library/agents/publish');
    hit = await call(() => libraryApi.removeAgent('p1', 'a', { expectedVersion: 2, replacementId: 'b' }));
    assert.equal(hit.url, '/api/v1/projects/p1/library/agents/a/remove');
    assert.equal(hit.init?.method, 'POST');
    hit = await call(() => libraryApi.testProvider('prov 1', 'm1'));
    assert.equal(hit.url, '/api/v1/providers/prov%201/test');
    assert.equal(hit.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { modelId: 'm1' });
    hit = await call(() => providerApi.credential('p1', 2, 'secret'));
    assert.equal(hit.url, '/api/v1/providers/p1/credential');
    assert.equal(hit.init?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { key: 'secret', expectedVersion: 2 });
    const provider: Provider = { name: '服务', baseURL: 'https://example.test', protocol: 'chat' };
    hit = await call(() => providerApi.save(undefined, provider));
    assert.equal(hit.url, '/api/v1/providers');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { value: provider, expectedVersion: 0 });
    const model: ModelResource = {
      id: 'm1',
      name: '模型',
      providerId: 'p1',
      window: 128000,
      maxOutput: 4096,
    };
    const modelRow: Resource<ModelResource> = { id: 'm1', version: 3, value: model };
    hit = await call(() => modelApi.save(modelRow, model));
    assert.equal(hit.url, '/api/v1/models');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), {
      id: 'm1',
      value: model,
      expectedVersion: 3,
    });
    hit = await call(() => modelApi.remove('m1', 3));
    assert.equal(hit.url, '/api/v1/models/m1');
    assert.equal(hit.init?.method, 'DELETE');

    calls = [];
    reply = {
      status: 409,
      body: { code: 'AGENT_EXISTS', message: 'AGENT_EXISTS a', currentVersion: 1 },
    };
    await assert.rejects(
      () => libraryApi.importAgent('p1', { id: 'a', scope: 'builtin' }),
      (error: Error & { code?: string; currentVersion?: number }) => {
        assert.equal(error.code, 'AGENT_EXISTS');
        assert.equal(error.currentVersion, 1);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
    else (globalThis as { sessionStorage?: Storage }).sessionStorage = originalStorage;
  }
});
