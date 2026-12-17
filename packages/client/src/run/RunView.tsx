import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { PublicFrame, PublicSlot } from '@weave/core/public';
import { status } from '../api/index';
import { projects, type ContextRunSnapshot } from '../api/projects';
import { Todo } from '../approval/Todo';
import { contextEntryStats, contextScopeLabel, contextWarningText } from '../projects/contextLogic';
import { formatDateTime, simpleError } from '../projects/logic';
import { nodeKind } from '../workflow/graph';
import type { NodeCatalog } from '../api/index';
import Icon from '../primitives/Icon';
import { toText } from '../api/index';
import {
  collectRunFrames,
  defaultModuleName,
  frameGraphCounts,
  framePolicySummary,
  graphEditLines,
  type RunFrameEntry,
} from './frameLogic';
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

function RunFrameCard({
  entry,
  projectId,
  runId,
  onSavedModule,
}: {
  entry: RunFrameEntry;
  projectId: string;
  runId: string;
  onSavedModule?: () => void | Promise<unknown>;
}) {
  const { frame, slot } = entry;
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState(() => defaultModuleName(entry.title));
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState<{ id: string; version: number }>();
  const counts = frameGraphCounts(frame);
  const edits = Array.isArray(frame.edits) ? frame.edits : [];
  const policy = framePolicySummary(frame.policy);
  const frameStatus = slot && slot.status !== frame.status ? status(frame.status) : '';

  function openForm() {
    setName(defaultModuleName(entry.title));
    setDescription('');
    setProblem('');
    setFormOpen(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setProblem('请输入模块名称。');
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      const result = await projects.saveRunModule(projectId, runId, {
        name: trimmed,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(entry.nodeInvocationId ? { nodeInvocationId: entry.nodeInvocationId } : {}),
      });
      setSaved({ id: result.id, version: result.version });
      setFormOpen(false);
      // The save already succeeded; a failed project reload must not hide that result.
      void Promise.resolve(onSavedModule?.()).catch(() => undefined);
    } catch (error) {
      setProblem(simpleError(error, '保存模块失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="run-frame">
      <header className="run-frame-head">
        <div>
          <h4>
            {entry.title}
            <span className="proj-badge">{entry.kind === 'root' ? '根图' : '节点槽'}</span>
          </h4>
          <small>
            {entry.kind === 'child' && <>节点槽 {entry.nodeInvocationId} · </>}
            {status(slot?.status ?? frame.status)}
            {frameStatus ? ' · 子帧 ' + frameStatus : ''}
            {' · '}节点 {counts.nodes} · 边 {counts.edges}
          </small>
          {policy && <small>策略：{policy}</small>}
        </div>
        <button type="button" className="proj-btn" disabled={busy || formOpen} onClick={openForm}>
          <Icon name="boxes" size={13} /> 另存为模块
        </button>
      </header>
      {edits.length > 0 && (
        <div className="run-frame-edits">
          <h5>图变更记录（{edits.length}）</h5>
          <ol className="run-edits">
            {edits.map((edit) => (
              <li key={edit.id}>
                <div className="run-edit-head">
                  <strong>{formatDateTime(edit.at)}</strong>
                  <small>
                    由 {edit.by || '未知'}
                    {edit.nodeInvocationId ? ' · 节点槽 ' + edit.nodeInvocationId : ''}
                    {' · '}节点 {edit.before?.nodes ?? 0}→{edit.after?.nodes ?? 0} · 边{' '}
                    {edit.before?.edges ?? 0}→{edit.after?.edges ?? 0}
                  </small>
                  {edit.reason && <small>原因：{edit.reason}</small>}
                </div>
                <ul className="run-edit-lines">
                  {graphEditLines(edit).map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      )}
      {saved && (
        <p className="run-saved" role="status">
          <Icon name="check-lg" size={13} /> 已保存为模块 <code>{saved.id}</code> · v{saved.version}
        </p>
      )}
      {formOpen && (
        <form className="run-save-form" onSubmit={save} noValidate>
          <label className="run-field">
            <span className="run-field-label">
              模块名 <span className="proj-required">必填</span>
            </span>
            <input
              type="text"
              value={name}
              disabled={busy}
              autoFocus
              aria-label="模块名"
              onChange={(event) => {
                setName(event.target.value);
                if (problem) setProblem('');
              }}
            />
          </label>
          <label className="run-field">
            <span className="run-field-label">
              说明 <small>可选</small>
            </span>
            <input
              type="text"
              value={description}
              disabled={busy}
              aria-label="模块说明"
              placeholder="这个模块做什么；会显示在模块库中。"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {problem && (
            <p className="proj-alert" role="alert">
              {problem}
            </p>
          )}
          <div className="run-save-actions">
            <button
              type="button"
              className="proj-btn"
              disabled={busy}
              onClick={() => {
                setFormOpen(false);
                setProblem('');
              }}
            >
              取消
            </button>
            <button type="submit" className="proj-btn primary" disabled={busy}>
              {busy ? '正在保存…' : '保存模块'}
            </button>
          </div>
          <p className="run-hint">
            保存的是{entry.kind === 'root' ? '根图' : '该节点槽的子图'}当前的图；模块库会新增一个工程模块。
          </p>
        </form>
      )}
    </article>
  );
}

export default function RunView({
  projectId,
  runId,
  nodes,
  onBack,
  onOpenHistory,
  onSavedModule,
}: {
  projectId: string;
  runId: string;
  nodes?: NodeCatalog;
  onBack: () => void;
  onOpenHistory?: () => void;
  onSavedModule?: () => void | Promise<unknown>;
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
  const frames = current ? collectRunFrames(current, nodes, view?.workflow.name || '根图') : [];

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
          <section className="run-section">
            <h3>子图与图变更</h3>
            <div className="run-frames">
              {frames.map((entry) => (
                <RunFrameCard
                  key={entry.key}
                  entry={entry}
                  projectId={projectId}
                  runId={runId}
                  onSavedModule={onSavedModule}
                />
              ))}
            </div>
            <p className="run-hint">
              子帧来自运行快照中的节点槽；根图和每个带子帧的节点槽都可以另存为工程模块。
            </p>
          </section>
        </>
      )}
    </div>
  );
}
