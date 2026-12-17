import { useCallback, useEffect, useState } from 'react';
import type { ProjectRun } from '@weave/core/public';
import { status } from '../api/index';
import { projects } from '../api/projects';
import Icon from '../primitives/Icon';
import { formatDateTime, formatOpenedAt, simpleError } from '../projects/logic';
import { filterRuns, pendingTotal, runStatusGroup, type RunFilter } from './logic';

const filters: { id: RunFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '进行中' },
  { id: 'completed', label: '已完成' },
  { id: 'failed', label: '失败或阻塞' },
  { id: 'cancelled', label: '已取消' },
];

export default function RunHistory({
  projectId,
  onOpenRun,
  onOpenWorkflow,
}: {
  projectId: string;
  onOpenRun: (runId: string) => void;
  onOpenWorkflow?: () => void;
}) {
  const [runs, setRuns] = useState<ProjectRun[]>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<RunFilter>('all');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const list = await projects.runs(projectId);
      setRuns(list);
      setError('');
    } catch (failure) {
      setError(simpleError(failure, '无法读取运行历史，请重试。'));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasActive = !!runs?.some((run) => runStatusGroup(run.status) === 'active');
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [hasActive, load]);

  const visible = filterRuns(runs ?? [], filter);
  const pending = pendingTotal(runs ?? []);
  const count = (id: RunFilter) =>
    id === 'all'
      ? (runs?.length ?? 0)
      : (runs ?? []).filter((run) => runStatusGroup(run.status) === id).length;

  return (
    <div className="lib-page">
      <header className="lib-head">
        <div>
          <p className="lib-eyebrow">运行</p>
          <h1>运行历史</h1>
          <p>
            工程目录 .weave/runs/
            与本机实时运行合并展示。打开运行可查看本次输入、输出、节点状态与待处理事项；详细调试视图将在任务
            11 接入。
          </p>
        </div>
        <div className="lib-head-actions">
          {onOpenWorkflow && (
            <button type="button" className="proj-btn" onClick={onOpenWorkflow}>
              <Icon name="diagram-3" size={14} /> 返回工作流
            </button>
          )}
          <button
            type="button"
            className="proj-btn"
            onClick={() => {
              setLoading(true);
              void load();
            }}
          >
            <Icon name="arrow-clockwise" size={14} /> 刷新
          </button>
        </div>
      </header>
      {error && (
        <div className="proj-alert" role="alert">
          <span>{error}</span>
          <button type="button" className="proj-btn" onClick={() => void load()}>
            重试
          </button>
        </div>
      )}
      <div className="lib-toolbar">
        <div className="lib-filters" role="group" aria-label="按状态过滤运行">
          {filters.map((item) => (
            <button
              key={item.id}
              type="button"
              className={'lib-filter' + (filter === item.id ? ' is-active' : '')}
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span>{count(item.id)}</span>
            </button>
          ))}
        </div>
        {pending > 0 && (
          <span className="proj-badge warn">
            <Icon name="clock-history" size={11} /> {pending} 项待处理
          </span>
        )}
      </div>
      {loading && !runs && !error && (
        <p className="proj-hint" role="status">
          正在读取运行历史…
        </p>
      )}
      {runs && visible.length ? (
        <ul className="lib-run-list">
          {visible.map((run) => (
            <li className="lib-row" key={run.id}>
              <button type="button" className="lib-run-open" onClick={() => onOpenRun(run.id)}>
                <span className={'lib-run-dot is-' + runStatusGroup(run.status)} aria-hidden="true">
                  <Icon name="circle-fill" size={8} />
                </span>
                <span className="lib-row-main">
                  <span className="lib-row-title">
                    <strong>{run.title}</strong>
                    <span
                      className={
                        'proj-badge ' +
                        (run.status === 'failed' || run.status === 'blocked' || run.status === 'cancelled'
                          ? 'warn'
                          : '')
                      }
                    >
                      {status(run.status)}
                    </span>
                    {run.live && <span className="proj-badge">实时</span>}
                    {run.pending > 0 && <span className="proj-badge warn">{run.pending} 待处理</span>}
                  </span>
                  <small>
                    创建 {formatDateTime(run.createdAt)} · 更新 {formatOpenedAt(run.updatedAt)} · 工作流{' '}
                    {run.workflowId} · v{run.version}
                  </small>
                </span>
                <Icon name="chevron-right" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : runs && !visible.length ? (
        <div className="lib-empty">
          <strong>{runs.length ? '当前过滤条件下没有运行' : '还没有运行记录'}</strong>
          <p>
            {runs.length
              ? '切换到“全部”查看其他状态的运行。'
              : '在工作流中点击顶部“运行”启动一次运行，记录会出现在这里。'}
          </p>
          {runs.length ? (
            <button type="button" className="proj-btn" onClick={() => setFilter('all')}>
              查看全部
            </button>
          ) : (
            onOpenWorkflow && (
              <button type="button" className="proj-btn primary" onClick={onOpenWorkflow}>
                返回工作流
              </button>
            )
          )}
        </div>
      ) : null}
    </div>
  );
}
