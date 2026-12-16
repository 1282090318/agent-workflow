# 本地服务接口参考

本文说明浏览器调用约定、返回结构和错误语义。逐项路径由 [Core 接口表](../../packages/core/README.md)维护，调度和存储见[后端设计](backend-design.md)。

## 1. 身份与版本

浏览器同源访问 `/api/v1/session`。后续命令使用会话 Cookie、`X-Weave-CSRF` 和 `Idempotency-Key`。同一命令超时后保持原键与载荷重发。已有资源编辑校验 `expectedVersion`，创建工作流时的 `value` 包含名称、图与可选布局。启动固定 `workflowId`、`version`、`workspaceId` 与 `inputs`。

## 2. 查询与等待

[公开类型](../../packages/core/src/public.ts)中的 Summary 描述列表项，Snapshot 提供展开图、待办、允许动作和结果。交互使用自身 revision，答案以问题标识为键，选择项用选项标识。草稿与正式提交分离。节点报告按调用 ID 与游标查询。

## 3. 失败与重试

参数错误返回 400，来源与授权错误返回 403，缺失资源返回 404，版本或幂等冲突返回 409。状态命令成功只表示已受理。不可恢复的当前状态从最新快照读取。界面重连见[浏览器同步](../frontend/api-integration.md)。

## 4. 规格和导出

设计规格通过工作区 ID、规格 ID 和版本定位。导入、查阅、重试以及保留用户文件的命令见 [Core 规格和交付](../../packages/core/README.md#规格和交付)。`artifact.changed` 提醒重新读取导出状态，不推进运行事件游标。

## 5. 交接与报告

启动时可显式传入 `handoff` 绑定目标工作流版本和两端的设计规格端口。成功后快照包含新运行 ID，失败时保留原因。约束见 [Core 自动交接](../../packages/core/README.md#自动交接与公开快照)。报告可同时按节点调用和角色调用过滤，`after` 为过滤后的条目偏移量。
