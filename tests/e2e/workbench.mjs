import { chromium } from 'playwright';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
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
  await p.goto(url);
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
