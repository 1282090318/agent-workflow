import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Service, createHttp, types } from '@weave/core';
import type {
  AgentDefinition,
  ContextCompressResult,
  ContextPreview,
  Graph,
  ProjectContext,
} from '@weave/core/public';
import type { Model, Reply, Request } from '@weave/llm-api';
import { answer, call, model, scripted } from '../fixtures/model';

const TEMPLATES = fileURLToPath(new URL('../../templates', import.meta.url));
const defaults = {
  provider: { name: 'fixture', baseURL: model.baseURL, protocol: 'chat' as const },
  model: {
    name: 'fixture',
    providerId: 'default',
    id: 'fixture',
    window: model.window,
    maxOutput: model.maxOutput,
  },
};
type Response = Reply | ((r: Request) => Reply);
function setup(
  t: TestContext,
  options: {
    client?: (m: Model) => ReturnType<typeof scripted>['client'];
    db?: string;
    key?: string;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'weave contexts '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = (name: string) => {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const service = new Service({
    filename: join(root, options.db ?? 'state.db'),
    stateDir: join(root, 'local'),
    defaults: { ...defaults, ...(options.key !== undefined ? { key: options.key } : {}) },
    ...(options.client ? { client: options.client } : {}),
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await service.close();
  };
  t.after(close);
  const project = service.projects.create({
    name: '上下文工程',
    path: dir('project'),
    templateId: 'blank',
  });
  return {
    root,
    dir,
    service,
    project,
    projectPath: project.path,
    filename: join(root, options.db ?? 'state.db'),
    stateDir: join(root, 'local'),
    close,
  };
}
function requestText(request: Request): string {
  let text = '';
  for (const message of request.messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      const item = block as { type?: string; text?: string; content?: string };
      if (item.type === 'text' && typeof item.text === 'string') text += item.text + '\n';
      else if (item.type === 'tool-result' && typeof item.content === 'string')
        text += item.content + '\n';
    }
  }
  return text;
}
async function serve(t: TestContext, service: Service) {
  const server = createHttp(service).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('NO_ADDRESS');
  const base = 'http://127.0.0.1:' + address.port + '/api/v1/';
  const auth = await fetch(base + 'session');
  const headers = {
    Cookie: auth.headers.get('set-cookie')!.split(';')[0],
    'X-Weave-CSRF': (await auth.json()).csrf,
    'Content-Type': 'application/json',
  };
  const call = async (method: string, route: string, body?: unknown) =>
    fetch(base + route, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { call };
}
function poolGraph(options: {
  pool: { poolId: string; name?: string; scope?: string; capacity?: number; initial?: string; rules?: unknown };
  agents: { id: string; name: string; access: 'read' | 'write' | 'readwrite'; after?: string }[];
}): Graph {
  const nodes: Graph['nodes'] = [
    { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
    { id: 'pool', type: 'context', config: options.pool },
  ];
  const edges: Graph['edges'] = [];
  for (const agent of options.agents) {
    const definition: AgentDefinition = {
      name: agent.name,
      systemPrompt: agent.name,
      tools: [],
      inputs: [{ name: 'task', type: 'String', required: true }],
      contexts: [{ name: 'shared', access: agent.access }],
    };
    nodes.push({ id: agent.id, type: 'agent', config: { definition } });
    edges.push({ kind: 'data', from: ['pool', agent.access], to: [agent.id, 'shared'] });
    if (agent.after) edges.push({ kind: 'data', from: [agent.after, 'text'], to: [agent.id, 'task'] });
    else edges.push({ kind: 'data', from: ['in', 'task'], to: [agent.id, 'task'] });
  }
  const body = options.agents.map((agent) => agent.id);
  nodes.push({ id: 'out', type: 'end', config: { inputs: { text: 'String' } } });
  edges.push({ kind: 'data', from: [body[body.length - 1], 'text'], to: ['out', 'text'] });
  return { nodes, edges };
}
async function runWorkflow(
  service: Service,
  projectId: string,
  workflowId: string,
  graph: Graph,
  inputs: Record<string, unknown> = {},
) {
  service.projects.createWorkflow(projectId, { id: workflowId, value: { name: workflowId, graph } });
  const started = service.startProject(projectId, { workflowId, inputs });
  await service.idle();
  return service.snapshot(started.runId);
}

test('共享池：分析者写入结论、开发者只读并看到注入、记录者只写无法读回', async (t) => {
  const transport = scripted(
    answer('', call('context_add', { text: '分析结论：使用方案 A' })),
    answer('分析完成'),
    answer('', call('context_add', { text: '伪造写入' })),
    answer('开发完成'),
    answer('', call('context_read', {})),
    answer('记录完成'),
  );
  const { service, project } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const graph = poolGraph({
    pool: { poolId: 'shared', name: '共享池', scope: 'project', initial: '初始知识' },
    agents: [
      { id: 'analyst', name: '分析者', access: 'readwrite' },
      { id: 'developer', name: '开发者', access: 'read', after: 'analyst' },
      { id: 'writer', name: '记录者', access: 'write', after: 'developer' },
    ],
  });
  const view = await runWorkflow(service, project.id, 'shared-wf', graph, { task: '需求' });
  assert.equal(view.status, 'completed', view.reason);
  assert.equal(transport.requests.length, 6);
  const analystRequest = transport.requests[0];
  const developerRequest = transport.requests[2];
  const writerRequest = transport.requests[4];
  assert.match(requestText(analystRequest), /初始知识/);
  assert.equal(requestText(analystRequest).includes('分析结论'), false);
  assert.match(requestText(developerRequest), /分析结论：使用方案 A/);
  assert.equal(requestText(writerRequest).includes('分析结论'), false);
  const names = (request: Request) => (request.tools ?? []).map((tool) => tool.name);
  assert.ok(names(analystRequest).includes('context_add'));
  assert.ok(names(analystRequest).includes('context_read'));
  assert.ok(names(developerRequest).includes('context_search'));
  assert.ok(names(developerRequest).includes('context_read'));
  assert.equal(names(developerRequest).includes('context_add'), false);
  assert.equal(names(developerRequest).includes('context_update'), false);
  assert.equal(names(developerRequest).includes('context_delete'), false);
  assert.ok(names(writerRequest).includes('context_add'));
  assert.ok(names(writerRequest).includes('context_update'));
  assert.ok(names(writerRequest).includes('context_delete'));
  assert.equal(names(writerRequest).includes('context_search'), false);
  assert.equal(names(writerRequest).includes('context_read'), false);

  const loaded = service.load(view.id);
  const agent = (name: string) =>
    Object.values(loaded.agents).find((instance) => instance.definition.name === name)!;
  const analystTool = agent('分析者').invocations[0].requests[0].batch!.entries[0].result!;
  assert.equal(analystTool.status, 'success');
  const forgedDev = agent('开发者').invocations[0].requests[0].batch!.entries[0].result!;
  assert.equal(forgedDev.status, 'error');
  if (forgedDev.status === 'error') assert.equal(forgedDev.code, 'TOOL_UNAVAILABLE');
  const forgedWriter = agent('记录者').invocations[0].requests[0].batch!.entries[0].result!;
  assert.equal(forgedWriter.status, 'error');
  if (forgedWriter.status === 'error') assert.equal(forgedWriter.code, 'TOOL_UNAVAILABLE');

  const pool = service.context(project.id, 'shared').value;
  const texts = pool.entries.map((entry) => entry.text);
  assert.ok(pool.entries.some((entry) => entry.source === 'initial' && entry.text === '初始知识'));
  assert.ok(pool.entries.some((entry) => entry.source === 'tool_call' && entry.text === '分析结论：使用方案 A'));
  assert.equal(texts.includes('伪造写入'), false);
  assert.ok(pool.entries.some((entry) => entry.source === 'final_reply' && entry.text === '分析完成'));
  assert.ok(
    pool.entries.some((entry) => entry.source === 'user_input' && entry.text === '开发完成'),
  );
  assert.ok(pool.entries.some((entry) => entry.source === 'final_reply' && entry.text === '记录完成'));
  assert.equal(
    pool.entries.some((entry) => entry.source === 'final_reply' && entry.text === '开发完成'),
    false,
    '只读开发者不能自动写入',
  );

  assert.ok((view.contexts ?? []).some((row) => row.id === 'shared'));
  const injections = view.contextInjections ?? [];
  assert.ok(
    injections.some(
      (row) =>
        row.agent === '开发者' &&
        row.entries.some((entry) => entry.poolId === 'shared' && entry.text.includes('分析结论')),
    ),
  );
  assert.ok(
    injections.every((row) => row.entries.every((entry) => entry.poolId === 'shared')),
  );
  const stepInjections = agent('开发者').invocations[0].requests[0].injections ?? [];
  assert.ok(stepInjections.length > 0 && stepInjections.every((row) => row.poolId === 'shared'));
});

test('read=manual 不自动注入、read=each 在下一次请求注入新增条目', async (t) => {
  const manualTransport = scripted(
    answer('', call('context_read', {})),
    answer('完成'),
  );
  const manual = setup(t, { client: (m) => ({ ...manualTransport.client, model: m }) });
  const manualGraph = poolGraph({
    pool: {
      poolId: 'manual',
      name: '手动池',
      scope: 'project',
      initial: '隐藏条目',
      rules: { read: 'manual', write: [] },
    },
    agents: [{ id: 'reader', name: '手动读取者', access: 'readwrite' }],
  });
  const manualView = await runWorkflow(
    manual.service,
    manual.project.id,
    'manual-wf',
    manualGraph,
    { task: '手动读取任务' },
  );
  assert.equal(manualView.status, 'completed', manualView.reason);
  assert.equal(manualTransport.requests.length, 2);
  assert.equal(requestText(manualTransport.requests[0]).includes('隐藏条目'), false);
  assert.match(requestText(manualTransport.requests[1]), /隐藏条目/);
  const manualLoaded = manual.service.load(manualView.id);
  const manualInv = Object.values(manualLoaded.agents)[0].invocations[0];
  assert.equal((manualInv.requests[0].injections ?? []).length, 0);
  assert.equal((manualInv.requests[1].injections ?? []).length, 0);
  const readResult = manualInv.requests[0].batch!.entries[0].result!;
  assert.equal(readResult.status, 'success');
  if (readResult.status === 'success')
    assert.deepEqual(
      (readResult.data as { entries: { text: string }[] }).entries.map((entry) => entry.text),
      ['隐藏条目'],
    );
  assert.equal(manualView.contextInjections, undefined);

  const eachTransport = scripted(
    answer('', call('context_add', { text: '运行时新增' })),
    answer('完成'),
  );
  const each = setup(t, { client: (m) => ({ ...eachTransport.client, model: m }) });
  const eachGraph = poolGraph({
    pool: {
      poolId: 'each',
      name: '每次池',
      scope: 'project',
      initial: '初始条目',
      rules: { read: 'each', write: [] },
    },
    agents: [{ id: 'reader', name: '每次读取者', access: 'readwrite' }],
  });
  const eachView = await runWorkflow(each.service, each.project.id, 'each-wf', eachGraph, {
    task: '每次读取任务',
  });
  assert.equal(eachView.status, 'completed', eachView.reason);
  assert.equal(eachTransport.requests.length, 2);
  assert.match(requestText(eachTransport.requests[0]), /初始条目/);
  assert.match(requestText(eachTransport.requests[1]), /运行时新增/);
  const eachInv = Object.values(each.service.load(eachView.id).agents)[0].invocations[0];
  assert.ok(
    (eachInv.requests[0].injections ?? []).some((row) => row.text.includes('初始条目')),
  );
  const second = eachInv.requests[1].injections ?? [];
  assert.ok(second.some((row) => row.text.includes('运行时新增')));
  assert.equal(second.some((row) => row.text.includes('初始条目')), false);

  const firstTransport = scripted(
    answer('', call('context_add', { text: '首次后新增' })),
    answer('完成'),
  );
  const first = setup(t, { client: (m) => ({ ...firstTransport.client, model: m }) });
  const firstGraph = poolGraph({
    pool: {
      poolId: 'first',
      name: '首次池',
      scope: 'project',
      initial: 'F0',
      rules: { read: 'first', write: [] },
    },
    agents: [{ id: 'reader', name: '首次读取者', access: 'readwrite' }],
  });
  const firstView = await runWorkflow(first.service, first.project.id, 'first-wf', firstGraph, {
    task: '首次任务',
  });
  assert.equal(firstView.status, 'completed', firstView.reason);
  const firstInv = Object.values(first.service.load(firstView.id).agents)[0].invocations[0];
  assert.ok((firstInv.requests[0].injections ?? []).some((row) => row.text.includes('F0')));
  assert.equal((firstInv.requests[1].injections ?? []).length, 0);
});

test('范围：运行池每次重置、工程池跨运行保留、工作流池持久并绑定 workflowId', async (t) => {
  const transport = scripted(answer('第一次回复'), answer('第二次回复'));
  const { service, project } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const graph: Graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      {
        id: 'runpool',
        type: 'context',
        config: { poolId: 'runpool', name: '运行池', scope: 'run', initial: 'R0', rules: { read: 'each', write: ['final_reply'] } },
      },
      {
        id: 'projpool',
        type: 'context',
        config: { poolId: 'projpool', name: '工程池', scope: 'project', initial: 'P0', rules: { read: 'each', write: ['final_reply'] } },
      },
      {
        id: 'wfpoll',
        type: 'context',
        config: { poolId: 'wfpoll', name: '工作流池', scope: 'workflow', initial: 'W0', rules: { read: 'each', write: ['final_reply'] } },
      },
      {
        id: 'agent',
        type: 'agent',
        config: {
          definition: {
            name: '范围代理',
            systemPrompt: '范围',
            tools: [],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [
              { name: 'runCtx', access: 'readwrite' },
              { name: 'projCtx', access: 'readwrite' },
              { name: 'wfCtx', access: 'readwrite' },
            ],
          },
        },
      },
      { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
    ],
    edges: [
      { kind: 'data', from: ['in', 'task'], to: ['agent', 'task'] },
      { kind: 'data', from: ['runpool', 'readwrite'], to: ['agent', 'runCtx'] },
      { kind: 'data', from: ['projpool', 'readwrite'], to: ['agent', 'projCtx'] },
      { kind: 'data', from: ['wfpoll', 'readwrite'], to: ['agent', 'wfCtx'] },
      { kind: 'data', from: ['agent', 'text'], to: ['out', 'text'] },
    ],
  };
  service.projects.createWorkflow(project.id, {
    id: 'scope-wf',
    value: { name: '范围流程', graph },
  });
  const first = service.startProject(project.id, {
    workflowId: 'scope-wf',
    inputs: { task: '第一次任务' },
  });
  await service.idle();
  const firstView = service.snapshot(first.runId);
  assert.equal(firstView.status, 'completed', firstView.reason);
  const second = service.startProject(project.id, {
    workflowId: 'scope-wf',
    inputs: { task: '第二次任务' },
  });
  await service.idle();
  const secondView = service.snapshot(second.runId);
  assert.equal(secondView.status, 'completed', secondView.reason);
  assert.equal(transport.requests.length, 2);
  const firstRequest = requestText(transport.requests[0]);
  const secondRequest = requestText(transport.requests[1]);
  assert.match(firstRequest, /R0/);
  assert.match(firstRequest, /P0/);
  assert.match(firstRequest, /W0/);
  assert.match(secondRequest, /R0/);
  assert.equal(secondRequest.includes('第一次回复'), true);
  assert.match(secondRequest, /第二次回复|W0|P0/);
  // Run pool resets on the second run; project and workflow pools persist their entries.
  const firstRunPool = firstView.contexts!.find((row) => row.id === 'runpool')!;
  const secondRunPool = secondView.contexts!.find((row) => row.id === 'runpool')!;
  assert.ok(firstRunPool.entries.some((entry) => entry.text === '第一次回复'));
  assert.equal(secondRunPool.entries.some((entry) => entry.text === '第一次回复'), false);
  assert.ok(secondRunPool.entries.some((entry) => entry.text === '第二次回复'));
  for (const id of ['projpool', 'wfpoll']) {
    const persisted = service.context(project.id, id).value;
    assert.ok(persisted.entries.some((entry) => entry.text === '第一次回复'));
    assert.ok(persisted.entries.some((entry) => entry.text === '第二次回复'));
  }
  const runResource = service.context(project.id, 'runpool').value;
  assert.equal(runResource.entries.some((entry) => entry.text === '第一次回复'), false);
  assert.equal(runResource.entries.some((entry) => entry.text === '第二次回复'), false);
  const workflowResource = service.context(project.id, 'wfpoll').value;
  assert.equal(workflowResource.scope, 'workflow');
  assert.equal(workflowResource.workflowId, 'scope-wf');
  assert.ok(
    secondRequest.includes('第一次回复'),
    '第二次运行应读到跨运行保留的工程/工作流池条目',
  );
});

test('子图范围池按子图帧隔离：同一 poolId 在第二个子图重新初始化，运行条目不写回资源', async (t) => {
  const transport = scripted(answer('子图一结果'), answer('子图二结果'));
  const { service, project } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const child = (name: string): Graph => ({
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      {
        id: 'pool',
        type: 'context',
        config: {
          poolId: 'sub',
          name: '子图池',
          scope: 'subgraph',
          initial: 'S0',
          rules: { read: 'each', write: ['final_reply'] },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        config: {
          definition: {
            name,
            systemPrompt: name,
            tools: [],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [{ name: 'shared', access: 'readwrite' }],
          },
        },
      },
      { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
    ],
    edges: [
      { kind: 'data', from: ['in', 'task'], to: ['agent', 'task'] },
      { kind: 'data', from: ['pool', 'readwrite'], to: ['agent', 'shared'] },
      { kind: 'data', from: ['agent', 'text'], to: ['out', 'text'] },
    ],
  });
  const parent: Graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      { id: 'sub1', type: 'subgraph', config: { graph: child('子图代理一') } },
      { id: 'sub2', type: 'subgraph', config: { graph: child('子图代理二') } },
      { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
    ],
    edges: [
      { kind: 'data', from: ['in', 'task'], to: ['sub1', 'task'] },
      { kind: 'data', from: ['sub1', 'text'], to: ['sub2', 'task'] },
      { kind: 'data', from: ['sub2', 'text'], to: ['out', 'text'] },
    ],
  };
  const view = await runWorkflow(service, project.id, 'sub-wf', parent, { task: '父任务' });
  assert.equal(view.status, 'completed', view.reason);
  assert.equal(transport.requests.length, 2);
  const loaded = service.load(view.id);
  const agents = Object.values(loaded.agents);
  const secondInv = agents.find((agent) => agent.definition.name === '子图代理二')!.invocations[0];
  const secondInjections = secondInv.requests[0].injections ?? [];
  assert.ok(secondInjections.some((row) => row.text.includes('S0')));
  assert.equal(secondInjections.some((row) => row.text.includes('子图一结果')), false);
  const pool = view.contexts!.find((row) => row.id === 'sub')!;
  assert.equal(pool.entries.some((entry) => entry.text === '子图一结果'), false);
  assert.ok(pool.entries.some((entry) => entry.text === '子图二结果'));
  const resource = service.context(project.id, 'sub').value;
  assert.equal(resource.scope, 'subgraph');
  assert.equal(resource.entries.some((entry) => entry.text === '子图二结果'), false);
});

test('两个 Agent 并发写同一工程池：条目都保留、无重复，重新加载仍一致', async (t) => {
  const respond = (request: Request) =>
    answer(requestText(request).includes('甲任务') ? '甲回复' : '乙回复');
  const transport = scripted(respond, respond);
  const { service, project, projectPath, filename, stateDir } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const graph: Graph = {
    nodes: [
      {
        id: 'in',
        type: 'start',
        config: { outputs: { taskA: 'String', taskB: 'String' } },
      },
      {
        id: 'pool',
        type: 'context',
        config: {
          poolId: 'shared',
          name: '并发池',
          scope: 'project',
          initial: '初始',
          rules: { read: 'each', write: ['user_input', 'final_reply'] },
        },
      },
      {
        id: 'agentA',
        type: 'agent',
        config: {
          definition: {
            name: '并发甲',
            systemPrompt: '甲',
            tools: [],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [{ name: 'shared', access: 'readwrite' }],
          },
        },
      },
      {
        id: 'agentB',
        type: 'agent',
        config: {
          definition: {
            name: '并发乙',
            systemPrompt: '乙',
            tools: [],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [{ name: 'shared', access: 'readwrite' }],
          },
        },
      },
      { id: 'out', type: 'end', config: { inputs: { a: 'String', b: 'String' } } },
    ],
    edges: [
      { kind: 'data', from: ['in', 'taskA'], to: ['agentA', 'task'] },
      { kind: 'data', from: ['in', 'taskB'], to: ['agentB', 'task'] },
      { kind: 'data', from: ['pool', 'readwrite'], to: ['agentA', 'shared'] },
      { kind: 'data', from: ['pool', 'readwrite'], to: ['agentB', 'shared'] },
      { kind: 'data', from: ['agentA', 'text'], to: ['out', 'a'] },
      { kind: 'data', from: ['agentB', 'text'], to: ['out', 'b'] },
    ],
  };
  const view = await runWorkflow(service, project.id, 'concurrent-wf', graph, {
    taskA: '甲任务',
    taskB: '乙任务',
  });
  assert.equal(view.status, 'completed', view.reason);
  assert.equal(transport.requests.length, 2);
  const texts = service.context(project.id, 'shared').value.entries.map((entry) => entry.text);
  for (const expected of ['初始', '甲任务', '乙任务', '甲回复', '乙回复'])
    assert.equal(texts.filter((text) => text === expected).length, 1, JSON.stringify(texts));
  assert.equal(texts.length, 5, JSON.stringify(texts));
  const reopened = new Service({ filename, stateDir, defaults });
  t.after(() => reopened.close());
  const persisted = reopened.context(project.id, 'shared').value.entries.map((entry) => entry.text);
  assert.deepEqual(persisted, texts);
  assert.equal(projectPath.length > 0, true);
});

test('上下文 API：upsert、条目幂等与版本冲突、预览、压缩失败/成功与清空确认', async (t) => {
  let promptRequest: Request | undefined;
  const transport = scripted(
    answer(''),
    (request) => {
      promptRequest = request;
      return answer('摘要结果');
    },
  );
  const { service, project } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const { call: http } = await serve(t, service);
  let response = await http('PUT', `projects/${project.id}/contexts/cap`, {
    value: {
      name: '容量池',
      description: '描述',
      scope: 'project',
      capacity: 15,
      initial: '1234567890',
      rules: { read: 'each', write: ['user_input', 'final_reply'] },
    },
  });
  assert.equal(response.status, 200);
  let body = await response.json();
  assert.equal(body.version, 1);
  assert.equal(body.value.capacity, 15);
  assert.equal(body.value.entries.length, 1);
  assert.equal(body.value.entries[0].text, '1234567890');
  assert.equal(body.value.entries[0].source, 'initial');
  assert.equal(body.value.entries[0].writer, '初始内容');

  response = await http('PUT', `projects/${project.id}/contexts/cap`, {
    value: { name: '容量池', scope: 'project', capacity: 15 },
    expectedVersion: 99,
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'VERSION_CONFLICT');

  response = await http('PUT', `projects/${project.id}/contexts/newone`, {
    value: { name: '新池', scope: 'project', capacity: 100 },
    expectedVersion: 5,
  });
  assert.equal(response.status, 409);
  body = await response.json();
  assert.equal(body.code, 'VERSION_CONFLICT');
  assert.equal(body.currentVersion, 0);
  response = await http('PUT', `projects/${project.id}/contexts/newone`, {
    value: { name: '新池', scope: 'project', capacity: 100 },
    expectedVersion: 0,
  });
  assert.equal(response.status, 200);
  body = await response.json();
  assert.equal(body.version, 1);
  assert.deepEqual(body.value.entries, []);

  response = await http('POST', `projects/${project.id}/contexts/cap/entries`, {
    text: '一二三四五六七',
    pinned: true,
  });
  assert.equal(response.status, 200);
  body = await response.json();
  const pinned = body.entry;
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.version, 1);
  assert.equal(pinned.writer, '手动');
  assert.equal(pinned.source, 'manual');
  assert.equal(body.context.version, 2);
  assert.equal(body.context.value.warning, 'OVER_CAPACITY');

  response = await http('POST', `projects/${project.id}/contexts/cap/entries`, {
    text: '旧条目甲',
    key: 'k1',
  });
  body = await response.json();
  const old = body.entry;
  assert.equal(body.context.version, 3);
  assert.equal(body.context.value.warning, 'OVER_CAPACITY');
  response = await http('POST', `projects/${project.id}/contexts/cap/entries`, {
    text: '另一文本',
    key: 'k1',
  });
  body = await response.json();
  assert.equal(body.entry.id, old.id);
  assert.equal(body.entry.text, '旧条目甲');
  assert.equal(body.context.version, 3);
  assert.equal(body.context.value.entries.length, 3);

  response = await http('GET', `projects/${project.id}/contexts/cap/preview`);
  assert.equal(response.status, 200);
  let preview = (await response.json()) as ContextPreview;
  assert.equal(preview.capacity, 15);
  assert.equal(preview.chars, 21);
  assert.equal(preview.estimatedTokens, Math.ceil(21 / 4));
  assert.equal(preview.pinned, 1);
  assert.equal(preview.compressible, 2);
  assert.equal(preview.over, true);
  assert.equal(preview.warning, 'OVER_CAPACITY');
  assert.equal(preview.entries.length, 3);

  response = await http('POST', `projects/${project.id}/contexts/cap/compress`, {});
  assert.equal(response.status, 200);
  let compressed = (await response.json()) as ContextCompressResult;
  assert.equal(compressed.compressed, false);
  assert.deepEqual(compressed.removed, []);
  assert.equal(compressed.warning, 'COMPRESSION_FAILED');
  assert.equal(compressed.context.value.warning, 'COMPRESSION_FAILED');
  assert.equal(compressed.context.value.entries.length, 3);
  assert.ok(compressed.context.version > 3);

  response = await http('POST', `projects/${project.id}/contexts/cap/compress`, {
    prompt: '重点保留路径',
  });
  assert.equal(response.status, 200);
  compressed = (await response.json()) as ContextCompressResult;
  assert.equal(compressed.compressed, true);
  assert.deepEqual([...compressed.removed].sort(), ['initial', old.id].sort());
  assert.equal(compressed.summary?.source, 'summary');
  assert.equal(compressed.summary?.writer, '上下文压缩');
  assert.equal(compressed.summary?.text, '摘要结果');
  assert.equal(compressed.context.value.warning, undefined);
  const entries = compressed.context.value.entries;
  assert.equal(entries.length, 2);
  assert.equal(entries[0].id, compressed.summary!.id);
  assert.ok(entries.some((entry) => entry.id === pinned.id && entry.pinned === true));
  assert.equal(entries.some((entry) => entry.id === old.id), false);
  assert.ok(promptRequest);
  assert.match(requestText(promptRequest), /重点保留路径/);
  assert.match(requestText(promptRequest), /旧条目甲/);

  response = await http(
    'PUT',
    `projects/${project.id}/contexts/cap/entries/${pinned.id}`,
    { text: '更新固定条目', expectedVersion: 99 },
  );
  assert.equal(response.status, 409);
  body = await response.json();
  assert.equal(body.code, 'VERSION_CONFLICT');
  assert.equal(body.currentVersion, 1);
  response = await http(
    'PUT',
    `projects/${project.id}/contexts/cap/entries/${pinned.id}`,
    { text: '更新固定条目', expectedVersion: 1 },
  );
  assert.equal(response.status, 200);
  body = await response.json();
  assert.equal(body.entry.version, 2);
  assert.equal(body.entry.text, '更新固定条目');
  assert.equal(body.entry.pinned, true);
  response = await http(
    'DELETE',
    `projects/${project.id}/contexts/cap/entries/${pinned.id}?expectedVersion=1`,
  );
  assert.equal(response.status, 409);
  body = await response.json();
  assert.equal(body.code, 'VERSION_CONFLICT');
  assert.equal(body.currentVersion, 2);
  response = await http(
    'DELETE',
    `projects/${project.id}/contexts/cap/entries/${pinned.id}?expectedVersion=2`,
  );
  assert.equal(response.status, 200);
  body = await response.json();
  assert.equal(body.removed, pinned.id);
  assert.equal(body.context.value.entries.length, 1);

  const currentVersion = body.context.version;
  response = await http('PUT', `projects/${project.id}/contexts/cap`, {
    value: {
      name: '容量池改名',
      scope: 'project',
      capacity: 30,
      rules: { read: 'manual', write: [] },
    },
    expectedVersion: currentVersion,
  });
  assert.equal(response.status, 200);
  body = await response.json();
  assert.equal(body.version, currentVersion + 1);
  assert.equal(body.value.name, '容量池改名');
  assert.equal(body.value.capacity, 30);
  assert.equal(body.value.entries.length, 1);
  assert.equal(body.value.entries[0].source, 'summary');
  assert.equal(body.value.warning, undefined);

  response = await http('POST', `projects/${project.id}/contexts/cap/clear`, {
    confirm: false,
    scope: 'project',
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'CLEAR_CONFIRMATION_REQUIRED');
  response = await http('POST', `projects/${project.id}/contexts/cap/clear`, {
    confirm: true,
    scope: 'run',
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'SCOPE_MISMATCH');
  response = await http('POST', `projects/${project.id}/contexts/cap/clear`, {
    confirm: true,
    scope: 'project',
  });
  assert.equal(response.status, 200);
  body = await response.json();
  assert.deepEqual(body.context.value.entries, []);
  assert.equal(body.context.value.warning, undefined);

  response = await http('GET', `projects/${project.id}/contexts`);
  assert.equal(response.status, 200);
  body = await response.json();
  assert.ok(body.some((row: { id: string }) => row.id === 'cap'));
  assert.ok(body.some((row: { id: string }) => row.id === 'newone'));
  response = await http('GET', `projects/${project.id}/contexts/cap`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, 'cap');
});

test('运行池在等待/重启后保留且恢复重放不重复写入', async (t) => {
  const transport = scripted(
    answer('准备中', call('shell', { command: 'node -e "console.log(1)"' })),
  );
  const { service, project, filename, stateDir, close } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const graph = poolGraph({
    pool: {
      poolId: 'runwait',
      name: '等待池',
      scope: 'run',
      initial: 'R0',
      rules: { read: 'each', write: ['user_input', 'final_reply'] },
    },
    agents: [{ id: 'agent', name: '等待代理', access: 'readwrite' }],
  });
  const agent = graph.nodes.find((node) => node.type === 'agent')!;
  (agent.config.definition as AgentDefinition).tools = ['shell'];
  service.projects.createWorkflow(project.id, {
    id: 'wait-wf',
    value: { name: '等待流程', graph },
  });
  const started = service.startProject(project.id, {
    workflowId: 'wait-wf',
    inputs: { task: '等待任务' },
  });
  await service.idle();
  let view = service.snapshot(started.runId);
  assert.equal(view.status, 'waiting', view.reason);
  let pool = view.contexts!.find((row) => row.id === 'runwait')!;
  assert.deepEqual(
    pool.entries.map((entry) => [entry.source, entry.text]),
    [
      ['initial', 'R0'],
      ['user_input', '等待任务'],
    ],
  );
  assert.equal(service.context(project.id, 'runwait').value.entries.length, 1);
  await close();

  const resumed = scripted(answer('最终完成'));
  const next = new Service({
    filename,
    stateDir,
    defaults,
    client: (m) => ({ ...resumed.client, model: m }),
  });
  t.after(() => next.close());
  next.recover();
  const interaction = next.snapshot(started.runId).interactions[0];
  assert.equal(interaction.kind, 'shell_approval');
  next.answer(interaction.id, interaction.revision, {}, false, 'reject');
  await next.idle();
  view = next.snapshot(started.runId);
  assert.equal(view.status, 'completed', view.reason);
  pool = view.contexts!.find((row) => row.id === 'runwait')!;
  assert.deepEqual(
    pool.entries.map((entry) => [entry.source, entry.text]),
    [
      ['initial', 'R0'],
      ['user_input', '等待任务'],
      ['final_reply', '最终完成'],
    ],
  );
  assert.equal(
    pool.entries.filter((entry) => entry.text === '等待任务').length,
    1,
    '恢复重放不能重复写 user_input',
  );
  assert.equal(next.context(project.id, 'runwait').value.entries.length, 1);
});

test('未连接 Agent 的上下文节点仍初始化池与条目，节点输出引用与快照可核对', async (t) => {
  const { service, project, projectPath } = setup(t);
  const nodeTypes = types(service.ext);
  const contextType = nodeTypes.find((node) => node.type === 'context')!;
  assert.equal(contextType.title, '上下文池');
  assert.deepEqual(contextType.inputs, {});
  assert.deepEqual(contextType.outputs, {
    read: 'ContextRead',
    write: 'ContextWrite',
    readwrite: 'ContextReadWrite',
  });
  assert.equal((contextType.defaults as { scope: string }).scope, 'run');
  assert.equal((contextType.defaults as { capacity: number }).capacity, 4000);
  const graph: Graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: {} } },
      {
        id: 'pool',
        type: 'context',
        config: { poolId: 'solo', name: '独立池', scope: 'project', capacity: 100, initial: '独立初始' },
      },
      {
        id: 'out',
        type: 'end',
        config: {
          inputs: {
            read: 'ContextRead',
            write: 'ContextWrite',
            readwrite: 'ContextReadWrite',
          },
        },
      },
    ],
    edges: [
      { kind: 'data', from: ['pool', 'read'], to: ['out', 'read'] },
      { kind: 'data', from: ['pool', 'write'], to: ['out', 'write'] },
      { kind: 'data', from: ['pool', 'readwrite'], to: ['out', 'readwrite'] },
    ],
  };
  const view = await runWorkflow(service, project.id, 'solo-wf', graph);
  assert.equal(view.status, 'completed', view.reason);
  assert.deepEqual(view.output, {
    read: { pool: 'solo', access: 'read', scope: 'project' },
    write: { pool: 'solo', access: 'write', scope: 'project' },
    readwrite: { pool: 'solo', access: 'readwrite', scope: 'project' },
  });
  const pool = view.contexts!.find((row) => row.id === 'solo')!;
  assert.equal(pool.name, '独立池');
  assert.equal(pool.scope, 'project');
  assert.equal(pool.capacity, 100);
  assert.deepEqual(
    pool.entries.map((entry) => [entry.source, entry.text]),
    [['initial', '独立初始']],
  );
  assert.equal(existsSync(join(projectPath, '.weave', 'contexts', 'solo.json')), true);
  const resource = service.context(project.id, 'solo');
  assert.equal(resource.value.name, '独立池');
  assert.ok(service.contexts(project.id).some((row) => row.id === 'solo'));

  mkdirSync(join(projectPath, '.weave', 'contexts'), { recursive: true });
  writeFileSync(
    join(projectPath, '.weave', 'contexts', 'legacy.json'),
    JSON.stringify({
      format: 'weave.resource/1',
      kind: 'context',
      id: 'legacy',
      name: '旧池',
      versions: [
        {
          version: 1,
          createdAt: new Date().toISOString(),
          value: { name: '旧池', scope: 'project', content: '旧内容' },
        },
      ],
    }),
  );
  const legacy = service.context(project.id, 'legacy').value;
  assert.equal(legacy.capacity, 4000);
  assert.equal(legacy.rules.read, 'each');
  assert.deepEqual(legacy.rules.write, ['user_input', 'final_reply']);
  assert.deepEqual(
    legacy.entries.map((entry) => [entry.source, entry.text, entry.writer]),
    [['initial', '旧内容', '初始内容']],
  );
  assert.ok(readFileSync(join(projectPath, '.weave', 'contexts', 'legacy.json'), 'utf8').includes('旧内容'));
});

test('上下文工具：搜索、追加、更新、删除与读取按权限工作', async (t) => {
  const transport = scripted(
    answer('', call('context_search', { query: '种子' })),
    answer('', call('context_add', { text: '工具新增' })),
    answer('', call('context_update', { id: 'initial', text: '更新初始', expectedVersion: 1 })),
    answer('', call('context_delete', { id: 'initial', expectedVersion: 2 })),
    answer('', call('context_read', {})),
    answer('完成'),
  );
  const { service, project } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const graph = poolGraph({
    pool: {
      poolId: 'tools',
      name: '工具池',
      scope: 'project',
      initial: '种子内容',
      rules: { read: 'each', write: [] },
    },
    agents: [{ id: 'agent', name: '工具代理', access: 'readwrite' }],
  });
  const view = await runWorkflow(service, project.id, 'tools-wf', graph, { task: '使用工具' });
  assert.equal(view.status, 'completed', view.reason);
  const inv = Object.values(service.load(view.id).agents)[0].invocations[0];
  const results = inv.requests.slice(0, 5).map((step) => step.batch!.entries[0].result!);
  assert.ok(results.every((result) => result.status === 'success'));
  const data = (index: number) => results[index].status === 'success' ? results[index].data : undefined;
  assert.deepEqual(
    ((data(0) as { entries: { text: string }[] }).entries ?? []).map((entry) => entry.text),
    ['种子内容'],
  );
  assert.equal((data(1) as { entry: { text: string; source: string } }).entry.text, '工具新增');
  assert.equal((data(2) as { entry: { version: number } }).entry.version, 2);
  assert.equal((data(3) as { removed: string }).removed, 'initial');
  assert.deepEqual(
    ((data(4) as { entries: { text: string }[] }).entries ?? []).map((entry) => entry.text),
    ['工具新增'],
  );
  const entries = service.context(project.id, 'tools').value.entries;
  assert.deepEqual(entries.map((entry) => entry.text), ['工具新增']);
  assert.equal(entries[0].source, 'tool_call');
  assert.equal(entries[0].writer, '工具代理');
});

test('多上下文接口：跨权限选择返回 FORBIDDEN，合法读取仍可用', async (t) => {
  const transport = scripted(
    answer('', call('context_read', { context: 'writeCtx' })),
    answer('', call('context_add', { context: 'readCtx', text: '越权' })),
    answer('', call('context_read', { context: 'readCtx' })),
    answer('完成'),
  );
  const { service, project } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  const graph: Graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      {
        id: 'ro',
        type: 'context',
        config: { poolId: 'ro', name: '只读池', scope: 'project', initial: '可读内容', rules: { read: 'each', write: [] } },
      },
      {
        id: 'wo',
        type: 'context',
        config: { poolId: 'wo', name: '只写池', scope: 'project', initial: '只写内容', rules: { read: 'each', write: [] } },
      },
      {
        id: 'agent',
        type: 'agent',
        config: {
          definition: {
            name: '多接口代理',
            systemPrompt: '多接口',
            tools: [],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [
              { name: 'readCtx', access: 'read' },
              { name: 'writeCtx', access: 'write' },
            ],
          },
        },
      },
      { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
    ],
    edges: [
      { kind: 'data', from: ['in', 'task'], to: ['agent', 'task'] },
      { kind: 'data', from: ['ro', 'read'], to: ['agent', 'readCtx'] },
      { kind: 'data', from: ['wo', 'write'], to: ['agent', 'writeCtx'] },
      { kind: 'data', from: ['agent', 'text'], to: ['out', 'text'] },
    ],
  };
  const view = await runWorkflow(service, project.id, 'multi-wf', graph, { task: '多接口任务' });
  assert.equal(view.status, 'completed', view.reason);
  assert.equal(transport.requests.length, 4);
  const inv = Object.values(service.load(view.id).agents)[0].invocations[0];
  const results = inv.requests.slice(0, 3).map((step) => step.batch!.entries[0].result!);
  assert.equal(results[0].status, 'error');
  if (results[0].status === 'error') assert.equal(results[0].code, 'FORBIDDEN');
  assert.equal(results[1].status, 'error');
  if (results[1].status === 'error') assert.equal(results[1].code, 'FORBIDDEN');
  assert.equal(results[2].status, 'success');
  if (results[2].status === 'success')
    assert.deepEqual(
      (results[2].data as { entries: { text: string }[] }).entries.map((entry) => entry.text),
      ['可读内容'],
    );
  assert.equal(service.context(project.id, 'wo').value.entries.some((entry) => entry.text === '越权'), false);
});

test('上下文注入、工具结果、快照与 API 都过滤已登记凭据', async (t) => {
  const secret = 'fixture-secret-key-123';
  const transport = scripted(
    answer('', call('read_file', { path: 'secret.txt' })),
    answer('完成一'),
    answer('完成二'),
  );
  const { service, project, projectPath } = setup(t, {
    key: secret,
    client: (m) => ({ ...transport.client, model: m }),
  });
  writeFileSync(join(projectPath, 'secret.txt'), `token ${secret} end`);
  const graph: Graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      {
        id: 'pool',
        type: 'context',
        config: {
          poolId: 'secret',
          name: '脱敏池',
          scope: 'project',
          initial: '公开内容',
          rules: { read: 'each', write: ['tool_result', 'final_reply'] },
        },
      },
      {
        id: 'reader',
        type: 'agent',
        config: {
          definition: {
            name: '读取者',
            systemPrompt: '读取',
            tools: ['read_file'],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [{ name: 'shared', access: 'readwrite' }],
          },
        },
      },
      {
        id: 'reviewer',
        type: 'agent',
        config: {
          definition: {
            name: '复核者',
            systemPrompt: '复核',
            tools: [],
            inputs: [{ name: 'task', type: 'String', required: true }],
            contexts: [{ name: 'shared', access: 'read' }],
          },
        },
      },
      { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
    ],
    edges: [
      { kind: 'data', from: ['in', 'task'], to: ['reader', 'task'] },
      { kind: 'data', from: ['pool', 'readwrite'], to: ['reader', 'shared'] },
      { kind: 'data', from: ['reader', 'text'], to: ['reviewer', 'task'] },
      { kind: 'data', from: ['pool', 'read'], to: ['reviewer', 'shared'] },
      { kind: 'data', from: ['reviewer', 'text'], to: ['out', 'text'] },
    ],
  };
  const view = await runWorkflow(service, project.id, 'secret-wf', graph, { task: '读取密钥文件' });
  assert.equal(view.status, 'completed', view.reason);
  assert.equal(transport.requests.length, 3);
  const reviewerRequest = requestText(transport.requests[2]);
  assert.equal(reviewerRequest.includes(secret), false);
  assert.match(reviewerRequest, /\[REDACTED\]/);
  const pool = service.context(project.id, 'secret').value;
  const toolEntry = pool.entries.find((entry) => entry.source === 'tool_result')!;
  assert.ok(toolEntry);
  assert.equal(JSON.stringify(pool).includes(secret), false);
  assert.match(toolEntry.text, /\[REDACTED\]/);
  assert.equal(JSON.stringify(view.contexts).includes(secret), false);
  assert.equal(JSON.stringify(service.load(view.id).contexts).includes(secret), false);
  assert.equal(
    readFileSync(join(projectPath, '.weave', 'contexts', 'secret.json'), 'utf8').includes(secret),
    false,
  );
  const added = service.addContextEntry(project.id, 'secret', { text: `人工泄漏 ${secret}` });
  assert.equal(JSON.stringify(added).includes(secret), false);
  assert.match(added.entry.text, /\[REDACTED\]/);
  assert.equal(
    readFileSync(join(projectPath, '.weave', 'contexts', 'secret.json'), 'utf8').includes(secret),
    false,
  );
});

test('保存工作流自动创建缺失上下文池、不覆盖已有配置并校验工作流绑定', async (t) => {
  const { service, project } = setup(t);
  const graphOf = (config: Record<string, unknown>): Graph => ({
    nodes: [{ id: 'ctx', type: 'context', config }],
    edges: [],
  });
  service.upsertContext(project.id, 'keep', {
    value: {
      name: '用户配置池',
      scope: 'project',
      capacity: 50,
      initial: '用户初始',
      rules: { read: 'manual', write: [] },
    },
  });
  service.projects.createWorkflow(project.id, {
    id: 'keep-wf',
    value: {
      name: '保留配置',
      graph: graphOf({
        poolId: 'keep',
        name: '节点名称',
        scope: 'project',
        capacity: 100,
        initial: '节点初始',
      }),
    },
  });
  const kept = service.context(project.id, 'keep').value;
  assert.equal(kept.name, '用户配置池');
  assert.equal(kept.capacity, 50);
  assert.equal(kept.rules.read, 'manual');
  assert.deepEqual(kept.entries.map((entry) => entry.text), ['用户初始']);

  service.projects.createWorkflow(project.id, {
    id: 'auto-wf',
    value: {
      name: '自动创建',
      graph: graphOf({
        poolId: 'auto',
        name: '自动池',
        scope: 'workflow',
        capacity: 60,
        initial: 'W0',
        rules: { read: 'first', write: [] },
      }),
    },
  });
  const auto = service.context(project.id, 'auto').value;
  assert.equal(auto.name, '自动池');
  assert.equal(auto.scope, 'workflow');
  assert.equal(auto.workflowId, 'auto-wf');
  assert.equal(auto.capacity, 60);
  assert.equal(auto.rules.read, 'first');
  assert.deepEqual(auto.entries.map((entry) => [entry.source, entry.text]), [['initial', 'W0']]);

  assert.throws(
    () =>
      service.projects.createWorkflow(project.id, {
        id: 'other-wf',
        value: {
          name: '冲突工作流',
          graph: graphOf({ poolId: 'auto', name: '自动池', scope: 'workflow' }),
        },
      }),
    /CONTEXT_WORKFLOW_MISMATCH auto/,
  );
  assert.throws(
    () => service.projects.workflow(project.id, 'other-wf'),
    /RESOURCE_NOT_FOUND/,
  );
  assert.throws(
    () =>
      service.projects.createWorkflow(project.id, {
        id: 'bad-pool',
        value: { name: '缺池', graph: graphOf({ name: '无池' }) },
      }),
    /INVALID_CONTEXT_POOL/,
  );
  assert.throws(
    () =>
      service.projects.createWorkflow(project.id, {
        id: 'bad-rule',
        value: {
          name: '坏规则',
          graph: graphOf({ poolId: 'badrule', rules: { read: 'sometimes' } }),
        },
      }),
    /INVALID_CONTEXT/,
  );
});

test('自动写入覆盖用户输入、中间/最终回复、工具调用与工具结果', async (t) => {
  const transport = scripted(
    answer('中间正文', call('read_file', { path: 'a.txt' })),
    answer('最终回复'),
  );
  const { service, project, projectPath } = setup(t, {
    client: (m) => ({ ...transport.client, model: m }),
  });
  writeFileSync(join(projectPath, 'a.txt'), '文件内容');
  const graph = poolGraph({
    pool: {
      poolId: 'all',
      name: '全量池',
      scope: 'project',
      initial: 'I',
      rules: {
        read: 'each',
        write: ['user_input', 'intermediate_reply', 'final_reply', 'tool_call', 'tool_result'],
      },
    },
    agents: [{ id: 'agent', name: '全量代理', access: 'readwrite' }],
  });
  const agentNode = graph.nodes.find((node) => node.type === 'agent')!;
  (agentNode.config.definition as AgentDefinition).tools = ['read_file'];
  const view = await runWorkflow(service, project.id, 'all-wf', graph, { task: '任务输入' });
  assert.equal(view.status, 'completed', view.reason);
  const entries = service.context(project.id, 'all').value.entries;
  const bySource = (source: string) =>
    entries.filter((entry) => entry.source === source).map((entry) => entry.text);
  assert.deepEqual(bySource('user_input'), ['任务输入']);
  assert.deepEqual(bySource('intermediate_reply'), ['中间正文']);
  assert.deepEqual(bySource('final_reply'), ['最终回复']);
  const calls = bySource('tool_call');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /read_file/);
  assert.match(calls[0], /a\.txt/);
  const results = bySource('tool_result');
  assert.equal(results.length, 1);
  assert.match(results[0], /文件内容/);
  const intermediate = entries.find((entry) => entry.source === 'intermediate_reply')!;
  assert.match(intermediate.key ?? '', /:intermediate$/);
  const finalEntry = entries.find((entry) => entry.source === 'final_reply')!;
  assert.match(finalEntry.key ?? '', /:final$/);
  const callEntry = entries.find((entry) => entry.source === 'tool_call')!;
  const result = entries.find((entry) => entry.source === 'tool_result')!;
  assert.match(callEntry.key ?? '', /:call$/);
  assert.match(result.key ?? '', /:result$/);
});
