import { useEffect, useRef, useState } from 'react';
import NewTask, { useTaskDraft } from '../workspace/NewTask';
import { targets } from '../delivery/Specifications';
import type { Catalog, Workflow, Summary, Resource } from '@weave/core/public';
import { api, request, status, type NodeCatalog } from '../api/index';
import ThemePicker from '../theme/ThemePicker';
import Resources from '../settings/Resources';
import Editor, { blank } from '../workflow/Editor';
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
import './home.css';

const current = () => {
  const hash = location.hash.slice(1);
  return (hash.startsWith('legacy') ? hash.slice(6).replace(/^\/+/, '') : hash) || 'home';
};
export function App() {
  const [catalog, update] = useState<Catalog>(),
    [types, define] = useState<NodeCatalog>(),
    [runs, list] = useState<Summary[]>([]);
  const [route, setRoute] = useState(current()),
    [error, problem] = useState('');
  const [draft, edit] = useState<Resource<Workflow>>();
  const [search, filter] = useState(''),
    [drawer, toggle] = useState(false);
  const [collapsed, collapse] = useState(() => localStorage.getItem('weave.collapsed') === 'true');
  function fold() {
    localStorage.setItem('weave.collapsed', String(!collapsed));
    collapse(!collapsed);
  }
  const side = useRef<HTMLElement>(null),
    menu = useRef<HTMLButtonElement>(null);
  const taskDraft = useTaskDraft();
  const { bind, fill, selectFlow, prefer, choose, setHandoff } = taskDraft;
  const filePicker = useRef<HTMLInputElement>(null);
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
    const narrow = matchMedia('(max-width: 1100px)');
    const closeDrawer = () => {
      if (!narrow.matches) toggle(false);
    };
    narrow.addEventListener('change', closeDrawer);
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
      narrow.removeEventListener('change', closeDrawer);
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
  const title = draft
    ? '编辑工作流'
    : id
      ? (runs.find((r) => r.id === id)?.title ?? '查看任务')
      : route === 'agents'
        ? 'Agent 管理'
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
    <div className="app" data-screen={route} data-collapsed={collapsed}>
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
          {drawer && (
            <button
              className="icon-btn close-navigation"
              aria-label="收起导航"
              onClick={() => toggle(false)}
            >
              <Icon name="x-lg" size={16} />
            </button>
          )}
        </div>
        <button
          className="new-task"
          onClick={() => {
            if (!draft && route !== 'home') {
              prefer('project');
              setHandoff(undefined);
              choose('');
            }
            navigate('home');
          }}
        >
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
                  <span>
                    {catalog?.workspaces.find((w) => w.id === key)?.value.name ?? '已移除的工作区'}
                  </span>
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
          <button
            className="quiet"
            aria-current={route === 'agents' ? 'page' : undefined}
            onClick={() => navigate('agents')}
          >
            <Icon name="person" size={16} />
            Agent 管理
          </button>
          <button
            className="quiet"
            aria-current={route === 'library' ? 'page' : undefined}
            onClick={() => navigate('library')}
          >
            <Icon name="diagram-3-fill" size={14} />
            工作流库
          </button>
          <button
            className="quiet"
            aria-current={route === 'settings' ? 'page' : undefined}
            onClick={() => navigate('settings')}
          >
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
              className="icon-btn fold-toggle"
              aria-controls="sidebar"
              aria-expanded={!collapsed}
              aria-label={collapsed ? '展开侧栏' : '折叠侧栏'}
              title={collapsed ? '展开侧栏' : '折叠侧栏'}
              onClick={fold}
            >
              <Icon name="layout-sidebar" size={17} />
            </button>
            <button
              ref={menu}
              className="icon-btn sidebar-trigger"
              aria-expanded={drawer}
              aria-controls="sidebar"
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
        {!catalog && !error && (
          <p className="empty" role="status">
            正在读取工作台…
          </p>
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
          ) : route === 'settings' || route === 'agents' ? (
            <Resources
              key={route}
              agents={route === 'agents'}
              catalog={catalog}
              types={types}
              reload={load}
            />
          ) : route === 'library' ? (
            <section className="page stack">
              <div className="row">
                <button className="primary" onClick={() => copy({ name: '新工作流', graph: blank() })}>
                  空白工作流
                </button>
                <button onClick={() => filePicker.current?.click()}>导入 JSON</button>
                <input
                  ref={filePicker}
                  aria-label="导入 JSON 文件"
                  hidden
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void importFile(file);
                    e.target.value = '';
                  }}
                />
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
            <NewTask
              catalog={catalog}
              draft={taskDraft}
              navigate={navigate}
              problem={problem}
              load={load}
              refresh={refresh}
            />
          ))}
      </main>
    </div>
  );
}
