import { mkdir, rename, unlink, writeFile, stat, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { define, fail, ok, schema, type ToolContext } from '@weave/tool';
import { code, digest, load, target, sharedWrites, type FileAccess } from './paths';
type Op = {
  kind: 'Add' | 'Delete' | 'Update' | 'Write';
  path: string;
  move?: string;
  content?: string;
  chunks: string[][];
};
function parse(patch: string) {
  const lines = patch.replace(/\r\n/g, '\n').trimEnd().split('\n');
  if (lines.shift() !== '*** Begin Patch' || lines.pop() !== '*** End Patch' || !lines.length)
    throw Error('INVALID_PATCH');
  const ops: Op[] = [];
  while (lines.length) {
    const m = /^\*\*\* (Add|Delete|Update) File: (.+)$/.exec(lines.shift()!);
    if (!m) throw Error('INVALID_OPERATION');
    const op: Op = { kind: m[1] as Op['kind'], path: m[2].trim(), chunks: [] };
    if (op.kind === 'Update' && lines[0]?.startsWith('*** Move to: '))
      op.move = lines.shift()!.slice(13).trim();
    while (lines.length && !lines[0].startsWith('*** ')) {
      const line = lines.shift()!;
      if (op.kind === 'Add' && line.startsWith('+')) op.content = (op.content ?? '') + line.slice(1) + '\n';
      else if (op.kind === 'Update' && line.startsWith('@@')) op.chunks.push([]);
      else if (op.kind === 'Update' && op.chunks.length && /^[ +-]/.test(line))
        op.chunks.at(-1)!.push(line);
      else throw Error('INVALID_PATCH_LINE');
    }
    if (op.kind === 'Update' && !op.chunks.length && !op.move) throw Error('EMPTY_PATCH');
    ops.push(op);
  }
  return ops;
}
const strip = (s: string) => s.replace(/\r?\n$/, '');
const ending = (s?: string) => s?.match(/\r?\n$/)?.[0];
function patchText(lines: string[], chunks: string[][], eol: string) {
  const out: string[] = [];
  let cursor = 0;
  for (const [index, chunk] of chunks.entries()) {
    const before = chunk.filter((s) => s[0] !== '+').map((s) => s.slice(1));
    if (!before.length) throw Error('MISSING_CONTEXT ' + (index + 1));
    let start = -1;
    for (const normalize of [(s: string) => s, (s: string) => s.trimEnd()]) {
      for (let i = 0; i <= lines.length - before.length; i++) {
        if (before.every((s, j) => normalize(strip(lines[i + j])) === normalize(s))) {
          if (start !== -1) throw Error('AMBIGUOUS_PATCH ' + (index + 1));
          start = i;
        }
      }
      if (start !== -1) break;
    }
    if (start < cursor) throw Error('UNMATCHED_PATCH ' + (index + 1));
    out.push(...lines.slice(cursor, start));
    cursor = start;
    let local = ending(lines[cursor]) ?? ending(lines[cursor - 1]) ?? eol;
    for (const s of chunk) {
      if (s[0] === '+') {
        if (out.length && !ending(out.at(-1))) out[out.length - 1] += local;
        out.push(s.slice(1) + local);
      } else {
        local = ending(lines[cursor]) ?? local;
        if (s[0] === ' ') out.push(lines[cursor]);
        cursor++;
      }
    }
  }
  return out.join('') + lines.slice(cursor).join('');
}
async function prepare(access: FileAccess, ops: Op[]) {
  const used = new Set<string>();
  const changes = [];
  for (const op of ops) {
    const path = await target(access, op.path, true);
    const dest = op.move ? await target(access, op.move, true) : path;
    for (const p of op.move ? [path, dest] : [path]) {
      if (used.has(p)) throw Error('DUPLICATE_PATH');
      used.add(p);
    }
    const old = await load(path).catch((e) => {
      if (code(e) !== 'ENOENT') throw e;
    });
    if (
      (op.kind === 'Add' && old) ||
      (op.move &&
        (await stat(dest).catch((e) => {
          if (code(e) !== 'ENOENT') throw e;
        })))
    )
      throw Error('TARGET_EXISTS');
    if (!old && ['Delete', 'Update'].includes(op.kind)) throw Error('ENOENT');
    const lines = old?.lines ?? [];
    const eol = lines.filter((s) => s.endsWith('\r\n')).length > lines.length / 2 ? '\r\n' : '\n';
    const body =
      op.kind === 'Update'
        ? patchText(lines, op.chunks, eol)
        : (op.content ?? '').replace(/^\ufeff/, '').replace(/\r?\n/g, eol);
    if (body.includes('\0')) throw Error('BINARY_FILE');
    const text = op.kind === 'Delete' ? undefined : (old?.bom ? '\ufeff' : '') + body;
    changes.push({
      kind: op.kind,
      path,
      dest,
      text,
      before: old?.hash,
      after: text === undefined ? undefined : digest(text),
    });
  }
  return { changes, signature: JSON.stringify([...used]) };
}
async function apply(access: FileAccess, ops: Op[], ctx: ToolContext, locks: typeof sharedWrites) {
  const paths: string[] = JSON.parse(ctx.target!);
  try {
    ctx.afterSave(await locks.acquire(paths));
  } catch (e) {
    return fail(code(e));
  }
  const prepared = await prepare(access, ops).catch((e) => code(e));
  if (typeof prepared === 'string') return fail(prepared);
  if (prepared.signature !== ctx.target) return fail('TARGET_CHANGED');
  if (ctx.signal.aborted) return { status: 'cancelled' as const, reason: 'CANCELLED' };
  const results = prepared.changes.map(({ text, ...row }) => ({ ...row, status: 'pending', error: '' }));
  ctx.intent({ kind: 'files', paths, changes: results });
  for (const [i, { path, dest, text }] of prepared.changes.entries()) {
    const row = results[i];
    let tmp: string | undefined;
    try {
      if (ctx.signal.aborted) throw Error('CANCELLED');
      if (text === undefined) await unlink(path);
      else {
        await mkdir(dirname(dest), { recursive: true });
        tmp = dest + '.weave-' + randomUUID();
        await writeFile(tmp, text, { flag: 'wx' });
        if (row.before) await chmod(tmp, (await stat(path)).mode);
        await rename(tmp, dest);
        tmp = undefined;
        if (dest !== path) {
          row.status = 'copied';
          await unlink(path);
        }
      }
      row.status = 'changed';
    } catch (e) {
      if (tmp) await unlink(tmp).catch(() => {});
      row.error = code(e);
      if (row.status !== 'copied') row.status = 'failed';
      return fail('WRITE_FAILED', results);
    }
  }
  return ok(results);
}
export function writes(access: FileAccess, locks = sharedWrites) {
  const str = { type: 'string', minLength: 1 };
  function writer<T>(
    name: string,
    description: string,
    parameters: Record<string, unknown>,
    ops: (args: T) => Op[],
  ) {
    return define<T>(name, description, parameters, (args, ctx) => apply(access, ops(args), ctx, locks), {
      async preflight(args) {
        try {
          return (await prepare(access, ops(args))).signature;
        } catch (e) {
          throw Error(code(e));
        }
      },
    });
  }
  return [
    writer<{ path: string; content: string }>(
      'write_file',
      '创建或完整覆盖 UTF-8 文件',
      schema({ path: str, content: { type: 'string' } }),
      (a) => [{ ...a, kind: 'Write', chunks: [] }],
    ),
    writer<{ patch: string }>(
      'apply_patch',
      '*** Begin Patch 到 *** End Patch，使用 *** Add File:、*** Update File:、*** Delete File:、*** Move to:，@@ 分块，空格/减号/加号标识上下文、删除、新增。',
      schema({ patch: str }),
      (a) => parse(a.patch),
    ),
  ];
}
