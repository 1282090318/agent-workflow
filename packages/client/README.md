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

欢迎页提供新建工程、打开已有工程、最近工程和模板预览。创建工程后进入工作台：左侧切换工作流、模型库、Agent 节点库、模块库、运行历史、工程设置和全局设置；右侧卡片提供节点、属性、上下文、资源和运行五页；底部面板提供运行日志、待处理、Agent 对话、输出与交付和问题。详细交互见[工程工作台](../../docs/frontend/projects.md)。

旧版 `#legacy` 入口保留原有工作区任务流程：新建任务默认选择“完成项目”，也可选择“仅分析需求”或“自定义工作流”；“Agent 管理”直达角色模板，“资源设置”管理工作区、工具授权、供应商和模型。桌面侧栏可拖动分隔条或用方向键调整，顶栏按钮控制折叠，窄屏使用抽屉。尺寸和快捷键见[响应式与键盘操作](../../docs/frontend/workbench.md#4-响应式与键盘操作)。

两个入口共用主题选择器；主题可跟随系统，或固定浅色、深色。新工作台的侧栏、卡片、底部面板偏好保存在本机浏览器。

## 图编辑速查

| 操作 | 方法与影响范围 |
| --- | --- |
| 添加节点 | 在右侧“节点”页搜索并点击或拖入画布，或使用旧工作台的“添加节点”/双击/右键菜单。从输出端口拖到空白处可选择兼容节点 |
| 连接 | 从输出端拖到高亮输入端，或在“节点”页的连接表单选择两端。数据为实线，端口名显示在节点两侧。控制为虚线，反馈线标有“反馈”。分支出口在连接表单中选择 |
| 视口 | “适应”让整张图随可用空间调整。手动缩放、平移或点击“定位”后保留当前视角，再点“适应”恢复自动调整 |
| 多选 | Ctrl 或 ⌘ 点击节点，Shift 拖动框选。列表也支持逐个多选 |
| 复制与粘贴 | Ctrl 或 ⌘ 配合 C、V。在当前编辑器内保留选中节点之间的边及内部子图布局，粘贴时生成新的顶层 ID |
| 删除 | Delete 或 Backspace。删除相连节点前列出受影响连线 |
| 撤销与重做 | Ctrl 或 ⌘ 配合 Z、Shift + Z，或使用工具栏按钮。保留最近 60 次图编辑，输入框保留自身快捷键 |
| 进入子图 | 双击子图或点击“进入子图”，通过面包屑回到父图。各层视口独立 |
| 节点与连线工具栏 | 选中节点提供编辑、复制、禁用、删除；选中连线提供编辑、改接、插入节点、断开。工具栏在画布边缘自动换侧 |
| 输入常量 | 未连接的输入端口可在“属性”中填写常量，连线优先；模板占位符自动生成端口 |
| 保存 | 工程工作流按版本保存，保存使用 draft 校验；顶部“校验”执行完整校验。旧工作台内置图保存副本，个人图按版本发布 |

## 查看运行

新工作台的运行详情展示本次输入、结果展示节点、节点状态和待处理事项；普通提问、人工确认和反馈额度可在详情中回答。实时运行自动刷新，历史运行只读。运行历史按状态筛选并打开详情。

旧版 `#legacy` 入口继续展示讨论、执行画布、调用轨迹、Shell 审批和受审交付：讨论按议题分组，上滚后停止自动跟随；运行画布结构只读；受审文件可查看内容、差异和隔离 HTML 预览并下载；快进限制与操作步骤见[使用教程](../../docs/core-workflows.md#8-核对和应用成果)。

## 维护入口

| 目录 | 职责 |
| --- | --- |
| [api](src/api/) | 会话、读取、写命令回执与重试 |
| [projects](src/projects/) | 欢迎页、工程创建与打开、工程外壳、未保存确认和工程样式 |
| [library](src/library/) | 模型库、Agent 节点库、模块库、运行历史、工程设置和全局设置 |
| [run](src/run/) | 运行表单与运行详情 |
| [layout](src/layout/)、[theme](src/theme/)、[primitives](src/primitives/) | 工作台、断点、语义配色、图标、复制、Markdown 和 JSON 输入 |
| [workspace](src/workspace/)、[settings](src/settings/) | 启动参数、Git 检查、运行订阅、工作区与资源版本 |
| [workflow](src/workflow/)、[shared](src/shared/) | 端口、图操作、编辑历史、视口与展开图遍历 |
| [conversation](src/conversation/)、[approval](src/approval/)、[delivery](src/delivery/) | 群聊、报告、审批、规格和受审文件 |

在仓库根目录运行 `npm run build`、`npm test` 和 `npm run test:e2e`。浏览器前置条件和截图方法见[端到端测试](../../tests/e2e/README.md)。
