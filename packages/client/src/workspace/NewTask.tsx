import { useRef, useState } from 'react';
import type { Catalog, Summary, Handoff, Values } from '@weave/core/public';
import Icon from '../primitives/Icon';
import { request } from '../api/index';
import GitGuide, { useRepository } from './GitGuide';
import { launchPlan, modes, type Mode } from './launch';
import { SpecField, HandoffField } from '../delivery/Specifications';
import WorkspaceDialog from './WorkspaceDialog';

export function useTaskDraft() {
  const [workspace, bind] = useState(localStorage.getItem('workspace') ?? ''),
    [flow, choose] = useState(''),
    [inputs, fill] = useState<Record<string, string>>({});
  const [custom, setHandoff] = useState<Handoff>();
  const [preferred, prefer] = useState<Mode>('project');
  function selectFlow(value: string) {
    prefer('custom');
    choose(value);
    setHandoff(undefined);
  }

  return { workspace, bind, flow, choose, inputs, fill, custom, setHandoff, preferred, prefer, selectFlow };
}
export default function NewTask({
  catalog,
  draft,
  navigate,
  problem,
  load,
  refresh,
}: {
  catalog: Catalog;
  draft: ReturnType<typeof useTaskDraft>;
  navigate: (route: string) => void;
  problem: (message: string) => void;
  load: () => void;
  refresh: () => void;
}) {
  const { workspace, bind, flow, inputs, fill, custom, setHandoff, preferred, prefer, selectFlow } = draft;
  const [busy, pending] = useState(false),
    [dialog, browse] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  function switchWorkspace(id: string) {
    localStorage.setItem('workspace', id);
    bind(id);
    fill(Object.fromEntries(Object.entries(inputs).filter(([k]) => !fields[k]?.startsWith('DesignSpec'))));
  }
  const ws = catalog.workspaces.find((r) => r.id === workspace);
  const { mode, project, analysis, wf, handoff, requiresGit } = launchPlan(
    catalog,
    preferred,
    flow,
    custom,
  );
  const repo = useRepository(requiresGit ? ws : undefined);
  const defaultModel = catalog.models.find((m) => m.id === 'default');
  const shell = ws?.value.grants.shell ?? 'ask';
  const fields =
    (wf?.value.graph.nodes.find((n) => n.type === 'start')?.config.outputs as Record<string, string>) ?? {};
  const first = Object.keys(fields).find((k) => fields[k] === 'String');
  const blocked = !wf
    ? '请选择工作流'
    : !ws
      ? '请选择工作区'
      : busy
        ? '正在启动…'
        : requiresGit && (repo.data?.status !== 'ready' || repo.data.version !== ws.version)
          ? '请先准备 Git 基线'
          : Object.entries(fields).some(([k, t]) => !t.endsWith('?') && !inputs[k]?.trim())
            ? '请填写必填输入'
            : '';
  async function start() {
    if (!ws || !wf || blocked) return;
    pending(true);
    problem('');
    try {
      const values: Values = {};
      for (const [name, type] of Object.entries(fields)) {
        const value = inputs[name] ?? '';
        if (!value.trim() && type.endsWith('?')) continue;
        if (!value.trim()) throw Error('请填写 ' + name);
        try {
          values[name] = type.startsWith('String') ? value : JSON.parse(value);
        } catch {
          throw Error('请检查输入 ' + name + ' 的 JSON 格式。');
        }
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
  return (
    <>
      <section className="view-home" aria-busy={busy}>
        <div className="home-inner">
          <h2 className="home-title">今天想完成什么？</h2>
          <div className="launch-modes" role="group" aria-label="任务类型">
            {modes.map(([key, label, icon]) => (
              <button
                className="mode"
                key={key}
                aria-pressed={mode === key}
                disabled={busy || (key === 'project' && !project) || (key === 'analysis' && !analysis)}
                onClick={() => {
                  prefer(key);
                  problem('');
                }}
              >
                <Icon name={icon} size={15} />
                {label}
              </button>
            ))}
          </div>
          <p className="home-lede">{modes.find((m) => m[0] === mode)?.[3]}</p>
          <form
            className="composer"
            inert={busy}
            onKeyDown={(e) => {
              if (
                e.target instanceof HTMLTextAreaElement &&
                !e.target.closest('.spec-picker') &&
                !e.nativeEvent.isComposing &&
                e.key === 'Enter' &&
                (e.metaKey || e.ctrlKey)
              ) {
                e.preventDefault();
                void start();
              }
            }}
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
              />
            )}
            {Object.entries(fields)
              .filter(([k]) => k !== first)
              .map(([k, type]) =>
                type.replace(/\?$/, '') === 'DesignSpec' ? (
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
                    switchWorkspace(e.target.value);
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
              {mode === 'custom' && (
                <select
                  className="chip"
                  aria-label="选择工作流"
                  value={wf?.id ?? ''}
                  onChange={(e) => selectFlow(e.target.value)}
                >
                  {!wf && <option value="">请选择工作流</option>}
                  {catalog.workflows.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.value.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="composer-right">
                <button
                  className="send"
                  aria-label="启动工作流"
                  disabled={!!blocked}
                  title={blocked || '启动工作流'}
                >
                  <Icon name="arrow-up" size={18} />
                </button>
              </div>
            </div>
          </form>
          {mode === 'custom' && wf && (
            <HandoffField source={wf} catalog={catalog} value={handoff} change={setHandoff} />
          )}
          <div className="launch-info">
            <span title="角色可单独指定模型">
              <Icon name="cpu" size={14} />
              默认模型 · {defaultModel?.value.id ?? '未配置'}
            </span>
            {ws && (
              <span title={ws.value.path}>
                <Icon name="terminal" size={14} />
                Shell · {{ allow: '自动执行', ask: '每次询问', deny: '禁止执行' }[shell]}
              </span>
            )}
            {first && <span className="shortcut">Ctrl / ⌘ + Enter 发送</span>}
          </div>
          {ws && repo.data && repo.data.version !== ws.version && (
            <p role="alert">
              工作区设置已变化，请重新核对。 <button onClick={load}>重新读取工作区</button>
            </p>
          )}
          {ws && shell === 'allow' && (
            <p className="notice">Shell 命令将在本机自动执行，可访问工作区外的文件。</p>
          )}
          {ws && requiresGit && (!repo.data || repo.data.version === ws.version) && (
            <GitGuide repo={repo} writable={ws.value.write !== false} />
          )}
          <div className="home-hints">
            <button className="quiet" onClick={() => navigate('library')}>
              <Icon name="diagram-3-fill" size={13} />
              选择或创建工作流
            </button>
            {project && mode !== 'custom' && (
              <button className="quiet" onClick={() => selectFlow(project.workflowId)}>
                <Icon name="file-earmark-plus" size={14} />
                导入 Markdown 规格
              </button>
            )}
          </div>
          {first && (
            <div className="goal-examples">
              {['保存笔记时去掉标题首尾空格', '梳理项目中的待办事项', '检查表单的输入校验'].map((text) => (
                <button
                  className="example"
                  key={text}
                  onClick={() => {
                    fill({ ...inputs, [first]: text });
                    area.current?.focus();
                  }}
                >
                  {text}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
      {dialog && (
        <WorkspaceDialog
          trigger={trigger}
          onCancel={() => browse(false)}
          onBind={(w) => {
            switchWorkspace(w.id);
            browse(false);
            load();
          }}
        />
      )}
    </>
  );
}
