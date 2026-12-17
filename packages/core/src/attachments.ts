import { accessSync, constants as fsConstants, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { baseType, type Graph, type RunInput, type Values } from '@weave/workflow';
import type { Workspace } from './public';

export type PreparedRun = { graph: Graph; input: Values; form: RunInput[]; resolved: Values };

function within(root: string, path: string) {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel));
}

function authorized(path: string, workspace: Workspace) {
  return (
    within(workspace.path, path) ||
    (workspace.roots ?? []).some((root) => within(root.path, path))
  );
}

/**
 * 校验本次运行的 File/Directory 输入：解析相对路径、确认类型与可读权限，并限制在工作区或
 * 已授权的附加目录内。通过后把核对过的真实路径写回运行副本和表单值，原图不变。
 */
export function applyAttachments(prepared: PreparedRun, workspace: Workspace): PreparedRun {
  const next = structuredClone(prepared);
  for (const field of next.form) {
    const type = baseType(field.type);
    if (type !== 'File' && type !== 'Directory') continue;
    const raw = next.resolved[field.key];
    if (raw === undefined) continue;
    if (typeof raw !== 'string' || !raw.trim())
      throw Error((field.required ? 'MISSING_REQUIRED_INPUT ' : 'INVALID_ATTACHMENT ') + field.name);
    const candidate = isAbsolute(raw) ? raw : resolve(workspace.path, raw);
    let real: string;
    try {
      real = realpathSync(candidate);
      statSync(real);
    } catch {
      throw Error('ATTACHMENT_NOT_FOUND ' + field.name);
    }
    const stat = statSync(real);
    if (type === 'File' && !stat.isFile()) throw Error('ATTACHMENT_TYPE ' + field.name);
    if (type === 'Directory' && !stat.isDirectory()) throw Error('ATTACHMENT_TYPE ' + field.name);
    if (!authorized(real, workspace)) throw Error('ATTACHMENT_NOT_AUTHORIZED ' + field.name);
    try {
      accessSync(real, fsConstants.R_OK);
    } catch {
      throw Error('ATTACHMENT_UNREADABLE ' + field.name);
    }
    next.resolved[field.key] = real;
    if (field.source === 'start') next.input[field.port] = real;
    else {
      const node = next.graph.nodes.find((item) => item.id === field.node);
      if (node) node.config = { ...node.config, value: real };
    }
  }
  return next;
}
