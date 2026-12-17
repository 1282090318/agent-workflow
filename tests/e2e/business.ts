import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { resolve, join } from 'node:path';
import { mkdtempSync, existsSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import express from 'express';
import { Service, createHttp, defaultGrants } from '@weave/core';
import { executionModel } from '../fixtures/execution';
import { candidate, review, design, selection } from '../fixtures/business';
import { model, scripted, answer, call } from '../fixtures/model';
import { repositoryFixture } from '../fixtures/git';
const root = mkdtempSync(join(tmpdir(), 'Weave 浏览器 ')),
  dir = join(root, '笔记应用与编辑器');
mkdirSync(dir);
const { git } = repositoryFixture(dir);
writeFileSync(
  join(dir, 'preview.html'),
  `<!doctype html>
<h1>受审 HTML</h1>
<img src="/api/v1/session?delivery-preview-probe">
<script>document.querySelector('h1').textContent = document.cookie || '脚本已执行'</script>`,
);
git('add', 'preview.html');
git('commit', '-m', 'preview fixture');
const base = git('rev-parse', 'HEAD');
const fixture = executionModel();
const [opening, first, summary, finish] = candidate();
const { client } = scripted(
  answer('', call('ask_user', { questions: [{ type: 'text', question: '遇到全空格标题怎么办？' }] })),
  opening,
  first,
  answer('', selection()),
  answer('第二次发言。全空格时拒绝保存，原笔记保持不变。'),
  summary,
  finish,
  ...review(),
  ...design(),
  ...candidate(),
  ...review(),
  ...design(),
  answer('', call('shell', { command: 'echo reject > rejected.txt' })),
  answer('', call('shell', { command: 'echo allow > allowed.txt' })),
  answer('', call('shell', { command: 'echo automatic > automatic.txt' })),
  answer('完成验证'),
);
const s = new Service({
  templates: resolve('templates'),
  filename: join(root, 'db'),
  worktrees: join(root, 'trees'),
  client: (m) => {
    const send: typeof client.stream = async (request) =>
      request.tools?.some((t) =>
        ['finalize_plan', 'submit_task_result', 'submit_integration', 'submit_review'].includes(t.name),
      )
        ? fixture.send(request)
        : client.stream(request);
    return { model: m, stream: send, complete: send };
  },
  defaults: {
    provider: { name: 'fixture', baseURL: model.baseURL, protocol: 'chat' },
    model: {
      name: 'fixture',
      providerId: 'default',
      id: 'fixture',
      window: model.window,
      maxOutput: model.maxOutput,
    },
  },
});
const w = s.library.publish('workspaces', {
  name: '团队资料 / 笔记应用与编辑器 / 标题保存和展示一致性验证工作区',
  path: dir,
  grants: defaultGrants,
});
const fresh = join(root, '未建仓库');
mkdirSync(fresh);
const empty = s.library.publish('workspaces', { name: '新目录', path: fresh, grants: defaultGrants });
const localGit = (...args: string[]) => execFileSync('git', args, { cwd: fresh, encoding: 'utf8' }).trim();
const app = createHttp(s);
app.use(express.static(resolve('dist')));
const server = app.listen(0, '127.0.0.1');
let previewProbes = 0;
server.prependListener('request', (request) => {
  if (request.url === '/api/v1/session?delivery-preview-probe') previewProbes++;
});
await once(server, 'listening');
const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const p = await browser.newPage({
  locale: 'zh-CN',
  timezoneId: 'UTC',
  viewport: { width: 1440, height: 900 },
});
const capture = async (name: string) => {
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const size = p.viewportSize()!;
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), size.width);
  if (process.env.WEAVE_SCREENSHOTS) {
    mkdirSync(process.env.WEAVE_SCREENSHOTS, { recursive: true });
    // Mask only dynamic text ranges while keeping the real line wrapping.
    await p.evaluate(() => {
      const dynamic = new Highlight();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        for (const m of (node.textContent ?? '').matchAll(
          /[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{40,64}|weave-[0-9a-f-]+-v\d+|\d{1,2}:\d{2}:\d{2}|Weave 浏览器 \w+/gi,
        )) {
          const range = new Range();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          dynamic.add(range);
        }
      }
      CSS.highlights.set('dynamic', dynamic);
    });
    await p.screenshot({
      style: '::highlight(dynamic){color:transparent;background-color:#dbe5e4}',
      mask: [p.locator('select[aria-label="展开版本"]')],
      maskColor: '#dbe5e4',
      path: join(process.env.WEAVE_SCREENSHOTS, name + '-' + size.width + 'x' + size.height + '.png'),
      animations: 'disabled',
      caret: 'hide',
    });
  }
};
const errors: string[] = [];
p.on('pageerror', (e) => errors.push(e.message));
p.setDefaultTimeout(10000);
const button = (name: string) => p.getByRole('button', { name, exact: true });
const tab = (name: string) => p.getByRole('tab', { name, exact: true });
try {
  await p.clock.setFixedTime(new Date('2026-12-16T10:00:00Z'));
  await p.goto(url + '/#legacy');
  assert.equal(await p.locator('.sidebar').evaluate((e) => e.getBoundingClientRect().width), 280);
  await button('折叠侧栏').click();
  await p.getByLabel('外观主题').selectOption('dark');
  await p.reload();
  await button('展开侧栏').waitFor();
  assert.equal(await p.locator('.sidebar').isVisible(), false);
  assert.equal(await p.locator('html').getAttribute('data-theme'), 'dark');
  await button('展开侧栏').click();
  await capture('home-dark');
  await p.getByLabel('外观主题').selectOption('system');
  await p.emulateMedia({ colorScheme: 'light' });
  await p.getByLabel('切换工作区').selectOption(empty.id);
  await p.getByLabel('brief').fill('保留这段草稿');
  await button('初始化仓库').waitFor();
  assert.equal(await button('启动工作流').isDisabled(), true);
  await button('仅分析需求').click();
  assert.equal(await button('启动工作流').isEnabled(), true);
  await button('完成项目').click();
  p.once('dialog', (d) => d.dismiss());
  await button('初始化仓库').click();
  assert.equal(existsSync(join(fresh, '.git')), false);
  p.once('dialog', (d) => d.accept());
  await button('初始化仓库').click();
  await button('创建首次提交').waitFor();
  localGit('config', 'user.name', 'Weave Fixture');
  localGit('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(fresh, '暂存.md'), 'first');
  writeFileSync(join(fresh, '保留.md'), 'local');
  localGit('add', '暂存.md');
  await button('重新检查 Git').click();
  await p.getByText('暂存.md', { exact: true }).waitFor();
  p.once('dialog', (d) => d.accept());
  await button('创建首次提交').click();
  await p.getByText('有未提交的修改').waitFor();
  assert.equal(localGit('-c', 'core.quotePath=false', 'ls-tree', '--name-only', 'HEAD'), '暂存.md');
  assert.equal(await p.getByLabel('brief').inputValue(), '保留这段草稿');
  await p.getByLabel('切换工作区').selectOption(w.id);
  await p.getByText('工作区干净').waitFor();
  assert.equal(await button('完成项目').getAttribute('aria-pressed'), 'true');
  await p.getByLabel('brief').fill('保存笔记时去掉标题首尾空格');
  await p.route('**/api/v1/directories?*', (route) =>
    route.fulfill({ status: 400, json: { message: '无法读取示例目录' } }),
  );
  for (const [width, height] of [
    [1440, 900],
    [1180, 820],
  ]) {
    await p.setViewportSize({ width, height });
    await capture('home');
    await button('选择工作区文件夹').click();
    await p.getByText('无法读取示例目录').waitFor();
    await capture('directory');
    await p.keyboard.press('Escape');
    await p.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal(await p.getByLabel('brief').inputValue(), '保存笔记时去掉标题首尾空格');
  }
  await p.unroute('**/api/v1/directories?*');
  const separator = p.getByRole('separator', { name: '调整侧栏宽度' });
  await separator.press('Home');
  assert.equal(await p.locator('.sidebar').evaluate((e) => e.getBoundingClientRect().width), 140);
  await separator.press('ArrowRight');
  assert.equal(await p.locator('.sidebar').evaluate((e) => e.getBoundingClientRect().width), 156);
  await p.setViewportSize({ width: 1440, height: 900 });
  await separator.press('End');
  assert.equal(await p.locator('.sidebar').evaluate((e) => e.getBoundingClientRect().width), 440);
  await p.reload();
  assert.equal(await p.locator('.sidebar').evaluate((e) => e.getBoundingClientRect().width), 440);
  await p.getByLabel('brief').fill('保存笔记时去掉标题首尾空格');

  await button('启动工作流').click();
  await button('1 待处理').click();
  await p.getByLabel('遇到全空格标题怎么办？').fill('拒绝保存');
  await p.setViewportSize({ width: 390, height: 844 });
  await capture('discussion');
  s.events.close();
  await p.getByText('正在重新连接').waitFor();
  assert.equal(await button('提交回答').isDisabled(), true);
  await p.locator('.state.waiting').filter({ hasText: '等待中' }).waitFor();
  assert.equal(await p.getByLabel('遇到全空格标题怎么办？').inputValue(), '拒绝保存');
  await button('提交回答').click();
  await p.locator('.state.completed').waitFor();
  await tab('讨论').click();
  await p.locator('.topic').last().getByText('独立测试', { exact: true }).waitFor();
  await p.setViewportSize({ width: 1100, height: 800 });
  await capture('discussion');
  await p.locator('.topic').filter({ hasText: '第二次发言' }).locator('summary').first().click();
  await p.locator('.topic article').filter({ hasText: '第二次发言' }).getByText('报告').click();
  await p.locator('dialog summary').first().waitFor();
  assert.equal(await p.locator('dialog summary').filter({ hasText: '角色调用' }).count(), 1);
  await p.locator('dialog > details > summary').first().click();
  assert.match(await p.locator('dialog').innerText(), /第二次发言/);
  await p.keyboard.press('Escape');
  const speech = p.locator('.topic article').filter({ hasText: '第二次发言' });
  await speech.getByText('定位节点').click();
  await button('读取报告').waitFor();
  await tab('讨论').click();
  await speech.waitFor();
  await p.locator('.run-options > summary').click();
  await button('另存为模板').waitFor();
  await p.keyboard.press('Escape');
  await tab('交付').click();
  await p.getByText('已发布设计 · v1', { exact: true }).waitFor();
  const runId = p.url().split('/').at(-1)!;
  const files = s.snapshot(runId).artifacts;
  const out = files.find((a) => a.value.kind === 'design')!;
  writeFileSync(String(out.value.path), '手工保留');
  await p.locator('.outcome').filter({ hasText: 'design.md' }).getByText('重试导出').click();
  await button('保留本地文件').waitFor();
  await p.setViewportSize({ width: 1440, height: 900 });
  await capture('conflict');
  await button('保留本地文件').click();
  await p.getByText(/已保留 · v1/).waitFor();
  assert.equal(readFileSync(String(out.value.path), 'utf8'), '手工保留');
  await p.getByText('打开自动交接的执行任务').click();
  await button('1 待处理').click();
  await p.getByText('仅使用已提交的 HEAD', { exact: true }).click();
  await button('提交回答').click();
  await p.getByRole('button', { name: /确认执行计划/ }).click();
  await p.getByText(/依赖 T1、T2/).waitFor();
  await p.getByText('批准', { exact: true }).click();
  await capture('approval');
  await button('提交回答').click();
  await p.locator('.state.completed').waitFor();
  await tab('交付').click();
  await p.getByText('独立审查通过').waitFor();
  await p.locator('.outcome summary').filter({ hasText: 'AC-1' }).click();
  await button('查看证据 1').click();
  const step = p.locator('dialog > details > summary');
  await step.first().waitFor();
  assert.equal(await step.count(), 1);
  await step.first().click();
  await p.locator('dialog summary').filter({ hasText: 'read_file' }).click();
  await p.getByRole('heading', { name: '实际回填', exact: true }).waitFor();
  assert.match(await p.locator('dialog').innerText(), /save\.ts/);
  await p.keyboard.press('Escape');
  const executionId = p.url().split('/').at(-1)!;
  const result = s.snapshot(executionId).output!.delivery as { branch: string; sha: string };
  assert.equal(git('rev-parse', result.branch), result.sha);
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.equal(s.db.runs().length, 2);
  assert.equal(await button('应用到当前分支').isDisabled(), true);
  await button('差异').click();
  await p.locator('.review-file pre').filter({ hasText: 'diff --git' }).waitFor();
  const [download] = await Promise.all([
    p.waitForEvent('download'),
    p.getByText('下载 ZIP', { exact: true }).click(),
  ]);
  assert.equal(
    readFileSync(await download.path())
      .subarray(0, 2)
      .toString(),
    'PK',
  );
  await button('preview.html').click();
  await button('隔离预览').click();
  const preview = p.frameLocator('iframe[title="隔离预览 · preview.html"]').locator('h1');
  assert.equal(await preview.textContent(), '受审 HTML');
  assert.equal(await preview.evaluate(() => window.origin), 'null');
  assert.equal(previewProbes, 0);
  assert.equal(await p.locator('iframe[title="隔离预览 · preview.html"]').getAttribute('sandbox'), '');
  await tab('调用轨迹').click();
  await tab('交付').click();
  await p.locator('iframe[title="隔离预览 · preview.html"]').waitFor();
  await capture('delivery');
  await p.setViewportSize({ width: 600, height: 800 });
  await capture('delivery');
  await tab('执行画布').click();
  await p.getByLabel('展开版本').selectOption({ index: 1 });
  for (const [width, height] of [
    [700, 900],
    [1440, 900],
  ]) {
    await p.setViewportSize({ width, height });
    if (width <= 700) await p.locator('.node-list').waitFor();
    else await p.locator('.node-card').first().waitFor();
    if (width === 700) await p.locator('.node-list button').filter({ hasText: 'Agent · save.ts' }).click();
    await capture('parallel');
    if (width === 700) {
      await button('读取报告').click();
      await p.locator('dialog > details > summary').first().click();
      await capture('report');
      await p.keyboard.press('Escape');
    }
  }
  await button('列表').click();
  await p.locator('.node-list button').filter({ hasText: 'Agent · save.ts' }).click();
  await button('读取报告').click();
  await p.locator('dialog details').first().waitFor();
  await p.locator('dialog details summary').first().click();
  await capture('report');
  const selected = await p.getByLabel('展开版本').inputValue();
  const summary = await p.locator('dialog details summary').first().innerText();
  await p.reload();
  await p.locator('dialog details').first().waitFor();
  assert.equal(await p.getByLabel('展开版本').inputValue(), selected);
  assert.equal(await p.locator('dialog details summary').first().innerText(), summary);
  await p.keyboard.press('Escape');
  await p.locator('.task-row:not(.is-active)').first().click();
  await p.waitForURL('**/#run/' + runId);
  await tab('交付').waitFor();
  assert.equal(await tab('交付').getAttribute('aria-selected'), 'true');
  await p.locator('.task-row:not(.is-active)').first().click();
  await p.waitForURL('**/#run/' + executionId);
  await button('读取报告').waitFor();
  assert.equal(await tab('执行画布').getAttribute('aria-selected'), 'true');
  assert.equal(await p.getByLabel('展开版本').inputValue(), selected);
  await button('新建任务').click();
  await button('自定义工作流').click();
  await p.getByLabel('选择工作流').selectOption('task-execution');
  await button('导入外部设计').click();
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: '导入.md', mimeType: 'text/markdown', buffer: Buffer.from('校验标题') });
  await p.getByLabel('验收条件，每行一项').fill('全空白时不允许保存');
  await button('保存内部版本').click();
  await p.getByRole('option', { name: /导入 · v1/ }).waitFor({ state: 'attached' });
  await button('启动工作流').click();
  await button('1 待处理').click();
  await p.getByText('仅使用已提交的 HEAD', { exact: true }).click();
  await button('提交回答').click();
  await p.getByRole('button', { name: /确认执行计划/ }).click();
  await p.getByText('批准', { exact: true }).click();
  await button('提交回答').click();
  await p.locator('.state.completed').waitFor();
  await tab('交付').click();
  await p.getByText('独立审查通过').waitFor();
  assert.equal(s.db.runs().length, 3);
  await button('新建任务').click();
  await button('仅分析需求').click();
  assert.equal(await p.getByLabel('完成后交接').count(), 0);
  await p.getByLabel('brief').fill('独立核验标题规则');
  await p.getByLabel('brief').press('Control+Enter');
  await p.locator('.state.completed').waitFor();
  await tab('交付').click();
  await p.getByText('已发布设计 · v1', { exact: true }).waitFor();
  assert.equal(await p.getByText('打开自动交接的执行任务').count(), 0);
  assert.equal(s.db.runs().length, 4);
  await p.setViewportSize({ width: 1280, height: 800 });
  await button('工作流库').click();
  await p.locator('.resource-row').filter({ hasText: '需求分析' }).getByText('复制编辑').click();
  await button('列表').click();
  await p.locator('.node-list button[data-id=analysis]').filter({ hasText: '需求讨论与独立审查' }).click();
  await p.getByLabel('每题发言上限').fill('3');
  await button('校验').click();
  await p.getByText('定义校验通过').waitFor();
  await capture('editor');
  await button('折叠侧栏').click();
  await button('画布').click();
  await p.locator('.react-flow__minimap rect').first().waitFor();
  await p.getByLabel('外观主题').selectOption('dark');
  await capture('canvas-dark');
  await p.getByLabel('外观主题').selectOption('light');
  await capture('canvas');
  const card = p.locator('.react-flow__node[data-id=analysis]');
  const overview = await card.boundingBox();
  assert.ok(overview && overview.width > 110);
  await button('定位').click();
  await p.waitForFunction(
    () =>
      document.querySelector('.react-flow__node[data-id=analysis]')!.getBoundingClientRect().width > 240,
  );
  await capture('canvas-detail');
  await button('列表').click();
  await button('画布').click();
  await card.waitFor();
  assert.ok((await card.boundingBox())!.width > 240);
  await button('展开侧栏').click();
  await p.setViewportSize({ width: 390, height: 844 });
  await capture('editor');
  // Keep exports in this disposable fixture, but remove them from Git's untracked list.
  writeFileSync(join(dir, '.git', 'info', 'exclude'), '/.weave/\n');
  assert.equal(git('status', '--porcelain'), '');
  const application = await browser.newPage({ locale: 'zh-CN' });
  application.setDefaultTimeout(10000);
  await application.goto(url + '/#legacy');
  await application.goto(url + '/#run/' + executionId);
  const apply = application.getByRole('button', { name: '应用到当前分支' });
  application.once('dialog', (d) => d.dismiss());
  await apply.click();
  assert.equal(git('rev-parse', 'HEAD'), base);
  application.once('dialog', (d) => d.accept());
  await apply.click();
  await application.getByText('当前分支已包含成果', { exact: true }).waitFor();
  assert.equal(git('rev-parse', 'HEAD'), result.sha);
  await application.close();
  const flow = s.library.publish('workflows', {
    name: '本机审批',
    graph: {
      nodes: [
        { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
        {
          id: 'a',
          type: 'agent',
          config: { definition: { name: '本机验证', systemPrompt: '测试', tools: ['shell'] } },
        },
        { id: 'out', type: 'end', config: { inputs: { text: 'String' } } },
      ],
      edges: [
        { kind: 'data', from: ['in', 'task'], to: ['a', 'task'] },
        { kind: 'data', from: ['a', 'text'], to: ['out', 'text'] },
      ],
    },
  });
  const { runId: shellRun } = s.start({
    workspaceId: empty.id,
    workflowId: flow.id,
    inputs: { task: '测试审批' },
  });
  await s.idle();
  await p.goto(url + '/#run/' + shellRun);
  await p.reload();
  await p.locator('.shell-approval').filter({ hasText: 'rejected.txt' }).waitFor();
  await p.keyboard.press('Escape');
  await button('1 条 Shell 审批').waitFor();
  assert.equal(existsSync(join(fresh, 'rejected.txt')), false);
  await p.getByLabel('更多运行操作').click();
  await button('取消运行').waitFor();
  await p.keyboard.press('Escape');
  await p.reload();
  await button('拒绝').click();
  await p.locator('.shell-approval').filter({ hasText: 'allowed.txt' }).waitFor();
  await p.getByLabel('本次运行后续 Shell 命令无需审批').check();
  await capture('shell');
  await button('允许执行').click();
  await p.locator('.state.completed').waitFor();
  assert.equal(existsSync(join(fresh, 'rejected.txt')), false);
  assert.equal(existsSync(join(fresh, 'allowed.txt')), true);
  assert.equal(existsSync(join(fresh, 'automatic.txt')), true);
  await p.getByLabel('更多运行操作').click();
  await button('删除历史').waitFor();
  await button('另存为模板').click();
  await p.getByRole('heading', { name: '编辑工作流' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('通过主题与侧栏、Git 初始化、群聊与交接、审批、受审文件、隔离预览、确认快进和模块编辑');
} catch (e) {
  console.error(errors, (await p.locator('body').innerText()).slice(0, 1500));
  throw e;
} finally {
  await browser.close();
  server.close();
  await s.close();
  rmSync(root, { recursive: true, force: true });
}
