import { useEffect, useRef, useState } from 'react';
import type {
  Answer,
  Interaction,
  Snapshot,
  PublicFrame,
  Trace,
  Values,
  Workflow,
} from '@weave/core/public';
import { api, prefix, request, status, toText, type NodeCatalog } from './api';
import Canvas from './Canvas';
import MarkdownText from './MarkdownText';

function Todo({ item, refresh, online }: { item: Interaction; refresh: () => void; online: boolean }) {
  const [answers, set] = useState<Answer>(item.draft ?? {});
  const [version, rev] = useState(item.revision);
  const [error, problem] = useState(''),
    [busy, pending] = useState(false),
    [notice, saved] = useState('');
  async function send(draft = false) {
    pending(true);
    problem('');
    saved('');
    try {
      const result = await request<Interaction>(
        'interactions/' + item.id + '/' + (draft ? 'draft' : 'answer'),
        { answers, expectedVersion: version },
        draft ? 'PUT' : 'POST',
      );
      rev(result.revision);
      saved(draft ? '草稿已保存' : '回答已提交');
      refresh();
    } catch (e) {
      problem((e as Error).message);
      refresh();
    } finally {
      pending(false);
    }
  }
  return (
    <form
      className="todo"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <header>
        <strong>{item.title}</strong>
        <small>
          {item.kind} · v{version}
        </small>
      </header>
      <div className="todo-body stack">
        {item.details != null && <pre>{toText(item.details)}</pre>}
        {item.questions.map((q) => {
          const a = answers[q.id] ?? {};
          const change = (v: typeof a) => {
            saved('');
            set({ ...answers, [q.id]: { ...a, ...v } });
          };
          return (
            <fieldset key={q.id}>
              <legend>
                {q.question}
                {q.required === false ? '（选答）' : ' *'}
              </legend>
              {q.options.map((o) => (
                <label key={o.id} className="choice">
                  <input
                    type={q.type === 'multi_select' ? 'checkbox' : 'radio'}
                    name={q.id}
                    checked={a.selected?.includes(o.id) ?? false}
                    onChange={(e) =>
                      change(
                        q.type === 'single_select'
                          ? { selected: [o.id], text: '', skip: false }
                          : {
                              selected: e.target.checked
                                ? [...(a.selected ?? []), o.id]
                                : a.selected?.filter((id) => id !== o.id),
                              skip: false,
                            },
                      )
                    }
                  />
                  {o.label}
                  {o.recommended && <small>推荐</small>}
                </label>
              ))}
              {(q.type === 'text' || q.allow_custom) && (
                <textarea
                  aria-label={q.question}
                  value={a.text ?? ''}
                  placeholder={q.type === 'text' ? '输入回答' : '其他选项'}
                  onChange={(e) =>
                    change({
                      text: e.target.value,
                      skip: false,
                      ...(q.type === 'single_select' ? { selected: [] } : {}),
                    })
                  }
                />
              )}
              {q.required === false && (
                <label className="choice">
                  <input
                    type="checkbox"
                    checked={!!a.skip}
                    onChange={(e) => change({ skip: e.target.checked, selected: [], text: '' })}
                  />
                  跳过
                </label>
              )}
            </fieldset>
          );
        })}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <small role="status">{notice}</small>
        <button type="button" disabled={busy || !online} onClick={() => send(true)}>
          保存草稿
        </button>
        <button className="primary" disabled={busy || !online}>
          提交回答
        </button>
      </footer>
    </form>
  );
}
function Report({ id, node, close }: { id: string; node?: string; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [rows, set] = useState<Trace[]>([]),
    [more, next] = useState(false),
    [filter, search] = useState(''),
    [error, problem] = useState('');
  async function load(offset: number) {
    try {
      const r = await api.trace(id, offset, node);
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
              {r.type} · {String((r.detail as Values).agent ?? r.id)} ·{' '}
              {new Date(r.time).toLocaleTimeString()}
            </summary>
            <pre>{toText(r.detail)}</pre>
            <button onClick={() => navigator.clipboard.writeText(r.id)}>复制标识</button>
          </details>
        ))}
      {more && <button onClick={() => load(rows.length)}>继续读取</button>}
      {!rows.length && <p>{error || '没有可用的调用记录。'}</p>}
    </dialog>
  );
}
function all(f: PublicFrame): PublicFrame[] {
  return [
    f,
    ...f.slots.flatMap((s) => [...(s.child ? all(s.child) : []), ...(s.past?.flatMap(all) ?? [])]),
  ];
}
const actions: Record<string, string> = {
  resume: '继续',
  pause: '暂停',
  cancel: '取消运行',
  delete: '删除历史',
};
export default function Run({
  id,
  types,
  changed,
  back,
  copy,
}: {
  id: string;
  types: NodeCatalog;
  changed: () => void;
  back: () => void;
  copy: (value: Workflow) => void;
}) {
  const [view, set] = useState<Snapshot>(),
    [online, connect] = useState(false),
    [error, problem] = useState(''),
    [busy, pending] = useState(false);
  const [tab, selectTab] = useState('执行画布'),
    [report, open] = useState<string>(),
    [selected, select] = useState<string>(),
    [level, go] = useState<string>(),
    [todo, pick] = useState<string>();
  const [notice, notify] = useState(''),
    [refreshToken, bump] = useState(0);
  const [history, records] = useState<Trace[]>([]);
  const refresh = () => bump((v) => v + 1);
  useEffect(() => {
    let source: EventSource | undefined,
      removed = false,
      retry = 0,
      timer = 0;
    async function load() {
      try {
        const snap = await api.snapshot(id);
        if (removed) return;
        set((old) => (old && old.version > snap.version ? old : snap));
        changed();
        if (!source) {
          let last = snap.lastEventSeq;
          source = new EventSource(prefix + 'runs/' + id + '/events?after=' + last);
          source.onopen = () => {
            connect(true);
            notify('');
          };
          source.onerror = () => {
            connect(false);
            source?.close();
            source = undefined;
            retry = window.setTimeout(load, 1200);
          };
          const event = (e: MessageEvent) => {
            if (e.type === 'stream.gap') {
              notify('部分实时内容未能显示，请以最终报告为准。');
              return;
            }
            if (e.type === 'snapshot.required') {
              source?.close();
              source = undefined;
              void load();
              return;
            }
            const seq = Number(e.lastEventId);
            if (seq <= last) return;
            last = seq;
            if (!timer)
              timer = window.setTimeout(() => {
                timer = 0;
                void load();
              }, 80);
          };
          for (const name of [
            'snapshot.required',
            'stream.gap',
            'run.updated',
            'agent.created',
            'agent.injection',
            'node.ready',
            'node.completed',
            'node.waiting',
            'node.running',
            'node.failed',
            'node.checkpoint',
            'node.claimed',
            'node.expanded',
            'run.completed',
            'run.waiting',
            'run.running',
            'run.pausing',
            'run.paused',
            'run.cancelling',
            'run.cancelled',
            'run.failed',
            'run.blocked',
            'interaction.answered',
            'interaction.draft',
            'tool.checkpoint',
            'operation.intent',
            'operation.reconciled',
            'artifact.exported',
            'artifact.failed',
            'module.progress',
          ])
            source.addEventListener(name, event as EventListener);
        }
      } catch (e) {
        if (!removed) {
          problem((e as Error).message);
          connect(false);
          retry = window.setTimeout(load, 3000);
        }
      }
    }
    void load();
    return () => {
      removed = true;
      source?.close();
      clearTimeout(retry);
      clearTimeout(timer);
    };
  }, [id, refreshToken]);
  useEffect(() => {
    if (!view || tab !== '讨论') return;
    let active = true;
    api
      .trace(id)
      .then((r) => {
        if (active) records(r.entries);
      })
      .catch((e) => problem(e.message));
    return () => {
      active = false;
    };
  }, [tab, view?.version]);
  if (!view) return <p className="notice">{error || '正在读取运行…'}</p>;
  const v = view;
  const frames = all(v.graph),
    f = frames.find((f) => f.id === level) ?? v.graph;
  const slot = f.slots.find((s) => s.node === selected);
  const todoItems = v.interactions.filter((x) => x.status === 'Pending');
  const current = todoItems.find((x) => x.id === todo);
  const tabs = [
    ...(v.workflow.graph.nodes.some((n) => n.type === 'module') ? ['讨论'] : []),
    '执行画布',
    '调用轨迹',
    ...(v.output || v.artifacts.length || v.operations.some((o) => o.status === 'unknown') ? ['交付'] : []),
  ];
  async function action(name: string) {
    if (
      (name === 'delete' || name === 'cancel') &&
      !confirm('确定' + actions[name] + '？本地文件和已有提交会保留。')
    )
      return;
    pending(true);
    problem('');
    try {
      await request(
        'runs/' + id + (name === 'delete' ? '' : '/' + name),
        { expectedVersion: v.version },
        name === 'delete' ? 'DELETE' : 'POST',
      );
      if (name === 'delete') back();
      else refresh();
    } catch (e) {
      problem((e as Error).message);
      refresh();
    } finally {
      pending(false);
    }
  }
  return (
    <div className="run-shell">
      <div className="toolbar">
        <span className={'state ' + v.status} role="status">
          {online ? status(v.status) : '正在重新连接'}
        </span>
        {v.actions.map((name) => (
          <button
            className={['cancel', 'delete'].includes(name) ? 'danger' : ''}
            key={name}
            disabled={!online || busy}
            onClick={() => action(name)}
          >
            {actions[name]}
          </button>
        ))}
        <button onClick={() => copy(v.workflow)}>另存为模板</button>
        {!!todoItems.length && (
          <button className="pending" onClick={() => pick(current ? undefined : todoItems[0].id)}>
            {todoItems.length} 待处理
          </button>
        )}
      </div>
      <div
        className="tab-list"
        role="tablist"
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          const pos = (tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
          selectTab(tabs[pos]);
          (e.currentTarget.children[pos] as HTMLElement).focus();
        }}
      >
        {tabs.map((name) => (
          <button
            role="tab"
            aria-selected={tab === name}
            className={'tab ' + (name === tab ? 'is-active' : '')}
            key={name}
            onClick={() => selectTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {(v.reason || error || notice) && (
        <p role="alert" className="notice">
          {error || v.reason || notice}
        </p>
      )}
      {v.interactions.some((x) => x.status === 'Answered') && <small className="notice">已答待消费</small>}
      {tab === '执行画布' && (
        <>
          {frames.length > 1 && (
            <select
              aria-label="展开版本"
              value={f.id}
              onChange={(e) => {
                go(e.target.value);
                select(undefined);
              }}
            >
              {frames.map((f, i) => (
                <option key={f.id} value={f.id}>
                  {i ? '子图 ' + i : '根图'} · {status(f.status)} · {f.id.slice(0, 8)}
                </option>
              ))}
            </select>
          )}
          <Canvas
            key={f.id}
            frame={f}
            graph={f.graph}
            types={types}
            selected={selected}
            onSelect={select}
            layout={v.workflow.layout}
          >
            {slot && (
              <div className="stack">
                <div className="row">
                  <h3>{slot.node}</h3>
                  <button onClick={() => select(undefined)}>关闭</button>
                </div>
                <b>
                  {status(slot.status)} · 第 {slot.round} 轮
                </b>
                {slot.reason && <p>{slot.reason}</p>}
                {slot.child && (
                  <button
                    onClick={() => {
                      go(slot.child?.id);
                      select(undefined);
                    }}
                  >
                    展开子图
                  </button>
                )}
                <button onClick={() => open(slot.id)}>读取报告</button>
                <h4>输入</h4>
                <pre>{toText(slot.input ?? {})}</pre>
                <h4>输出</h4>
                <pre>{toText(slot.output ?? {})}</pre>
              </div>
            )}
          </Canvas>
        </>
      )}
      {tab === '调用轨迹' && (
        <section className="page stack">
          <h2>节点调用</h2>
          <button onClick={() => open('')}>查看完整报告</button>
          {frames.flatMap((f) =>
            [...f.history, ...f.slots].map((s) => (
              <button key={s.id} className="resource-row" onClick={() => open(s.id)}>
                {s.node} · {status(s.status)}
                <small>{s.id}</small>
              </button>
            )),
          )}
        </section>
      )}
      {tab === '讨论' && (
        <section className="page discussion">
          {history.map((row) => {
            const d = row.detail as Values;
            const text = String(d.text ?? (d.reply as Values)?.text ?? '');
            return text ? (
              <article key={row.id}>
                <header>
                  <strong>{String(d.agent ?? row.type)}</strong>
                  <small>{new Date(row.time).toLocaleTimeString()}</small>
                  <button onClick={() => open(row.nodeInvocationId)}>报告</button>
                </header>
                <MarkdownText text={text} />
              </article>
            ) : null;
          })}
        </section>
      )}
      {tab === '交付' && (
        <section className="page stack">
          <h2>运行结果</h2>
          {v.output?.text != null && <MarkdownText text={String(v.output.text)} />}
          <pre>{toText(v.output ?? v.reason ?? '没有可交付结果')}</pre>
          {v.artifacts.map((row) => (
            <pre key={row.id}>{toText(row.value)}</pre>
          ))}
          {v.operations
            .filter((o) => o.status === 'unknown')
            .map((o) => (
              <div key={o.id}>
                <h3>待核对</h3>
                <pre>{toText(o)}</pre>
                <button
                  onClick={() =>
                    request('runs/' + id + '/operations/' + o.id + '/reconcile', {
                      expectedVersion: o.version,
                    })
                      .then(refresh)
                      .catch((e) => problem(e.message))
                  }
                >
                  重新核对
                </button>
              </div>
            ))}
        </section>
      )}
      {!!todoItems.length && (
        <section className="pending-panel" aria-label="待处理请求">
          <div className="row">
            {todoItems.map((q) => (
              <button
                key={q.id}
                className="pending"
                aria-expanded={current === q}
                onClick={() => pick(current === q ? undefined : q.id)}
              >
                {q.title} · {v.graph.slots.find((s) => s.id === q.source)?.node ?? q.source.slice(0, 8)}
              </button>
            ))}
            {current && <button onClick={() => pick(undefined)}>收起</button>}
          </div>
          {current && <Todo key={current.id} item={current} refresh={refresh} online={online} />}
        </section>
      )}
      {report !== undefined && <Report id={id} node={report || undefined} close={() => open(undefined)} />}
    </div>
  );
}
