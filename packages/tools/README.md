# @weave/tools

各工具工厂只接收本作用域的能力，通过 [工具执行器](../tool/README.md)完成绑定、校验和等待。推荐为每个实例单独创建注册表。

## 用户提问

`@weave/tools/ask-user` 导出 `askUser(maxQuestions = 5, maxOptions = 6)`。参数 `questions` 包含题干 `question` 和 `type`。类型为 `text`、`single_select` 或 `multi_select`。选项的 `label` 用于展示，`recommended` 只作提示。`allow_custom` 允许自定义选项，`required: false` 允许跳过。业务回答由调用方用 `interaction` 保存，按 `labels` 得到可读文字，结算原调用。等待期间余项保持原参数。

## 角色管理

`@weave/tools/agent-manage` 的 `agentManagement(scope)` 返回创建、停止、回收工具。`templates` 限定可用模板，`temporary` 开启时可接受临时角色正文。工厂外的创建函数负责将临时角色限制在授权能力内。`members` 与 `released` 随模块检查点保存。主持人及外部实例不可操作，重复回收不会新建实例。停止只取消当前调用，回收结束实例并保留历史。
