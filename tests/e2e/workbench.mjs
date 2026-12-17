import { chromium } from 'playwright';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const tmp = await mkdtemp(join(tmpdir(), 'Weave 测试 '));
const listener = createServer().listen(0, '127.0.0.1');
await once(listener, 'listening');
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const url = 'http://127.0.0.1:' + port;
const child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.ts', '--production'], {
  env: {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    WEAVE_DB: join(tmp, 'app.db'),
    DEEPSEEK_API_KEY: '',
    PORT: String(port),
  },
  stdio: 'inherit',
});
let browser;
try {
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await sleep(100);
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  await p.goto(url + '/#legacy');
  await p.getByText('今天想完成什么？').waitFor();
  const button = (name) => p.getByRole('button', { name, exact: true });
  await button('工作流库').click();
  await button('空白工作流').click();
  await p.locator('.node-card').last().waitFor();
  await button('校验').click();
  await p.getByText('定义校验通过').waitFor();
  await button('保存版本').click();
  await p.locator('.resource-row').filter({ hasText: '新工作流' }).getByText('使用').click();
  await button('选择工作区文件夹').click();
  await button('选择当前目录').click();
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await p.locator('textarea').first().fill('保存笔记时去掉标题首尾空格');
  const attempts = [];
  await p.route('**/api/v1/runs', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    attempts.push(route.request().headers()['idempotency-key']);
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    if (attempts.length < 3) return route.abort();
    await route.fulfill({ response });
  });
  await button('启动工作流').click();
  await p.getByText(/尚未收到命令回执/).waitFor();
  await button('启动工作流').click();
  await p.locator('.state.completed').waitFor();
  assert.equal(attempts.length, 3);
  assert.equal(new Set(attempts).size, 1);
  assert.equal(await p.locator('.task-row').count(), 1);
  await p.unroute('**/api/v1/runs');
  await p.locator('.state.completed').waitFor();
  for (const width of [1181, 1179, 1101, 1099, 701, 699, 601, 599, 390]) {
    await p.setViewportSize({ width, height: 844 });
    if (width <= 700) await p.locator('.node-list').waitFor();
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
    assert.equal(await p.locator('.sidebar').isVisible(), width > 1100);
  }
  await p.reload();
  await p.locator('.node-list').waitFor();
  await p.locator('.node-list button').first().click();
  await button('读取报告').click();
  await p.locator('dialog').waitFor();
  await p.keyboard.press('Escape');
  await p.setViewportSize({ width: 1280, height: 800 });
  await button('工作流库').click();
  const graph = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: {} } },
      {
        id: 'q',
        type: 'tool',
        config: {
          name: 'ask_user',
          arguments: { questions: [{ type: 'text', question: '是否拒绝空标题？' }] },
        },
      },
      {
        id: 'extra',
        type: 'tool',
        config: {
          name: 'ask_user',
          arguments: { questions: [{ type: 'text', question: '去掉首尾空格吗？' }] },
        },
      },
      { id: 'out', type: 'end', config: { inputs: { text: 'String', other: 'String' } } },
    ],
    edges: [
      { kind: 'control', from: 'in', to: 'q' },
      { kind: 'control', from: 'in', to: 'extra' },
      { kind: 'data', from: ['extra', 'text'], to: ['out', 'other'] },
      { kind: 'data', from: ['q', 'text'], to: ['out', 'text'] },
    ],
  };
  await p
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: '问题.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(graph)),
    });
  await button('保存版本').click();
  await p.locator('.resource-row').filter({ hasText: '问题.json' }).getByText('使用').click();
  await button('启动工作流').click();
  await button('2 待处理').click();
  await p.getByLabel('是否拒绝空标题？').fill('拒绝保存');
  const selectTask = (id) => p.locator('.pending-panel > .row button').filter({ hasText: id }).click();
  await selectTask('extra');
  await p.getByLabel('去掉首尾空格吗？').fill('去掉');
  await button('收起').click();
  await selectTask('extra');
  assert.equal(await p.getByLabel('去掉首尾空格吗？').inputValue(), '去掉');
  await button('提交回答').click();
  await button('1 待处理').click();
  assert.equal(await p.getByLabel('是否拒绝空标题？').inputValue(), '拒绝保存');
  const second = await p.context().newPage();
  await second.goto(p.url());
  await second.getByRole('button', { name: '1 待处理', exact: true }).click();
  await second.getByLabel('是否拒绝空标题？').fill('未保存的意见');
  await button('保存草稿').click();
  await second.getByText(/其他窗口已保存/).waitFor({ timeout: 6000 });
  assert.equal(await second.getByLabel('是否拒绝空标题？').inputValue(), '未保存的意见');
  assert.equal(await second.getByRole('button', { name: '提交回答' }).isDisabled(), true);

  await p.getByText('草稿已保存').waitFor();
  await p.reload();
  await button('1 待处理').click();
  assert.equal(await p.getByLabel('是否拒绝空标题？').inputValue(), '拒绝保存');
  await button('提交回答').click();
  await p.locator('.state.completed').waitFor();
  const conflict = second.getByLabel('待办冲突');
  await conflict.getByText('已生效的回答').waitFor({ timeout: 5000 });
  assert.match(await conflict.innerText(), /未保存的意见/);
  assert.match(await conflict.innerText(), /拒绝保存/);
  assert.equal(await second.getByRole('button', { name: '提交回答' }).count(), 0);
  await conflict.getByText('关闭提示').click();
  await conflict.waitFor({ state: 'hidden' });
  await second.close();
  await button('工作流库').click();
  const layer = {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String', count: 'Number?' } } },
      { id: 'out', type: 'end', config: { inputs: { task: 'String' } } },
    ],
    edges: [{ kind: 'data', from: ['in', 'task'], to: ['out', 'task'] }],
  };
  const outer = structuredClone(layer);
  outer.nodes.push({ id: 'nested', type: 'subgraph', label: '内部', config: { graph: layer } });
  outer.edges = [
    { kind: 'data', from: ['in', 'task'], to: ['nested', 'task'] },
    { kind: 'data', from: ['nested', 'task'], to: ['out', 'task'] },
  ];
  const layout = { in: { x: 35, y: 70 }, 'nested/in': { x: 0, y: 0 } };
  const upload = p.locator('input[type=file]').first();
  await upload.setInputFiles({
    name: '子图.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ name: '嵌套验证', graph: outer, layout })),
  });
  await p.locator('.react-flow__minimap rect').first().waitFor();
  const pane = p.locator('.react-flow__pane');
  await pane.click({ button: 'right', position: { x: 40, y: 40 } });
  await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '搜索节点');
  await p.getByLabel('搜索节点').fill('条件');
  await p.locator('.palette').first().click();
  await p.getByText('节点属性', { exact: true }).waitFor();
  await button('撤销').click();
  await button('重做').click();
  await p.keyboard.press('Control+z');
  await p.getByText('3 个节点 · 2 条连线').waitFor();
  await button('重新布局').click();
  await button('重新布局').waitFor();
  await p.getByText('布局失败，已保留当前坐标。').waitFor({ state: 'hidden' });
  await button('撤销').click();
  await p.locator('[data-id="in"] strong').click();
  await p.locator('[data-id="nested"] strong').click({ modifiers: ['Control'] });
  await p.getByText('已选 2 个节点').waitFor();
  await p.keyboard.press('Control+c');
  await p.keyboard.press('Control+v');
  await p.getByText('5 个节点 · 3 条连线').waitFor();
  await p.keyboard.press('Control+z');
  await p.getByText('3 个节点 · 2 条连线').waitFor();
  await p.locator('[data-id="nested"] strong').dblclick();
  await p.getByText('2 个节点 · 1 条连线').waitFor();
  await button('嵌套验证 /').click();
  await p.getByText('3 个节点 · 2 条连线').waitFor();
  await button('列表').click();
  await p.locator('.node-list button').filter({ hasText: '内部' }).click();
  await button('进入子图').click();
  await button('移除连线 1').click();
  await button('校验').click();
  await button('定位问题').click();
  await p.getByText('节点属性', { exact: true }).waitFor();
  await button('连线').click();
  await p.getByLabel('连线起点').selectOption('in/count');
  await p.getByLabel('连线终点').selectOption('out/task');
  await button('连接').press('Enter');
  await p.getByText(/in.count 输出为 Number.*out.task 需要 String/).waitFor();
  await p.getByLabel('连线起点').selectOption('in/task');
  await button('连接').press('Enter');
  await button('校验').click();
  await p.getByText('定义校验通过').waitFor();
  const card = p.locator('.react-flow__node[data-id="in"] strong');
  await card.waitFor();
  await card.hover();
  const box = await card.boundingBox();
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2 + 45, box.y + box.height / 2 + 30, { steps: 8 });
  await p.mouse.up();
  const downloaded = p.waitForEvent('download');
  await button('导出 JSON').click();
  const data = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'));
  assert.deepEqual(data.graph, outer);
  assert.deepEqual(data.layout.in, layout.in);
  assert.notDeepEqual(data.layout['nested/in'], layout['nested/in']);
  await button('保存版本').click();
  await p.locator('.resource-row').filter({ hasText: '嵌套验证' }).getByText('使用').click();
  await p.getByLabel('task', { exact: true }).fill('嵌套图验证');
  await button('启动工作流').click();
  await p.locator('.state.completed').waitFor();
  assert.deepEqual(errors, []);
  console.log('通过：图编辑、目录、任务、断点、重连、草稿和回答');
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
  await rm(tmp, { recursive: true, force: true });
}
