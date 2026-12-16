# @weave/tool-agent-manage

`agentManagement(scope)` 返回三个供[通用工具执行器](../tool/README.md)注册的独占工具。作用域由调用方提供，包内不持有 Agent、模型连接或数据库。默认工作台的[讨论模块](../workflow-modules/src/multi-agent-debate/index.ts)使用自身的参与者协议，普通节点不能直接管理其他节点的实例。

## 工具与作用域

| 工具 | 参数 | 约束 |
| --- | --- | --- |
| `create_agent` | `template` 或 `role` 二选一 | 模板须在 `templates` 内，临时角色要求 `temporary` 且职责非空 |
| `stop_agent` | `id` | 调用 `stop(id)` 停止当前调用，已回收时返回 `RELEASED` |
| `release_agent` | `id` | 调用 `release(id)` 回收成员，重复回收返回成功 |

`owner` 和外部实例禁止被停止或回收。宿主的 `create` 负责限制角色能力并返回唯一标识。空标识、所属实例标识、已有或已回收标识均返回 `INVALID_INSTANCE`。

## 生命周期

将 `members` 和 `released` 数组与模块检查点一起保存，恢复时重新注入回调。创建成功后标识加入 `members`，回收完成再追加到 `released`，成员身份与历史继续保留。[独立用例](tests/agent-manage.test.ts)展示用一个批次创建、停止并重复回收同一成员。
