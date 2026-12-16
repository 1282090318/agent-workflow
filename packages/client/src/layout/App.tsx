import { useEffect, useRef, useState } from 'react';
import { SpecField, HandoffField, targets } from '../delivery/Specifications';
import type { Catalog, Workflow, Handoff, Summary, Resource, Values } from '@weave/core/public';
import { api, request, status, type NodeCatalog } from '../api/index';
import ThemePicker from '../theme/ThemePicker';
import Resources from '../settings/Resources';
import Editor, { blank } from '../workflow/Editor';
import WorkspaceDialog from '../workspace/WorkspaceDialog';
import PanelResize from './PanelResize';
import Run from '../workspace/Run';
import Icon from '../primitives/Icon';
import 'bootstrap-icons/font/bootstrap-icons.css';
import '@xyflow/react/dist/style.css';
import '../theme/tokens.css';
import './workbench.css';
import '../primitives/markdown-text.css';
import '../theme/base.css';
import '../workflow/canvas.css';
import '../primitives/code.css';
import '../approval/queue.css';
import '../conversation/conversation.css';
import '../layout/responsive.css';
import '../theme/views.css';

const current = () => location.hash.slice(1) || 'home';
export function App() {
  const [catalog, update] = useState<Catalog>(),
    [types, define] = useState<NodeCatalog>(),
    [runs, list] = useState<Summary[]>([]);
  const [route, setRoute] = useState(current()),
    [error, problem] = useState(''),
    [busy, pending] = useState(false);
  const [draft, edit] = useState<Resource<Workflow>>();
  const [search, filter] = useState(''),
    [drawer, toggle] = useState(false),
    [dialog, browse] = useState(false);
  const [workspace, bind] = useState(localStorage.getItem('workspace') ?? ''),
    [flow, choose] = useState(''),
    [inputs, fill] = useState<Record<string, string>>({});
  const [handoff, setHandoff] = useState<Handoff>();
  function selectFlow(value: string) {
    choose(value);
    setHandoff(undefined);
  }
  const side = useRef<HTMLElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const id = route.startsWith('run/') ? route.slice(4) : '';
  const refresh = () =>
    api
      .runs()
      .then(list)
      .catch((e) => problem(e.message));
  const load = () => {
    problem('');
    Promise.all([api.catalog(), api.nodes()])
      .then(([c, t]) => {
        update(c);
        define(t);
      })
      .catch((e) => problem(e.message));
    void refresh();
  };
  useEffect(() => {
    load();
    const handle = () => setRoute(current());
    window.addEventListener('hashchange', handle);
    return () => window.removeEventListener('hashchange', handle);
  }, []);
  useEffect(() => {
    if (!drawer) return;
    const el = side.current!;
    el.querySelector('button')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false);
      if (e.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>('button,input,summary')).filter(
        (x) => x.offsetParent,
      );
      const i = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    };
    el.addEventListener('keydown', key);
    return () => {
      el.removeEventListener('keydown', key);
      menu.current?.focus();
    };
  }, [drawer]);
  function navigate(to: string) {
    if (draft && !confirm('放弃未保存的工作流更改？')) return;
    edit(undefined);
    problem('');
    location.hash = to;
    setRoute(to);
    toggle(false);
  }
  const ws = catalog?.workspaces.find((r) => r.id === workspace);
  const wf = catalog?.workflows.find((r) => r.id === flow) ?? catalog?.workflows[0];
  const fields =
    (wf?.value.graph.nodes.find((n) => n.type === 'start')?.config.outputs as Record<string, string>) ?? {};
  const first = Object.keys(fields).find((k) => fields[k] === 'String');
  const title = id
    ? (runs.find((r) => r.id === id)?.title ?? '查看任务')
    : draft
      ? '编辑工作流'
      : route === 'settings'
        ? '资源设置'
        : route === 'library'
          ? '工作流库'
          : '新建任务';
  const visible = runs.filter((r) => r.title.toLowerCase().includes(search.trim().toLowerCase()));
  const finished = (r: Summary) => ['completed', 'failed', 'cancelled', 'blocked'].includes(r.status);
  function task(r: Summary) {
    return (
      <button
        key={r.id}
        className={'task-row ' + (id === r.id ? 'is-active' : '')}
        onClick={() => navigate('run/' + r.id)}
      >
        <span
          className={
            'task-dot ' +
            (r.status === 'waiting'
              ? 'wait'
              : r.status === 'completed'
                ? 'done'
                : r.status === 'failed'
                  ? 'failed'
                  : 'run')
          }
        >
          <Icon name="circle-fill" size={7} />
        </span>
        <span className="task-title">{r.title}</span>
        <span className="task-time">{r.pending ? r.pending + ' 待处理' : status(r.status)}</span>
      </button>
    );
  }
  async function start() {
    if (!ws || !wf || busy) return;
    pending(true);
    problem('');
    try {
      const values: Values = {};
      for (const [name, type] of Object.entries(fields)) {
        const value = inputs[name] ?? '';
        if (!value.trim() && type.endsWith('?')) continue;
        if (!value.trim()) throw Error('请填写 ' + name);
        values[name] = type.startsWith('String') ? value : JSON.parse(value);
      }
      const result = await request<Summary>('runs', {
        workspaceId: ws.id,
        workflowId: wf.id,
        version: wf.version,
        inputs: values,
        handoff,
      });
      fill({});
      navigate('run/' + result.id);
      void refresh();
    } catch (e) {
      problem((e as Error).message);
    } finally {
      pending(false);
    }
  }
  function copy(value: Workflow) {
    edit({ id: '', version: 0, value: { ...structuredClone(value), builtIn: false } });
  }
  async function importFile(file: File) {
    try {
      const raw = JSON.parse(await file.text());
      const value = raw.graph ? raw : { name: file.name, graph: raw };
      await request('workflows/validate', { graph: value.graph });
      if (
        typeof value.name !== 'string' ||
        !value.name.trim() ||
        (value.layout != null &&
          (typeof value.layout !== 'object' ||
            Array.isArray(value.layout) ||
            Object.values(value.layout as NonNullable<Workflow['layout']>).some(
              (p) => !Number.isFinite(p?.x) || !Number.isFinite(p?.y),
            )))
      )
        throw Error('工作流名称或布局无效。');
      copy({ name: value.name, graph: value.graph, layout: value.layout });
    } catch (e) {
      problem((e as Error).message);
    }
  }
  return (
    <div className="app" data-screen={route}>
      {drawer && (
        <button
          className="drawer-shade"
          tabIndex={-1}
          aria-label="关闭任务列表"
          onClick={() => toggle(false)}
        />
      )}
      <aside ref={side} className="sidebar" id="sidebar" data-open={drawer}>
        <div className="brand">
          <span className="brand-mark">
            <Icon name="diagram-3-fill" size={17} />
          </span>
          <div className="brand-title">
            织序 <small>WEAVE</small>
          </div>
        </div>
        <button className="new-task" onClick={() => navigate('home')}>
          <Icon name="plus-lg" size={14} />
          新建任务
        </button>
        <input
          className="task-search"
          type="search"
          placeholder="搜索任务"
          aria-label="搜索任务"
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
        <div className="side-head">
          <span>工作区</span>
          <small className="count">{visible.length}</small>
        </div>
        <div className="task-list">
          {!visible.length && (
            <small>
              {search ? (
                <button className="quiet" onClick={() => filter('')}>
                  无匹配任务 · 清空搜索
                </button>
              ) : (
                '还没有任务'
              )}
            </small>
          )}
          {[...new Set(visible.map((r) => r.workspaceId))].map((key) => {
            const items = visible.filter((r) => r.workspaceId === key);
            return (
              <details key={key} open>
                <summary className="workspace-row">
                  <Icon name="chevron-down" size={11} />
                  <Icon name="folder-fill" size={16} />
                  {catalog?.workspaces.find((w) => w.id === key)?.value.name ?? '已移除的工作区'}
                </summary>
                {items.filter((r) => !finished(r)).map(task)}
                {items.some(finished) && (
                  <details open={items.some((r) => r.id === id)}>
                    <summary className="done-row">
                      <Icon name="chevron-down" size={11} />
                      已结束 · {items.filter(finished).length}
                    </summary>
                    {items.filter(finished).map(task)}
                  </details>
                )}
              </details>
            );
          })}
        </div>
        <div className="side-foot">
          <button className="quiet" onClick={() => navigate('library')}>
            <Icon name="diagram-3-fill" size={14} />
            工作流库
          </button>
          <button className="quiet" onClick={() => navigate('settings')}>
            <Icon name="sliders" size={14} />
            资源设置
          </button>
        </div>
        <PanelResize
          panel={side}
          controls="sidebar"
          label="调整侧栏宽度"
          side="right"
          className="tasks-rail-resize"
          widthProperty="--tasks-rail-width"
          minWidth={140}
          maxWidth={440}
        />
      </aside>
      <main className="main" inert={drawer}>
        <header className="topbar">
          <div className="title-row">
            <button
              ref={menu}
              className="icon-btn sidebar-trigger"
              aria-label="打开任务列表"
              onClick={() => toggle(true)}
            >
              <Icon name="list" />
            </button>
            <h1>{title}</h1>
            <ThemePicker />
          </div>
        </header>
        {error && (
          <div className="notice" role="alert">
            {error} <button onClick={load}>重新读取</button>
          </div>
        )}
        {catalog &&
          types &&
          (draft ? (
            <Editor
              initial={draft}
              types={types}
              catalog={catalog}
              done={() => {
                edit(undefined);
                location.hash = 'library';
                load();
              }}
            />
          ) : id ? (
            <Run
              key={id}
              id={id}
              changed={refresh}
              types={types}
              back={() => {
                navigate('home');
                load();
              }}
              copy={copy}
              openRun={(runId) => navigate('run/' + runId)}
              targets={targets(catalog)}
              handoff={(target, source, value) => {
                bind(source);
                localStorage.setItem('workspace', source);
                selectFlow(target.workflowId);
                fill({ [target.input]: JSON.stringify(value) });
                navigate('home');
              }}
            />
          ) : route === 'settings' ? (
            <Resources catalog={catalog} types={types} reload={load} />
          ) : route === 'library' ? (
            <section className="page stack">
              <div className="row">
                <button className="primary" onClick={() => copy({ name: '新工作流', graph: blank() })}>
                  空白工作流
                </button>
                <label className="button">
                  导入 JSON
                  <input
                    hidden
                    type="file"
                    accept=".json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void importFile(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {catalog.workflows.map((w) => (
                <div key={w.id} className="resource-row">
                  <div>
                    <strong>{w.value.name}</strong>
                    <small>
                      {w.value.builtIn ? '内置' : '个人'} · v{w.version} · {w.value.graph.nodes.length}{' '}
                      个节点
                    </small>
                  </div>
                  <div className="row">
                    <button
                      onClick={() => {
                        selectFlow(w.id);
                        navigate('home');
                      }}
                    >
                      使用
                    </button>
                    <button onClick={() => edit(w)}>{w.value.builtIn ? '复制编辑' : '编辑'}</button>
                    {!w.value.builtIn && (
                      <button
                        className="danger"
                        onClick={() => {
                          if (confirm('删除此工作流？'))
                            request('workflows/' + w.id, { expectedVersion: w.version }, 'DELETE')
                              .then(load)
                              .catch((e) => problem(e.message));
                        }}
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </section>
          ) : (
            <section className="view-home">
              <div className="home-inner">
                <h2 className="home-title">今天想完成什么？</h2>
                <p className="home-lede">描述你的目标，选择本机工作区和工作流。</p>
                <form
                  className="composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void start();
                  }}
                >
                  {first && (
                    <textarea
                      ref={area}
                      aria-label={first}
                      placeholder="例如，保存笔记时去掉标题首尾空格…"
                      value={inputs[first] ?? ''}
                      onInput={(e) => {
                        const el = e.currentTarget;
                        el.style.height = 'auto';
                        el.style.height = Math.min(260, el.scrollHeight) + 'px';
                      }}
                      onChange={(e) => fill({ ...inputs, [first]: e.target.value })}
                      onKeyDown={(e) => {
                        if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                          e.preventDefault();
                          void start();
                        }
                      }}
                    />
                  )}
                  {Object.entries(fields)
                    .filter(([k]) => k !== first)
                    .map(([k, type]) =>
                      type === 'DesignSpec' ? (
                        <SpecField
                          key={workspace + k}
                          workspaceId={workspace}
                          value={inputs[k] ?? ''}
                          change={(v) => fill({ ...inputs, [k]: v })}
                        />
                      ) : (
                        <label key={k} className="additional">
                          {k} · {type}
                          <textarea
                            value={inputs[k] ?? ''}
                            onChange={(e) => fill({ ...inputs, [k]: e.target.value })}
                            placeholder={type.startsWith('String') ? '输入文本' : '输入 JSON'}
                          />
                        </label>
                      ),
                    )}
                  {!wf && (
                    <button type="button" className="quiet empty" onClick={() => navigate('library')}>
                      从空白图创建工作流
                    </button>
                  )}
                  <div className="composer-foot">
                    <button
                      type="button"
                      className="chip"
                      aria-label="选择工作区文件夹"
                      title={ws ? '绑定其他目录 · ' + ws.value.path : '选择工作区文件夹'}
                      ref={trigger}
                      onClick={() => browse(true)}
                    >
                      <Icon name="folder-fill" size={16} />
                      <span>{ws ? '绑定目录' : '选择工作区'}</span>
                    </button>
                    {catalog.workspaces.length > 0 && (
                      <select
                        className="chip"
                        aria-label="切换工作区"
                        title={ws?.value.path}
                        value={ws?.id ?? ''}
                        onChange={(e) => {
                          bind(e.target.value);
                          fill(
                            Object.fromEntries(
                              Object.entries(inputs).filter(([k]) => fields[k] !== 'DesignSpec'),
                            ),
                          );
                          localStorage.setItem('workspace', e.target.value);
                        }}
                      >
                        <option value="">已有工作区</option>
                        {catalog.workspaces.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.value.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <select
                      className="chip"
                      aria-label="选择工作流"
                      value={wf?.id ?? ''}
                      onChange={(e) => selectFlow(e.target.value)}
                    >
                      {catalog.workflows.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.value.name}
                        </option>
                      ))}
                    </select>
                    <div className="composer-right">
                      <button
                        className="send"
                        aria-label="启动工作流"
                        disabled={
                          !wf ||
                          !ws ||
                          busy ||
                          Object.entries(fields).some(([k, t]) => !t.endsWith('?') && !inputs[k]?.trim())
                        }
                      >
                        <Icon name="arrow-up" size={18} />
                      </button>
                    </div>
                  </div>
                </form>
                {wf && <HandoffField source={wf} catalog={catalog} value={handoff} change={setHandoff} />}
                <div className="home-hints">
                  <button onClick={() => navigate('library')}>
                    <Icon name="diagram-3-fill" size={13} />
                    选择或创建工作流
                  </button>
                  <span>Ctrl / ⌘ + Enter 发送</span>
                </div>
                {first && (
                  <div className="goal-examples">
                    {['保存笔记时去掉标题首尾空格', '梳理项目中的待办事项', '检查表单的输入校验'].map(
                      (text) => (
                        <button
                          key={text}
                          onClick={() => {
                            fill({ ...inputs, [first]: text });
                            area.current?.focus();
                          }}
                        >
                          {text}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </div>
            </section>
          ))}
      </main>
      {dialog && (
        <WorkspaceDialog
          trigger={trigger}
          onCancel={() => browse(false)}
          onBind={(w) => {
            localStorage.setItem('workspace', w.id);
            bind(w.id);
            fill(Object.fromEntries(Object.entries(inputs).filter(([k]) => fields[k] !== 'DesignSpec')));
            browse(false);
            load();
          }}
        />
      )}
    </div>
  );
}
