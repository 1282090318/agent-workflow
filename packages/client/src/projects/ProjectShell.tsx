import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { Catalog, Graph, ProjectInfo, Resource, Workflow } from '@weave/core/public';
import { api, type NodeCatalog } from '../api/index';
import { projects } from '../api/projects';
import Editor, { blank, type EditorProject } from '../workflow/Editor';
import Icon from '../primitives/Icon';
import ThemePicker from '../theme/ThemePicker';
import NewWorkflowDialog from './NewWorkflowDialog';
import UnsavedDialog from './UnsavedDialog';
import { describeProjectError, nextWorkflowName, pickWorkflow, projectHash, simpleError } from './logic';

type Props = {
  projectId: string;
  workflowId?: string;
  onNavigate: (hash: string) => void;
  onWelcome: () => void;
};

type Resources = { catalog: Catalog; types: NodeCatalog };
type Guard = { action: () => void };

export default function ProjectShell({ projectId, workflowId, onNavigate, onWelcome }: Props) {
  const [project, setProject] = useState<ProjectInfo>();
  const [projectError, setProjectError] = useState('');
  const [resources, setResources] = useState<Resources>();
  const [resourcesError, setResourcesError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [guard, setGuard] = useState<Guard>();
  const [reloadToken, setReloadToken] = useState(0);
  const [closing, setClosing] = useState(false);
  const [newWorkflowOpen, setNewWorkflowOpen] = useState(false);
  const [newWorkflowDefault, setNewWorkflowDefault] = useState('新工作流');
  const saveRef = useRef<(() => Promise<boolean>) | null>(null);
  const closingRef = useRef(false);
  const guardTrigger = useRef<HTMLElement | null>(null);
  const newWorkflowTrigger = useRef<HTMLElement | null>(null);

  const fetchProject = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const result = await projects.get(projectId, signal);
        if (!signal?.aborted) {
          setProject(result);
          setProjectError('');
        }
      } catch (error) {
        if (!signal?.aborted) setProjectError(describeProjectError(error, 'open'));
      }
    },
    [projectId],
  );

  const fetchResources = useCallback(async (signal?: AbortSignal) => {
    try {
      const [catalog, types] = await Promise.all([api.catalog(), api.nodes()]);
      if (!signal?.aborted) {
        setResources({ catalog, types });
        setResourcesError('');
      }
    } catch (error) {
      if (!signal?.aborted) setResourcesError(simpleError(error, '无法读取节点目录与本机资源，请重试。'));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchProject(controller.signal);
    void fetchResources(controller.signal);
    return () => controller.abort();
  }, [fetchProject, fetchResources]);

  const bindSave = useCallback((save: () => Promise<boolean>) => {
    saveRef.current = save;
  }, []);

  const activeWorkflow = project ? pickWorkflow(project, workflowId) : undefined;
  const activeId = activeWorkflow?.id;

  function requestAction(action: () => void, trigger?: HTMLElement | null) {
    if (!dirty) {
      action();
      return;
    }
    guardTrigger.current =
      trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setGuard({ action });
  }

  function openNewWorkflow(trigger?: HTMLElement | null) {
    if (trigger) newWorkflowTrigger.current = trigger;
    setNewWorkflowDefault(nextWorkflowName(project?.workflows.map((item) => item.value.name) ?? []));
    setNewWorkflowOpen(true);
  }

  function handleNewWorkflow(event: ReactMouseEvent<HTMLButtonElement>) {
    const trigger = event.currentTarget;
    requestAction(() => openNewWorkflow(trigger), trigger);
  }

  function handleTab(event: ReactMouseEvent<HTMLButtonElement>, targetId: string) {
    const trigger = event.currentTarget;
    if (targetId === activeId) return;
    requestAction(() => onNavigate(projectHash(projectId, targetId)), trigger);
  }

  function handleTabKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    if (!tabs.length) return;
    const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next]?.focus();
  }

  async function createWorkflow(name: string) {
    const resource = await projects.createWorkflow(projectId, {
      value: { name, graph: blank() },
    });
    setProject((current) =>
      current ? { ...current, workflows: [...current.workflows, resource] } : current,
    );
    setNewWorkflowOpen(false);
    onNavigate(projectHash(projectId, resource.id));
  }

  async function closeProject() {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    try {
      await projects.close(projectId);
    } catch {
      // Leaving the project is still useful when the local close notification fails.
    }
    onWelcome();
  }

  function handleWelcome(event: ReactMouseEvent<HTMLButtonElement>) {
    const trigger = event.currentTarget;
    requestAction(() => void closeProject(), trigger);
  }

  const editorProject: EditorProject | undefined = activeWorkflow
    ? {
        validate: async (graph: Graph) => {
          await projects.validate(projectId, graph);
        },
        save: (value: Workflow, expectedVersion: number) =>
          projects.saveWorkflow(projectId, activeWorkflow.id, { value, expectedVersion }),
        copy: (value: Workflow) => projects.createWorkflow(projectId, { value }),
        reload: async () => {
          const fresh = await projects.workflow(projectId, activeWorkflow.id);
          setProject((current) =>
            current
              ? {
                  ...current,
                  workflows: current.workflows.map((item) => (item.id === fresh.id ? fresh : item)),
                }
              : current,
          );
          setReloadToken((token) => token + 1);
        },
        saved: (resource: Resource<Workflow>, kind: 'save' | 'copy') => {
          setProject((current) =>
            current
              ? {
                  ...current,
                  workflows:
                    kind === 'copy'
                      ? [...current.workflows, resource]
                      : current.workflows.map((item) => (item.id === resource.id ? resource : item)),
                }
              : current,
          );
          if (kind === 'copy') onNavigate(projectHash(projectId, resource.id));
        },
      }
    : undefined;

  return (
    <div className="project-shell">
      <header className="project-topbar">
        <div className="project-identity">
          <span className="proj-brand-mark">
            <Icon name="diagram-3-fill" size={17} />
          </span>
          <div className="project-titles">
            <h1 title={project?.name}>{project?.name ?? '正在读取工程…'}</h1>
            {project && (
              <code className="project-path" title={project.path}>
                {project.path}
              </code>
            )}
          </div>
        </div>
        <div className="project-actions">
          <ThemePicker />
          <button type="button" className="proj-btn" disabled={closing} onClick={handleWelcome}>
            <Icon name="arrow-left" size={14} />
            {closing ? '正在关闭…' : '返回欢迎页'}
          </button>
        </div>
      </header>
      {project && (
        <div className="project-workflowbar">
          <div className="project-tabs" role="tablist" aria-label="工作流标签" onKeyDown={handleTabKeys}>
            {project.workflows.map((workflow) => {
              const active = workflow.id === activeId;
              return (
                <button
                  key={workflow.id}
                  type="button"
                  role="tab"
                  id={'project-tab-' + workflow.id}
                  aria-selected={active}
                  aria-controls="project-editor-panel"
                  tabIndex={active ? 0 : -1}
                  className={'project-tab' + (active ? ' is-active' : '')}
                  title={
                    `${workflow.value.name} · v${workflow.version}` +
                    (dirty && active ? ' · 有未保存的更改' : '')
                  }
                  onClick={(event) => handleTab(event, workflow.id)}
                >
                  <Icon name="diagram-3" size={13} />
                  <span className="project-tab-name">{workflow.value.name}</span>
                  <small>v{workflow.version}</small>
                  {dirty && active && (
                    <span className="project-tab-dirty" aria-hidden="true">
                      <Icon name="circle-fill" size={6} />
                    </span>
                  )}
                </button>
              );
            })}
            {!project.workflows.length && <span className="project-tabs-empty">尚未创建工作流</span>}
          </div>
          <button type="button" className="proj-btn project-new-workflow" onClick={handleNewWorkflow}>
            <Icon name="plus-lg" size={14} />
            新建工作流
          </button>
        </div>
      )}
      <main
        className="main project-main"
        id="project-editor-panel"
        role="tabpanel"
        aria-labelledby={activeId ? 'project-tab-' + activeId : undefined}
      >
        {!project && !projectError ? (
          <p className="project-state" role="status">
            正在读取工程…
          </p>
        ) : !project ? (
          <div className="project-state">
            <h2>无法打开工程</h2>
            <p className="proj-alert" role="alert">
              {projectError}
            </p>
            <div className="project-state-actions">
              <button
                type="button"
                className="proj-btn"
                onClick={() => {
                  setProjectError('');
                  void fetchProject();
                }}
              >
                重试
              </button>
              <button type="button" className="proj-btn" onClick={onWelcome}>
                返回欢迎页
              </button>
            </div>
          </div>
        ) : !activeWorkflow ? (
          <div className="project-state">
            <h2>这个工程还没有工作流</h2>
            <p>新建一个空白工作流，然后在画布中添加节点并保存版本。</p>
            <div className="project-state-actions">
              <button type="button" className="proj-btn primary" onClick={handleNewWorkflow}>
                <Icon name="plus-lg" size={14} />
                新建工作流
              </button>
            </div>
          </div>
        ) : !resources && !resourcesError ? (
          <p className="project-state" role="status">
            正在读取节点目录与本机资源…
          </p>
        ) : resourcesError ? (
          <div className="project-state">
            <h2>无法进入编辑器</h2>
            <p className="proj-alert" role="alert">
              {resourcesError}
            </p>
            <div className="project-state-actions">
              <button
                type="button"
                className="proj-btn"
                onClick={() => {
                  setResourcesError('');
                  void fetchResources();
                }}
              >
                重试
              </button>
            </div>
          </div>
        ) : resources && editorProject ? (
          <Editor
            key={activeWorkflow.id + ':' + reloadToken}
            initial={activeWorkflow}
            catalog={resources.catalog}
            types={resources.types}
            project={editorProject}
            onDirty={setDirty}
            bindSave={bindSave}
          />
        ) : null}
      </main>
      {guard && (
        <UnsavedDialog
          trigger={guardTrigger}
          workflowName={activeWorkflow?.value.name ?? '当前工作流'}
          onSave={async () => {
            const saved = (await saveRef.current?.()) ?? false;
            if (!saved) {
              setGuard(undefined);
              return false;
            }
            const action = guard.action;
            setGuard(undefined);
            action();
            return true;
          }}
          onDiscard={() => {
            const action = guard.action;
            setGuard(undefined);
            action();
          }}
          onCancel={() => setGuard(undefined)}
        />
      )}
      {newWorkflowOpen && (
        <NewWorkflowDialog
          trigger={newWorkflowTrigger}
          defaultName={newWorkflowDefault}
          onClose={() => setNewWorkflowOpen(false)}
          onCreate={createWorkflow}
        />
      )}
    </div>
  );
}
