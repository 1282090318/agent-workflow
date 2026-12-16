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
