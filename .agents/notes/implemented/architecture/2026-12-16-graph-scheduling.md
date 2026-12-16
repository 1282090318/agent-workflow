# Agent Note: 用同一调度器执行固定图与动态子图

Status: implemented

## Problem

如果每个子图独立领取名额，嵌套后并发会成倍增长。父节点持有唯一名额等待子图时，子图不能开始。

## Decision

根调度器遍历当前各层实例，父节点展开后让出计算名额。等待登记到调用 ID。分支结果经端口检查后才生效，失败保留迟到结果，旧版调用保留为历史。反馈显式映射下一轮输入。

[原工作流边界](../../archived/architecture/2026-12-01-workflow-primitives.md)继续约束业务与宿主分离。[模块提案](../../proposed/architecture/2026-12-16-workflow-modules.md)负责角色与业务循环。旧执行画布和被否决的业务方案不规定通用调度。

## Alternatives considered

为任务编排单独维护队列方便实现业务优先级，但会复制暂停、名额和重启语义。直接递归等待容易复用普通调用栈，却在单名额时阻止子节点运行。

## Consequences

模块需要显式记录继续位置。模板和实例图可以独立检查，无业务模块也能运行。`packages/workflow/tests/graph.test.ts` 检查两个子图共享额度和等待分支只汇合一次。
