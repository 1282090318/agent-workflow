# 织序重构验收记录

2026-12-16 在 Linux x86_64、Node.js 24.24.0、npm 11.21.3、Git 2.53.0 和 Chromium 158.0.8127.18 上执行。范围按[验收路径](../docs/testing.md#2-六组验收场景)和[回归矩阵](../docs/testing.md#5-跨模块回归矩阵)整理。使用方法见[项目说明](../README.md)。

## 复跑

```sh
npm ci
npm run build
npm test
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

浏览器回归的截图采集方式见[工作台端到端测试](e2e/README.md)。

## 新版工程与欢迎页

2026-12-17 在同一环境补充验证新版工程目录后端和欢迎页：

| 项目 | 结果 | 核对内容 |
| --- | --- | --- |
| 类型与依赖边界 | 通过 | `npm run check` |
| 单元与集成 | 123 项通过，0 失败 | 含[工程目录](projects.test.ts)、[工程 HTTP](integration/projects.test.ts)、[基础节点](base-nodes.test.ts)与图引擎新增用例 |
| 决策记录 | 通过 | 17 篇活动笔记、45 篇归档签封 |
| 生产构建 | 通过 | `npm run build`，Vite 仅提示大分块警告 |
| 浏览器回归 | 通过 | `npm run test:e2e`：欢迎页与工程、旧工作台、旧业务用例均通过 |
| 未覆盖 | 未执行 | 真实凭据下的新工程运行、复制工程到第二台机器、浏览器外手工改坏 `.weave/` 文件的恢复 |

工程测试覆盖模板复制隔离、真实路径与符号链接打开、复制件另存为、目录迁移回滚、只读与占用目标、运行镜像与仅文件历史、最近记录与凭据持久化、基础节点 draft 保存与缺失输入拒绝。浏览器用例从根地址进入欢迎页；旧工作台和业务用例先访问 `#legacy` 再走旧路由。

## 工作台、资源库与基础节点

2026-12-17 第二轮在同一环境补充验证工作台布局、资源库、基础节点与运行界面：

| 项目 | 结果 | 核对内容 |
| --- | --- | --- |
| 类型与依赖边界 | 通过 | `npm run check` |
| 单元与集成 | 155 项通过，0 失败 | 新增[资源库](library.test.ts)、[附件](attachments.test.ts)、[基础流程](integration/base-flow.test.ts)、[库 HTTP](integration/library.test.ts)和客户端图测试 |
| 决策记录 | 通过 | 19 篇活动笔记、45 篇归档签封 |
| 生产构建 | 通过 | `npm run build`，Vite 仅提示大分块警告 |
| 浏览器回归 | 通过 | `npm run test:e2e`：欢迎页、工程工作台、资源与设置、旧工作台和旧业务用例全部通过 |
| 未覆盖 | 未执行 | 真实 DeepSeek 凭据下从新工作台运行模板、第二台机器打开复制工程、浏览器外手工改坏 `.weave/` 文件、390px 以下窄屏与读屏完整走查 |

工作台用例覆盖多标签草稿、隐藏编辑器恢复视口、锁定卡片、节点与连线工具栏、画布边缘工具栏位置、拖线到空白列出兼容节点、运行表单/结果/历史和未保存关闭；资源用例覆盖缺凭据连接测试、角色发布与复制、模块库、缺失依赖和迁移目录。节点分组尚未实现，注释以 `note` 节点提供；Shell 审批、受审交付和操作核对仍通过 `#legacy` 入口验证。

## Agent 节点库与角色试运行

2026-12-17 第三轮补充验证 Agent 角色声明、命名输出、工具授权和试运行：

| 项目 | 结果 | 核对内容 |
| --- | --- | --- |
| 类型与依赖边界 | 通过 | `npm run check` |
| 单元与集成 | 181 项通过，0 失败 | 新增[角色引擎](../packages/agent-node/tests/outputs.test.ts)、[核心角色](../packages/core/tests/agent.test.ts)、[运行集成](integration/agent-run.test.ts)、[试运行集成](integration/agent-test.test.ts)和[客户端角色](../packages/client/tests/agent.test.ts) |
| 决策记录 | 通过 | 20 篇活动笔记、45 篇归档签封 |
| 生产构建 | 通过 | `npm run build`，Vite 仅提示大分块警告 |
| 浏览器回归 | 通过 | `npm run test:e2e` 六套：新增 Agent 角色库用例，其余五套保持通过 |
| 未覆盖 | 未执行 | 真实凭据下角色试运行、需要审批/提问的试运行、上下文池与 Agent 管理工具（任务 08/10 接入） |

角色引擎测试覆盖输入/输出端口、`finish_task` 命名输出、缺项重试和工具能力限制；试运行集成覆盖只读角色、伪造写入拒绝、输出缺项、允许与需要审批的 Shell、文件真实写入、清理和不写运行记录；浏览器用例覆盖同模板复制两个角色、改提示词保存、重开后工具/提示词/输出端口一致、试运行成功与缺项，以及工作流中 `text` 与 `verdict` 分别连到不同结果节点。
