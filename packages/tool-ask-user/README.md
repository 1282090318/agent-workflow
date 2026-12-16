# @weave/tool-ask-user

`ask_user` 负责向用户收集业务信息，返回 `kind: business` 的交互等待。操作授权由[通用工具执行器](../tool/README.md#注入工具)触发，业务答案不能放行 Shell。

## 用户提问

`@weave/tool-ask-user` 导出 `askUser(maxQuestions = 5, maxOptions = 6)`。参数 `questions` 包含题干 `question` 和 `type`。类型为 `text`、`single_select` 或 `multi_select`。选项的 `label` 用于展示，`recommended` 只作提示。`allow_custom` 允许自定义选项，`required: false` 允许跳过。业务回答由调用方用 `interaction` 保存，按 `labels` 得到可读文字，结算原调用。等待期间余项保持原参数。

## 校验与恢复

文本题不接受选项和 `allow_custom`。选择题至少有一个选项，单选题最多推荐一项。模型不生成交互、问题和选项标识。正式回答使用宿主分配的 ID，自定义文本在单选中占一个选择。推荐项不会自动成为答案。

[独立示例](tests/ask-user.test.ts)用 `new Registry([askUser()])` 注册工具。首次分派返回 `waiting`。宿主保存交互、正式回答和消费位置，恢复时由 `settle` 返回这次调用的结果。草稿不改变调用位置。详细结构见[交互契约](../tool/src/interaction.ts)。
