import { useEffect, useRef, useState } from 'react';
import type { Trace, Values } from '@weave/core/public';
import { api, status, toText } from '../api/index';
import { RequestUsage } from '../approval/PromptDetails';

function TraceDetail({ row }: { row: Trace }) {
  const d = row.detail as Values;
  if (row.type === 'invocation') {
    const usage = d.usage as Values;
    return (
      <div className="stack">
        <strong>
          {String(d.agent)} · {status(String(d.status))} · {Number(d.steps)} 步
        </strong>
        <small>
          实例 {String(d.instance)}　调用 {row.id}
        </small>
        <p>
          已上报输入 {Number(usage.input)} · 输出 {Number(usage.output)} Token{' '}
          {usage.incomplete ? '（部分用量未知）' : ''}
        </p>
        <details>
          <summary>任务与系统提示</summary>
          <pre>{toText(d.task)}</pre>
          <pre>{toText(d.systemPrompt)}</pre>
        </details>
        {d.output != null && <pre>{toText((d.output as Values).text)}</pre>}
        {d.reason != null && <p>{String(d.reason)}</p>}
      </div>
    );
  }
  if (row.type === 'business' || row.type === 'summary') {
    const reply = d.reply as Values | undefined;
    return (
      <div className="stack">
        <strong>
          {String(d.model ?? d.agent)} · {String(reply?.status ?? '尚未取得完整响应')}
        </strong>
        <RequestUsage data={d} />
        {!!reply?.text && <pre>{String(reply.text)}</pre>}
        {(d.tools as Values[] | undefined)?.map((t) => (
          <details key={String(t.id)}>
            <summary>
              {String(t.name)} · {String(t.status ?? '待执行')}
            </summary>
            <small>
              调用 {String(t.id)} · 证据 {String(t.evidenceRef)}
            </small>
            <h4>参数</h4>
            <pre>{toText(t.arguments)}</pre>
            <h4>工具结果</h4>
            <pre>{toText(t.result ?? t.modelContent)}</pre>
            {t.modelContent != null && (
              <>
                <h4>实际回填</h4>
                <pre>{String(t.modelContent)}</pre>
              </>
            )}
          </details>
        ))}
      </div>
    );
  }
  return null;
}
export function Report({
  evidence,
  id,
  node,
  invocation,
  close,
}: {
  invocation?: string;
  evidence?: string;
  id: string;
  node?: string;
  close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [rows, set] = useState<Trace[]>([]),
    [more, next] = useState(false),
    [filter, search] = useState(''),
    [error, problem] = useState('');
  async function load(offset: number) {
    try {
      const r = await api.trace(id, offset, node, invocation, evidence);
      set((prev) => (offset ? [...prev, ...r.entries] : r.entries));
      next(r.more);
    } catch (e) {
      problem((e as Error).message);
    }
  }
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    void load(0);
    return () => el.close();
  }, []);
  return (
    <dialog className="report" ref={modal} onCancel={close}>
      <header>
        <h2>调用报告</h2>
        <button onClick={close}>关闭</button>
      </header>
      <input
        type="search"
        placeholder="按调用、角色或内容查找"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      {rows
        .filter((r) => JSON.stringify(r).includes(filter))
        .map((r) => (
          <details key={r.id}>
            <summary>
              {r.type === 'business'
                ? '第 ' + String((r.detail as Values).step) + ' 步'
                : r.type === 'summary'
                  ? '上下文摘要'
                  : r.type === 'invocation'
                    ? '角色调用'
                    : r.type}{' '}
              · {String((r.detail as Values).agent ?? r.id)} · {new Date(r.time).toLocaleTimeString()}
            </summary>
            <TraceDetail row={r} />
            <details>
              <summary>完整记录</summary>
              <pre>{toText(r.detail)}</pre>
            </details>
            <button onClick={() => navigator.clipboard.writeText(r.id)}>复制标识</button>
          </details>
        ))}
      {more && <button onClick={() => load(rows.length)}>继续读取</button>}
      {!rows.length && <p>{error || '没有可用的调用记录。'}</p>}
    </dialog>
  );
}
