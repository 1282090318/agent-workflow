# @weave/workflow-modules

业务模块在服务端登记。`modules(runtime)` 提供带端口、配置表单、校验和执行器的节点，`records` 为记录端口提供类型检查。图中只保存名称、实现版本和公开配置。以 [需求模板](../../templates/workflows/requirement-analysis/workflow.json) 为例，入口的 `brief` 为非空字符串，出口包含获准的 `requirement` 和设计 `design`。通过 [Core](../core/README.md) 的 `templates` 选项安装。未安装时图引擎仍可独立使用。

## 讨论与实例

[主持式讨论](src/multi-agent-debate/index.ts) 接受 `goal` 和可选 `material`，交付 `discussion`。`host` 指向模板 ID，`participants` 列出可邀请模板。主持人也可传 `role` 创建只提供公开正文的临时角色。`members`、`topics`、`rounds` 默认分别为 8、20、12。每次同时点名一人。

- `create_topic`、`update_topic`、`list_topics` 维护有序议程，修改保留轮次。`create_participant` 和 `list_participants` 只暴露组内成员编号与名称。
- `select_speaker` 的等待与点名工具键关联。宿主先保存成员、问题和继续位置。同一成员按自己的游标补齐发言，重新发言沿用实例，恢复沿用调用。空白发言返回 `MISSING_REQUIRED_OUTPUT`，轮次不变。
- `finish_topic` 要求有公开发言。未收敛且已到上限时，交互绑定讨论、议题、版本和轮次。回答后按裁决再次总结。`finish_discussion` 需要所有议题关闭，审查须提交含条目、原因和阻塞标记的 `issues`。提交后仍需正常结束调用。
- 普通角色没有主持工具。模板可用能力还要与所在模块及工作区授权取交集。子调用待答时，外层只登记当前可处理的待办。终结时按所属节点回收实例。

## 需求和设计

[需求分析](src/requirement-analysis/index.ts) 持有需求主持人。每轮审查获得自己的角色和上下文，只接收明确交付的简报、决定和待审版本。退回会复制草稿，原主持人开启新调用。默认每三次退回询问用户，含阻塞项时不可接受。`design-spec` 节点由独立角色将获准的 `RequirementSpec` 转成 `DesignSpec`。

[规格工具](src/shared/spec.ts) 使用同次模型响应的完整正文提交章节。一次响应只能有一个正文消费者。移动章节可设 `moveOnly`，删除后仍需修复失效的需求引用。`add_requirement` 绑定章节，`add_acceptance_criterion` 绑定现有需求。两者可按已有 ID 修订。程序维护 ID 和顺序。发布会检查非空正文、引用和覆盖，工具错误保留草稿供修正。`finalize_requirement_spec` 和 `finalize_design_spec` 分别锁定本次调用的正式输出。正文声明和未完成片段无法发布。外部导入创建独立设计，验收条件的内部引用为空。

[集成测试](../../tests/integration/requirements.test.ts) 用固定模型响应、临时工作区和 SQLite 检查修订、裁决、重启与回收。

## 规格目录与冲突处理

[共享导出函数](src/shared/export.ts) 使用工作区中的 `.weave/specs/001-标题/`。编号按工作区分配，需求、设计和任务分别使用 `requirement.md`、`design.md`、`task.md`。目录不能经过符号链接。文件仅供阅读，导入会创建新的内部版本。

标准路径绑定目标代次和上次成功写入的摘要。写入前持有路径锁，先登记预期内容与原摘要。重开后若实际内容等于预期，直接登记成功。冲突时可选保留、覆盖或另存。覆盖再次核对用户决定时的内容，旧代次仅可另存。导出不会更改 `.gitignore` 或提交文件。

## 编排协作

[task-planning](src/task-planning/index.ts) 消费固定的 `DesignSpec` 和可选修订原因。编排器用 `create_task` 逐项建立草稿，`update_task`、`remove_task` 修订，`list_tasks` 和 `get_task` 可并行查看当前版本。任务包含标题、描述、交付物、依赖 ID、执行角色、验收 ID 及验证方法。角色来源支持 `{type:'template',templateId:'executor'}` 或包含 `definition` 的临时角色。目录按运行固定，权限执行前复核。`scope.paths` 仅说明分工。

`finalize_plan` 拒绝空计划、依赖环、悬空引用、无效角色和未覆盖的条件。延期的验收条件逐条写明原因和验证责任人。发布锁定本次调用的版本，调用成功且具有提交时才交付 `TaskPlan` 和独立的 `task.md`。`order` 按拓扑层级及任务编号稳定排序，`toGraph` 把每个任务变为准备、执行和收集三个节点，前置成果通过同名端口接入后继。转换不启动工作树或模型。参见[编排测试](../../tests/integration/planner.test.ts)。

## 仓库和工作树

[Git 适配器](src/task-execution/git.ts) 只接受工作区根仓库，固定实际 Git 公共目录与基线 SHA。每棵工作树带有运行、计划、版本和任务标识。默认在 `~/.codex/worktrees/<名称>/<仓库>` 下创建，使用 `codex/` 分支。宿主可设置专用临时根。测试全程使用临时仓库和独立的临时根。

创建、合并、收集和移除通过 `journal` 先保存意图。对已记录的意图只核对现场。未知结果保留证据和现场。合并先剔除已被其他提交包含的祖先，按调用方提供的稳定拓扑次序整合。冲突保留路径与 MERGE_HEAD。收集只暂存执行者列明的实际变更，并核对分支、起点、提交父关系和最终工作区。

回收前再次检查路径、注册关系、锁、HEAD、独立交付引用和祖先。进程未确认、目录中尚有未跟踪或忽略的文件、存在子模块等情形都会保留现场。普通回收只调用 Git 的非强制移除。参见[真实仓库测试](../../tests/integration/git.test.ts)。

## 任务执行与独立审查

[执行模板](../../templates/workflows/task-execution/workflow.json) 串联 `git-baseline`、`task-planning`、`task-execution`。仓库检查先于编排。缺少仓库或提交时，用户可通过[工作区 Git 接口](../../docs/backend/api.md#10-仓库和受审文件)分别确认初始化和首次提交，也可自行处理后重查。有未提交改动时选择现有 HEAD、自行整理后重查或取消。模板只接收当前工作区的固定设计引用。执行模块的 `base` 和 `plan` 由前置模块生成，客户端不能直接构造。每版确认默认开启，`confirm:false` 仅关闭计划确认。`concurrency` 默认 4，仍受图引擎根并发限制。

- 执行 Agent 绑定独立目录与实例。通过 `list_evidence` 查看成功的文件访问和已确认的前台命令，`submit_task_result` 逐条引用本调用的证据并列明全部实际变更。收集器核验工作树状态及提交。无修改记录受检 SHA。提交任务结果或阻塞后不再接受新的写入。
- `report_blocker` 登记原因、受影响任务、进展和证据。业务阻塞冻结当前子图，独立且已启动的任务可完成收集。遇到待答时用户可等待或取消这些任务。重编排使用新实例并保留旧图，旧待办不能再驱动执行。复用需要显式提供 `reuse`，核验来源版本、交付物、验收条件、证据、实际依赖和提交。
- 汇总角色处理前置或汇总冲突并调用 `submit_integration`。独立审查者查看候选 SHA，调用 `report_issue`、`submit_review`。只有在当前候选上逐项核验通过、无阻塞且分支仍指向受审 SHA 才能交付。返回的 `delivery` 包含独立分支、固定提交、逐任务检查、计划、审查和保留路径。宿主不向远端发送变更。交付后的[文件读取和快进](../core/README.md#受审交付)由 Core 处理。
- 阻塞和审查退回共用 `repairs` 次自动重编排，默认 3。额度耗尽时每次同意只增加一次。用户在确认前要求修改会派生新版本，保留旧版并重新申请批准，不扣修复额度。

[端到端集成场景](../../tests/integration/execution.test.ts) 使用临时仓库、实际提交和模拟模型。覆盖两模板交接、旧审批、手改任务文件、拒绝过期证据、交付分支与审查一致、冻结等待后重启和成果复用。

## 模型调用注意事项

选择能够在单次响应中同时返回普通正文和原生工具调用的模型。章节正文写在调用之前，参数只传标题与顺序等元数据。空正文返回 `EMPTY_SECTION_BODY`，多项竞争正文返回 `AMBIGUOUS_SECTION_BODY`。错误通过原调用回填，下一步仍由角色决定。成功发布的章节不会被重复调用覆盖。真实测试的费用与范围见[供应商实测](../../tests/live/README.md)。

## 中断后的 Git 核验

`inspectGit(intent, workspace)` 只读取既有工作树和提交。快进要求结果为指定输入，普通合并校验两个直接父提交的顺序。收集核对起点、提交说明、实际差异与声明路径。回收中断时检查目录与登记均已消失、交付分支仍指向受审提交且包含原成果。未决写入、进程和其他 Git 操作阻止对应目录的回收。交付结果保留前轮未清理路径。

审查组的用户裁决和明确接受的非阻塞意见随获准需求传给设计者。`decisions` 按回答来源追溯，原候选保留提交时的决定。参见[需求恢复用例](../../tests/integration/requirements.test.ts)，按点名、正文、结果回填、审查退回与新调用创建五个位置连续重新打开数据库。
