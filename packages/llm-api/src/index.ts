import OpenAI from 'openai';
import { setTimeout as sleep } from 'node:timers/promises';
import { Collector, encode } from './wire';
import { validateModel, type Client, type Model, type Reply, type Request } from './types';
export * from './types';
export { encode } from './wire';

export type Transport = (body: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
type Options = {
  apiKey?: string;
  transport?: Transport;
  fetch?: typeof fetch;
  firstMs?: number;
  idleMs?: number;
  totalMs?: number;
  retries?: number;
  backoffMs?: number;
};
function sdk(model: Model, o: Options): Transport {
  if (!o.apiKey) throw Error('MISSING_CREDENTIAL');
  const client = new OpenAI({
    apiKey: o.apiKey,
    baseURL: model.baseURL,
    maxRetries: 0,
    fetch: o.fetch,
    timeout: o.totalMs ?? 1800000,
  });
  return async (body, signal) =>
    model.protocol === 'chat'
      ? client.chat.completions.create(body as unknown as OpenAI.Chat.ChatCompletionCreateParams, {
          signal,
        })
      : client.responses.create(body as unknown as OpenAI.Responses.ResponseCreateParams, { signal });
}
export function createClient(config: Model, options: Options): Client {
  const model = Object.freeze({ ...config });
  validateModel(model);
  const send = options.transport ?? sdk(model, options);
  const run = async (r: Request, stream: boolean): Promise<Reply> => {
    const deadline = AbortSignal.timeout(options.totalMs ?? 1800000);
    const cancel = AbortSignal.any(r.signal ? [r.signal, deadline] : [deadline]);
    const body = encode(model, r, stream);
    for (let i = 0; ; i++) {
      const c = new Collector(model, (e) => r.onEvent?.(e));
      if (model.tools === false && r.tools?.length) return c.error('TOOLS_NOT_SUPPORTED');
      if (r.maxOutput != null && (r.maxOutput <= 0 || r.maxOutput > model.maxOutput))
        return c.error('INVALID_OUTPUT_LIMIT');
      const expired = new AbortController();
      const signal = AbortSignal.any([cancel, expired.signal]);
      let timer: NodeJS.Timeout;
      function arm(ms: number) {
        clearTimeout(timer);
        timer = setTimeout(() => expired.abort(), ms);
      }
      arm(options.firstMs ?? 120000);
      const abort = () =>
        r.signal?.aborted
          ? c.error('CANCELLED', 'cancelled')
          : c.error('TIMEOUT', c.active ? 'incomplete' : 'failed');
      try {
        signal.throwIfAborted();
        const data = await send(body, signal);
        if (stream) {
          for await (const packet of data as AsyncIterable<object>) {
            signal.throwIfAborted();
            const before = c.ticks;
            c.accept(packet);
            if (c.ticks !== before) arm(options.idleMs ?? 120000);
          }
        } else c.accept(data as object);
        signal.throwIfAborted();
        if (!c.active && !c.reason && stream) throw Error('DISCONNECTED');
        return c.finish();
      } catch (e) {
        clearTimeout(timer!);
        if (cancel.aborted) return abort();
        const err = e as { status?: number; code?: string; message?: string; retryable?: boolean };
        if (c.active) return c.error(signal.aborted ? 'TIMEOUT' : 'DISCONNECTED', 'incomplete');
        if (
          /context_length_exceeded|context_window_exceeded|maximum context length/i.test(
            [err.code, err.message].join(' '),
          )
        )
          return c.error('CONTEXT_LENGTH_EXCEEDED');
        const temporary =
          err.retryable ||
          [408, 429, 500, 502, 503, 504].includes(err.status ?? 0) ||
          signal.aborted ||
          e instanceof OpenAI.APIConnectionError ||
          (!err.status &&
            (e instanceof TypeError ||
              err.message === 'DISCONNECTED' ||
              /^E(CONN|TIMEDOUT|PIPE|AI_AGAIN)/.test(err.code ?? '')));
        if (!temporary || i >= (options.retries ?? 2))
          return c.error(signal.aborted ? 'TIMEOUT' : err.status ? 'HTTP_' + err.status : 'REQUEST_FAILED');
        const delay = Math.floor((options.backoffMs ?? 1000) * (2 ** i + Math.random() * 0.25));
        r.onEvent?.({ type: 'retry', attempt: i + 1, delay });
        try {
          await sleep(delay, undefined, { signal: cancel });
        } catch {
          return abort();
        }
      } finally {
        clearTimeout(timer!);
      }
    }
  };
  return { model, complete: (r) => run(r, false), stream: (r) => run(r, true) };
}
