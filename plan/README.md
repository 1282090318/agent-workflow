# Weave 重建设计目录

从[总体架构](architecture/README.md)了解分层和职责，按[实施路线](roadmap.md)推进六个阶段。这里记录目标设计，[现行文档](../docs/README.md)描述当前代码。

## 系统架构

工作流引擎按连线调度节点。主持人点名、审查退回等复杂流程封装在 `workflow-modules` 中，模块和普通节点共用同一套 Agent 运行机制。

```mermaid
flowchart TD
    UI["Web UI · 工作台与画布"] -->|REST 命令| Core["core · 应用服务"]
    Core -->|SSE 进度| UI
    Core --> W["workflow · 图调度"]
    Core --> D["dao · 运行存储"]
    Core --> Log["log · 轨迹与诊断"]
    D --> DB[(SQLite)]
    W -.->|保存检查点| D
    W --> M["workflow-modules · 复杂流程"]
    W --> A["agent-node · Agent 循环"]
    W -->|独立工具节点| T["tool · 工具执行器"]
    M --> A
    M --> T
    A --> C["context · 实例上下文"]
    A --> L["llm-api · 模型调用"]
    C -->|压缩上文| L
    A --> T
    T --> F["文件"]
    T --> S["Shell"]
    T --> Q["询问用户"]
    T --> R["角色管理"]
    classDef main fill:#edf2ff,stroke:#88a7ef,color:#203659
    classDef store fill:#f3edff,stroke:#aa8ce8,color:#49306e
    class Core,W,M,A,T main
    class D,DB,C store
```

实线表示运行时调用或消息传递。虚线表示工作流通过 Core 注入的存储接口保存进度。工具执行结果由 Agent 按调用 ID 写回自己的上下文。

## Agent 组装与任务交付

编排器和编码 Agent 各自绑定系统提示词、模型、工具和独立上下文。下图以一个编码任务为例。

```mermaid
flowchart TD
    P["编排提示词、模型与独立上下文"] --> Planner["编排器 Agent"]
    PT["任务草稿、文件读取、用户提问"] --> Planner
    Planner -->|提交并校验| Plan["正式任务计划 TaskPlan"]
    Plan -->|导出| Doc["task.md"]
    Plan -->|按配置确认| Graph["生成执行子图"]
    Graph -->|任务依赖就绪| Tree["执行模块准备 Git 工作树"]
    Tree -->|任务、验收条件与工作目录| Coder["编码 Agent"]
    C["编码提示词、模型与独立上下文"] --> Coder
    CT["文件与 Shell 工具"] --> Coder
    Coder -->|在工作树中修改代码| Changes["代码变更与提交"]
    Coder --> Report["任务总结与验证结果"]
    Changes --> Review["成果汇总与独立审查"]
    Report --> Review
    classDef agent fill:#edf2ff,stroke:#88a7ef,color:#203659
    class Planner,Coder agent
```

执行子图和 `task.md` 都来自同一份正式计划。修改导出的 Markdown 不会改变任务依赖或编码 Agent 的输入。

## 模块目录

| 目录 | 文档与职责 |
| --- | --- |
| `architecture/` | [总体架构](architecture/README.md) · [工程结构与依赖](architecture/package-structure.md) |
| `web/` | [工作台、画布与交互](web/README.md) |
| `core/` | [应用组装、REST 与 SSE](core/api-contract.md) |
| `workflow/` | [七类节点、连线、调度与恢复](workflow/README.md) |
| `workflow-modules/` | [模块契约和运行示例](workflow-modules/README.md) |
| `agent-node/` | [实例及调用](agent-node/README.md) · [角色模板](agent-node/agent-template.md) |
| `context/` | [上下文预算、压缩与历史](context/README.md) |
| `llm-api/` | [模型请求和协议](llm-api/README.md) |
| `tool/` | [工具契约、授权与批次执行](tool/README.md) |
| `tools/` | [文件](tools/file/README.md) · [Shell](tools/shell/README.md) · [用户交互](tools/ask-user/README.md) · [角色管理](tools/agent-manage/README.md) |
| `dao/` | [SQLite、事务与检查点](dao/persistence-model.md) |
| `log/` | [运行轨迹与诊断](log/README.md) |
| `testing/` | [测试策略与回归矩阵](testing/README.md) |

## 两套内置工作流

1. [需求分析](workflow-modules/requirement-analysis/README.md)调用[主持式讨论](workflow-modules/multi-agent-debate/README.md)。审查退回后由原主持人继续修订，通过后交给设计 Agent。详见[规格与 Markdown 输出](workflow-modules/shared/spec.md)。
2. [任务编排与执行](workflow-modules/task-execution/README.md)根据[任务计划](workflow-modules/task-planning/README.md)生成执行子图，准备工作树、收集提交并独立审查。

## 跨模块规则从哪里查

| 问题 | 主定义 |
| --- | --- |
| 等待后应执行还是只结算？ | [等待分流](tool/README.md#等待不是再次调用-execute)与[外部效果核对](dao/persistence-model.md#外部效果核对) |
| 一个分支失败，运行是否失败？ | [汇合优先级](workflow/README.md#汇合与错误处理的优先级) |
| 旧审批还能否生效？ | [动态版本替换](workflow/README.md#动态版本替换)与[交互生命周期](tools/ask-user/README.md#用户交互契约) |
| 已提交的版本能否用于交付？ | [节点输出](agent-node/README.md#调用结果与节点输出)与[审查证据](workflow-modules/task-execution/README.md#执行证据与审查结论) |
| 超窗、断流或丢通知怎样继续？ | [超窗恢复](context/README.md#供应商明确拒绝超窗请求)、[显式重发](agent-node/README.md#中断后的新请求)、[持久化待调度记录](dao/persistence-model.md#恢复调度与版本) |
| 在哪一阶段验证？ | [跨模块回归矩阵](testing/README.md#跨模块回归矩阵) |
