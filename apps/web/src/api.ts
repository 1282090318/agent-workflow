import type {
  Resource,
  Workspace as WorkspaceData,
  Catalog,
  NodeType,
  Summary,
  Snapshot,
  Trace,
} from '@weave/core/public';
export type Workspace = Resource<WorkspaceData>;
export type DirectoryListing = {
  path: string;
  parentPath: string | null;
  directories: { name: string; path: string }[];
};
export const prefix = '/api/v1/';
let session: Promise<string> | undefined;
const getSession = () =>
  (session ??= fetch(prefix + 'session')
    .then(async (r) => {
      if (!r.ok) throw Error('无法建立本机会话');
      return (await r.json()).csrf as string;
    })
    .catch((e) => {
      session = undefined;
      throw e;
    }));
export async function request<T>(
  path: string,
  body?: unknown,
  method = body ? 'POST' : 'GET',
  signal?: AbortSignal,
): Promise<T> {
  const key = crypto.randomUUID();
  for (let retry = 0; ; retry++) {
    const csrf = await getSession();
    let response: Response;
    try {
      response = await fetch(prefix + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Weave-CSRF': csrf, 'Idempotency-Key': key },
        signal: signal ?? AbortSignal.timeout(30000),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      if (retry || signal?.aborted) throw e;
      continue;
    }
    const result = await response.json();
    if (!retry && result.code === 'SESSION_REQUIRED') {
      session = undefined;
      continue;
    }
    if (!response.ok)
      throw Error(
        response.status === 409
          ? '版本发生变化，请重新载入或另存副本。' + result.message
          : (result.message ?? result.code),
      );
    return result;
  }
}
export const api = {
  async workspaceDirectories(path: string, signal: AbortSignal): Promise<DirectoryListing> {
    const data = await request<{
      entries: DirectoryListing['directories'];
      path: string;
      parent: string | null;
    }>('directories?path=' + encodeURIComponent(path), undefined, 'GET', signal);
    return { directories: data.entries, path: data.path, parentPath: data.parent };
  },
  bindWorkspace: (path: string, signal: AbortSignal) =>
    request<Workspace>(
      'workspaces',
      { value: { path, name: path.split(/[/\\]/).at(-1) || path } },
      'POST',
      signal,
    ),
  async catalog(): Promise<Catalog> {
    const keys = ['providers', 'models', 'agent-templates', 'workspaces', 'workflows'];
    return Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await request(k)]))) as Catalog;
  },
  nodes: () => request<{ nodes: NodeType[]; operators: string[]; tools: string[] }>('node-types'),
  runs: () => request<Summary[]>('runs'),
  snapshot: (id: string) => request<Snapshot>('runs/' + id),
  trace: (id: string, after = 0, node = '', invocation = '') =>
    request<{ entries: Trace[]; more: boolean; next: number }>(
      'runs/' +
        id +
        '/trace?after=' +
        after +
        '&node=' +
        encodeURIComponent(node) +
        '&invocation=' +
        encodeURIComponent(invocation),
    ),
};
export type NodeCatalog = Awaited<ReturnType<typeof api.nodes>>;
export function status(value: string) {
  return (
    (
      {
        running: '运行中',
        waiting: '等待中',
        pending: '未开始',
        completed: '已完成',
        paused: '已暂停',
        pausing: '暂停中',
        cancelling: '取消中',
        cancelled: '已取消',
        failed: '失败',
        skipped: '已跳过',
        blocked: '已阻塞',
        expanded: '已展开',
        superseded: '已替换',
      } as Record<string, string>
    )[value] ?? value
  );
}
export const toText = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2);
