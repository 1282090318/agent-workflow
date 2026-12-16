import { useState, useLayoutEffect, useRef } from 'react';
import type { Snapshot, Values, Trace } from '@weave/core/public';
import { request, toText } from './api';
import type { targets } from './Specifications';
import MarkdownText from './MarkdownText';
type Target = ReturnType<typeof targets>[number];
export type Transfer = {
  targets: Target[];
  handoff: (target: Target, workspace: string, document: { id: string; version: number }) => void;
};
type Paper = {
  kind: string;
  id: string;
  title: string;
  version: number;
  sections: { title: string; markdown: string }[];
  acceptanceCriteria?: { id: string; text: string; requirementIds: string[] }[];
};
type Verification = {
  branch: string;
  sha: string;
  review: {
    passed: boolean;
    candidate: string;
    design: { version: number };
    checks: { criterion: string; summary: string; passed: boolean; evidenceRefs: string[] }[];
    issues: unknown[];
  };
  retained: string[];
  summary: string;
  repairs: number;
};
const state: Record<string, string> = {
  written: '已写入',
  failed: '写入失败',
  copy: '已另存',
  kept: '已保留',
  queued: '等待写入',
  writing: '写入中',
  conflict: '文件已被修改',
  stale: '已有更新版本',
};
export function Delivery({
  v,
  targets,
  handoff,
  online,
  refresh,
  inspect,
}: { inspect: (ref: string) => void; v: Snapshot; online: boolean; refresh: () => void } & Transfer) {
  const [busy, wait] = useState(false),
    [error, problem] = useState('');
  async function act(id: string, expectedVersion: number, action: string) {
    if (action === 'overwrite' && !confirm('覆盖这个文件中的本地修改？')) return;
    wait(true);
    problem('');
    try {
      await request('artifacts/' + id + '/retry', { expectedVersion, action });
      refresh();
    } catch (e) {
      problem((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const papers = v.specifications as Paper[];
  const d = v.delivery as Verification | undefined;
  return (
    <>
      {d?.sha && d.review?.candidate === d.sha && d.review.passed && Array.isArray(d.review.checks) && (
        <article className="stack outcome">
          <h2>独立审查通过</h2>
          <p>
            设计 v{String(d.review.design?.version)} · 返工 {Number(d.repairs)} 次
          </p>
          <code>{String(d.branch)}</code>
          <div className="row">
            <code>{String(d.sha)}</code>
            <button onClick={() => navigator.clipboard.writeText(d.sha)}>复制提交</button>
          </div>
          <MarkdownText text={String(d.summary)} />
          <h3>验收证据</h3>
          {d.review.checks.map((c) => (
            <details key={c.criterion}>
              <summary>
                {String(c.criterion)} · {c.passed ? '通过' : '未通过'} · {String(c.summary)}
              </summary>
              {c.evidenceRefs.map((ref, i) => (
                <button key={ref} onClick={() => inspect(ref)}>
                  查看证据 {i + 1}
                </button>
              ))}
            </details>
          ))}
          {!!d.review.issues?.length && <pre>{toText(d.review.issues)}</pre>}
          {!!d.retained?.length && (
            <>
              <h3>保留的工作树</h3>
              <pre>{toText(d.retained)}</pre>
            </>
          )}
        </article>
      )}
      {papers.map((p) => (
        <article className="outcome stack" key={p.id}>
          <small>
            {p.kind === 'design' ? '已发布设计' : '已获准需求'} · v{String(p.version)}
          </small>
          <h3>{String(p.title)}</h3>
          <details>
            <summary>展开正文</summary>
            {p.sections.map((s, i) => (
              <section key={i}>
                <h4>{String(s.title)}</h4>
                <MarkdownText text={String(s.markdown)} />
              </section>
            ))}
          </details>
          {Array.isArray(p.acceptanceCriteria) &&
            p.acceptanceCriteria.map((a) => (
              <p key={a.id}>
                <strong>{String(a.id)}</strong>　{String(a.text)}{' '}
                <small>{a.requirementIds?.join(' · ')}</small>
              </p>
            ))}
          {p.kind === 'design' && (
            <div className="row">
              {targets.map((t) => (
                <button
                  key={t.workflowId}
                  disabled={!online}
                  onClick={() => handoff(t, v.workspaceId, { id: p.id, version: p.version })}
                >
                  交接至{t.title}
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
      {v.handoff?.runId && (
        <a className="notice" href={'#run/' + v.handoff.runId}>
          打开自动交接的执行任务
        </a>
      )}
      {v.handoff?.error && <p role="alert">自动交接失败 · {v.handoff.error}</p>}
      {v.output?.text != null && <MarkdownText text={String(v.output.text)} />}
      {!v.output && <p>{v.reason ?? '尚未产生正式交付，已发布的文件可单独核对。'}</p>}
      {v.output && (
        <details open={!papers.length && !d}>
          <summary>完整运行结果</summary>
          <pre>{toText(v.output)}</pre>
        </details>
      )}
      {!!v.artifacts.length && <h3>导出文件</h3>}
      {error && <p role="alert">{error}</p>}
      {v.artifacts.map((row) => {
        const item = row.value,
          s = String(item.status);
        return (
          <div key={row.id} className="outcome stack">
            <strong>
              {state[s] ?? s} · v{String((item.source as Values).version)}
            </strong>
            <code>{String(item.copy ?? item.path)}</code>
            {item.reason != null && <small>{String(item.reason)}</small>}
            <div className="row">
              {Object.entries({
                ...(s !== 'stale' ? { retry: '重试导出' } : {}),
                ...(s === 'conflict' ? { keep: '保留本地文件', overwrite: '确认覆盖' } : {}),
                copy: '另存一份',
              }).map(([action, label]) => (
                <button
                  key={action}
                  disabled={!online || busy || ['queued', 'writing'].includes(s)}
                  className={action === 'overwrite' ? 'danger' : ''}
                  onClick={() => act(row.id, row.version, action)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}
const names: Record<string, string> = {
  'discussion.topic': '主持人 · 议题',
  'discussion.selection': '主持人 · 点名',
  'discussion.speech': '公开发言',
  'discussion.summary': '主持人 · 汇总',
  'discussion.conclusion': '议题结论',
  'discussion.decision': '用户决定',
  'review.result': '独立审查',
};
export function Discussion({
  entries,
  open,
}: {
  entries: Trace[];
  open: (id: string, invocation?: string) => void;
}) {
  const end = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    last = useRef(entries.length);
  const [unread, count] = useState(0);
  useLayoutEffect(() => {
    const box = end.current?.parentElement;
    if (!box) return;
    const scroll = () => {
      follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
      if (follow.current) count(0);
    };
    if (follow.current) box.scrollTop = box.scrollHeight;
    else count((n) => n + Math.max(0, entries.length - last.current));
    last.current = entries.length;
    box.addEventListener('scroll', scroll);
    return () => box.removeEventListener('scroll', scroll);
  }, [entries.length]);
  const groups: Trace[][] = [];
  for (const row of entries) {
    if (row.type === 'discussion.topic' || !groups.length) groups.push([]);
    groups.at(-1)!.push(row);
  }
  if (!entries.length) return <p className="notice">正在准备讨论，公开发言会依次显示在这里。</p>;
  return (
    <>
      {groups.map((g, i) => (
        <details key={g[0].id} open={i === groups.length - 1} className="topic">
          <summary>
            第 {i + 1} 组 · {String((g[0].detail as Values).text)}
          </summary>
          {g.map((row) => {
            const d = row.detail as Values;
            const name = String(d.role ?? names[row.type] ?? row.type);
            return (
              <article key={row.id} className={row.type === 'discussion.conclusion' ? 'conclusion' : ''}>
                <header>
                  <span className="avatar" aria-hidden>
                    {name.slice(0, 1)}
                  </span>
                  <strong>{name}</strong>
                  {d.round != null && <small>第 {String(d.round)} 轮</small>}
                  <small>{new Date(row.time).toLocaleTimeString()}</small>
                  <button onClick={() => open(row.nodeInvocationId, d.invocationId as string | undefined)}>
                    报告
                  </button>
                </header>
                <MarkdownText
                  text={
                    String(d.text ?? '') +
                    (row.type === 'discussion.selection' ? '　@' + String(d.agent) : '')
                  }
                />
                {Array.isArray(d.issues) &&
                  d.issues.map((issue, i) => (
                    <p className="notice" key={i}>
                      {issue.blocking ? '阻塞' : '建议'} · {String(issue.item)} · {String(issue.reason)}
                    </p>
                  ))}
              </article>
            );
          })}
        </details>
      ))}
      <div ref={end} />
      {unread > 0 && (
        <button className="new-messages" onClick={() => end.current?.scrollIntoView({ block: 'end' })}>
          查看 {unread} 条新消息 ↓
        </button>
      )}
    </>
  );
}
