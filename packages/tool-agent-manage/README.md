---
description: "把宿主提供的角色创建、停止与回收能力绑定到指定作用域。"
kind: "package-reference"
---

# @weave/tool-agent-manage

## 概述

`agentManagement(scope)` 创建三个独占工具，由[工具执行器](../tool/README.md)注册。工具按模块成员身份限制创建、停止和回收操作。实际 Agent、模型、权限和检查点由宿主持有，本包不创建数据库连接，也不调度工作流。

## 目录

- [工具与作用域](#工具与作用域)
- [使用本包](#使用本包)
- [生命周期](#生命周期)
- [开发与验证](#开发与验证)

## 工具与作用域

| 工具 | 参数 | 生效条件和结果 |
| --- | --- | --- |
| `create_agent` | `template` 或 `role` 二选一 | 模板必须在 `templates` 中。临时角色要求 `temporary: true` 且职责包含非空白字符。成功返回 `{ id }` |
| `stop_agent` | `id` | 成员仍可用时调用 `stop(id)` 取消当前调用，成员身份保留 |
| `release_agent` | `id` | 调用 `release(id)` 回收成员。重复回收返回 `{ id, released: true }`，不再触发回调 |

`owner` 表示当前作用域的所有者。停止或回收所有者和外部实例都会得到 `FORBIDDEN`。已回收实例再次收到停止请求时返回 `RELEASED`。

`create` 负责应用模板、限制模型和工具能力、分配唯一标识。工具参数不接受额外的权限字段。临时角色的只读约束仍须由宿主落实，不能仅凭职责文字判断它是否有权使用 Shell。

## 使用本包

下例使用内存集合模拟宿主。实际应用可将回调接到自己的[实例管理](../agent-node/README.md)逻辑。

```ts
import { Registry, batch, dispatch } from '@weave/tool';
import { agentManagement } from '@weave/tool-agent-manage';

const members: string[] = [];
const released: string[] = [];
const active = new Set<string>();
const registry = new Registry(agentManagement({
  owner: 'host',
  templates: ['reader'],
  members,
  released,
  create() {
    const id = crypto.randomUUID();
    active.add(id);
    return id;
  },
  stop(id) { active.delete(id); },
  release(id) { active.delete(id); },
}));

const step = batch(registry, [
  { id: 'call-1', name: 'create_agent', arguments: { template: 'reader' } },
]);
await dispatch(step, registry);
console.log(members);
```

只有 `create` 返回有效标识后才追加到 `members`。空标识、所有者、现有成员或已回收成员的标识都会得到 `INVALID_INSTANCE`。检查发生在回调返回之后，宿主需避免在标识冲突时遗留实例。

## 生命周期

`members` 和 `released` 都是调用方提供的可变数组。成功回收后在 `released` 中追加标识，仍保留原来的成员记录。将两个数组与模块检查点一起保存，恢复时重新绑定回调。若多个批次共享一个作用域，宿主还需协调并发，独占声明只约束单个批次。

[工作流模块](../workflow-modules/README.md)有各自的角色协议。主持式讨论通过 `create_participant` 管理议题参与者，需求主持人的生命周期跨越修订轮次。任务编排通过 `create_task` 登记任务和依赖，执行阶段再创建编码实例。普通工作台节点不会因此获得跨模块管理权限。

## 开发与验证

[工厂入口](src/index.ts) 包含作用域检查和回调顺序。[独立测试](tests/agent-manage.test.ts) 在同一批次内创建、停止并两次回收同一成员，检查回收回调只执行一次，成员身份仍有记录。集成宿主时还需核对越权模板、外部标识、所有者自删与临时角色权限。

在仓库根目录执行 `node --import tsx --test packages/tool-agent-manage/tests/agent-manage.test.ts`。
