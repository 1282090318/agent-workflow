# @weave/tool

本包管理工具定义、授权、等待、恢复和模型结果预算。只依赖 JSON Schema 校验与 Node 标准库。参见[执行契约](../../plan/tool/README.md)与[独立测试](tests/executor.test.ts)。

## 绑定和执行

```ts
import { Registry, define, schema, ok, batch, dispatch } from '@weave/tool';

const read = define('read', '查询当前标题', schema({}), () => ok({ title: '笔记' }));
const tools = new Registry([read]).bind(['read']);
const step = batch(tools, [{ id: 'a', name: 'read', arguments: {} }]);
await dispatch(step, tools);
```

`bind(required, optional)` 拒绝缺失的必需工具。`batch` 复制参数并保存调用 ID、操作键、并发分组、展示器版本与额度。连续并行项同组，独占项单独一组。默认同时最多 8 项。`dispatch` 只执行未完成项，返回 `completed`、`waiting`、`paused` 或 `cancelled`。独立节点将预算指定为 `null`。模型参数、运行权限和审批分别检查，宿主通过 `policy` 收紧权限或选择审批方式。

### 注入工具

调用方创建[文件](../tool-file/README.md)、[Shell](../tool-shell/README.md)、[提问](../tool-ask-user/README.md)或[角色管理](../tool-agent-manage/README.md)工厂，再把返回的工具交给 `Registry`。单个注册表内名称唯一，`definitions()` 只输出模型声明。执行回调、权限和资源留在宿主。具体工具包依赖本包，执行器不引用它们。

当 `policy` 为 `ask` 时，预检得到的目标字符串经 `approval(target)` 转成专用提示，未提供时使用通用提示。等待中的 `next: 'authorize'` 恢复后仍会检查当前权限、参数和目标。即使宿主已切换为自动允许，原审批仍须明确结算。目标变化返回 `TARGET_CHANGED`。

## 保存与恢复

外部操作在写入前调用 `ctx.intent`。宿主 `save` 同步持久化检查点，失败时阻止继续执行。意图存在而结果缺失或抛错时进入 `reconciliation`。`settle` 对授权等待只返回 `{approved}`，对业务提问、子调用、核对只返回已核实的 `ok` 或 `fail`。无结果时返回 `undefined`。完成项不会重放。

`interaction` 分配问题与选项标识。`submit` 校验当前修订号，草稿只增加修订号，正式答案进入 Answered。`consume` 只接受该状态。取消或换版用 `invalidate` 保留已有答案并撤销消费资格。存储方需把消费和继续位置原子保存。

## 结果容量

`modelContent` 只在收齐后定稿。默认合计 100000 个 Unicode 码点。`presenter.measure` 给出最小长度，`render` 在分配额度内标记省略并返回节选。无展示器时全文必要。先扣所有必要长度，再按原调用顺序分配剩余部分，超额保留必要文本。恢复时展示器版本改变会抛出 `PRESENTER_INCOMPATIBLE`。
