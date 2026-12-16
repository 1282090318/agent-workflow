# Workflow Modules 如何作为节点运行

模块是服务端注册的 TypeScript 实现。用户在画布上选择模块、配置参数并连接输入输出。JSON 只保存模块标识和配置。可编辑的内部节点与连线属于[子图](../workflow/README.md#图定义与连线)。

## 模块目录

| 模块 | 输入与配置 | 模块私有状态 | 完成后输出 |
| --- | --- | --- | --- |
| [requirement-analysis](requirement-analysis/README.md) | 用户简报、主持人配置 | 主持人实例 ID、当前审查版本、退回次数、修订调用 | 获准的需求规格 |
| [multi-agent-debate](multi-agent-debate/README.md) | 目标、材料、角色模板、轮次上限 | 主持人、参与者、议题、发言游标、裁决 | 逐题结论、用户决定、审查问题 |
| [task-planning](task-planning/README.md) | 设计规格、已有成果、修订原因 | 本轮编排器、草稿和提交引用 | 正式 TaskPlan |
| [task-execution](task-execution/README.md) | 已批准的计划、仓库和基线 | 任务与工作树的对应、提交和验证证据 | 本轮任务结果及候选提交引用 |

`task-execution` 是一组准备与收集函数，首版复用通用子图调度。Core 将需要在画布暴露的操作注册为模块节点。计划转换函数在确认后一次生成子图，图引擎只校验和执行普通 JSON 图。没有第二个任务队列。

## 最小接口草案

```ts
type Step<O, S> =
  | { status: 'completed', output: O }
  | { status: 'waiting', state: S, waitId: string }
  | { status: 'failed', message: string }

interface WorkflowModule<I, O, S> {
  name: string
  execute(input: I, runtime: WorkflowRuntime, state?: S): Promise<Step<O, S>>
}
```

注册表另带配置表单、端口类型与实现版本。`state` 是可序列化的继续位置，保存标识和业务数据。`runtime` 按本次调用绑定获准的 Agent 工厂、工具、交互、进度记录和取消信号。密钥、函数、进程句柄和 Promise 留在进程内。纯计算模块可直接返回完成。取消与业务阻塞由公共节点适配器处理。

## 示例：点名后程序重启

1. 主持人调用 `select_speaker`。模块检查议题和成员，将点名工具 ID、参与者调用 ID 与等待位置一起保存。宿主提交后才能开始发言。
2. 参与者完成。模块在同一事务写入公开正文、轮次和待继续位置。此时即使程序退出，恢复时也能找到这次发言。
3. 运行时用原输入、已保存状态和重新绑定的能力调用 `execute`。已有发言则直接结算主持人的原工具调用。尚在等待则接续原参与者调用。禁止重新点名或再次计轮。
4. 用户取消时停止新调用，清理模块拥有的实例和进程。迟到的发言仅供追溯。正常退出前校验输出，缺少结论时下游保持未启动。

## 角色归属

[角色管理工具](../tools/agent-manage/README.md)只操作当前模块授权的实例。需求分析模块内部复用讨论逻辑，持有同一位需求主持人。每轮审查独立创建和回收审查组。

## 编辑与观测

模板页仅展示公开配置和端口。运行页按节点调用展开内部步骤、参与者和待办，允许查看公开轨迹。模块若要跨次调用保留同一角色，由所属模块保存实例 ID 并串行调用。实现版本不可用时阻止恢复并明确缺失项，不能切换到新逻辑重跑。

[调度规则](../workflow/README.md#调度与恢复) · [持久化](../dao/persistence-model.md) · [返回索引](../README.md)
