# @weave/tool-ask-user

通过[通用工具执行器](../tool/README.md)注册和调用此包提供的工具。

## 用户提问

`@weave/tool-ask-user` 导出 `askUser(maxQuestions = 5, maxOptions = 6)`。参数 `questions` 包含题干 `question` 和 `type`。类型为 `text`、`single_select` 或 `multi_select`。选项的 `label` 用于展示，`recommended` 只作提示。`allow_custom` 允许自定义选项，`required: false` 允许跳过。业务回答由调用方用 `interaction` 保存，按 `labels` 得到可读文字，结算原调用。等待期间余项保持原参数。
