# @weave/context

管理一个实例的工作上下文和总结请求。完整原文、工具数据及实际用量由调用方单独保存。参见[容量约定](../../plan/context/README.md)与[测试样例](tests/context.test.ts)。

## 生命周期

1. 用 `memory(system, environment)` 创建实例。`task` 切换调用，把上个任务移入普通历史。`inject` 以事件 ID 去重，标记来源，绝不提升到系统角色。
2. 在需要新业务请求时调用 `prepare(memory, client, {tools, output, policy})`。结果给出有序消息、实际参与本次输入的注入、估计量和压缩记录。保存检查点后发送请求。
3. 整份响应及所有工具结果到齐再用 `accept` 追加一步。`verify` 检查调用与结果 ID 一一匹配。提交消费进度时保留后来到达的注入。等待期间无需总结。

## 容量

有效窗口默认取模型容量的 90%。输入预算取窗口减本次预留与独立输入限制中较小值，再扣窗口的 5%。`occupancy` 分母是有效窗口，`pressure` 分母是输入预算。`local` 以每四个码点一个 Token 加消息与块开销估算。最近一次成功业务请求的实际输入可用时，按前后估值净差更新，负值和不可比基准回退本地整份估算。

## 总结和异常

压力达到 90% 时优先保留连续的最近两步，并按预算的 25% 扩展。关联组 `linked` 一同保留。旧前文转成带来源的文本，移除协议续传字段，在同一模型上独立总结，不声明工具。可传 `summary` 回调保存各段请求、纠正和实际用量。候选缩小且预算允许后才替换前文。切换与持久化由宿主在同一检查点完成。

截断最多精简重试一次，扩大范围最多两次。原输入可发送时允许连续两次降级并附警告。供应商明确超窗后使用 `force`，没有严格缩小则报 `CONTEXT_CAPACITY`。分段失败保留原上下文，不重放业务工具。

## 预算算例

```ts
import { budget, estimate } from '@weave/context';
import { deepseek, message } from '@weave/llm-api';

const model = deepseek('example', 128000, 65536);
const limits = budget(model, model.maxOutput);
const measured = estimate(model, [message('检查标题')], [], model.maxOutput, {});
```

该示例只做本地计算。有效窗口为 115200，扣除 65536 输出和 5760 安全余量后，输入预算为 43904。默认压缩压力线为 90%，即估计输入达到 39514 Token 时触发。估算还包含工具声明的开销，因此接入新工具后要重新计算。`measured.basis` 可区分完整估算和有实际输入基准的估算。

## 调用方检查清单

- 每个角色实例单独创建 `Memory`。同实例切换任务时保存生效摘要、待接收注入和已接受的完整步骤。
- `prepare` 可能产生总结请求。为各段分别记录用量与错误，业务输入基准只采用成功业务请求的实际值。
- 中断时保留旧前文和未消费注入。用户决定重发后分配新的业务请求标识。完整的调用与结果对通过验证后再提交新的上下文版本。

运行 `node --import tsx --test packages/context/tests/*.ts` 可核对估算边界、结果 ID 配对、总结失败及取消。
