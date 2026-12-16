# Agent Note: 让工作流模块管理协作过程

Status: proposed

## Problem

把主持人点名、角色回收和议题裁决都画进图，迫使通用引擎处理跨节点实例借用和等待。用户要编辑的阶段顺序被发言细节淹没。

## Proposal

采用[十包结构](../../../../plan/architecture/package-structure.md)。图调度七类节点。注册的 [TypeScript 模块](../../../../plan/workflow-modules/README.md)持有局部实例和可保存的业务进度，沿用统一 Agent 循环和运行存储。任务计划按轮次构建子图。

[需求分析模块](../../../../plan/workflow-modules/requirement-analysis/README.md)在讨论、独立审查和退回修订期间持有原需求主持人。退回时复用实例，登记新的修订调用。等待恢复则沿用原调用。每轮审查组独立创建和回收。

## 历史范围

检索工作流、Weave 和 workflow。现有 implemented 与 rejected 记录涉及现行应用及其旧方案，保留原约束。本提案只约束重建设计。

## Alternatives considered

每次退回按相同模板新建主持人可简化回收，却会丢失未进入交接材料的上下文。由同一模块持有主持人能保留连续对话，也无需传递跨图句柄。

全图表达便于逐步编辑，但用户需要同时维护点名循环和实例生命周期。独立业务调度器易于单独开发，却需重复处理取消、回答去重和恢复。

## Acceptance criteria

连续两次退回仍使用同一需求主持人，重复恢复不产生额外修订调用。独立审查组只能看到允许交付的材料。空业务目录能运行自定义图。讨论点名后重启只记一次发言。计划换轮后旧批准无法启动任务。

## Risks

模块内部无法直接拖拽编辑。用可配置参数和逐次调用轨迹补足可见性。若多个模块都需要用户重排同一组步骤，再提取可编辑子图。

图层职责见[子图调度](../../implemented/architecture/2026-12-16-graph-scheduling.md)。
