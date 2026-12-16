# 工程结构与依赖方向

目标工程使用 TypeScript 严格模式、ESM 和 npm workspaces。两个应用、十四个私有包共用根锁文件。包名使用 `@weave/` 前缀。源码边界由[工作区检查](../../scripts/check-boundaries.mjs)约束。

```text
apps/
  web/                 Web 应用入口
  server/              配置、启动、关闭
packages/
  client/              工作台、画布、群聊与交付
  core/                HTTP、SSE、资源绑定、运行组装
  workflow/            JSON 校验、注册表、调度、恢复
  workflow-modules/
    src/
      requirement-analysis/  需求主持人、独立审查和修订
      multi-agent-debate/
      task-planning/
      task-execution/   工作树、依赖提交和交付证据
      shared/           规格、审查、Markdown 渲染
  agent-node/          实例、调用和模型步骤
  context/             消息、估算与压缩
  llm-api/             协议与模型请求
  tool/                通用工具契约、交互类型与批次执行
  tool-file/           搜索、读取、写入、补丁
  tool-shell/
  tool-ask-user/
  tool-agent-manage/
  dao/                 SQLite 存储
  log/                 日志接口与诊断输出
templates/
  agents/
  workflows/
    requirement-analysis/
    task-execution/
tests/
  fixtures/
  integration/
  e2e/
  live/                 显式启用的供应商实测
```

## 源码依赖

| 使用方 | 允许引用的项目能力 |
| --- | --- |
| web | client |
| client | HTTP 和 SSE 的公开数据定义，不加载服务端实现 |
| server | core 的启动入口 |
| core | 组装运行能力，提供工作区、授权与存储适配器 |
| workflow | 只定义节点执行接口和存储接口，测试用普通函数即可注册节点 |
| workflow-modules | workflow 的类型、agent-node、tool、tool-file |
| agent-node | llm-api、context、tool |
| context | llm-api 的消息类型及总结调用 |
| 四种具体工具包 | tool，其他能力通过工厂参数传入 |
| llm-api、tool、dao、log | 各自独立，公共日志通过参数传入 |

Core 将具体 Agent、工具和模块适配到图节点接口。DAO 接收可序列化记录，Core 将事务实现绑定到运行存储接口。没有模块反向导入 Core。Client 仅通过 `import type` 复用 `@weave/core/public` 的公开声明。

## 功能目录与导出

```ts
import { createFileTools } from '@weave/tool-file'
import { createShellTools } from '@weave/tool-shell'
import { debate } from '@weave/workflow-modules/multi-agent-debate'
```

`tool` 定义怎样调用和等待，具体工具包提供可注入的操作。交互请求的公共形状归 `tool`，回答的存取和页面通知归 Core。议题、任务草稿等工具依赖业务状态，跟随所属模块。规格与 Markdown 先作为模块内部共享函数。Git 操作由任务执行目录提供。专题文档沿用原路径，文档数量与包数量无关。

## 独立使用验收

从包公开入口分别运行模拟模型、文件工具、单个 Agent 和仅含自定义节点的图，不启动 HTTP 或 SQLite。再用相同图接入 SQLite 重启恢复。构建检查禁止从其他包的 `src/` 深层导入，禁止具体工具包引用 Agent 或调度器。

[总体架构](README.md) · [返回索引](../README.md)
