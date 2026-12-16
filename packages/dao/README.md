# @weave/dao

基于 `node:sqlite` 的本地存储，公开入口为 `new Database(filename)`。省略文件名时使用内存。由应用持有单个写入协调器，在关闭服务时 `close()`。数据库首次打开应用 [SQL 迁移](src/001.sql)，不导入旧应用表。文件模式使用 WAL、外键和 FULL 同步。

## 快照与版本

`publish(collection, id, expected, value)` 写入不可变版本。新资源期望版本为 0。`resource` 可查具体版本，`list` 只列最新未删除项。删除写墓碑，不影响已经固定的版本。凭据仅存引用。

`save` 在一个短事务里保存运行快照、列表摘要、当前调度位置、交互或操作索引及一条顺序事件。`expectedVersion` 冲突抛出 `Conflict` 并附当前版本。`load` 返回最新状态。`ready` 读取待调度记录，`lookup` 解析所属运行，`events(id, after, through, limit)` 按开闭区间补读。终态可用 `remove` 删除历史，不触碰工作树。独立资源不级联删除。

## 事务和通知

`command` 按主体、命令、目标和幂等键记录回执。规范化请求摘要相同则直接返回旧回执，不重复校验旧版本。改变载荷触发冲突。已删除目标的关联回执只保留防重建标记。`transaction` 和命令回调限同步数据库操作，嵌套调用参与外层事务。通知放入 `afterCommit`，回滚时丢弃。外部副作用先提交意图，退出事务后调用，真实结果另行提交。

运行 `node --import tsx --test packages/dao/tests/*.ts` 检查两条 SQLite 连接、断开重开、事件游标、删除标记和回滚。

## 回滚和保存点

事务内可用 `afterRollback(fn)` 按登记的逆序撤销内存变更。`savepoint(fn)` 在现有事务内隔离可单独失败的写入，局部回滚会撤销该段内存变更并丢弃该段提交通知。保存点成功后仍须等待最外层提交。数据库事务内禁止异步回调。

## 幂等发布示例

```ts
import { Database } from '@weave/dao';

const db = new Database();
try {
  const body = { title: '笔记' };
  const command = { subject: 'local', command: 'create', target: 'notes', key: 'example-1', body };
  const send = () =>
    db.command(command, () => ({
      reply: db.publish('notes', 'note-1', 0, body),
      owner: 'notes/note-1',
    }));
  const first = send();
  const again = send();
  console.assert(first.version === 1 && again.version === 1);
} finally {
  db.close();
}
```

`owner` 关联回执到对应资源。一次命令的载荷变化需要换键，修改资源还需要读取当前版本。`VERSION_CONFLICT` 表示目标已变化，`IDEMPOTENCY_CONFLICT` 表示同键绑定了不同载荷，`TARGET_DELETED` 表示原回执已退役。

## 外部命令回执

[仓库命令](../core/src/repositories.ts)在 `command` 的同步回调中保存 `repository-commands` 资源，回执只引用该资源的 ID。候选提交和最终结果随后按资源版本发布。同键重发取回相同 ID，调用方仍须检查持久化结果和 Git 现场。数据库事务不能回滚已产生的仓库变更。

## 存储检查

使用完整备份时关闭写入进程，避免只复制仍在 WAL 写入的主文件。遇到 `INCOMPATIBLE_DATABASE` 时保留原文件并检查版本和数据库路径。重启恢复的工作由 [Core](../core/README.md#运行与恢复)负责，数据库只提供已提交的记录。
