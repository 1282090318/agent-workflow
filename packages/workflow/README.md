# @weave/workflow

纯 TypeScript 图引擎。注册表、记录类型检查器和存储由宿主提供。模型、交互、业务角色和文件操作留在处理器内。参阅[图格式](../../plan/workflow/README.md)和[可复跑用例](tests/graph.test.ts)。

## 最小图

```ts
import { createWorkflow, memoryStore } from '@weave/workflow';

const engine = createWorkflow({
  handlers() {
    throw Error('UNKNOWN_HANDLER');
  },
  store: memoryStore(),
});
const run = await engine.start(
  {
    nodes: [
      { id: 'in', type: 'start', config: { outputs: { task: 'String' } } },
      { id: 'out', type: 'end', config: { inputs: { task: 'String' } } },
    ],
    edges: [{ kind: 'data', from: ['in', 'task'], to: ['out', 'task'] }],
  },
  { task: '检查标题' },
);
```

## 定义和校验

`Graph` 包含节点与边。唯一 start 声明输入，end 声明结果。agent、tool 和 module 通过 `handlers(node)` 解析版本、配置检查、端口与执行函数。condition 只接受白名单谓词，subgraph 的 `config.graph` 内联子图，子图所有出口必须有相同的公开结构。内置类型有 String、Number、Boolean、JSON，后缀 `?` 表示可选。业务类型由 `records` 注册。

数据边按端口传值，控制边按节点传递执行资格，`when` 只能连接条件出口。必需输入有唯一来源。`feedback` 指明条件、返回目标、分支和端口映射，回到祖先节点，保留旧调用并创建新 ID。普通环、不可达节点、脚本及活实例引用被拒绝。缺少必需输出报告 `MISSING_REQUIRED_OUTPUT`。

## 调度和恢复

`create` 固定定义，`pump` 推进到终态、暂停或全部等待。`start` 合并创建与推进。运行中每次领取和提交都调用同步的 `store.save`。处理器用 `slot.state` 保存可序列化状态，`save` 提交安全点。`waiting` 返回等待 ID，宿主保存事实后调用 `wake` 再 `pump`，重复唤醒不重复领取。`command` 处理暂停、继续和取消，操作后再次推进。恢复快照先调用 `restore` 重查定义并释放旧领取。

每根默认 8 个计算名额。`expand` 交出图、输入和递增版本，可限定本子图同时执行数。父调用让出名额，子图完成后模块读取 `slot.child`，旧版进入 `past`。等待只阻塞依赖路径。分支失败停止新派发，在途任务保留真实结果。完成需要恰好一个生效出口及全部生效分支收尾。

运行 `node --import tsx --test packages/workflow/tests/*.ts` 覆盖无模板运行、单名额恢复、双子图共享额度、反馈、失败顺序和取消。

## 冻结后的收尾

动态子图阻塞后父处理器可以返回 `drain`，显式列出允许继续的已启动节点及其收集节点。引擎只调度该集合，原子图的其他等待保持不可唤醒。集合终结后父节点再次看到阻塞状态。切换新版本时保留旧图和调用标识，旧等待不能驱动新图。

## 命令与事务

持久化宿主可以向 `createWorkflow` 提供 `afterCommit`。取消命令先登记运行状态，待事务成功后再发出中断信号。不存在事务的内存宿主直接通知。等待中的节点通过 `wake` 重新具备调度资格，暂停状态仍需显式解除。

`wake` 只恢复原图内的等待。失败后[重新运行](../../docs/backend/api.md#8-运行中断与重新运行)由宿主从原输入创建另一份图实例。引擎不复用失败实例的节点输出、等待项或运行级授权。

## 导入边界

图对象只接受 `nodes` 和 `edges`。节点由 `id`、`type`、`config` 和可选 `label` 构成，反馈边才接受 `map`。布局与运行实例单独保存。嵌套错误沿父节点路径返回。

宿主可在 `stopping` 返回真时停止新派发。在途节点到达安全点后保存 `run.suspended`，保留运行资格，重启时仅恢复运行中图的在途节点。用户显式暂停与阻塞中的子图保持原控制规则。

## 检查点异常

调度期间 `store.save` 抛错会触发 `onCheckpointFailure` 并通知同根分支停止。`pump` 等待在途处理器退出，拒绝后续落盘，向宿主返回首次错误。宿主须丢弃这份运行实例，从最近提交的快照恢复。外部控制命令由宿主事务单独处理。
