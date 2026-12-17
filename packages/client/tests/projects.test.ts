import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  Graph,
  ModelResource,
  ProjectInfo,
  ProjectTemplateSummary,
  RecentProject,
  Resource,
  Workflow,
} from '@weave/core/public';
import { projects } from '../src/api/projects';
import {
  breadcrumbs,
  cleanErrorMessage,
  copyConflictMessage,
  copyConflictPath,
  createProjectProblem,
  describeProjectError,
  entryWorkflowId,
  errorCode,
  filterDirectories,
  formatOpenedAt,
  modelOptionLabel,
  nextWorkflowName,
  parseHash,
  pickWorkflow,
  prerequisiteLabel,
  projectHash,
  projectPageHash,
  projectRunHash,
  simpleError,
  sortRecent,
  templateSourceLabel,
  workflowNameProblem,
} from '../src/projects/logic';

const graph = (): Graph => ({ nodes: [], edges: [] });
const workflow = (id: string, name = id, version = 1): Resource<Workflow> => ({
  id,
  version,
  value: { name, graph: graph() },
});
const template = (
  id: string,
  defaultWorkflow: string,
  overrides: Partial<ProjectTemplateSummary> = {},
): ProjectTemplateSummary => ({
  id,
  name: id,
  description: '',
  workflows: [],
  agents: [],
  prerequisites: [],
  defaultWorkflow,
  ...overrides,
});
const project = (overrides: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id: 'project-1',
  name: '示例工程',
  path: '/tmp/example',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
  handoffs: [],
  workflows: [],
  agents: [],
  modules: [],
  contexts: [],
  runs: [],
  missing: [],
  workspaceVersion: 1,
  ...overrides,
});
const recent = (projectId: string, lastOpenedAt: string, overrides: Partial<RecentProject> = {}) => ({
  projectId,
  path: '/tmp/' + projectId,
  name: projectId,
  lastOpenedAt,
  exists: true,
  ...overrides,
});

test('工程 hash 路由与编码可以往返，未知 hash 回到欢迎页', () => {
  assert.deepEqual(parseHash(''), { screen: 'welcome' });
  assert.deepEqual(parseHash('#'), { screen: 'welcome' });
  assert.deepEqual(parseHash('#welcome'), { screen: 'welcome' });
  assert.deepEqual(parseHash('#legacy'), { screen: 'welcome' });
  assert.deepEqual(parseHash('#legacy/run/1'), { screen: 'welcome' });
  assert.deepEqual(parseHash('#project/p1'), {
    screen: 'project',
    projectId: 'p1',
    view: 'workflow',
  });
  assert.deepEqual(parseHash('#project/p1/workflow/w1'), {
    screen: 'project',
    projectId: 'p1',
    view: 'workflow',
    workflowId: 'w1',
  });
  assert.deepEqual(parseHash('#/project/a%20b/workflow/w%2F1'), {
    screen: 'project',
    projectId: 'a b',
    view: 'workflow',
    workflowId: 'w/1',
  });
  const hash = projectHash('a/b', 'w?1');
  assert.equal(hash, 'project/a%2Fb/workflow/w%3F1');
  assert.deepEqual(parseHash('#' + hash), {
    screen: 'project',
    projectId: 'a/b',
    view: 'workflow',
    workflowId: 'w?1',
  });
  assert.equal(projectHash('p1'), 'project/p1');
  assert.deepEqual(parseHash('#project/p1/models'), {
    screen: 'project',
    projectId: 'p1',
    view: 'models',
  });
  assert.deepEqual(parseHash('#project/p1/settings'), {
    screen: 'project',
    projectId: 'p1',
    view: 'settings',
  });
  assert.deepEqual(parseHash('#project/p1/run/r%201'), {
    screen: 'project',
    projectId: 'p1',
    view: 'run',
    runId: 'r 1',
  });
  assert.equal(projectPageHash('p1', 'agents'), 'project/p1/agents');
  assert.equal(projectRunHash('p1', 'r/1'), 'project/p1/run/r%2F1');
  assert.deepEqual(parseHash('#' + projectRunHash('p1', 'r/1')), {
    screen: 'project',
    projectId: 'p1',
    view: 'run',
    runId: 'r/1',
  });
});

test('首开工作流优先使用模板的默认工作流，否则回退到列表首个', () => {
  const withDefault = project({
    template: { id: 'software-development', name: '软件开发', version: 1 },
    workflows: [workflow('task-execution', '任务执行'), workflow('requirement-analysis', '需求分析')],
  });
  const templates = [template('software-development', 'requirement-analysis'), template('blank', 'main')];
  assert.equal(entryWorkflowId(withDefault, templates), 'requirement-analysis');
  assert.equal(entryWorkflowId(withDefault), 'task-execution');
  assert.equal(
    entryWorkflowId(
      project({ template: { id: 'blank', name: '空白', version: 1 }, workflows: [workflow('main')] }),
      templates,
    ),
    'main',
  );
  assert.equal(entryWorkflowId(project({ workflows: [] }), templates), undefined);
  assert.equal(
    entryWorkflowId(
      project({ template: { id: 'blank', name: '空白', version: 1 }, workflows: [workflow('x')] }),
      [template('blank', 'main')],
    ),
    'x',
  );
  const list = project({ workflows: [workflow('a'), workflow('b')] });
  assert.equal(pickWorkflow(list, 'b')?.id, 'b');
  assert.equal(pickWorkflow(list, 'missing')?.id, 'a');
  assert.equal(pickWorkflow(project(), 'a'), undefined);
});

test('目录面包屑、过滤、最近排序与时间展示', () => {
  assert.deepEqual(breadcrumbs('/home/grass/Desktop'), [
    { label: '/', path: '/' },
    { label: 'home', path: '/home' },
    { label: 'grass', path: '/home/grass' },
    { label: 'Desktop', path: '/home/grass/Desktop' },
  ]);
  assert.deepEqual(breadcrumbs('/'), [{ label: '/', path: '/' }]);
  assert.deepEqual(breadcrumbs(''), []);
  assert.deepEqual(breadcrumbs('C:\\Users\\me'), [
    { label: 'C:', path: 'C:\\' },
    { label: 'Users', path: 'C:\\Users' },
    { label: 'me', path: 'C:\\Users\\me' },
  ]);
  assert.deepEqual(breadcrumbs('relative'), [{ label: 'relative', path: 'relative' }]);
  const dirs = [
    { name: 'alpha', path: '/a' },
    { name: 'Beta', path: '/b' },
    { name: '.hidden', path: '/h' },
  ];
  assert.deepEqual(
    filterDirectories(dirs, 'AL', false).map((entry) => entry.name),
    ['alpha'],
  );
  assert.deepEqual(
    filterDirectories(dirs, '', false).map((entry) => entry.name),
    ['alpha', 'Beta'],
  );
  assert.deepEqual(
    filterDirectories(dirs, 'hid', true).map((entry) => entry.name),
    ['.hidden'],
  );
  const sorted = sortRecent([
    recent('old', '2026-12-10T00:00:00.000Z'),
    recent('new', '2026-12-17T00:00:00.000Z'),
    recent('bad', 'not-a-date'),
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.projectId),
    ['new', 'old', 'bad'],
  );
  const now = new Date(2026, 11, 17, 15, 30, 0);
  assert.equal(formatOpenedAt(new Date(2026, 11, 17, 15, 29, 40).toISOString(), now), '刚刚');
  assert.equal(formatOpenedAt(new Date(2026, 11, 17, 15, 25, 0).toISOString(), now), '5 分钟前');
  assert.equal(formatOpenedAt(new Date(2026, 11, 17, 9, 5, 0).toISOString(), now), '今天 09:05');
  assert.equal(formatOpenedAt(new Date(2026, 11, 16, 22, 10, 0).toISOString(), now), '昨天 22:10');
  assert.equal(formatOpenedAt(new Date(2026, 10, 2, 8, 7, 0).toISOString(), now), '2026-11-02 08:07');
  assert.equal(formatOpenedAt('invalid', now), '时间未知');
});

test('模板名、模型名、前提说明、工作流名与表单校验', () => {
  const templates = [
    template('blank', 'main', { name: '空白工程' }),
    template('requirements', 'main', { name: '需求分析' }),
  ];
  assert.equal(templateSourceLabel('blank', templates), '空白工程');
  assert.equal(templateSourceLabel('missing', templates), 'missing');
  assert.equal(templateSourceLabel('blank', undefined), undefined);
  assert.equal(templateSourceLabel(undefined, templates), undefined);
  const model = (id: string, name: string): Resource<ModelResource> => ({
    id,
    version: 1,
    value: { id, name, providerId: 'default', window: 128000, maxOutput: 8192, tools: true },
  });
  assert.equal(modelOptionLabel(model('default', '默认模型')), '默认模型（default）');
  assert.equal(modelOptionLabel(model('deepseek', 'deepseek')), 'deepseek');
  assert.equal(prerequisiteLabel('model'), '可用的本机模型');
  assert.equal(prerequisiteLabel('credential'), '供应商凭据');
  assert.equal(prerequisiteLabel('git'), 'Git 仓库与提交权限');
  assert.equal(prerequisiteLabel('custom'), 'custom');
  assert.equal(nextWorkflowName([]), '新工作流');
  assert.equal(nextWorkflowName(['新工作流']), '新工作流 2');
  assert.equal(nextWorkflowName(['新工作流', '新工作流 2']), '新工作流 3');
  assert.equal(createProjectProblem({ name: '  ', path: '/tmp/x' }), '请输入工程名称。');
  assert.equal(createProjectProblem({ name: '演示', path: '' }), '请选择工程目录。');
  assert.equal(createProjectProblem({ name: '演示', path: '/tmp/x' }), undefined);
  assert.equal(workflowNameProblem('  '), '请输入工作流名称。');
  assert.equal(workflowNameProblem('新流程'), undefined);
});

test('工程错误保留机器码并映射为可展示的中文提示', () => {
  const copy = Object.assign(new Error('PROJECT_COPY_DETECTED /old/project'), {
    code: 'PROJECT_COPY_DETECTED',
  });
  assert.equal(errorCode(copy), 'PROJECT_COPY_DETECTED');
  assert.equal(copyConflictPath(copy), '/old/project');
  assert.equal(cleanErrorMessage('PROJECT_COPY_DETECTED /old/project'), '/old/project');
  assert.ok(copyConflictMessage(copy).includes('/old/project'));
  assert.match(copyConflictMessage(copy), /另存|副本/);
  assert.equal(
    copyConflictPath(
      Object.assign(new Error('PROJECT_COPY_DETECTED'), { details: { existingPath: '/x' } }),
    ),
    '/x',
  );
  assert.equal(copyConflictPath(new Error('PROJECT_COPY_DETECTED')), undefined);
  assert.equal(errorCode(new Error('PROJECT_FORMAT_UNKNOWN /tmp/x')), 'PROJECT_FORMAT_UNKNOWN');
  assert.equal(cleanErrorMessage('DIRECTORY_NOT_WRITABLE'), '');

  const code = (value: string) => Object.assign(new Error(value), { code: value });
  assert.equal(
    describeProjectError(code('PROJECT_EXISTS'), 'create'),
    '该目录已有一个 Weave 工程，请直接打开它，或换一个空目录。',
  );
  assert.equal(
    describeProjectError(code('DIRECTORY_NOT_WRITABLE'), 'create'),
    '目录不可写，请选择有写入权限的目录。',
  );
  assert.match(describeProjectError(code('PROJECT_FORMAT_UNKNOWN'), 'open'), /没有找到可打开的/);
  assert.match(describeProjectError(code('PROJECT_FORMAT_UNKNOWN'), 'create'), /格式无法识别/);
  assert.equal(describeProjectError(code('PROJECT_NOT_FOUND'), 'open'), '工程不存在，可能已被移动或删除。');
  assert.match(describeProjectError(code('MODEL_NOT_FOUND'), 'create'), /模型不存在/);
  assert.match(describeProjectError(code('TEMPLATE_NOT_FOUND'), 'create'), /模板不存在/);
  assert.equal(
    describeProjectError(new TypeError('Failed to fetch'), 'open'),
    '无法连接本机服务，请确认服务正在运行后重试。',
  );
  assert.equal(
    describeProjectError(
      Object.assign(new Error('SOME_CODE 详细的失败原因'), { code: 'SOME_CODE' }),
      'open',
    ),
    '详细的失败原因',
  );
  assert.equal(
    describeProjectError(Object.assign(new Error('UNKNOWN_ONLY'), { code: 'UNKNOWN_ONLY' }), 'save'),
    '保存失败，请重试。（UNKNOWN_ONLY）',
  );
  assert.equal(
    simpleError(new Error('Failed to fetch'), '读取失败'),
    '无法连接本机服务，请确认服务正在运行后重试。',
  );
  assert.equal(simpleError(new Error('网络中断'), '读取失败'), '网络中断');
  assert.equal(
    simpleError(Object.assign(new Error('DENIED'), { code: 'DENIED' }), '读取失败'),
    '读取失败（DENIED）',
  );
});

test('新工程 API 使用约定路径，并保留错误码与幂等键', async () => {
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
    if (url.endsWith('/session'))
      return { ok: true, status: 200, json: async () => ({ csrf: 'test-csrf' }) };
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
      reply = { status: 200, body: { ok: true } };
      await invoke();
      return last();
    };
    const value: Workflow = { name: '主流程', graph: graph() };

    let hit = await call(() => projects.templates());
    assert.equal(hit.url, '/api/v1/project-templates');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => projects.recent());
    assert.equal(hit.url, '/api/v1/projects/recent');
    hit = await call(() => projects.create({ name: '演示', path: '/tmp/demo', templateId: 'blank' }));
    assert.equal(hit.url, '/api/v1/projects');
    assert.equal(hit.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), {
      name: '演示',
      path: '/tmp/demo',
      templateId: 'blank',
    });
    assert.ok(hit.init?.headers instanceof Object);
    assert.ok((hit.init?.headers as Record<string, string>)['Idempotency-Key']);
    assert.equal((hit.init?.headers as Record<string, string>)['X-Weave-CSRF'], 'test-csrf');
    hit = await call(() => projects.open({ path: '/tmp/demo' }));
    assert.equal(hit.url, '/api/v1/projects/open');
    assert.equal(hit.init?.method, 'POST');
    hit = await call(() => projects.get('p 1'));
    assert.equal(hit.url, '/api/v1/projects/p%201');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => projects.update('p1', { name: '新名称' }));
    assert.equal(hit.url, '/api/v1/projects/p1');
    assert.equal(hit.init?.method, 'PUT');
    hit = await call(() => projects.close('p1'));
    assert.equal(hit.url, '/api/v1/projects/p1/close');
    assert.equal(hit.init?.method, 'POST');
    hit = await call(() => projects.forgetRecent('p1'));
    assert.equal(hit.url, '/api/v1/projects/recent/p1');
    assert.equal(hit.init?.method, 'DELETE');
    hit = await call(() => projects.workflow('p1', 'w 1'));
    assert.equal(hit.url, '/api/v1/projects/p1/workflows/w%201');
    assert.equal(hit.init?.method, 'GET');
    hit = await call(() => projects.createWorkflow('p1', { value }));
    assert.equal(hit.url, '/api/v1/projects/p1/workflows');
    assert.equal(hit.init?.method, 'POST');
    hit = await call(() => projects.saveWorkflow('p1', 'w1', { value, expectedVersion: 2 }));
    assert.equal(hit.url, '/api/v1/projects/p1/workflows/w1');
    assert.equal(hit.init?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(hit.init?.body)), { value, expectedVersion: 2 });
    hit = await call(() => projects.removeWorkflow('p1', 'w1', 3));
    assert.equal(hit.url, '/api/v1/projects/p1/workflows/w1?expectedVersion=3');
    assert.equal(hit.init?.method, 'DELETE');
    hit = await call(() => projects.validate('p1', graph()));
    assert.equal(hit.url, '/api/v1/projects/p1/validate');
    assert.equal(hit.init?.method, 'POST');
    hit = await call(() => projects.startRun('p1', { workflowId: 'w1', inputs: { task: '演示' } }));
    assert.equal(hit.url, '/api/v1/projects/p1/runs');
    assert.equal(hit.init?.method, 'POST');
    hit = await call(() => projects.run('p1', 'r1'));
    assert.equal(hit.url, '/api/v1/projects/p1/runs/r1');
    hit = await call(() => projects.runs('p1'));
    assert.equal(hit.url, '/api/v1/projects/p1/runs');

    calls = [];
    reply = {
      status: 409,
      body: { code: 'VERSION_CONFLICT', message: 'VERSION_CONFLICT', currentVersion: 4 },
    };
    await assert.rejects(
      () => projects.saveWorkflow('p1', 'w1', { value, expectedVersion: 2 }),
      (error: Error & { code?: string; currentVersion?: number }) => {
        assert.equal(error.code, 'VERSION_CONFLICT');
        assert.equal(error.currentVersion, 4);
        assert.match(error.message, /版本发生变化/);
        assert.equal(error.message.endsWith('VERSION_CONFLICT'), true);
        return true;
      },
    );
    calls = [];
    reply = {
      status: 409,
      body: { code: 'PROJECT_COPY_DETECTED', message: 'PROJECT_COPY_DETECTED /old/path' },
    };
    await assert.rejects(
      () => projects.open({ path: '/copy' }),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, 'PROJECT_COPY_DETECTED');
        assert.equal(error.message, 'PROJECT_COPY_DETECTED /old/path');
        assert.equal(copyConflictPath(error), '/old/path');
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
    else (globalThis as { sessionStorage?: Storage }).sessionStorage = originalStorage;
  }
});
