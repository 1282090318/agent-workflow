# Agent 管理工具

[@weave/tool-agent-manage](../../../packages/tool-agent-manage/README.md) 通过工厂接收创建、停止和回收函数。创建只能选已授权模板或受限临时定义，返回模块内标识。停止取消当前调用，回收结束实例并保留历史。重复回收不得重建实例。其他模块的 ID、运行中的主持人自删、越权申请 Shell 都应拒绝。

讨论模块使用自己的 `create_participant` 管理参与者与议题。编排器使用 `create_task` 记录角色和依赖，直到计划确认且依赖满足才创建编码实例。工具不能直接启动整张图或写数据库。

需求分析模块持有的需求主持人贯穿修订过程。单轮讨论清理时只能回收本轮创建的角色。审查组无权停止或删除需求主持人。

[模块契约](../../workflow-modules/README.md) · [工具执行器](../../tool/README.md) · [返回索引](../../README.md)
