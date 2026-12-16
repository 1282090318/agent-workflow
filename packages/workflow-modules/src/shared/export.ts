import {
  lstatSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  linkSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest } from '@weave/tool-file';
import type { Ref } from './spec';
export type Document = {
  source: Ref;
  group: string;
  title: string;
  kind: 'design' | 'requirement' | 'task';
  markdown: string;
  value: unknown;
};
export type Artifact = {
  source: Ref;
  group: string;
  runId: string;
  workspaceId: string;
  root: string;
  kind: Document['kind'];
  path: string;
  generation: number;
  status: 'queued' | 'writing' | 'written' | 'conflict' | 'failed' | 'kept' | 'stale' | 'copy';
  observed?: string;
  reason?: string;
  hash?: string;
  copy?: string;
  mode?: 'retry' | 'overwrite' | 'copy';
  before?: string;
  expected?: string;
  writable: boolean;
};
export function folder(index: number, title: string) {
  return (
    String(index).padStart(3, '0') +
    '-' +
    (title
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'spec')
  );
}
export function directories(root: string, path: string) {
  const part = relative(root, dirname(path)).split(sep);
  if (
    realpathSync(root) !== root ||
    part.length !== 3 ||
    part[0] !== '.weave' ||
    part[1] !== 'specs' ||
    !/^\d+-[\p{L}\p{N}_-]+$/u.test(part[2])
  )
    throw Error('UNSAFE_EXPORT_PATH');
  let cursor = root;
  for (const segment of part) {
    cursor = join(cursor, segment);
    try {
      mkdirSync(cursor, { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    const s = lstatSync(cursor);
    if (!s.isDirectory() || s.isSymbolicLink() || realpathSync(cursor) !== cursor)
      throw Error('UNSAFE_EXPORT_PATH');
  }
}
export function fingerprint(path: string) {
  try {
    const s = lstatSync(path);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || realpathSync(path) !== path)
      throw Error('UNSAFE_EXPORT_FILE');
    return digest(readFileSync(path));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw e;
  }
}
export function replaceFile(root: string, path: string, markdown: string, expected: string) {
  const temporary = join(dirname(path), '.export-' + randomUUID());
  directories(root, path);
  writeFileSync(temporary, markdown, { flag: 'wx', mode: 0o600 });
  try {
    if (fingerprint(path) !== expected) throw Error('TARGET_CHANGED');
    if (expected === 'missing') linkSync(temporary, path);
    else renameSync(temporary, path);
  } finally {
    try {
      unlinkSync(temporary);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
}
