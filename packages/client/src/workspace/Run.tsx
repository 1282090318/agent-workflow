import Icon from '../primitives/Icon';
import CopyButton from '../primitives/CopyButton';
import { useEffect, useState } from 'react';
import { useRunSnapshot } from './useRunSnapshot';
import type { Answer, PublicFrame, ShellPolicy, Values, Workflow } from '@weave/core/public';
import { request, status, toText, type NodeCatalog } from '../api/index';
import Canvas, { layerLayout } from '../workflow/Canvas';
import { nodeTitle } from '../workflow/graph';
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
  const { view, online, notice, notify, live, deliveryRevision, refresh, loadingError } = useRunSnapshot(
    id,
    changed,
  );
  const [error, problem] = useState(''),
    [busy, pending] = useState(false);
  const [tab, selectTab] = useState('执行画布'),
    [report, setReport] = useState<{ node: string; invocation?: string; evidence?: string }>(),
    [selected, select] = useState<string>(),
    [level, go] = useState<string>(),
    [todo, pick] = useState<string>();
  const open = (node?: string, invocation?: string) =>
    setReport(node === undefined ? undefined : { node, invocation });
  const [started, init] = useState(false);
  const discussionAvailable =
    view &&
    (view.discussion.length > 0 ||
      view.workflow.graph.nodes.some((n) =>
        types.nodes.some(
          (t) => t.name === n.config.name && (t.outputs.requirement || t.outputs.discussion),
        ),
      ));
  const deliveryAvailable =
    view &&
    (view.delivery ||
      view.specifications.length ||
      view.output ||
      view.cleanup?.length ||
      view.artifacts.length ||
      view.operations.some((o) => o.status === 'unknown'));
  const tabs = [
    ...(discussionAvailable ? ['讨论'] : []),
    '执行画布',
    '调用轨迹',
    ...(deliveryAvailable ? ['交付'] : []),
  ];
  const activeTab = tabs.includes(tab) ? tab : '执行画布';
  useEffect(() => {
    if (started || !view) return;
    let saved = history.state?.weave;
    if (saved?.id !== id) {
      try {
        saved = JSON.parse(sessionStorage.getItem('weave.run.' + id) ?? 'null');
      } catch {
        /* A new history entry can always fall back to the current snapshot. */
      }
    }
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
        if (tabs.includes(saved.tab)) selectTab(saved.tab);
        else notify('原页面已经不可用，已返回执行画布。');
      }
    } else if (view.status === 'completed' && (view.delivery || view.specifications.length))
      selectTab('交付');
    else if (discussionAvailable) selectTab('讨论');
    init(true);
  }, [view, started]);
  useEffect(() => {
    if (!started || !view || location.hash !== '#run/' + id) return;
    const frame = all(view.graph).find((f) => f.id === level) ?? view.graph;
    const node = frame.slots.find((s) => s.node === selected)?.id;
    const position = { id, frame: frame.id, node, tab: activeTab };
    history.replaceState({ ...history.state, weave: { ...position, report } }, '');
    try {
      sessionStorage.setItem('weave.run.' + id, JSON.stringify(position));
    } catch {
      /* Same-entry navigation still works without browser storage. */
    }
  }, [started, view, level, selected, tab, report, id]);
  if (!view) return <p className="notice">{loadingError || '正在读取运行…'}</p>;
  const v = view;
  const frames = all(v.graph),
    f = frames.find((f) => f.id === level) ?? v.graph;
  const successor = frames
    .flatMap((parent) => parent.slots)
    .find((s) => s.past?.some((p) => p.id === f.id))?.version;
  const slot = f.slots.find((s) => s.node === selected);
  function enter(frame?: string) {
    if (!frame) return;
    go(frame);
    select(undefined);
  }
  function locate(invocation: string) {
    for (const frame of frames) {
      const node = frame.slots.find((s) => s.id === invocation);
      if (node) {
        go(frame.id);
        select(node.node);
        selectTab('执行画布');
        return;
      }
    }
    notify('原调用已经结束，已打开当次报告。');
    open(invocation);
  }
  function label(frame: PublicFrame, id: string) {
    const node = frame.graph.nodes.find((n) => n.id === id);
    return node ? nodeTitle(node, types) : id;
  }
  const active = frames.flatMap((frame) =>
    frame.slots.filter((s) => ['running', 'waiting'].includes(s.status)).map((s) => label(frame, s.node)),
  );
  const phase = active.length ? active.join('、') : v.workflow.name;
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
          <Icon name="circle-fill" size={8} />
          {online ? status(v.status) : '正在重新连接'}
        </span>
        <span className="run-phase" title={phase}>
          {phase}
        </span>
        {v.actions
          .filter((name) => !['cancel', 'delete'].includes(name))
          .map((name) => (
            <button key={name} disabled={!online || busy} onClick={() => action(name)}>
              {actions[name]}
            </button>
          ))}
        {v.shell && (
          <label className="row run-policy">
            Shell · {{ ask: '每次询问', allow: '免审批', deny: '禁止执行' }[v.shell.effective]}
            {v.actions.some((name) => !['delete', 'rerun'].includes(name)) && (
              <select
                aria-label="本次运行 Shell 权限"
                value={v.shell.override}
                disabled={!online || busy}
                onChange={(event) => setShellPolicy(event.target.value as ShellPolicy)}
              >
                <option value="workspace">沿用工作区设置</option>
                <option value="ask">每次询问</option>
                <option value="allow" disabled={v.shell.effective === 'deny'}>
                  本次运行免审批
                </option>
              </select>
            )}
          </label>
        )}
        {shellRequest && (
          <button className="pending" onClick={() => dismissShell(undefined)}>
            {shellQueue.length} 条 Shell 审批
          </button>
        )}
        {!!todoItems.length && (
          <button className="pending" onClick={() => pick(current ? undefined : todoItems[0].id)}>
            {todoItems.length} 待处理
          </button>
        )}
        <details
          className="run-options"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.currentTarget.open = false;
              e.currentTarget.querySelector('summary')?.focus();
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
          }}
        >
          <summary aria-label="更多运行操作">
            <Icon name="three-dots" size={18} />
          </summary>
          <div
            className="stack"
            onClick={(e) => {
              e.currentTarget.closest('details')!.open = false;
            }}
          >
            <button onClick={() => copy(v.workflow)}>另存为模板</button>
            {v.actions
              .filter((name) => ['cancel', 'delete'].includes(name))
              .map((name) => (
                <button
                  className="danger"
                  key={name}
                  disabled={!online || busy}
                  onClick={() => action(name)}
                >
                  {actions[name]}
                </button>
              ))}
          </div>
        </details>
      </div>
      <div
        className="tab-list"
        role="tablist"
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          const pos =
            (tabs.indexOf(activeTab) + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
          selectTab(tabs[pos]);
          (e.currentTarget.children[pos] as HTMLElement).focus();
        }}
      >
        {tabs.map((name) => (
          <button
            role="tab"
            tabIndex={activeTab === name ? 0 : -1}
            aria-selected={activeTab === name}
            className={'tab ' + (name === activeTab ? 'is-active' : '')}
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
          {(error || (!v.reason && notice)) && (
            <button
              className="quiet"
              aria-label="关闭通知"
              onClick={() => (error ? problem('') : notify(''))}
            >
              <Icon name="x-lg" size={12} />
            </button>
          )}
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
              <CopyButton label="复制我的内容" value={() => responses(q, edits[q.id])} />
              <button onClick={() => edit(q.id)}>关闭提示</button>
            </details>
          ))}
        </section>
      )}
      {v.interactions.some((x) => x.status === 'Answered') && <small className="notice">已答待消费</small>}
      {activeTab === '执行画布' && (
        <>
          {frames.length > 1 && (
            <select aria-label="展开版本" value={f.id} onChange={(e) => enter(e.target.value)}>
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
            onEnter={(node) => enter(f.slots.find((s) => s.node === node)?.child?.id)}
            layout={layerLayout(v.workflow.layout, layerPath(v.graph, f.id) ?? [])}
          >
            {slot && (
              <div className="stack">
                <div className="row">
                  <h3>{label(f, slot.node)}</h3>
                  <button onClick={() => select(undefined)}>关闭</button>
                </div>
                <small>
                  节点 <code>{slot.node}</code>
                </small>
                <b>
                  {status(slot.status)} · 第 {slot.round} 轮
                </b>
                {slot.reason && <p>{slot.reason}</p>}
                {slot.child && <button onClick={() => enter(slot.child?.id)}>展开子图</button>}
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
      {activeTab === '调用轨迹' && (
        <section className="page stack">
          <h2>节点调用</h2>
          {v.status === 'running' &&
            Object.entries(live)
              .slice(-4)
              .map(([key, { text }]) => (
                <details key={key}>
                  <summary>实时正文片段 · {key.slice(0, 8)}</summary>
                  <pre>{text}</pre>
                </details>
              ))}
          <button onClick={() => open('')}>查看完整报告</button>
          {frames.flatMap((f) =>
            [...f.history, ...f.slots].map((s) => (
              <button key={s.id} className="resource-row" onClick={() => open(s.id)}>
                {label(f, s.node)} · 第 {s.round} 轮 · {status(s.status)}
                <small>{s.id}</small>
              </button>
            )),
          )}
        </section>
      )}
      {activeTab === '讨论' && (
        <Discussion
          id={id}
          entries={v.discussion}
          open={open}
          locate={locate}
          phase={phase}
          live={live}
          running={v.status === 'running' && online}
        />
      )}
      {activeTab === '交付' && (
        <section className="page stack">
          {!v.delivery && <h2>运行结果</h2>}
          <Delivery
            revision={deliveryRevision}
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
      {v.usage && (
        <footer className="run-usage" aria-label="运行用量">
          <span>
            输入 {v.usage.input.toLocaleString()} · 输出 {v.usage.output.toLocaleString()} Token
            {v.usage.incomplete && '（部分未知）'}
          </span>
          <span>
            缓存命中 {v.usage.cachedInput.toLocaleString()}
            {v.usage.cacheUnknown && '（部分未知）'}
          </span>
          {v.usage.context && (
            <span>
              最近上下文估算 {v.usage.context.value.toLocaleString()} /{' '}
              {v.usage.context.window.toLocaleString()}（{(v.usage.context.occupancy * 100).toFixed(1)}%）
            </span>
          )}
        </footer>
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
        <ShellApproval
          key={shellRequest.id}
          item={shellRequest}
          queued={shellQueue.length}
          online={online}
          forbidden={v.shell?.effective === 'deny'}
          dismiss={() => dismissShell(shellRequest.id)}
          refresh={refresh}
        />
      )}
    </div>
  );
}
