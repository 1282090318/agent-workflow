import type {
  ModelResource,
  ProjectInfo,
  ProjectTemplateSummary,
  RecentProject,
  Resource,
  Workflow,
} from '@weave/core/public';

export type ProjectRoute =
  { screen: 'welcome' } | { screen: 'project'; projectId: string; workflowId?: string };

export type ProjectErrorContext = 'create' | 'open' | 'recent' | 'save';

export type DirectoryRow = { name: string; path: string };

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseHash(hash: string): ProjectRoute {
  const raw = (hash.startsWith('#') ? hash.slice(1) : hash).replace(/^\/+/, '');
  if (!raw || raw === 'welcome' || raw.startsWith('legacy')) return { screen: 'welcome' };
  const parts = raw.split('/');
  if (parts[0] !== 'project' || !parts[1]) return { screen: 'welcome' };
  if (parts[2] === 'workflow' && parts[3])
    return { screen: 'project', projectId: decode(parts[1]), workflowId: decode(parts[3]) };
  return { screen: 'project', projectId: decode(parts[1]) };
}

export function projectHash(projectId: string, workflowId?: string) {
  const base = 'project/' + encodeURIComponent(projectId);
  return workflowId ? base + '/workflow/' + encodeURIComponent(workflowId) : base;
}

export function entryWorkflowId(
  project: ProjectInfo,
  templates?: ProjectTemplateSummary[],
): string | undefined {
  const preferred = templates?.find((t) => t.id === project.template?.id)?.defaultWorkflow;
  if (preferred && project.workflows.some((w) => w.id === preferred)) return preferred;
  return project.workflows[0]?.id;
}

export function pickWorkflow(project: ProjectInfo, workflowId?: string): Resource<Workflow> | undefined {
  return project.workflows.find((w) => w.id === workflowId) ?? project.workflows[0];
}

export function sortRecent(records: RecentProject[]): RecentProject[] {
  return [...records].sort((a, b) => {
    const left = Date.parse(a.lastOpenedAt);
    const right = Date.parse(b.lastOpenedAt);
    return (Number.isNaN(right) ? 0 : right) - (Number.isNaN(left) ? 0 : left);
  });
}

export function filterDirectories(
  directories: DirectoryRow[],
  filter: string,
  includeHidden: boolean,
): DirectoryRow[] {
  const query = filter.trim().toLowerCase();
  return directories.filter(
    ({ name }) => (includeHidden || !name.startsWith('.')) && name.toLowerCase().includes(query),
  );
}

export type Crumb = { label: string; path: string };

export function breadcrumbs(path: string): Crumb[] {
  if (!path) return [];
  const windows = /^([A-Za-z]:)([\\/])(.*)$/.exec(path);
  if (windows) {
    const separator = windows[2];
    const root = windows[1] + separator;
    const crumbs: Crumb[] = [{ label: windows[1], path: root }];
    let current = root;
    for (const part of windows[3].split(/[\\/]+/).filter(Boolean)) {
      current = current.endsWith(separator) ? current + part : current + separator + part;
      crumbs.push({ label: part, path: current });
    }
    return crumbs;
  }
  if (path.startsWith('/')) {
    const crumbs: Crumb[] = [{ label: '/', path: '/' }];
    let current = '';
    for (const part of path.split('/').filter(Boolean)) {
      current += '/' + part;
      crumbs.push({ label: part, path: current });
    }
    return crumbs;
  }
  return [{ label: path, path }];
}

const pad = (value: number) => String(value).padStart(2, '0');

export function formatOpenedAt(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const diff = now.getTime() - date.getTime();
  if (diff >= 0 && diff < 60_000) return '刚刚';
  if (diff >= 0 && diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return '今天 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(date, yesterday)) return '昨天 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  return (
    date.getFullYear() +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate()) +
    ' ' +
    pad(date.getHours()) +
    ':' +
    pad(date.getMinutes())
  );
}

export function templateSourceLabel(
  templateId: string | undefined,
  templates: ProjectTemplateSummary[] | undefined,
): string | undefined {
  if (!templateId) return undefined;
  return templates?.find((t) => t.id === templateId)?.name ?? (templates ? templateId : undefined);
}

export function modelOptionLabel(resource: Resource<ModelResource>): string {
  const name = resource.value.name?.trim();
  return name && name !== resource.id ? `${name}（${resource.id}）` : resource.id;
}

const prerequisiteText: Record<string, string> = {
  model: '可用的本机模型',
  credential: '供应商凭据',
  git: 'Git 仓库与提交权限',
  agent: '角色定义',
  module: '可用模块',
  tool: '工具授权',
  file: '工作区文件',
};

export function prerequisiteLabel(value: string): string {
  return prerequisiteText[value] ?? value;
}

export function nextWorkflowName(names: string[]): string {
  const base = '新工作流';
  if (!names.includes(base)) return base;
  for (let index = 2; ; index++) {
    const candidate = base + ' ' + index;
    if (!names.includes(candidate)) return candidate;
  }
}

export function createProjectProblem(draft: { name: string; path: string }): string | undefined {
  if (!draft.name.trim()) return '请输入工程名称。';
  if (!draft.path.trim()) return '请选择工程目录。';
  return undefined;
}

export function workflowNameProblem(name: string): string | undefined {
  return name.trim() ? undefined : '请输入工作流名称。';
}

const projectErrorFallback: Record<ProjectErrorContext, string> = {
  create: '无法创建工程，请重试。',
  open: '无法打开工程，请重试。',
  recent: '无法打开工程，请重试。',
  save: '保存失败，请重试。',
};

const projectErrorText: Record<string, string> = {
  PROJECT_COPY_DETECTED: '这个工程目录是已有工程的副本，原工程已在本机打开过。',
  PROJECT_EXISTS: '该目录已有一个 Weave 工程，请直接打开它，或换一个空目录。',
  PROJECT_FORMAT_UNKNOWN: '该目录中的数据无法识别为 Weave 工程。',
  DIRECTORY_NOT_WRITABLE: '目录不可写，请选择有写入权限的目录。',
  INVALID_DIRECTORY: '目录不存在或无法访问，请重新选择目录。',
  MODEL_NOT_FOUND: '所选模型不存在，请重新选择模型或改用默认模型。',
  PROJECT_NOT_FOUND: '工程不存在，可能已被移动或删除。',
  PROJECT_PATH_OCCUPIED: '目标目录已被其他工程占用，请换一个目录。',
  RUN_ACTIVE: '还有运行中的任务，暂时无法完成该操作。',
  VERSION_CONFLICT: '版本已发生变化，请重新载入或另存副本。',
  IDEMPOTENCY_CONFLICT: '上次命令的回执不一致，请重试。',
  INVALID_NAME: '工程名称无效，请填写名称后重试。',
  TEMPLATE_NOT_FOUND: '所选模板不存在，请刷新模板列表后重试。',
  INVALID_TEMPLATE: '所选模板无效，请重新选择模板。',
};

export function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code) return code;
  const message = error instanceof Error ? error.message : '';
  const match = /^([A-Z][A-Z0-9_]{2,})(?=\s|:|$)/.exec(message);
  return match?.[1];
}

export function cleanErrorMessage(message: string): string {
  return message.replace(/^[A-Z][A-Z0-9_]{2,}(?:\s*:\s*|\s+|$)/, '').trim();
}

export function copyConflictPath(error: unknown): string | undefined {
  const details = ((error as { details?: Record<string, unknown> } | null)?.details ?? {}) as Record<
    string,
    unknown
  >;
  for (const key of ['existingPath', 'oldPath', 'sourcePath', 'projectPath', 'path']) {
    const value = details[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  const message = error instanceof Error ? error.message : '';
  const stripped = message.replace(/^PROJECT_COPY_DETECTED\s*:?\s*/i, '').trim();
  return stripped && stripped !== message ? stripped : undefined;
}

export function copyConflictMessage(error: unknown): string {
  const path = copyConflictPath(error);
  return path
    ? `这个目录是从 ${path} 复制来的工程副本。原工程已在本机打开过，不能同时以相同的工程 ID 打开。`
    : '这个工程目录是已有工程的副本，原工程已在本机打开过。';
}

export function describeProjectError(error: unknown, context: ProjectErrorContext): string {
  const code = errorCode(error);
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (code === 'PROJECT_FORMAT_UNKNOWN' && (context === 'open' || context === 'recent'))
    return '这个目录里没有找到可打开的 Weave 工程，请选择包含 .weave/project.json 的目录。';
  if (code === 'PROJECT_FORMAT_UNKNOWN' && context === 'create')
    return '该目录中的 .weave 数据格式无法识别，请选择空目录或其他目录。';
  if (code && projectErrorText[code]) return projectErrorText[code];
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(raw))
    return '无法连接本机服务，请确认服务正在运行后重试。';
  const detail = cleanErrorMessage(raw);
  if (detail) return detail;
  if (raw && raw !== code && !/^[A-Z][A-Z0-9_]{2,}$/.test(raw)) return raw;
  return code ? `${projectErrorFallback[context]}（${code}）` : projectErrorFallback[context];
}

export function simpleError(error: unknown, fallback: string): string {
  const code = errorCode(error);
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(raw))
    return '无法连接本机服务，请确认服务正在运行后重试。';
  const detail = cleanErrorMessage(raw);
  if (detail) return detail;
  if (raw && raw !== code && !/^[A-Z][A-Z0-9_]{2,}$/.test(raw)) return raw;
  return code ? `${fallback}（${code}）` : fallback;
}
