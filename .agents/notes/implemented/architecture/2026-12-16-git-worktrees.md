# Agent Note: 用 Git 事实绑定任务、工作树和受审提交

Status: implemented

## Problem

同名任务、干净目录和模型的完成声明都无法证明前置实现已经合入，也无法证明工作树适合删除。

## Decision

[工作树适配器](../../../../packages/workflow-modules/src/task-execution/git.ts)固定仓库、基线与执行身份。计划按[图调度](2026-12-16-graph-scheduling.md)的边交付 SHA，整合时按拓扑去除祖先。变更前登记意图，重启只按实际分支、路径和提交核对。回收须确认进程退出和成果可达，并在移除前复查。旧输出格式记录不涉及仓库归属。

## Alternatives considered

共享工作区省去多棵检出目录，却会让并行任务互相改动暂存区。按任务完成先后合并简单，但会让同一计划的冲突顺序取决于模型速度。

## Consequences

会保留冲突、脏目录及缺少保护引用的工作树，占用本机空间。[真实仓库用例](../../../../tests/integration/git.test.ts)覆盖菱形依赖、中文路径、未跟踪文件和冲突。
