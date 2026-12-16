export type Op = {
  kind: 'Add' | 'Delete' | 'Update' | 'Write';
  path: string;
  move?: string;
  content?: string;
  chunks: string[][];
};
export function parsePatch(patch: string) {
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
export function patchText(lines: string[], chunks: string[][], eol: string) {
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
