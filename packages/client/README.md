---
description: "浏览器工作台的任务入口、图编辑、讨论、审批与交付视图。"
kind: "package-reference"
---

# @weave/client

## 概述

Weave 的 React 工作台。公开入口是 [ProjectApp](src/projects/ProjectApp.tsx)，旧版工作区界面保留为 [App](src/layout/App.tsx)。[Web 应用](../../apps/web/README.md)负责挂载并按路由选择入口。客户端只从 [Core 公开契约](../core/src/public.ts)导入类型，运行数据通过同源 REST 和 SSE 获取。工程与欢迎页操作见[工程工作台](../../docs/frontend/projects.md)，启动、交接与断线恢复见[浏览器同步](../../docs/frontend/api-integration.md)。

## 目录

- [使用本包](#使用本包)
- [工程入口](#工程入口)
- [图编辑速查](#图编辑速查)
- [查看运行](#查看运行)
- [维护入口](#维护入口)

## 使用本包

[Web 入口](../../apps/web/src/index.tsx)从 `@weave/client` 导入 `ProjectApp` 与 `App`，按地址选择入口。应用依赖本机服务提供的同源会话。启动与调试见[Web 应用](../../apps/web/README.md)，视觉基准和断点见[工程工作台](../../docs/frontend/projects.md)与[工作台布局](../../docs/frontend/workbench.md)。

## 工程入口

无 hash 时挂载 `ProjectApp` 的欢迎页；`#project/<工程 ID>/workflow/<工作流 ID>` 进入工程编辑外壳。工程标识和当前工作流保存在 hash 中，刷新后重新读取工程。首次进入 `#legacy` 时记录本机偏好，之后旧工作区路由（`#home`、`#run/...`、`#library` 等）继续显示旧版 `App`；打开欢迎页或工程路由会退出旧入口。工程外壳由[工程组件](src/projects/)和[工程 API 封装](src/api/projects.ts)组成；旧版任务、讨论、审批和交付视图仍在 [workspace](src/workspace/)、[approval](src/approval/)、[delivery](src/delivery/)、[conversation](src/conversation/) 中。

### 从哪里开始

新建任务默认选择“完成项目”。如只需要规格，选择“仅分析需求”。新建空白图、运行个人图或单独执行设计规格时选择“自定义工作流”。从已有 Markdown 开始可点击“导入 Markdown 规格”，选择工作区后展开“导入外部设计”，核对正文和验收条件。

桌面侧栏可拖动分隔条或用方向键调整，顶栏按钮控制折叠，窄屏使用抽屉。尺寸和快捷键见[响应式与键盘操作](../../docs/frontend/workbench.md#4-响应式与键盘操作)。主题可跟随系统，或固定浅色、深色。主题选择、侧栏宽度和折叠状态保存在本机浏览器。

“Agent 管理”直达角色模板。“资源设置”管理工作区、工具授权、供应商和模型。密钥只提交到服务会话，表单显示配置状态。模板中的模型引用可以覆盖默认模型。

## 图编辑速查

| 操作 | 方法与影响范围 |
| --- | --- |
| 添加节点 | 点击“添加节点”，或在画布空白处双击、右键搜索。可从目录拖放到画布 |
| 连接 | 从输出端拖到高亮输入端，或在“连线”中选择两端。数据为实线，端口名显示在节点两侧。控制为虚线，反馈线标有“反馈”。校验错误可定位到嵌套图 |
| 视口 | “适应”让整张图随可用空间调整。手动缩放、平移或点击“定位”后保留当前视角，再点“适应”恢复自动调整 |
| 多选 | Ctrl 或 ⌘ 点击节点，Shift 拖动框选。列表也支持逐个多选 |
| 复制与粘贴 | Ctrl 或 ⌘ 配合 C、V。在当前编辑器内保留选中节点之间的边及内部子图布局，粘贴时生成新的顶层 ID |
| 删除 | Delete 或 Backspace。删除相连节点前列出受影响连线 |
| 撤销与重做 | Ctrl 或 ⌘ 配合 Z、Shift + Z，或使用工具栏按钮。保留最近 60 次图编辑，输入框保留自身快捷键 |
| 进入子图 | 双击子图或点击“进入子图”，通过面包屑回到父图。各层视口独立 |
| 保存 | 内置图保存副本，个人图按版本发布。导出 JSON 包含定义和布局。刷新前需先保存草稿中的修改 |

## 查看运行

讨论、执行画布、调用轨迹和交付按快照内容显示。讨论按议题分组，上滚后停止自动跟随，可从发言定位节点或打开当次报告。代码和表格可以单独滚动、复制。Markdown 跳过 HTML，不自动请求外部图片。

运行画布结构只读，可拖动、缩放、定位节点或切换列表。窄屏默认显示列表。收起 Shell 审批不会放行命令。模型用量和上下文估算分开显示。受审文件可查看内容、差异和隔离 HTML 预览，下载单个文件或 ZIP。复制路径可在本机定位工作区。快进限制与操作步骤见[使用教程](../../docs/core-workflows.md#8-核对和应用成果)。

## 维护入口

| 目录 | 职责 |
| --- | --- |
| [api](src/api/) | 会话、读取、写命令回执与重试 |
| [projects](src/projects/) | 欢迎页、工程创建与打开、工程外壳、未保存确认和工程样式 |
| [layout](src/layout/)、[theme](src/theme/)、[primitives](src/primitives/) | 工作台、断点、语义配色、图标、复制、Markdown 和 JSON 输入 |
| [workspace](src/workspace/)、[settings](src/settings/) | 启动参数、Git 检查、运行订阅、工作区与资源版本 |
| [workflow](src/workflow/)、[shared](src/shared/) | 端口、图操作、编辑历史、视口与展开图遍历 |
| [conversation](src/conversation/)、[approval](src/approval/)、[delivery](src/delivery/) | 群聊、报告、审批、规格和受审文件 |

在仓库根目录运行 `npm run build`、`npm test` 和 `npm run test:e2e`。浏览器前置条件和截图方法见[端到端测试](../../tests/e2e/README.md)。
