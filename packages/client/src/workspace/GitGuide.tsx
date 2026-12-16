import { useEffect, useState } from 'react';
import type { Graph, WorkspaceGit } from '@weave/core/public';
import { request, type Workspace } from '../api/index';
import Icon from '../primitives/Icon';

export function needsGit(graph?: Graph): boolean {
  return !!graph?.nodes.some(({ type, config }) =>
    type === 'subgraph'
      ? needsGit(config.graph as Graph)
      : type === 'module' && (config.name === 'git-baseline' || config.name === 'task-execution'),
  );
}

export function useRepository(workspace?: Workspace) {
  const key = workspace && workspace.id + ':' + workspace.version;
  const path = workspace && 'workspaces/' + encodeURIComponent(workspace.id) + '/git';
  const [revision, refresh] = useState(0);
  const [state, set] = useState<{ key: string; data?: WorkspaceGit; error?: string }>();
  const [saving, pending] = useState(false);
  useEffect(() => {
    set(undefined);
    if (!path || !key) return;
    const controller = new AbortController();
    const { signal } = controller;
    request<WorkspaceGit>(path, undefined, 'GET', signal)
      .then((data) => {
        if (!signal.aborted) set({ key, data });
      })
      .catch((e) => {
        if (!signal.aborted) set({ key, error: e.message });
      });
    return () => controller.abort();
  }, [key, path, revision]);
  const result = state?.key === key ? state : undefined;
  const data = result?.data;
  const reload = () => {
    set(undefined);
    refresh((v) => v + 1);
  };
  async function execute() {
    if (!data?.action || !key || !path || saving) return;
    const { kind, confirmation } = data.action;
    const question =
      kind === 'init'
        ? '在此目录初始化 Git 仓库？'
        : data.staged.length
          ? '仅将以下暂存文件写入首次提交？\n' + data.staged.join('\n')
          : '创建空的首次提交？目录中现有文件不会写入提交。';
    if (!confirm(data.root + '\n' + question)) return;
    pending(true);
    try {
      await request(path, { expectedVersion: data.version, kind, confirmation });
      reload();
    } catch (e) {
      set((old) => (old?.key === key ? { key, error: (e as Error).message } : old));
    } finally {
      pending(false);
    }
  }
  return { data, error: result?.error, saving, reload, execute };
}

export default function GitGuide({
  repo,
  writable,
}: {
  repo: ReturnType<typeof useRepository>;
  writable: boolean;
}) {
  const { data, error, reload, saving, execute } = repo;
  const ready = data?.status === 'ready';
  return (
    <section className="git-guide" aria-label="Git 工作区">
      <div className="row">
        <Icon name="diagram-3-fill" size={14} />
        <span role="status">
          {error
            ? 'Git 检查失败'
            : !data
              ? '正在检查 Git…'
              : ready
                ? (data.branch?.replace(/^refs\/heads\//, '') ?? '分离头指针') +
                  ' · ' +
                  data.head?.slice(0, 8)
                : data.status === 'missing'
                  ? '此目录尚未初始化 Git'
                  : '还没有基线提交'}
        </span>
        {ready && <span>{data.changes.length ? '有未提交的修改' : '工作区干净'}</span>}
        <button
          type="button"
          className="icon-btn"
          aria-label="重新检查 Git"
          title="重新检查 Git"
          onClick={reload}
          disabled={saving}
        >
          <Icon name="arrow-clockwise" size={15} />
        </button>
      </div>
      {error && (
        <p role="alert">{error.includes('WORKSPACE_NOT_REPOSITORY_ROOT') ? '请选择仓库根目录。' : error}</p>
      )}
      {data && !ready && (
        <>
          <code>{data.root}</code>
          {data.action?.kind === 'initial-commit' && (
            <>
              <p>
                {data.staged.length
                  ? '首次提交只包含以下暂存文件'
                  : '暂存区为空，将创建空提交。若要包含现有文件，请先在本机暂存，再重新检查。'}
              </p>
              {data.staged.length > 0 && <pre>{data.staged.join('\n')}</pre>}
            </>
          )}
          {!writable ? (
            <p>工作区只读，请在本机准备仓库。</p>
          ) : data.action ? (
            <div className="row">
              <code>
                {data.action.command.map((s) => (s.includes(' ') ? JSON.stringify(s) : s)).join(' ')}
              </code>
              <button type="button" disabled={saving} onClick={execute}>
                {saving ? '处理中…' : data.action.kind === 'init' ? '初始化仓库' : '创建首次提交'}
              </button>
            </div>
          ) : (
            <p>请在本机完成 Git 操作后重新检查。</p>
          )}
        </>
      )}
      {ready && !!data.changes.length && (
        <details>
          <summary>执行使用已提交的 HEAD，查看未纳入的修改</summary>
          <pre>{data.changes.join('\n')}</pre>
        </details>
      )}
    </section>
  );
}
