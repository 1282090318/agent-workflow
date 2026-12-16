import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const time = '2026-12-16T10:00:00Z';
const path = '/demo/notes/团队资料/笔记应用与编辑器/标题保存和展示一致性验证工作区';
const goal = '保存笔记时去掉标题首尾空格';
const tasks = ['analysis', 'execution'].map((kind, i) => ({
  kind,
  runId: kind,
  workspaceId: 'notes',
  workspacePath: path,
  title: i ? '并行验证标题' : goal,
  phase: i ? 'executing' : 'discussing',
  status: i ? 'running' : 'waiting',
  done: false,
}));
const agents = ['保存逻辑', '展示逻辑'].map((role, i) => ({ id: 'check' + i, role, task: goal, prompt: '' }));
const graph = {
  revision: 1,
  graphVersion: 'demo',
  agents,
  instances: agents.map((a) => ({ ...a, agentId: a.id, id: 'execution/exec/1/' + a.id })),
  maxRoundsPerTopic: 3,
  nodes: [
    { id: 'planner', kind: 'planner', state: 'done' },
    ...agents.map(({ id, role }) => ({
      id,
      agentId: id,
      kind: 'executor',
      label: role,
      state: 'active',
    })),
  ],
  edges: agents.map(({ id }) => ({ from: 'planner', to: id })),
};
const discussion = [
  { id: 'topic', kind: 'agenda', topics: ['空标题'], speakerId: 'host', pass: 1, stage: 'design' },
  {
    id: 'speech',
    kind: 'speech',
    speakerId: 'check0',
    pass: 1,
    stage: 'design',
    text:
      '### 保存前校验\n\n' +
      '先调用 `trim()`，再检查 **空标题**。请确认是否拒绝保存并保留编辑内容。\n\n'.repeat(5),
  },
];
const questions = [
  { id: 'empty', kind: 'business', question: '空标题是否拒绝保存？' },
  { id: 'read', kind: 'tool_approval', question: '允许读取示例笔记吗？', command: 'cat notes.md', cwd: path },
].map((q) => ({ ...q, runId: 'analysis' }));
const entries = [1, 2].map((id) => ({
  id,
  time,
  kind: 'node',
  phase: 'executing',
  round: 1,
  agentId: 'check0',
  title: '第' + id + '次发言',
  detail: id === 1 ? '检查保存入口' : '补充纯空格用例',
}));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
console.log(browser.version());
try {
  const page = await browser.newPage({ locale: 'zh-CN', timezoneId: 'UTC', reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(time));
  await page.addInitScript(
    (path) =>
      sessionStorage.setItem(
        'weave-tasks-workspace-v1',
        JSON.stringify({ workspaceId: 'notes', path, gitReady: true }),
      ),
    path,
  );
  await page.route('**/api/**', (route) => {
    const [, , resource, id, part] = new URL(route.request().url()).pathname.split('/');
    if (resource === 'workspaces') return route.fulfill({ status: 403, json: { error: '无法读取示例目录' } });
    const task = tasks.find((t) => t.runId === id);
    const json =
      resource === 'tasks'
        ? tasks
        : part === 'graph'
          ? graph
          : part === 'questions'
            ? id === 'analysis'
              ? questions
              : []
            : part === 'logs'
              ? { entries, more: false, status: 'running' }
              : {
                  ...task,
                  round: 1,
                  revision: 1,
                  graphVersion: 'demo',
                  conversation: { request: goal, questions: [], discussion },
                };
    return route.fulfill({ json });
  });
  const open = async (width, height, index) => {
    await page.setViewportSize({ width, height });
    await page.goto(process.env.BASELINE_URL || 'http://127.0.0.1:4317');
    await page.addStyleTag({
      content: '*,*::before,*::after{transition:none!important;animation:none!important}',
    });
    await page.locator('.task-row').last().waitFor({ state: 'attached' });
    if (index !== undefined) {
      const menu = page.getByLabel('打开任务列表');
      if (await menu.isVisible()) await menu.click();
      await page.locator('.task-row').nth(index).click();
    }
  };
  const capture = async (name) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const { width, height } = page.viewportSize();
    await page.screenshot({
      path: 'tests/e2e/baseline/' + name + '-' + width + 'x' + height + '.png',
      animations: 'disabled',
      caret: 'hide',
    });
  };
  for (const size of [
    [1440, 900],
    [1180, 820],
  ]) {
    await open(...size);
    const input = page.locator('textarea');
    await input.fill(goal);
    await capture('home');
    await page.getByLabel('选择工作区文件夹').click();
    await page.getByText('无法读取示例目录').waitFor();
    assert.equal(await input.inputValue(), goal);
    await capture('directory');
  }
  for (const size of [
    [1100, 800],
    [390, 844],
  ]) {
    await open(...size, 0);
    await page.getByText('空标题是否拒绝保存？').waitFor();
    await capture('discussion');
  }
  for (const size of [
    [1440, 900],
    [700, 900],
  ]) {
    await open(...size, 1);
    const node = page
      .locator('.react-flow__node, .execution-list button')
      .filter({ hasText: '保存逻辑' })
      .first();
    await node.click();
    await page.getByText('节点报告', { exact: true }).waitFor();
    await capture('parallel');
    await page.getByText('读取报告', { exact: true }).click();
    await page.getByText('第2次发言', { exact: false }).first().waitFor();
    await capture('report');
  }
  for (const width of [1181, 1179, 1101, 1099, 701, 699, 601, 599]) {
    await open(width, 900, width < 800 ? 1 : undefined);
    assert.equal(await page.locator('.sidebar').isVisible(), width > 1100);
    if (width > 1100)
      assert.equal(
        await page.locator('.home-inner').evaluate((e) => e.clientWidth),
        width > 1180 ? 720 : 680,
      );
    if (width < 800) {
      await page.locator('.exec-body').waitFor();
      assert.equal(
        await page.locator('.exec-body').evaluate((e) => getComputedStyle(e).flexDirection),
        width < 700 ? 'column' : 'row',
      );
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
} finally {
  await browser.close();
}
