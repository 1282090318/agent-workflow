# @weave/llm-api

将一次文本请求转换为 Chat Completions 或 Responses，返回与供应商无关的内容块。调用方持有会话、凭据、工具实现和业务重试策略。参见[协议设计](../../plan/llm-api/README.md)和[契约样本](tests/protocol.test.ts)。

## 使用

```ts
import { createClient, deepseek, message } from '@weave/llm-api';

const model = deepseek('example', 32768, 2048, 'chat');
const client = createClient(model, { apiKey: process.env.DEEPSEEK_API_KEY });
const reply = await client.stream({
  messages: [message('说明标题规则')],
  onEvent(event) {
    if (event.type === 'text') process.stdout.write(event.text);
  },
});
```

示例容量由调用方提供。`baseURL` 填协议根地址。`window`、`maxOutput` 和可选 `maxInput` 按 Token 计。可自定义 `Model` 或用 `deepseek` 创建预设。`credential` 仅标识引用，实际值经客户端选项传入。`fetch` 可注入固定响应，`transport` 直接返回对象或异步序列，需响应取消信号。

## 本地模型校验

`DEFAULT_MAX_OUTPUT` 为 65,536，供应用创建默认资源。直接使用 `deepseek` 时仍须传入实际容量。[validateModel](src/types.ts) 要求容量为正安全整数，且 `maxOutput < window`。显式 `outputCapability` 限制输出。对源地址为 `https://api.deepseek.com` 且命中本地模型清单的配置，还会与代码中 393,216 的上限取较小值。超过上限会抛出 `MODEL_OUTPUT_LIMIT`。这些是静态校验规则，校验过程不查询供应商。

## 调用与回填

`complete` 与 `stream` 均返回一次终态。后者通过 `onEvent` 发送正文、公开摘要、参数、用量和重试进度。`completed` 时将 `blocks` 整体存作助手消息，再为其中每个 `tool-call` 添加一个匹配 `callId` 的工具结果。`invalid` 保留解析失败的参数，用于回传错误。`provider-data` 只在原供应商、地址、模型和协议一致时回传，禁止展示或记录到诊断文件。用量缺失保留未知值。

`incomplete` 保留片段且无可执行块。`cancelled` 和 `failed` 不得当作自然结束。`INVALID_CALL_ID` 与 `EMPTY_RESPONSE` 拒绝整份回复。`CONTEXT_LENGTH_EXCEEDED` 交给上下文管理。连接与空闲默认各 120 秒，总时限 30 分钟。首次输出前暂时失败最多退避两次，默认从 1 秒开始。重试通知沿用原逻辑请求。

## 验证

在根目录运行 `node --import tsx --test packages/llm-api/tests/*.ts`。四种组合直接使用 SDK 与固定网络响应，不连接外部模型。

## 真实模型测试

在仓库根目录显式执行 `WEAVE_LIVE=1 node --import tsx tests/live/provider.ts`。此操作会向 `.env` 指定的默认供应商发送虚构标题并产生用量。脚本先流式获取一个工具调用，在内存中去除首尾空白，再通过非流式请求回填原调用 ID。单次输出最多 1024 Token，关闭自动重试，输出仅含时间、协议、模型、用量和结果状态。离线套件不会执行此脚本。验证范围见[实测记录](../../tests/live/README.md)。
