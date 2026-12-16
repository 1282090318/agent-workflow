# 本地应用服务与 API

Core 在本机回环地址提供 REST 和 SSE。路径和载荷是首版草案，浏览器关闭后任务仍可运行。

## 应用组装

提供 API，组装可复用框架和两套内置模板。用户模板与内置模板享有相同运行语义，无旧前端兼容要求。

宿主支持用户创建和编辑可复用的 Agent 模板，向编排者提供获准选用的模板。选用模板与新建临时角色均解析为 [Agent 定义](../agent-node/agent-template.md)，不要求基础包访问模板库。

## 本地进程和访问边界

`apps/server` 只负责启动、配置与关闭。`@weave/core` 在一个 Node.js 后端进程内组装 HTTP、事件推送、调度器、Agent、工具宿主、SQLite 和后台进程管理。耗时搜索可以使用独立 Worker。首版不部署 Redis、独立消息队列、分布式 Worker 或微服务。

默认只监听本机回环地址，不提供公网或局域网多人模式。校验应用会话、浏览器来源和资源授权，敏感写入额外校验请求合法性。优先使用操作系统凭据存储，不可用时经环境变量或当前会话提供。数据库只存引用，前端、模板导出和日志均不含明文密钥。

宿主统一协调[调度并发预算](../workflow/README.md#并发预算均可配置)。所有嵌套子图共享根运行的计算额度。等待释放计算名额，不释放被占用的实例。应用只在提交待调度记录后发送唤醒通知。

宿主解析凭据、工作区和授权，注入存储、日志及工具。讨论轮次和编排时机归模板与组件管理，不在 HTTP 路由判断模板名称。

## 一次运行跨越两次浏览器连接

```mermaid
sequenceDiagram
    participant U as 画布
    participant C as 应用服务
    participant W as 图引擎
    participant D as 存储
    U->>C: 提交模板版本、输入和资源绑定
    C->>W: 校验并启动
    W->>D: 保存运行和绑定版本
    C-->>U: 返回运行标识
    W->>D: 保存待回答问题和检查点
    U->>C: 重新连接并查询运行
    C->>D: 查询状态和未答问题
    C-->>U: 返回当前快照
    U->>C: 按交互标识提交回答
    C->>W: 请求恢复对应分支
```

浏览器刷新后应以[持久化状态](../dao/persistence-model.md#运行存储入口)为准，再接收后续进度。若两次回答竞争同一问题，后到的请求应获知当前状态，不能再次推进节点。模板错误定位到节点与端口，资源错误定位到绑定项，运行中错误则携带本次调用标识供[轨迹](../log/README.md)查询。

## 资源与命令

路径前缀为 `/api/v1`。宿主校验会话、请求来源及目标资源权限。凭据写入专门的受控入口，读取与导出只给引用和是否可用，不回传密钥。模板不能直接使用任意本地路径或其他运行中的句柄。

| 方法与相对路径 | 输入或返回 |
| --- | --- |
| `GET /node-types` | 七类节点、已注册模块及版本、端口、配置表单和允许操作符 |
| `GET /providers`、`GET /models` | 连接预设、模型资源、能力、容量与凭据可用性 |
| `GET /agent-templates`、`GET /workflows` | 允许访问的模板目录，查询具体版本使用资源 ID 和版本 |
| `POST /agent-templates`、`POST /workflows` | 新建或复制；编辑已有资源以版本为前提发布新版本，不改在途运行 |
| `POST /workflows/validate` | 图结构与资源检查；错误定位到子图、节点、端口和字段 |
| `GET /workspaces`、`GET /artifacts` | 获准工作区、导出状态与版本；导出补写不重新运行 Agent |
| `POST /runs` | 模板 ID、版本、工作区引用、参数与资源绑定；返回运行 ID |
| `GET /runs/:id` | 状态快照、版本、事件游标、待答请求与等待原因 |
| `GET /runs/:id/graph`、`GET /runs/:id/trace` | 按展开版本查询图，按调用分页查询轨迹；不返回私有协议载荷 |
| `POST /runs/:id/pause`、`resume`、`cancel` | 首版仅作用于整次运行；返回已受理状态，不能冒充清理已完成 |
| `PUT /interactions/:id/draft` | 版本与草稿，不调度；已回答的请求不可覆盖 |
| `POST /interactions/:id/answer` | 版本与正式回答，按交互类型校验后记录恢复资格 |
| `GET /runs/:id/events` | SSE 订阅，可从已消费序号之后补发 |

### 模块在四个入口中的表示

`GET /node-types` 为 `module` 返回可选标识、实现版本、公开输入输出和参数约束。校验请求拒绝未注册模块。运行图只返回一个模块节点，轨迹通过节点调用 ID 展开获准查看的发言、工具和裁决。快照携带等待原因、待办 ID 和可用操作，不暴露模块私有状态或 Agent 句柄。

## 界面操作与恢复命令

所有变更先核对会话及资源权限。命令携带 `Idempotency-Key`，已有目标携带 `expectedVersion`，创建时由服务端分配标识。相同命令重送按[回执规则](../dao/persistence-model.md#恢复调度与版本)优先返回原结果。下表为上一表的补充；资源库变更返回资源版本并刷新相应目录，不强行写入某次运行的事件流。

| 操作 | 命令 | 成功结果与通知 |
| --- | --- | --- |
| 配置、发布与删除资源 | `POST /{collection}`、`DELETE /{collection}/:id`，集合限 providers、models、agent-templates、workflows、workspaces | 新版本或删除标记；引用中的版本受保护，删除工作区绑定不删文件 |
| 配置凭据及授权 | `PUT /providers/:id/credential`、`PUT /workspaces/:id/grants` | 只返回引用、可用性或授权版本；回执不存凭据正文，敏感载荷使用受保护的摘要 |
| 导入外部规格 | `POST /specs/import`，携带授权文件引用、正文映射和验收条件 | 内部版本或逐项校验错误 |
| 计划确认、修订、取消 | `POST /interactions/:id/answer`，绑定计划版本和意见 | `interaction.answered`；修订生成新草稿，不直接执行 |
| 响应中断、额度耗尽 | 同一回答入口，绑定原请求或调用，按类型选择重发、增额或结束 | 保存选择，按暂停和额度规则消费，不等同于 `resume` |
| 未知效果 | 同一回答入口，绑定操作 ID，提供证据或终止；`GET /runs/:id/operations/:operationId` 查询 | `operation.reconciled` 或仍待核对；已终止或已替换作用域的操作通过 `POST /runs/:id/operations/:operationId/reconcile` 只补证据 |
| 导出重试及冲突 | `POST /artifacts/:id/retry` 指定版本和导出代次；冲突走回答入口 | `artifact.exported`、`artifact.failed` 或待选择；不重跑 Agent |
| 删除历史 | `DELETE /runs/:id`，仅限终态且无未决清理 | 删除回执或依赖冲突，刷新历史列表 |

快照另含待核对操作、活跃展开版本、待办类型、目标版本和允许动作。失效来源拒绝新回答和恢复；同键重取旧回执不重新授权操作。节点等待子调用只展示进度，没有回答按钮。

### 示例：启动和回答

```http
POST /api/v1/runs
Idempotency-Key: start-17
Content-Type: application/json

{"workflowId":"custom-notes","version":4,"workspaceId":"ws-1","inputs":{"task":"核对标题规则"}}
```

```json
{"runId":"r-17","status":"running","version":1,"lastEventSeq":3}
```

```http
POST /api/v1/interactions/i-42/answer
Idempotency-Key: answer-42-1
Content-Type: application/json

{"expectedVersion":3,"answers":[{"questionId":"q-1","optionIds":["reject-empty"]}]}
```

相同请求重送返回已记录结果；同键不同载荷报冲突。另一个窗口用旧版本提交其他答案时返回当前交互状态，不重复恢复。提交答案与调度执行分开：暂停中的运行可保存答案，恢复调度仍要等待解除暂停。

## SSE 与断线重连

```mermaid
sequenceDiagram
    participant U as 浏览器
    participant C as 本地服务
    participant D as 运行存储
    U->>C: 查询运行快照
    C->>D: 同一读视图读取状态及事件高水位
    C-->>U: 待答请求与 lastEventSeq 42
    U->>C: 订阅序号 42 之后的事件
    C-->>U: 补发 43，接续实时通知
    U->>C: 提交回答，携带版本及幂等键
    C->>D: 提交回答、恢复资格和事件
    C-->>U: 44 interaction.answered
```

```text
id: 44
event: interaction.answered
data: {"runId":"r-17","seq":44,"invocationId":"iv-2","interactionId":"i-42"}

```

持久化事件使用运行内递增序号，重连携带 `Last-Event-ID` 或初始 `after` 游标。客户端按运行与序号去重。游标失效或检测到持久事件缺口时重取快照。模型及 Shell 的瞬时增量不承诺逐字重放，不推进持久事件游标；重连从已保存正文、标明未完成的片段或有界日志恢复显示。最终消息以规范化内容块为准。

服务端先登记实时订阅并暂存通知，再读取持久高水位 H，补发 `(游标, H]`，之后顺序合并暂存与实时事件，忽略已发送序号。缓存溢出或发现缺口时回到持久记录补读，不能仅切换到实时流。重连优先使用有效 `Last-Event-ID`，初次使用 `after`。`stream.gap` 只提示瞬时内容缺失，不更新游标。

## 错误与验收

错误草案：`{ code, message, runId?, nodeInvocationId?, field?, currentVersion? }`。参数无效、无权访问、目标不存在、版本冲突与状态不允许分别报告。运行时故障作为运行事件，不把一次 HTTP 受理成功解释成工具已成功执行。

验收：快照之后、订阅之前产生的事件不丢失；两个窗口回答只推进一次；相同启动命令重发不会生成两个运行；节点控制必须指定当前运行中的实际调用；越权引用或导出时不泄露凭据。

复制内置模板并改名后可按相同入口启动；前端断开不等于取消任务；无权使用的工具不能经模板导入获得。

[画布](../web/README.md) · [轨迹](../log/README.md)

[返回设计索引](../README.md)
