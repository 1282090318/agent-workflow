import { useEffect, useRef, useState } from 'react';
import type {
  Answer,
  Interaction,
  Snapshot,
  ShellPolicy,
  PublicFrame,
  Trace,
  Values,
  Workflow,
} from '@weave/core/public';
import { api, prefix, request, status, toText, type NodeCatalog } from '../api/index';
import Canvas, { layerLayout } from '../workflow/Canvas';
import { Delivery, type Transfer } from '../delivery/Delivery';
import { ShellApproval } from '../approval/ShellApproval';
import { Todo, responses } from '../approval/Todo';
import { Report } from '../conversation/Report';
import { Discussion } from '../conversation/Discussion';
import { all, layerPath } from '../shared/frames';

const actions: Record<string, string> = {
  resume: '继续',
  pause: '暂停',
  cancel: '取消运行',
  delete: '删除历史',
  rerun: '重新运行',
};
export default function Run({
  id,
  types,
  changed,
  back,
  copy,
  openRun,
  targets,
  handoff,
}: Transfer & {
  id: string;
  types: NodeCatalog;
  changed: () => void;
  back: () => void;
  copy: (value: Workflow) => void;
  openRun: (id: string) => void;
}) {
  const [dismissedShell, dismissShell] = useState<string>();
  const [edits, remember] = useState<Record<string, Answer>>({});
  function edit(key: string, a?: Answer) {
    remember((old) => {
      const next = { ...old };
      if (a) next[key] = a;
      else delete next[key];
      return next;
    });
  }
  const [view, set] = useState<Snapshot>(),
    [online, connect] = useState(false),
    [error, problem] = useState(''),
    [busy, pending] = useState(false);
  const [tab, selectTab] = useState('执行画布'),
    [report, setReport] = useState<{ node: string; invocation?: string; evidence?: string }>(),
    [selected, select] = useState<string>(),
    [level, go] = useState<string>(),
    [todo, pick] = useState<string>();
  const [notice, notify] = useState(''),
    [refreshToken, bump] = useState(0);
  const open = (node?: string, invocation?: string) =>
    setReport(node === undefined ? undefined : { node, invocation });
  const [live, stream] = useState<Record<string, string>>({});
  const [started, init] = useState(false);
  useEffect(() => {
    if (started || !view) return;
    const saved = history.state?.weave;
    if (saved?.id === id) {
      const frame = all(view.graph).find((f) => f.id === saved.frame);
      if (!frame) notify('原展开版本不可用，已返回根图。');
      else {
        go(frame.id);
        if (saved.node) {
          const selected = frame.slots.find((s) => s.id === saved.node);
          if (selected) select(selected.node);
          else notify('原节点调用已经结束，可在调用轨迹查看历史。');
        }
        if (saved.report) setReport(saved.report);
        selectTab(saved.tab);
      }
    } else if (view.status === 'completed' && (view.delivery || view.specifications.length))
      selectTab('交付');
    else if (
      view.discussion.length ||
      view.workflow.graph.nodes.some((n) =>
        types.nodes.some(
          (t) => t.name === n.config.name && (t.outputs.requirement || t.outputs.discussion),
        ),
      )
    )
      selectTab('讨论');
    init(true);
  }, [view, started]);
  useEffect(() => {
    if (!started || !view || location.hash !== '#run/' + id) return;
    const frame = all(view.graph).find((f) => f.id === level) ?? view.graph;
    const node = frame.slots.find((s) => s.node === selected)?.id;
    history.replaceState({ ...history.state, weave: { id, frame: frame.id, node, tab, report } }, '');
  }, [started, view, level, selected, tab, report, id]);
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
        if (source?.readyState === EventSource.OPEN) connect(true);
        changed();
        if (!source) {
          let last = snap.lastEventSeq;
          source = new EventSource(prefix + 'runs/' + id + '/events?after=' + last);
          source.addEventListener('artifact.changed', () => void load());
          source.addEventListener('stream.delta', (e) => {
            const { invocationId, payload } = JSON.parse((e as MessageEvent).data).payload;
            if (payload.type === 'text' && payload.text)
              stream((old) => ({
                ...old,
                [invocationId]: ((old[invocationId] ?? '') + payload.text).slice(-4096),
              }));
          });
          source.addEventListener('workspace.policy', () => void load());
          source.onopen = () => {
            connect(true);
            problem('');
          };
          source.onerror = () => {
            if (removed) return;
            notify('实时预览可能有缺口，请以调用报告为准。');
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
            'discussion.spoken',
            'requirements.proposed',
            'requirements.reviewed',
            'requirements.decision',
            'document.published',
            'integration.completed',
            'execution.reviewed',
            'execution.repair',
            'plan.approved',
            'plan.revised',
            'plan.amendment',
            'plan.repair',
            'git.cleanup',
            'git.resolved',
            'operation.confirmed',
            'node.blocked',
            'node.paused',
            'node.cancelled',
            'node.skipped',
            'subgraph.completed',
          ])
            source.addEventListener(name, event as EventListener);
        }
      } catch (e) {
        if (!removed) {
          source?.close();
          source = undefined;
          if (!view) problem((e as Error).message);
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
  if (!view) return <p className="notice">{error || '正在读取运行…'}</p>;
  const v = view;
  const frames = all(v.graph),
    f = frames.find((f) => f.id === level) ?? v.graph;
  const successor = frames
    .flatMap((parent) => parent.slots)
    .find((s) => s.past?.some((p) => p.id === f.id))?.version;
  const slot = f.slots.find((s) => s.node === selected);
  const waiting = v.interactions.filter((x) => x.status === 'Pending');
  const shellQueue = waiting.filter((x) => x.kind === 'shell_approval');
  const shellRequest = shellQueue[0];
  const todoItems = waiting.filter((x) => x.kind !== 'shell_approval');
  async function setShellPolicy(mode: ShellPolicy) {
    if (mode === 'allow' && !confirm('允许本次运行后续命令直接在本机执行？此模式无系统级隔离。')) return;
    pending(true);
    problem('');
    try {
      await request('runs/' + id + '/shell-policy', { mode, expectedVersion: v.version }, 'PUT');
    } catch (error) {
      problem((error as Error).message);
    } finally {
      pending(false);
      refresh();
    }
  }
  const conflicts = v.interactions.filter(
    (x) =>
      x.status !== 'Pending' &&
      edits[x.id] &&
      (!x.answer || responses(x, x.answer) !== responses(x, edits[x.id])),
  );
  const current = todoItems.find((x) => x.id === todo);
  const tabs = [
    ...(v.discussion.length ||
    v.workflow.graph.nodes.some((n) =>
      types.nodes.some((t) => t.name === n.config.name && (t.outputs.requirement || t.outputs.discussion)),
    )
      ? ['讨论']
      : []),
    '执行画布',
    '调用轨迹',
    ...(v.output ||
    v.cleanup?.length ||
    v.artifacts.length ||
    v.operations.some((o) => o.status === 'unknown')
      ? ['交付']
      : []),
  ];
  async function action(name: string) {
    if (
      (name === 'delete' || name === 'cancel') &&
      !confirm('确定' + actions[name] + '？本地文件和已有提交会保留。')
    )
      return;
    if (name === 'rerun' && !confirm('使用当前工作流和资源创建新运行？新运行可能重新执行工具。')) return;
    pending(true);
    problem('');
    try {
      const result = await request<{ id: string }>(
        'runs/' + id + (name === 'delete' ? '' : '/' + name),
        { expectedVersion: v.version },
        name === 'delete' ? 'DELETE' : 'POST',
      );
      if (name === 'delete') back();
      else if (name === 'rerun') openRun(result.id);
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
          {v.usage && (
            <small title={v.usage.incomplete ? '部分请求没有上报完整用量' : undefined}>
              {' · '}输入 {v.usage.input.toLocaleString()} · 输出 {v.usage.output.toLocaleString()}
              {' · '}缓存 {v.usage.cachedInput.toLocaleString()}{v.usage.cacheUnknown ? '（部分未知）' : ''}
              {v.usage.context && ' · 最近上下文估算 ' + Math.round(v.usage.context.occupancy * 100) + '%'}
            </small>
          )}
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
        {v.shell && (
          <label className="row">
            Shell · {{ ask: '每次询问', allow: '免审批', deny: '禁止执行' }[v.shell.effective]}
            <select aria-label="本次运行 Shell 权限" value={v.shell.override}
              disabled={!online || busy || v.actions.every((name) => ['delete', 'rerun'].includes(name))}
              onChange={(event) => setShellPolicy(event.target.value as ShellPolicy)}>
              <option value="workspace">沿用工作区设置</option>
              <option value="ask">每次询问</option>
              <option value="allow" disabled={v.shell.effective === 'deny'}>本次运行免审批</option>
            </select>
          </label>
        )}
        {shellRequest && (
          <button className="pending" onClick={() => dismissShell(undefined)}>
            {shellQueue.length} 条 Shell 审批
          </button>
        )}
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
      {!!conflicts.length && (
        <section className="notice conflict-answers" aria-label="待办冲突">
          {conflicts.map((q) => (
            <details key={q.id} open>
              <summary>
                {q.answer ? '其他窗口已提交回答' : '原待办已失效'} · {q.title}
              </summary>
              {q.answer && (
                <>
                  <h4>已生效的回答</h4>
                  <pre>{responses(q, q.answer)}</pre>
                </>
              )}
              <h4>本窗口未提交的内容</h4>
              <pre>{responses(q, edits[q.id])}</pre>
              <button onClick={() => navigator.clipboard.writeText(responses(q, edits[q.id]))}>
                复制我的内容
              </button>
              <button onClick={() => edit(q.id)}>关闭提示</button>
            </details>
          ))}
        </section>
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
                  {i
                    ? '子图 ' +
                      i +
                      (f.graph.nodes[1]?.config.planId
                        ? ' · 计划 v' + String(f.graph.nodes[1].config.version)
                        : '')
                    : '根图'}{' '}
                  · {status(f.status)} · {f.id.slice(0, 8)}
                </option>
              ))}
            </select>
          )}
          {f.status === 'superseded' && (
            <p className="notice">此版本已被替换，仅供查阅。{successor && '当前接管版本 v' + successor}</p>
          )}
          <Canvas
            key={f.id}
            frame={f}
            graph={f.graph}
            types={types}
            selected={selected}
            onSelect={select}
            layout={layerLayout(v.workflow.layout, layerPath(v.graph, f.id) ?? [])}
          >
            {slot && (
              <div className="stack">
                <div className="row">
                  <h3>{f.graph.nodes.find((n) => n.id === slot.node)?.label ?? slot.node}</h3>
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
          {v.status === 'running' &&
            Object.entries(live)
              .slice(-4)
              .map(([key, text]) => (
                <details key={key}>
                  <summary>实时正文片段 · {key.slice(0, 8)}</summary>
                  <pre>{text}</pre>
                </details>
              ))}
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
          <Discussion entries={v.discussion} open={open} />
        </section>
      )}
      {tab === '交付' && (
        <section className="page stack">
          <h2>运行结果</h2>
          <Delivery
            inspect={(evidence) => setReport({ node: '', evidence })}
            v={v}
            online={online}
            refresh={refresh}
            targets={targets}
            handoff={handoff}
          />
          {!!v.cleanup?.length && <p role="alert">尚未完成清理 · {v.cleanup.join('、')}</p>}
          {v.operations
            .filter((o) => o.status === 'unknown')
            .map((o) => (
              <div key={o.id}>
                <h3>
                  {o.kind === 'shell' && o.intent.background && (o.evidence as Values)?.status === 'success'
                    ? '后台已启动，尚未收到退出记录'
                    : '待核对'}
                </h3>
                <pre>{toText(o)}</pre>
                {o.canReconcile && (
                  <form
                    className="stack"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const button = form.querySelector('button')!;
                      button.disabled = true;
                      try {
                        await request('runs/' + id + '/operations/' + o.id + '/reconcile', {
                          expectedVersion: o.version,
                          remark: new FormData(form).get('remark'),
                        });
                        form.reset();
                        refresh();
                      } catch (error) {
                        problem((error as Error).message);
                      } finally {
                        button.disabled = false;
                      }
                    }}
                  >
                    <label>
                      补充说明（选填）
                      <textarea name="remark" maxLength={4096} />
                    </label>
                    <small>仅检查已有结果。说明会保存在记录中，无法核实时仍保留待核对状态。</small>
                    <button disabled={!online}>重新核对</button>
                  </form>
                )}
              </div>
            ))}
        </section>
      )}
      <div className="sr-only" aria-live="polite">
        {todoItems.length} 项待办 · {status(v.status)}
      </div>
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
                {q.title} ·{' '}
                {frames.flatMap((f) => f.slots).find((s) => s.id === q.source)?.node ??
                  q.source.slice(0, 8)}
              </button>
            ))}
            {current && <button onClick={() => pick(undefined)}>收起</button>}
          </div>
          {todoItems.map((q) => (
            <Todo
              onEdit={(a) => edit(q.id, a)}
              key={q.id}
              item={q}
              visible={current === q}
              refresh={refresh}
              online={online}
            />
          ))}
        </section>
      )}
      {report !== undefined && (
        <Report
          id={id}
          node={report.node || undefined}
          invocation={report.invocation}
          evidence={report.evidence}
          close={() => open(undefined)}
        />
      )}
      {shellRequest && shellRequest.id !== dismissedShell && (
        <ShellApproval key={shellRequest.id} item={shellRequest} queued={shellQueue.length}
          online={online} forbidden={v.shell?.effective === 'deny'}
          dismiss={() => dismissShell(shellRequest.id)} refresh={refresh} />
      )}
    </div>
  );
}
