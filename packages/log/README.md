# @weave/log

提供宿主共用的敏感值处理、请求统计与本地诊断文件。业务历史和可重放事件由运行存储持有，诊断文件可以独立轮转。[测试](tests/log.test.ts)使用临时目录和虚构敏感标记。

## 数据边界

`redactor(known)` 接收非空敏感值。`text` 处理字符串，`clean` 处理 JSON 数据并移除协议续传块。每个流各取一个 `stream()`，按顺序调用 `write` 并在关闭时调用 `end`。跨块识别需要缓冲未完成行，单行超过 256 KiB 时省略剩余内容。此机制无法识别所有未知文件秘密。

`Trace` 区分业务与总结调用。`usage` 汇总服务商实际返回的输入、输出和缓存量。`incomplete` 或 `cacheUnknown` 表示相应统计缺失，累计数只能作为已知部分。首事件延迟和首段正文延迟分别记录。[运行快照](../../docs/backend/api.md#2-查询与等待)另附最近一次请求的上下文估算。该估算不计入用量，不补齐缺失的服务商数据。

## 诊断文件

`diagnostics(directory, options)` 返回同步写入函数，按级别、事件名和标量字段追加 JSON 行。默认 INFO，单文件 20 MiB，总计 500 MiB，轮转时清理超过 14 天的诊断文件。超大单条仅写入省略标记。调用方仅传必要标识、耗时、结果和错误码，禁止将完整模型载荷或文件作为字段。

## 按请求使用

```ts
import { redactor, usage } from '@weave/log';

const filter = redactor(['demo-value']);
const preview = filter.stream();
const safe = preview.write('demo-') + preview.write('value\n') + preview.end();
const totals = usage([{ usage: { input: 120, output: 24 } }, {}]);
```

这里 `safe` 只含替换标记与换行。第二次请求缺少用量，因此 `totals.incomplete` 为真。每次请求的正文、推理摘要、命令输出分别创建流，不能混合不同来源的半行。配置变化后新建过滤器，已有对象不会自动读取后续凭据。

## 运行与维护

`maxFile` 和 `maxTotal` 按字节计，`days` 按修改时间计算。`level` 从低到高为 DEBUG、INFO、WARN、ERROR。文件名为 `diagnostic-时间戳-随机标识.log`，轮转只匹配本模块的命名格式，并为当前文件预留空间。上限小到无法写入省略记录时抛出 `LOG_LIMIT_TOO_SMALL`。写入同步进行，宿主应处理路径权限及磁盘空间错误。

可用 `node --import tsx --test packages/log/tests/*.ts` 单独验证跨块过滤、请求统计及旧文件清理。
