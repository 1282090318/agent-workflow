# 织序重构验收记录

2026-12-16 在 Linux x86_64、Node.js 24.24.0、npm 11.21.3、Git 2.53.0 和 Chromium 158.0.8127.18 上执行。范围按[路线](../plan/roadmap.md)和[回归矩阵](../plan/testing/README.md)整理。使用方法见[项目说明](../README.md)。

## 复跑

```sh
npm ci
npm run build
npm test
npm run test:reference
npm run verify-notes
npx playwright install chromium
WEAVE_SCREENSHOTS=/tmp/weave-screens npm run test:e2e
```

`npm run build` 包含类型、工作区依赖方向、私有包入口和 README 检查。浏览器已安装时可以省略安装命令。用例使用独立临时目录、SQLite 文件、Git 仓库和脚本化模型。生产入口测试将默认密钥置空。真实服务调用单独记在[供应商实测](live/README.md)。

## 实际结果

| 项目 | 结果 | 核对内容 |
| --- | --- | --- |
| 安装和生产构建 | 通过 | 干净安装、严格类型、依赖边界和 Vite 打包。npm 提示 whatwg-encoding 已弃用及 esbuild 安装脚本策略警告 |
| 单元与集成 | 73 项通过，0 跳过 | [跨包](integration/)与各包测试。协议样本含 Chat Completions 和 Responses 的流式与非流式输入 |
| 原前端参考 | 38 项通过 | 保留 [src/client](../src/client/) 的独立回归入口 |
| 决策记录 | 通过 | 14 篇活动笔记、45 篇归档及其签封 |
| 开发服务 | 通过 | 临时数据库、空密钥启动，内置浏览器打开首页、选择示例，检查未授权工作区时无法启动 |
| 工作台和模板 | 通过 | [工作台](e2e/workbench.mjs)与[业务用例](e2e/business.ts)，独立需求分析、外部设计执行和自动交接均运行至交付 |
| 真实 DeepSeek | 部分通过 | 工具流式调用、非流式回填通过。多轮需求分析在审查退回修订时达到本地用量上限，完整业务链未通过 |
| 其他环境 | 未执行 | macOS、Windows、Node.js 22、真实 Responses 服务、真实模型执行 Git 任务、真实断电或磁盘耗尽 |

## 关键故障与恢复

- [图调度](../packages/workflow/tests/graph.test.ts)检查等待释放名额、反馈、子图共享额度和取消。单次保存故障会中断并等待并行分支，重开时只能看到上次成功保存的状态。
- [运行服务](integration/service.test.ts)检查回答后丢通知、文件写入后中断、回执失败、重复命令、撤权和历史补证。[停服测试](integration/shutdown.test.ts)对照进程退出凭证、文件实际行数和模型请求次数。
- [需求分析](integration/requirements.test.ts)在点名、发言、回填、审查和新修订调用创建后连续重启。检查同一主持人只产生两次调用，四次发言各记一轮，两个正式文件各登记一次。
- [交付](integration/execution.test.ts)检查前置提交可见、用户工作区不变、手改任务文件不改变计划、旧审批失效、受审 SHA 与交付分支一致。分别在创建提交、移除工作树后丢弃确认记录并重启。[仓库测试](integration/git.test.ts)覆盖合并冲突与同名路径替换。
- [导出](integration/documents.test.ts)以手工编辑、同名冲突、目录越界和过期版本核对实际文件。[事件测试](../packages/core/tests/events.test.ts)检查补读期间的新写入与慢连接。故障注入覆盖程序边界，未模拟物理存储损坏。

## 同场景对照

浏览器时区 UTC、中文、缩放 100%。[原基线](e2e/baseline/)使用 Chromium 151。原页面复跑十张中九张一致，一张侧栏有 2 × 29 像素区域差异，保留原图。[新截图](e2e/current/)使用同一虚构的笔记标题目标，服务端生成真实 ID，灰绿色遮罩覆盖动态字段。两版的图规模、任务数量和浏览器版本不同。新旧场景按布局与可操作性检查，未设逐像素一致门槛。

| 操作与视口 | 原页面 | 当前页面 | 观察 |
| --- | --- | --- | --- |
| 填写目标 1440、1180 | [宽](e2e/baseline/home-1440x900.png) · [窄](e2e/baseline/home-1180x820.png) | [宽](e2e/current/home-1440x900.png) · [窄](e2e/current/home-1180x820.png) | 输入区居中，增加工作流和交接选择，长名称截断 |
| 打开目录并返回错误 | [宽](e2e/baseline/directory-1440x900.png) · [窄](e2e/baseline/directory-1180x820.png) | [宽](e2e/current/directory-1440x900.png) · [窄](e2e/current/directory-1180x820.png) | 模拟读取失败后 Esc 关闭，目标仍保留 |
| 讨论和答复 1100、390 | [宽](e2e/baseline/discussion-1100x800.png) · [窄](e2e/baseline/discussion-390x844.png) | [宽](e2e/current/discussion-1100x800.png) · [窄](e2e/current/discussion-390x844.png) | 分别展示审查与待答。断线禁用提交，重连保留输入。展开历史组定位同一成员第二次发言 |
| 并行任务 1440、700 | [画布](e2e/baseline/parallel-1440x900.png) · [列表](e2e/baseline/parallel-700x900.png) | [画布](e2e/current/parallel-1440x900.png) · [列表](e2e/current/parallel-700x900.png) | 准备、执行和收集独立显示，全图缩放后字号较小，可定位或切列表 |
| 阅读报告 1440、700 | [宽](e2e/baseline/report-1440x900.png) · [窄](e2e/baseline/report-700x900.png) | [宽](e2e/current/report-1440x900.png) · [窄](e2e/current/report-700x900.png) | 当前截图为执行角色报告。刷新后展开版本和调用一致，Esc 返回 |
| 编辑副本 | 不适用 | [1280](e2e/current/editor-1280x800.png) · [390](e2e/current/editor-390x844.png) | 调整发言上限并校验。另用键盘纠正内层错连、拖动、导出并核对外层布局 |
| 审批和冲突 | 不适用 | [批准](e2e/current/approval-1440x900.png) · [冲突](e2e/current/conflict-1440x900.png) | 检查依赖后批准，手动修改的设计文件保持原样 |
| 交付 | 不适用 | [1440](e2e/current/delivery-1440x900.png) · [600](e2e/current/delivery-600x800.png) | 展开 AC-1 的证据，核对 read_file 的路径与实际回填 |

另在 1180、1100、700、600 两侧各 1px 和 390px 验证无页面级横向溢出。工作台脚本还在真实创建运行后连续丢弃两次响应，核对手动重发沿用同一键且只创建一条历史。双窗口分别处理草稿和正式答复，冲突窗口保留本地输入供复制。
