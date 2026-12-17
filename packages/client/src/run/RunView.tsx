import { useCallback, useEffect, useState } from 'react';
import type { PublicFrame, PublicSlot } from '@weave/core/public';
import { status } from '../api/index';
import { projects, type ContextRunSnapshot } from '../api/projects';
import { Todo } from '../approval/Todo';
import { contextEntryStats, contextScopeLabel, contextWarningText } from '../projects/contextLogic';
import { nodeKind } from '../workflow/graph';
import type { NodeCatalog } from '../api/index';
import Icon from '../primitives/Icon';
import { toText } from '../api/index';
import '../approval/queue.css';
import './run.css';

type Run = ContextRunSnapshot;
const finished = ['completed', 'failed', 'cancelled', 'blocked'];

function slotsOf(frame: PublicFrame) {
  return new Map(frame.slots.map((slot) => [slot.node, slot]));
}
function views(nodes: NodeCatalog, node: PublicFrame['graph']['nodes'][number]) {
  return nodeKind(node, nodes);
}

export default function RunView({
  projectId,
  runId,
  nodes,
  onBack,
  onOpenHistory,
}: {
  projectId: string;
  runId: string;
  nodes?: NodeCatalog;
  onBack: () => void;
  onOpenHistory?: () => void;
}) {
  const [view, setView] = useState<Run>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await projects.run(projectId, runId);
      setView(next);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId, runId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!view || !view.live || finished.includes(view.status)) return;
    const timer = window.setInterval(() => void load(), 800);
    return () => window.clearInterval(timer);
  }, [view, load]);

  const current = view?.graph;
  const graphNodes = current?.graph.nodes ?? [];
  const slots = current ? slotsOf(current) : new Map<string, PublicSlot>();
  const inputs: { label: string; value: unknown }[] = [];
  for (const node of graphNodes) {
    const slot = slots.get(node.id);
    if (!slot) continue;
    if (node.type === 'input' || node.type === 'file' || node.type === 'directory') {
      const value = slot.output?.value ?? node.config.value ?? node.config.defaultValue;
      if (value !== undefined)
        inputs.push({ label: String(node.config.name ?? node.label ?? node.id), value });
    }
    if (node.type === 'start') {
      for (const [port, value] of Object.entries(slot.output ?? {})) inputs.push({ label: port, value });
    }
  }
  const results: { label: string; text: string }[] = [];
  for (const node of graphNodes) {
    if (node.type !== 'result') continue;
    const slot = slots.get(node.id);
    if (!slot || slot.status === 'pending' || slot.status === 'skipped') continue;
    const input = slot.input ?? {};
    const text =
      input.text !== undefined
        ? typeof input.text === 'string'
          ? input.text
          : toText(input.text)
        : input.data !== undefined
          ? toText(input.data)
          : '（无值）';
    results.push({ label: String(node.label ?? node.config.name ?? node.id), text });
  }
  if (!results.length && view?.output && Object.keys(view.output).length) {
    for (const [key, value] of Object.entries(view.output))
      results.push({ label: key, text: typeof value === 'string' ? value : toText(value) });
  }
  const pending = view?.interactions.filter((item) => item.status === 'Pending') ?? [];
  const contextPools = Array.isArray(view?.contexts) ? view.contexts : [];

  return (
    <div className="run-view">
      <header className="run-view-head">
        <div>
          <h2>{view?.title ?? '运行详情'}</h2>
          <small>
            {view ? (
              <>
                {view.workflow.name} · v{view.workflowVersion} · {status(view.status)}
                {view.live ? ' · 实时' : ' · 历史记录'}
                {view.pending ? ' · ' + view.pending + ' 待处理' : ''}
              </>
            ) : (
              '正在读取运行…'
            )}
          </small>
        </div>
        <div className="run-view-actions">
          <button type="button" className="proj-btn" onClick={() => void load()} disabled={busy}>
            刷新
          </button>
          {onOpenHistory && (
            <button type="button" className="proj-btn" onClick={onOpenHistory}>
              运行历史
            </button>
          )}
          <button type="button" className="proj-btn" onClick={onBack}>
            <Icon name="arrow-left" size={14} /> 返回
          </button>
        </div>
      </header>
      {error && (
        <p className="proj-alert" role="alert">
          {error}
        </p>
      )}
      {!view && !error && <p className="run-hint">正在读取运行快照…</p>}
      {view && (
        <>
          {view.reason && (
            <p className="proj-alert" role="alert">
              {view.reason}
            </p>
          )}
          <section className="run-section">
            <h3>本次输入</h3>
            {inputs.length ? (
              <dl className="run-values">
                {inputs.map((row, index) => (
                  <div key={index}>
                    <dt>{row.label}</dt>
                    <dd>{typeof row.value === 'string' ? row.value : toText(row.value)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="run-hint">这次运行没有公开输入。</p>
            )}
          </section>
          {pending.length > 0 && (
            <section className="run-section">
              <h3>待处理（{pending.length}）</h3>
              {!view.live && (
                <p className="run-hint">这是从工程目录读取的历史运行，当前本机没有可继续的实例。</p>
              )}
              {view.live &&
                pending.map((item) => (
                  <Todo
                    key={item.id}
                    item={item}
                    online
                    visible
                    refresh={() => void load()}
                    onEdit={() => {}}
                  />
                ))}
            </section>
          )}
          {contextPools.length > 0 && (
            <section className="run-section">
              <h3>上下文池</h3>
              <div className="run-results">
                {contextPools.map((pool) => {
                  const stats = contextEntryStats(pool.entries, pool.capacity);
                  return (
                    <article key={pool.id}>
                      <h4>
                        {pool.name || pool.id}{' '}
                        <span className="proj-badge">{contextScopeLabel(pool.scope)}</span>
                      </h4>
                      <pre>
                        条目 {stats.entries} · 字符 {stats.chars}/{pool.capacity}
                        {pool.warning ? `\n告警：${contextWarningText(pool.warning) ?? pool.warning}` : ''}
                      </pre>
                    </article>
                  );
                })}
              </div>
              <p className="run-hint">
                以上为本次运行快照中的上下文池摘要；条目与注入管理请到工作流右侧“上下文”页查看。
              </p>
            </section>
          )}
          <section className="run-section">
            <h3>输出</h3>
            {results.length ? (
              <div className="run-results">
                {results.map((row, index) => (
                  <article key={index}>
                    <h4>{row.label}</h4>
                    <pre>{row.text}</pre>
                  </article>
                ))}
              </div>
            ) : (
              <p className="run-hint">运行尚无可展示的输出。</p>
            )}
          </section>
          <section className="run-section">
            <h3>节点</h3>
            <ul className="run-nodes">
              {graphNodes.map((node) => {
                const slot = slots.get(node.id);
                const title = node.label ?? (nodes ? views(nodes, node) : node.type);
                return (
                  <li key={node.id} className={'is-' + (slot?.status ?? 'pending')}>
                    <span>
                      <strong>{title}</strong>
                      <small>
                        {node.type}
                        {slot?.round ? ' · 第 ' + slot.round + ' 轮' : ''}
                        {slot?.reason ? ' · ' + slot.reason : ''}
                      </small>
                    </span>
                    <span className="run-node-state">{status(slot?.status ?? 'pending')}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
