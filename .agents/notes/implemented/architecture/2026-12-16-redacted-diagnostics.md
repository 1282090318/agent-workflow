# Agent Note: 隔离协议续传与诊断输出

Status: implemented

## Problem

模型续传内容和子进程认证字段可能出现在不同输出块。逐块替换会在发现完整标记之前发送前半段。

## Decision

每条流独立保留未完成行。宿主显式提供已知敏感值，日志仅写标量字段。诊断按大小和存留期轮转。检索到的[终端文件日志](../../archived/architecture/2026-12-07-terminal-file-logging.md)保留旧终端格式依据，模型历史查询和运行事件存储不依赖该格式。

## Alternatives considered

每次写入立即广播能降低延迟，但无法收回已发出的敏感前缀。长久保存完整原文便于复盘，却扩大了凭据暴露范围。

## Consequences

未换行的输出可能延迟，异常长行会被省略。未知秘密仍须由宿主控制访问。`packages/log/tests/log.test.ts` 覆盖分片、缺失用量和文件轮转。
