# 设计文档总览

本目录说明本机工作台、运行服务和可复用包的行为。安装与启动见[项目入口](../README.md)，架构取舍见[决策笔记](../.agents/notes/implemented/architecture/)，文档维护遵守[文档规范](AGENTS.md)。

## 1. 使用教程

| 目标 | 入口和边界 |
| --- | --- |
| 通过本机目录建立任务并运行图 | [核心工作流](core-workflows.md)负责用户操作，故障定位见[前端接入](frontend/api-integration.md) |
| 采集桌面与窄屏视觉样本 | [浏览器回归](../tests/e2e/README.md)说明浏览器条件与交互测试边界 |

## 2. 接口和架构参考

| 主题 | 主要文档 | 包级接口与示例 |
| --- | --- | --- |
| 工作台、图标和布局 | [图标规范](frontend/icons.md) | [Web 入口](../apps/web/README.md) · [Client](../packages/client/README.md) |
| 进程和工作区 | [后端设计](backend/backend-design.md) | [Server](../apps/server/README.md) |
| 本机 REST、SSE 和运行快照 | [接口参考](backend/api.md) · [前端同步](frontend/api-integration.md) | [Core](../packages/core/README.md) |
| 节点、端口、依赖、暂停和恢复 | [图引擎](../packages/workflow/README.md) | [可执行样例](../packages/workflow/tests/graph.test.ts) |
| 实例所有权和任务输入 | [角色来源](backend/agent-prompt-sources.md) | [Agent](../packages/agent-node/README.md) |
| 模型协议和连接 | [模型配置](backend/deepseek-api.md) | [模型客户端](../packages/llm-api/README.md) |
| 估算、压缩、程序注入 | [实例上下文](../packages/context/README.md) | [预算和切分测试](../packages/context/tests/context.test.ts) |
| 审批、提问、文件、命令和角色 | [通用工具执行器](../packages/tool/README.md) | [文件](../packages/tool-file/README.md) · [Shell](../packages/tool-shell/README.md) · [业务提问](../packages/tool-ask-user/README.md) · [角色管理](../packages/tool-agent-manage/README.md) |
| 落盘和可观测性 | [SQLite 存储](../packages/dao/README.md) | [日志与脱敏](../packages/log/README.md) |
| 任务编排、工作树、受审文件与快进条件 | [交付接口](backend/api.md#10-仓库和受审文件) | [执行模板](../templates/workflows/task-execution/workflow.json) · [Git 适配器](../packages/workflow-modules/README.md#仓库和工作树) |
| 主持讨论、审查和规格 | [业务模块](../packages/workflow-modules/README.md) | [需求图](../templates/workflows/requirement-analysis/workflow.json) |
