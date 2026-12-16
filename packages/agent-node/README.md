# @weave/agent-node

本包在单个实例上执行串行调用，连接 [模型](../llm-api/README.md)、[上下文](../context/README.md) 和 [工具执行器](../tool/README.md)。不需要 HTTP、图引擎或 SQLite。完整可运行示例见[笔记标题集成测试](../../tests/integration/agent.test.ts)。

## 创建和调用

```ts
const a = createInstance(
  'review',
  { name: '审查者', systemPrompt: '核对验收条件', tools: [] },
  client.model,
);
const invocation = invoke(a, '核对标题规则');
const result = await advance(a, invocation.id, { client, tools, save });
```

`resolveDefinition` 对固定目录中的模板及局部覆盖生成副本，临时定义只属于本次运行。`binding` 核对模型能力、容量和必需工具。`createInstance` 为每份定义建立独立工作上下文，`invoke` 只接受空闲实例。等待调用仍占有实例。`enqueue` 登记带来源的通知，不唤醒等待中的调用。

## 恢复与取消

`advance` 在等待、安全暂停或终态返回。`save` 同步保存整个实例及宿主状态。跨进程使用相同实例快照、调用 ID 和资源绑定恢复。`waits` 返回工具、审批、子调用、核对或控制请求。`host.settle` 只处理原工具的结果，`decide` 处理步数和模型中断。已保存的未完成业务请求等待用户明确重发。网络退避和总结不计步，重发与超窗后新请求各计一步。

`maxSteps` 默认不限。达到限制仍处理已生成的全部工具。增加额度、解除限制或结束调用由宿主决定。超窗只有在强制压缩真正缩小输入后可再请求一次。`cancel` 保留已发生操作和未知效果。`dispose` 验证所属作用域，调用工厂清理函数并标记是否成功。

### 模型中断

业务输出截断、断流、供应商失败或本地容量不足会产生 `model_interrupted`。明确超窗时，若无法缩小输入或新请求再次超窗，会以容量不足等待用户。取消不生成这项待办。

`decide` 返回 `'retry'` 复用当前额度，返回 `{output: 16384}` 可在模型和角色上限内调整本次调用剩余步骤的输出预留，返回 `'end'` 则保留原原因并以失败结束。重新请求按上一个完整步骤重建输入，新请求用 `retryOf` 关联原请求，不执行截断的工具参数。调用者要继续使用原实例和调用 ID。示例见[模型步骤测试](tests/loop.test.ts)。

## 交付和追踪

`output.text` 只取最后一步正常响应。自然结束需要正文，显式结束需要唯一的 `finish_task({})` 成功，允许空正文。混用只让该完成调用报错。`commit` 按调用、槽位与工具键封闭正式版本。提交完成后仍须等待调用正常结束，输出必需性由节点检查。`requests` 保留业务与总结请求、重试、压缩、模型步骤和工具结果。协议续传信息是私有数据，展示前由宿主过滤。

在仓库根目录运行 `node --import tsx --test packages/agent-node/tests/*.ts tests/integration/agent.test.ts`，其中写入和命令使用临时目录，模型由固定响应提供。

`Bindings.additionalTools` 仅由宿主在当前调用注入。此处列出的名称与角色工具合并后仍须在传入注册表中存在。等待恢复时宿主按原调用重新绑定。

## 绑定校验

请求开始前校验名称、提示、工具数组、并发、步骤上限、结果字符预算和结束工具开关。`parallel`、`maxSteps` 为正安全整数，`resultBudget` 为非负安全整数，`temperature` 为有限数。工具注册表只暴露绑定后的定义。
