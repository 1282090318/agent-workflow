# @weave/core

本地应用的组合入口。`new Service(options)` 组装工作区、版本库、SQLite、运行调度、实例与工具。`createHttp(service)` 返回 Express 应用。服务启动后调用 `recover()`，关闭时等待 `close()`。公开类型从 `@weave/core/public` 仅作类型导入。参考[集成用例](../../tests/integration/service.test.ts)。

## 运行与恢复

`library.publish` 以版本 0 新建资源，服务生成 ID。`start({workflowId, workspaceId, version, inputs})` 固定可访问的目录、图、角色、工具和模型定义，先提交再调度。默认最多 4 个活跃运行、每根 8 个计算节点、全局 4 个模型请求。`idle()` 等待当前可执行工作收尾，等待用户的实例仍保留。

`control` 对整次运行发出暂停、继续或取消。`answer` 使用交互自身修订号，草稿只保存，正式回答登记继续资格。运行快照和事件在同一事务提交，调度以数据库为准。启动检查未终结运行、已保存回答和原调用，校验工作区、模型及检查点格式。写入意图先于文件操作落盘。只有意图时通过实际内容摘要核对，未知状态保留资源占用。

`Runtime` 绑定当前工作目录和实例，处理工具权限、模型请求并发、用户交互与退出通知。宿主可通过 `extensions.modules` 注册业务处理器，`records` 增加端口记录校验器。`options.client` 可注入离线模型。移除扩展后自定义图仍可运行。

## 本机 API

前缀 `/api/v1`。先访问 `GET /session` 获得 HttpOnly 会话 Cookie 和 CSRF 值。变更携带 `X-Weave-CSRF`、`Idempotency-Key` 和 JSON 正文。已有目标带 `expectedVersion`。同键重送需保持原载荷。版本冲突为 409。服务只允许本机来源，不应向公共网络代理。

| 接口                                                                         | 约定                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| `GET /node-types`                                                            | 返回节点种类、工具定义、模块表单、端口和条件运算符      |
| `GET /directories`                                                           | 浏览本机目录。选择目录后另行绑定工作区                  |
| `GET /providers`、`/models`、`/workspaces`、`/agent-templates`、`/workflows` | 列当前目录，追加 ID 和可选 version 查指定版本           |
| `POST /{集合}`、`DELETE /{集合}/:id`                                         | 发布 `{value,id?,expectedVersion?}` 或写入删除标记      |
| `PUT /providers/:id/credential`、`/workspaces/:id/grants`                    | 会话凭据和工作区授权，凭据不入库，不回传原值            |
| `POST /workflows/validate`                                                   | 检查 `{graph}` 的嵌套结构、资源引用和端口               |
| `POST /runs`、`GET /runs`、`GET /runs/:id`                                   | 启动、查询历史和快照          |
| `DELETE /runs/:id`、`POST /runs/:id/rerun` | 终态删除与失败重开，资格见快照 `actions` |
| `PUT /runs/:id/shell-policy` | 运行级策略，参数和优先级见 [Shell 授权](../../docs/backend/api.md#9-shell-授权) |
| `GET /workspaces/:id/git`、`POST /workspaces/:id/git` | 查看基线或确认初始化、首次提交，见[仓库接口](../../docs/backend/api.md#10-仓库和受审文件) |
| `POST /runs/:id/pause`、`resume`、`cancel`                                   | 返回已受理状态。最终结果以快照为准                      |
| `GET /runs/:id/graph`、`trace`、`events`                                     | 展开图、调用分页和 SSE。trace 可带 node、after 和 limit |
| `PUT /interactions/:id/draft`、`POST /interactions/:id/answer`               | 普通问答用 answers，Shell 审批用 decision           |
| `GET /runs/:id/operations/:op`、`POST /runs/:id/operations/:op/reconcile`    | 查效果和补证。不会重新执行原命令                        |

SSE 初次使用 `after`，重连优先 `Last-Event-ID`。持久事件有连续序号，`stream.delta`、`stream.gap`、`artifact.changed`、`workspace.policy` 和 `delivery.changed` 不更新游标。断线重连时要主动查询这些状态。游标越过持久事件高水位时收到 `snapshot.required`。慢消费者超限时丢弃瞬时输出并提示，持久队列超限时断开补读。详见[事件发送器](src/events.ts)。

## 内置目录

`templates` 指向[模板目录](../../templates/)，服务首次载入时按文件名登记角色和按子目录名登记工作流。内置记录只读，可另存为自定义资源。安装不会覆盖已有版本。模块按调用提供额外工具，普通 Agent 无权选择其他角色的协作工具。

## 规格和交付

`POST /specs/import` 接收 `workspaceId`、`title`、`markdown` 和非空字符串数组 `criteria`，返回固定的 `{id,version}`。`GET /specs?workspaceId=…` 列出可交接设计，`GET /specs/:id?workspaceId=…&version=…` 返回指定快照。运行入口的规格端口接收版本引用，服务从已绑定的工作区读取正文。

`GET /artifacts` 与运行快照展示独立的导出结果。`POST /artifacts/:id/retry` 接收 `expectedVersion` 和 `action`，支持 `retry`、`copy`、`keep` 和仅限冲突状态的 `overwrite`。重试无需模型请求。导出操作的响应只表示受理，可再次获取状态。

## 受审交付

下列相对路径均以 `/api/v1/runs/:id/delivery` 开头。只有已完成的根运行输出包含执行模块正式交付，且通过审查的候选 SHA、基线与仓库身份核验后，才能查看成果。文件读取使用 Git 对象，不依赖临时工作树或当前分支内容。

| 方法与后缀 | 返回内容 |
| --- | --- |
| GET，无后缀 | `DeliveryRepository`，含基线、受审 SHA、变更路径、分支状态和快进限制 |
| `GET /files` | `{sha, files}`，按路径列出类型、大小、可执行标记与对象 ID |
| `GET /file?path=…` | 文件元数据、`sha` 与 `text` |
| `GET /diff` | `{sha, base, patch}`，可用 `path` 限定路径 |
| `GET /download` | 整个提交的 ZIP，指定 `path` 时返回单文件字节 |
| `GET /preview?path=…` | 受限 HTML 响应，见[文件约束](../../docs/backend/api.md#10-仓库和受审文件) |
| `POST /apply` | 确认并尝试快进，见[命令字段与错误](../../docs/backend/api.md#11-应用到当前分支) |

[仓库路由](src/repository-http.ts)对文件、差异和下载直接返回提交中的内容。交付文件不会经过诊断日志脱敏，分享前需自行核对内容。验证用例见[执行和交付](../../tests/integration/execution.test.ts)。

## 自动交接与公开快照

启动参数可加 `handoff: {workflowId, version, output, input}`。源输出和目标输入必须同为必需的 DesignSpec，目标图其余输入必须可选。源运行完成时核对工作区内部版本，创建新运行并记录 `handoff.runId`。两者同事务提交，提交后才派发。引用失效等启动错误保留在 `handoff.error`，源结果可单独查阅。重试 Markdown 导出不触发交接。

`Snapshot.specifications` 来自已完成出口的规格类型端口。`delivery` 还要求结果与执行模块的正式输出一致。`discussion` 只包含公开发言、裁决与审查结果。`GET /runs/:id/trace` 可同时用 `node` 筛选节点调用和 `invocation` 筛选单次角色调用。模型私有续传块从公开结果移除，持久记录和实时预览分别提供。

## 命令失败

回答、草稿、核对和控制命令在事务内登记内存回滚动作。回执写入失败时，恢复原运行版本、待办和节点状态，保留独立分支正在使用的对象。交接创建使用保存点，目标创建失败不会遗留调度通知或半份运行。事件补读和慢连接测试见[事件用例](tests/events.test.ts)。

## 角色与授权

`library.pinRoles` 为带版本的 Agent 节点补入对应历史定义，递归处理静态子图，已删除角色不能用于新运行。默认模块启用 `strictForms`，表单的 `resource: 'agent-templates'` 字段按目录验证。静态验证不占用模型请求，也不要求会话密钥。配置供应商和模型使用公开字段清单，凭据通过专用接口提供。排队模型请求在真正派发时读取当前凭据，原运行固定的地址或协议变化会中止调用。

## 正常关闭和意外中断

`close()` 停止派发，通知模型请求中断并清理所有活动和待答实例的 Shell。中断回复通过原调用转成交互，重新请求需用户选择。进程退出凭证和工具结果分开登记，恢复可按同一 `process_id` 和已确认的退出记录结算。后台仅有启动成功记录且没有可靠退出凭证时，恢复报告 `BACKGROUND_EXIT_UNKNOWN` 并保留未决操作。服务不按旧 PID 接管或重跑进程。参见[关服测试](../../tests/integration/shutdown.test.ts)。

调度写入失败后，服务阻止该内存实例继续保存并关闭其进程。重启先恢复未决文件路径的锁，再恢复导出和调度。日志中的 `scheduler.error` 指示需要检查存储与最后一次有效快照。

## 终态和历史子图补证

操作的 `canReconcile` 为真时可提交 `{expectedVersion, remark?}`，版本取自操作，说明最多 4096 个字符。Git 核验在事务外只读执行，工作树内的文件须先验证创建登记与当前树身份。命令提交时再比较工作区和操作版本。无法核实时，有说明就追加到 `remarks` 并保留未知状态，空说明返回 `INSUFFICIENT_EVIDENCE`。补证不会唤醒运行，只有核实的文件结果才会在事务成功后释放路径锁。

轨迹可通过 `evidence` 精确筛选包含指定证据引用的请求。每个模型请求记录实例、模型和调用标识。工具条目同时保留 `result` 与实际回填的 `modelContent`。独立工具节点的报告也覆盖反馈历史和已替换的子图。
