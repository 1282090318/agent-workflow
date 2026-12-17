import { useRef } from 'react';
import type { ProjectInfo } from '@weave/core/public';
import { status } from '../api/index';
import Icon from '../primitives/Icon';
import { formatOpenedAt, type ProjectPageView } from './logic';
import VerticalResize from './VerticalResize';

export type BottomTab = 'logs' | 'pending' | 'agents' | 'delivery' | 'issues';

export const bottomTabs: {
  id: BottomTab;
  label: string;
  icon: 'terminal' | 'clock-history' | 'chat-square-text' | 'file-earmark-text' | 'exclamation-triangle';
}[] = [
  { id: 'logs', label: '运行日志', icon: 'terminal' },
  { id: 'pending', label: '待处理', icon: 'clock-history' },
  { id: 'agents', label: 'Agent 对话', icon: 'chat-square-text' },
  { id: 'delivery', label: '输出与交付', icon: 'file-earmark-text' },
  { id: 'issues', label: '问题', icon: 'exclamation-triangle' },
];

type Props = {
  project: ProjectInfo;
  tab: BottomTab;
  onTab: (tab: BottomTab) => void;
  onCollapse: () => void;
  onOpenRun: (runId: string) => void;
  onOpenPage: (view: ProjectPageView) => void;
};

export default function BottomPanel({ project, tab, onTab, onCollapse, onOpenRun, onOpenPage }: Props) {
  const panel = useRef<HTMLElement>(null);
  const pendingRuns = project.runs.filter((run) => run.pending > 0);
  const pending = project.runs.reduce((total, run) => total + run.pending, 0);

  function Empty({
    icon,
    title,
    hint,
  }: {
    icon: 'terminal' | 'clock-history' | 'chat-square-text' | 'file-earmark-text' | 'exclamation-triangle';
    title: string;
    hint: string;
  }) {
    return (
      <div className="studio-bottom-empty">
        <Icon name={icon} size={18} />
        <div>
          <strong>{title}</strong>
          <p>{hint}</p>
        </div>
      </div>
    );
  }

  return (
    <section className="studio-bottom" ref={panel} aria-label="底部面板">
      <VerticalResize
        panel={panel}
        storageKey="weave.studio.bottomHeight"
        minHeight={120}
        maxHeight={() =>
          Math.max(160, Math.round((panel.current?.parentElement?.clientHeight ?? 700) * 0.65))
        }
        label="调整底部面板高度"
        controls="studio-bottom-panel"
      />
      <header className="studio-bottom-head">
        <div className="studio-bottom-tabs" role="tablist" aria-label="底部面板页签">
          {bottomTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={tab === item.id ? 'is-active' : ''}
              onClick={() => onTab(item.id)}
            >
              <Icon name={item.icon} size={13} />
              {item.label}
              {item.id === 'pending' && pending > 0 && <span className="studio-count">{pending}</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="studio-icon-btn"
          aria-label="收起底部面板"
          title="收起底部面板"
          onClick={onCollapse}
        >
          <Icon name="chevron-down" size={14} />
        </button>
      </header>
      <div className="studio-bottom-body" id="studio-bottom-panel" role="tabpanel">
        {tab === 'logs' &&
          (project.runs.length ? (
            <div className="studio-log-list">
              {project.runs.slice(0, 4).map((run) => (
                <button
                  type="button"
                  key={run.id}
                  className="studio-run-row"
                  onClick={() => onOpenRun(run.id)}
                >
                  <span>
                    <strong>{run.title}</strong>
                    <small>
                      {formatOpenedAt(run.createdAt)} · {status(run.status)}
                      {run.live ? ' · 实时' : ' · 历史'}
                    </small>
                  </span>
                  <Icon name="chevron-right" size={13} />
                </button>
              ))}
            </div>
          ) : (
            <Empty
              icon="terminal"
              title="还没有运行日志"
              hint="启动一次运行后，运行日志与事件会显示在这里；完整调试视图将在任务 11 接入。"
            />
          ))}
        {tab === 'pending' &&
          (pendingRuns.length ? (
            <div className="studio-log-list">
              {pendingRuns.map((run) => (
                <button
                  type="button"
                  key={run.id}
                  className="studio-run-row"
                  onClick={() => onOpenRun(run.id)}
                >
                  <span>
                    <strong>{run.title}</strong>
                    <small>
                      {run.pending} 项待处理 · {status(run.status)}
                    </small>
                  </span>
                  <Icon name="chevron-right" size={13} />
                </button>
              ))}
            </div>
          ) : (
            <Empty
              icon="clock-history"
              title="当前没有待处理事项"
              hint="需要审批、回答或重试的运行会出现在这里。"
            />
          ))}
        {tab === 'agents' && (
          <Empty
            icon="chat-square-text"
            title="还没有 Agent 对话"
            hint="运行中的角色发言与对话将在任务 11 接入。"
          />
        )}
        {tab === 'delivery' && (
          <Empty
            icon="file-earmark-text"
            title="还没有输出与交付"
            hint="运行完成后，输出、规格与受审文件会汇总到这里。"
          />
        )}
        {tab === 'issues' && (
          <Empty
            icon="exclamation-triangle"
            title="暂无问题"
            hint={
              project.missing.length
                ? `工程当前有 ${project.missing.length} 项依赖缺失，可在工程设置中查看。`
                : '运行失败、校验问题与未完成事项会显示在这里。'
            }
          />
        )}
      </div>
    </section>
  );
}
