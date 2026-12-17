import { useState, type FormEvent } from 'react';
import type { NodeCatalog } from '../api/index';
import { projects } from '../api/projects';
import { status } from '../api/index';
import Icon from '../primitives/Icon';
import { formatDateTime, simpleError } from '../projects/logic';
import {
  collectRunFrames,
  defaultModuleName,
  frameGraphCounts,
  framePolicySummary,
  graphEditLines,
  type RunFrameEntry,
} from './frameLogic';
import type { RunSnapshot } from './types';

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

export default function RunFrames({
  projectId,
  runId,
  view,
  nodes,
  onSavedModule,
}: {
  projectId: string;
  runId: string;
  view: RunSnapshot;
  nodes?: NodeCatalog;
  onSavedModule?: () => void | Promise<unknown>;
}) {
  const entries = collectRunFrames(view.graph, nodes, view.workflow.name || '根图');
  return (
    <div className="run-panel">
      <div className="run-panel-inner">
        <section className="run-section">
          <h3>子图与模块</h3>
          <div className="run-frames">
            {entries.map((entry) => (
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
            子帧来自运行快照中的节点槽；根图和每个带子帧的节点槽都可以另存为工程模块，图变更记录来自运行时图编辑。
          </p>
        </section>
      </div>
    </div>
  );
}
