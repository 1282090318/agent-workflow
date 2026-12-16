import { useState, useLayoutEffect, useRef } from 'react';
import type { Values, Trace } from '@weave/core/public';
import MarkdownText from '../primitives/MarkdownText';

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
