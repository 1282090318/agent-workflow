import { mkdirSync, statSync, appendFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const mask = '[REDACTED]';
const privateKey =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[_-]?key|access_token|password|reasoning_content|encrypted_content)$/i;
const headers =
  /(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[_-]?key|access_token|password)["']?\s*[:=]\s*[^\r\n]*/gi;
export function redactor(known: string[] = []) {
  const secrets = [...new Set(known.filter(Boolean))].sort((a, b) => b.length - a.length);
  function text(input: string) {
    for (const value of secrets) input = input.replaceAll(value, mask);
    return input.replace(headers, mask);
  }
  function clean<T>(obj: T): T {
    if (typeof obj === 'string') return text(obj) as T;
    if (Array.isArray(obj)) return obj.filter((x) => x?.type !== 'provider-data').map(clean) as T;
    if (obj && typeof obj === 'object') {
      if ((obj as { type?: string }).type === 'provider-data') return null as T;
      return Object.fromEntries(
        Object.entries(obj).map(([k, v]) => [k, privateKey.test(k) ? mask : clean(v)]),
      ) as T;
    }
    return obj;
  }
  function stream() {
    // Keep the entire unfinished line for authentication headers. Bound memory for very long lines.
    let pending = '',
      discard = false;
    const write = (part: string, final = false) => {
      pending += part;
      let out = '';
      if (discard) {
        const newline = pending.indexOf('\n');
        if (newline < 0) {
          pending = '';
          return '';
        }
        pending = pending.slice(newline + 1);
        discard = false;
      }
      const end = final ? pending.length : pending.lastIndexOf('\n') + 1;
      if (end > 0) {
        let safe = end;
        if (!final)
          for (const value of secrets) {
            const start = pending.lastIndexOf(value[0], end - 1);
            if (
              value.includes('\n') &&
              start >= 0 &&
              start + value.length > end &&
              value.startsWith(pending.slice(start))
            )
              safe = Math.min(safe, pending.lastIndexOf('\n', start - 1) + 1);
          }
        out = text(pending.slice(0, safe));
        pending = pending.slice(safe);
      }
      if (pending.length > 262144) {
        pending = '';
        discard = true;
        out += mask + '\n';
      }
      return out;
    };
    return { write: (s: string) => write(s), end: () => write('', true) };
  }
  return { text, clean, stream };
}
const levels = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
type Level = (typeof levels)[number];
export type Trace = {
  requestId: string;
  agentInstanceId: string;
  invocationId: string;
  kind: 'business' | 'summary';
  step?: number;
  model: string;
  startedAt: string;
  endedAt?: string;
  firstEventMs?: number;
  firstTextTokenMs?: number;
  usage?: { input?: number; output?: number; cachedInput?: number };
  stopReason?: string;
  retries: unknown[];
  error?: string;
};
export function usage(traces: Pick<Trace, 'usage'>[]) {
  const total = { input: 0, output: 0, cachedInput: 0, incomplete: false, cacheUnknown: false };
  for (const t of traces) {
    total.input += t.usage?.input ?? 0;
    total.output += t.usage?.output ?? 0;
    total.cachedInput += t.usage?.cachedInput ?? 0;
    total.incomplete ||= t.usage?.input == null || t.usage?.output == null;
    total.cacheUnknown ||= t.usage?.cachedInput == null;
  }
  return total;
}
export function diagnostics(
  directory: string,
  opts: {
    known?: string[];
    level?: Level;
    days?: number;
    maxFile?: number;
    maxTotal?: number;
    now?: () => number;
  } = {},
) {
  const redact = redactor(opts.known);
  const limit = opts.maxFile ?? 20 * 1024 ** 2;
  const total = opts.maxTotal ?? 500 * 1024 ** 2;
  let current = '',
    size = 0;
  function rotate(now: number) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const old = readdirSync(directory)
      .filter((n) => /^diagnostic-\d+-[\da-f-]+\.log$/.test(n))
      .map((n) => join(directory, n))
      .map((p) => ({ p, ...statSync(p) }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    let kept = Math.min(total, limit);
    for (const file of old) {
      if (now - file.mtimeMs > (opts.days ?? 14) * 86400000 || file.size + kept > total) unlinkSync(file.p);
      else kept += file.size;
    }
    current = join(directory, 'diagnostic-' + now + '-' + randomUUID() + '.log');
    size = 0;
  }
  return (
    level: Level,
    event: string,
    fields: Record<string, string | number | boolean | undefined> = {},
  ) => {
    if (levels.indexOf(level) < levels.indexOf(opts.level ?? 'INFO')) return;
    const now = opts.now?.() ?? Date.now();
    let record =
      JSON.stringify(redact.clean({ time: new Date(now).toISOString(), level, event, fields })) + '\n';
    if (Buffer.byteLength(record) > Math.min(limit, total))
      record = JSON.stringify({ level, event: 'RECORD_TOO_LARGE' }) + '\n';
    const bytes = Buffer.byteLength(record);
    if (bytes > Math.min(limit, total)) throw Error('LOG_LIMIT_TOO_SMALL');
    if (!current || size + bytes > Math.min(limit, total)) rotate(now);
    appendFileSync(current, record, { mode: 0o600 });
    size += bytes;
  };
}
