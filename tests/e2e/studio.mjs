import { chromium } from 'playwright';
import { once } from 'node:events';
import { mkdtemp, rm, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const tmp = await mkdtemp(join(tmpdir(), 'Weave 工作台 '));
const proj = join(tmp, 'proj');
await mkdir(proj, { recursive: true });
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
    WEAVE_STATE_DIR: join(tmp, 'state'),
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
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const nav = (name) => page.locator('.studio-nav-item').filter({ hasText: name }).first();
  const chooseDirectory = async (dialog, confirm, name) => {
    await dialog.getByRole('button', { name: '选择目录', exact: true }).click();
    const chooser = page.getByRole('dialog', { name: '选择工程目录' });
    await chooser.waitFor();
    await chooser.getByRole('button', { name, exact: true }).click();
    await chooser.getByRole('button', { name: confirm, exact: true }).click();
    await chooser.waitFor({ state: 'detached' });
    await dialog.locator('.proj-path').filter({ hasText: name }).waitFor();
  };

  await page.goto(url);
  await page.locator('.welcome').waitFor();
  await button('新建工程').click();
  const create = page.getByRole('dialog', { name: '新建工程' });
  await create.waitFor();
  await create.locator('#proj-create-name').fill('工作台验收工程');
  await chooseDirectory(create, '选择此目录', 'proj');
  await create.locator('input[name="proj-template"][value="blank"]').check();
  await create.getByRole('button', { name: '创建工程', exact: true }).click();
  await create.waitFor({ state: 'detached' });
  await page.waitForURL(/#project\/[^/]+\/workflow\/main/);
  await page.locator('.studio-shell').waitFor();
  await page.locator('.studio-tab').filter({ hasText: '主流程' }).waitFor();
  const projectId = page.url().match(/#project\/([^/]+)\//)[1];

  // 锁定“节点”卡片页后连续添加三个基础节点。
  await page.getByRole('button', { name: '锁定当前页', exact: true }).click();
  for (const name of ['用户输入', '文本模板', '结果展示']) {
    await page.locator('.studio-node-item').filter({ hasText: name }).first().click();
    await page.locator('.react-flow__node').filter({ hasText: name }).first().waitFor();
  }
  assert.equal(await page.locator('.react-flow__node').count(), 5);

  // 删除空白模板自带入口与出口，只保留“用户输入 → 文本模板 → 结果展示”。
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('.react-flow__node[data-id="start"]').click();
  await page.keyboard.press('Delete');
  await page.locator('.react-flow__node[data-id="start"]').waitFor({ state: 'detached' });
  await page.locator('.react-flow__node[data-id="end"]').click();
  await page.keyboard.press('Delete');
  await page.locator('.react-flow__node[data-id="end"]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.react-flow__node').count(), 3);

  // 解锁卡片，编辑输入名称与模板正文。
  await page.getByRole('button', { name: '取消锁定当前页', exact: true }).click();
  await page.locator('.react-flow__node').filter({ hasText: '用户输入' }).first().click();
  await page.getByLabel('输入名称').fill('称呼');
  await page.locator('.react-flow__node').filter({ hasText: '文本模板' }).first().click();
  await page.getByLabel('模板文本').fill('你好，{{称呼}}！');
  await page.getByText('当前输入：称呼 · String').waitFor();

  // 用连线表单连接两个数据端口。
  await page.locator('.studio-card-tabs').getByRole('tab', { name: '节点', exact: true }).click();
  const link = page.locator('.studio-card');
  await link.locator('select[aria-label="连线起点"]').selectOption({ label: '用户输入 · value (String)' });
  await link.locator('select[aria-label="连线终点"]').selectOption({ label: '文本模板 · 称呼 (String)' });
  await link.getByRole('button', { name: '连接', exact: true }).click();
  await link.locator('select[aria-label="连线起点"]').selectOption({ label: '文本模板 · text (String)' });
  await link.locator('select[aria-label="连线终点"]').selectOption({ label: '结果展示 · text (String?)' });
  await link.getByRole('button', { name: '连接', exact: true }).click();
  await page.locator('.studio-card .connection').first().waitFor();
  assert.equal(await page.locator('.studio-card .connection').count(), 2);

  // 保存为新版本。
  await page.locator('button[title="保存当前工作流版本"]').click();
  await page.getByText(/已保存版本 v2/).waitFor();
  await page.locator('.studio-tab').filter({ hasText: 'v2' }).waitFor();
  const stored = JSON.parse(await readFile(join(proj, '.weave', 'workflows', 'main.json'), 'utf8'));
  assert.equal(stored.versions.length, 2);
  assert.equal(stored.versions[1].value.graph.nodes.some((n) => n.type === 'start'), false);

  // 第一次运行：甲。
  const startRun = async (value) => {
    await page.locator('.studio-actions .studio-run-btn').click();
    const dialog = page.getByRole('dialog', { name: '运行工作流' });
    await dialog.waitFor();
    await dialog.getByLabel(/称呼/).fill(value);
    await dialog.getByRole('button', { name: '启动运行', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForURL(/#project\/[^/]+\/run\/[^/]+/);
    await page.locator('.run-view').waitFor();
    await page.getByText('你好，' + value + '！').waitFor();
  };
  await startRun('甲');
  await nav('工作流').click();
  await page.locator('.studio-shell').waitFor();
  await page.locator('.studio-tab').filter({ hasText: '主流程' }).waitFor();
  await startRun('乙');

  // 运行历史展示两次运行，并能重新打开其中一次。
  await nav('运行历史').click();
  await page.locator('.lib-page').waitFor();
  await page.locator('.lib-run-list .lib-row').first().waitFor();
  assert.equal(await page.locator('.lib-run-list .lib-row').count(), 2);
  assert.equal(await page.locator('.lib-run-list .lib-row').filter({ hasText: '主流程 · v2' }).count(), 2);
  await page.locator('.lib-run-list .lib-row').first().locator('.lib-run-open').click();
  await page.waitForURL(/#project\/[^/]+\/run\/[^/]+/);
  await page.locator('.run-view').waitFor();
  await page.getByText(/你好，[甲乙]！/).waitFor();

  // 节点与连线工具栏：复制、禁用、编辑、插入中转节点和断开均可撤销。
  await nav('工作流').click();
  await page.locator('.studio-tab').filter({ hasText: '主流程' }).waitFor();
  assert.equal(await page.locator('.react-flow__node').count(), 3);
  assert.equal(await page.locator('.react-flow__edge').count(), 2);
  await page.locator('.react-flow__node').filter({ hasText: '用户输入' }).first().click();
  await page.locator('.react-flow__node-toolbar').waitFor();
  await page.locator('.react-flow__node-toolbar').getByRole('button', { name: '复制', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 4);
  await page.locator('button[aria-label="撤销"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 3);
  await page.locator('.react-flow__node').filter({ hasText: '用户输入' }).first().click();
  await page.locator('.react-flow__node-toolbar').getByRole('button', { name: '禁用', exact: true }).click();
  await page.locator('.node-disabled').first().waitFor();
  await page.locator('button[aria-label="撤销"]').click();
  await page.locator('.node-disabled').waitFor({ state: 'detached' });
  await page.locator('.react-flow__edge-path').first().click({ force: true });
  await page.locator('div.react-flow__edge-toolbar').waitFor();
  await page.locator('div.react-flow__edge-toolbar').getByRole('button', { name: '编辑', exact: true }).click();
  const edgeDialog = page.getByRole('dialog', { name: '编辑连线' });
  await edgeDialog.waitFor();
  await edgeDialog.getByRole('button', { name: '取消', exact: true }).click();
  await edgeDialog.waitFor({ state: 'detached' });
  await page.locator('.react-flow__edge-path').first().click({ force: true });
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('div.react-flow__edge-toolbar button')].find(
      (item) => item.textContent?.trim() === '插入节点',
    );
    button?.click();
  });
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.react-flow__node').length === 4 &&
      document.querySelectorAll('.react-flow__edge').length === 3,
  );
  await page.locator('button[aria-label="撤销"]').click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.react-flow__node').length === 3 &&
      document.querySelectorAll('.react-flow__edge').length === 2,
  );
  await page.locator('.react-flow__edge-path').first().click({ force: true });
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('div.react-flow__edge-toolbar button')].find(
      (item) => item.textContent?.trim() === '断开',
    );
    button?.click();
  });
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 1);
  await page.locator('button[aria-label="撤销"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 2);

  // 从输出端口拖到空白处，选择兼容节点后一次创建节点与连线。
  const templateNode = page.locator('.react-flow__node').filter({ hasText: '文本模板' }).first();
  const handle = templateNode.locator('.react-flow__handle[data-handleid="text"]').first();
  const handleBox = await handle.boundingBox();
  const canvasBox = await page.locator('.flow').boundingBox();
  assert.ok(handleBox && canvasBox);
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.52, canvasBox.y + canvasBox.height * 0.72, { steps: 10 });
  await page.mouse.up();
  await page.locator('.connect-menu').waitFor();
  await page.locator('.connect-menu').getByRole('menuitem', { name: /结果展示/ }).click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.react-flow__node').length === 4 &&
      document.querySelectorAll('.react-flow__edge').length === 3,
  );
  await page.locator('button[aria-label="撤销"]').click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.react-flow__node').length === 3 &&
      document.querySelectorAll('.react-flow__edge').length === 2,
  );

  // 节点移到画布边缘后，工具栏仍可点击。
  const flowBox = await page.locator('.flow').boundingBox();
  const nodeBox = await page.locator('.react-flow__node').filter({ hasText: '用户输入' }).first().boundingBox();
  assert.ok(flowBox && nodeBox);
  await page.mouse.move(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(flowBox.x + 80, flowBox.y + 50, { steps: 8 });
  await page.mouse.up();
  await page.locator('.react-flow__node-toolbar').waitFor();
  await page.locator('.react-flow__node-toolbar').getByRole('button', { name: '编辑', exact: true }).click();
  await page.locator('button[aria-label="撤销"]').click();

  // 多标签：新建第二个工作流，草稿在标签切换后保留，可撤销/重做；放弃更改后关闭标签保留文件。
  await page.locator('button[aria-label="新建工作流"]').click();
  const newWorkflow = page.getByRole('dialog', { name: '新建工作流' });
  await newWorkflow.waitFor();
  await newWorkflow.locator('#proj-new-workflow-name').fill('旁路流程');
  await newWorkflow.getByRole('button', { name: '创建工作流', exact: true }).click();
  await newWorkflow.waitFor({ state: 'detached' });
  await page.locator('.studio-tab').filter({ hasText: '旁路流程' }).waitFor();
  page.once('dialog', (dialog) => dialog.accept('旁路流程草稿'));
  await button('工作流').click();
  await page.getByRole('menuitem', { name: '重命名当前工作流' }).click();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).waitFor();
  await page.locator('.studio-tab').filter({ hasText: '主流程' }).locator('.studio-tab-main').click();
  await page.locator('.studio-tab').filter({ hasText: '主流程' }).waitFor();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).locator('.studio-tab-main').click();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).waitFor();
  await page.locator('button[aria-label="撤销"]').click();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程' }).waitFor();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).waitFor({ state: 'detached' });
  await page.locator('button[aria-label="重做"]').click();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).waitFor();
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).locator('.studio-tab-close').click();
  const guard = page.getByRole('dialog', { name: '保存未保存的更改？' });
  await guard.waitFor();
  await guard.getByRole('button', { name: '放弃更改', exact: true }).click();
  await guard.waitFor({ state: 'detached' });
  await page.locator('.studio-tab').filter({ hasText: '旁路流程草稿' }).waitFor({ state: 'detached' });
  const workflowsAfterClose = await readFile(join(proj, '.weave', 'workflows', 'main.json'), 'utf8');
  assert.match(workflowsAfterClose, /主流程/);
  assert.equal(await page.locator('.studio-workflow-link').count(), 3); // 主流程 + 旁路流程 + 新建链接

  // 侧栏、右侧卡片与底部面板可收起并恢复。
  await page.getByRole('button', { name: '仅显示图标', exact: true }).click();
  await page.locator('.studio-sidebar[data-collapsed="true"]').waitFor();
  await page.getByRole('button', { name: '展开侧栏（图标加文字）', exact: true }).click();
  await page.locator('.studio-sidebar[data-collapsed="false"]').waitFor();
  await page.getByRole('button', { name: '收起卡片', exact: true }).click();
  await page.getByRole('button', { name: '展开右侧卡片', exact: true }).click();
  await page.locator('#studio-card').waitFor();
  await page.getByRole('button', { name: '收起底部面板', exact: true }).click();
  await page.getByRole('button', { name: '展开底部面板', exact: true }).click();
  await page.locator('.studio-bottom').waitFor();

  // 工程设置展示名称、路径与撤销不了的状态；重新检查依赖。
  await nav('工程设置').click();
  await page.getByRole('heading', { name: '工程设置' }).waitFor();
  assert.match(await page.locator('.lib-page').innerText(), /工作台验收工程/);
  assert.match(await page.locator('.lib-page').innerText(), /proj/);
  await page.getByRole('button', { name: /重新检查/ }).click();
  await page.getByText(/重新检查完成/).waitFor();

  assert.deepEqual(errors, []);
  console.log('工作台、基础节点、运行与多标签浏览器验收通过');
} finally {
  await browser?.close();
  child.kill('SIGTERM');
  await once(child, 'exit').catch(() => {});
  await rm(tmp, { recursive: true, force: true });
}
