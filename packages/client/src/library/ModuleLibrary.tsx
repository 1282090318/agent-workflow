import { useCallback, useEffect, useState } from 'react';
import type { ProjectInfo } from '@weave/core/public';
import { libraryApi, type LibraryModule } from '../api/library';
import Icon from '../primitives/Icon';
import { describeProjectError, missingDependencyText } from '../projects/logic';
import { groupByScope, moduleScopeLabel, referenceLabel, referenceSummary } from './logic';

export default function ModuleLibrary({ project }: { project: ProjectInfo }) {
  const [modules, setModules] = useState<LibraryModule[]>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await libraryApi.modules(project.id, signal);
        if (!signal?.aborted) {
          setModules(list);
          setError('');
        }
      } catch (failure) {
        if (!signal?.aborted) setError(describeProjectError(failure, 'library'));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [project.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const missing = project.missing.filter((item) => item.kind === 'module');
  const groups = groupByScope(modules ?? [], ['builtin', 'project'], moduleScopeLabel);

  return (
    <div className="lib-page">
      <header className="lib-head">
        <div>
          <p className="lib-eyebrow">资源</p>
          <h1>模块库</h1>
          <p>
            内置模块与工程专属模块。引用位置按最新版工作流计算，含子图内的模块节点；工程模块当前以只读为主。
          </p>
        </div>
        <div className="lib-head-actions">
          <button
            type="button"
            className="proj-btn"
            onClick={() => {
              setNotice('');
              setLoading(true);
              void load();
            }}
          >
            <Icon name="arrow-clockwise" size={14} /> 刷新
          </button>
        </div>
      </header>
      {notice && (
        <p className="proj-notice" role="status">
          <Icon name="check-lg" size={13} /> {notice}
        </p>
      )}
      {missing.length > 0 && (
        <section className="lib-card lib-missing">
          <header className="lib-card-head">
            <div>
              <h2>缺失模块</h2>
              <p>工作流引用了以下模块，但当前无法解析。可在工作流中替换模块节点，或检查模块资源来源。</p>
            </div>
          </header>
          <ul className="lib-missing-list">
            {missing.map((item) => (
              <li key={item.kind + ':' + item.id}>
                <div>
                  <strong>{item.id}</strong>
                  <small>{missingDependencyText(item)}</small>
                </div>
                <small className="lib-muted">模块库当前只读，暂不支持在此重新绑定。</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      {error && (
        <div className="proj-alert" role="alert">
          <span>读取模块库失败：{error}</span>
          <button
            type="button"
            className="proj-btn"
            onClick={() => {
              setLoading(true);
              setError('');
              void load();
            }}
          >
            重试
          </button>
        </div>
      )}
      {loading && !modules && !error && (
        <p className="proj-hint" role="status">
          正在读取模块库…
        </p>
      )}
      {modules && (
        <>
          {groups.map((group) => (
            <section className="lib-section" key={group.scope}>
              <header className="lib-section-head">
                <h2>
                  {group.label}
                  <span className="studio-count">{group.items.length}</span>
                </h2>
                <small>{group.scope === 'project' ? '工程专属模块 · 当前只读' : '内置模块 · 只读'}</small>
              </header>
              {group.items.length ? (
                <div className="lib-agent-grid">
                  {group.items.map((item) => (
                    <article className="lib-card lib-agent-card" key={item.scope + ':' + item.id}>
                      <header className="lib-agent-head">
                        <div className="lib-row-title">
                          <strong>{item.name}</strong>
                          <span className="proj-badge">{moduleScopeLabel(item.scope)}</span>
                          {item.version != null && <span className="proj-badge">v{item.version}</span>}
                        </div>
                        <code className="lib-code">{item.id}</code>
                      </header>
                      <dl className="lib-agent-meta">
                        <div>
                          <dt>引用</dt>
                          <dd>{referenceSummary(item.references)}</dd>
                        </div>
                      </dl>
                      {!!item.references.length && (
                        <ul className="lib-ref-list">
                          {item.references.slice(0, 4).map((reference, index) => (
                            <li key={index}>
                              <Icon name="diagram-3" size={13} />
                              <span>{referenceLabel(reference)}</span>
                            </li>
                          ))}
                          {item.references.length > 4 && (
                            <li className="lib-muted">另有 {item.references.length - 4} 处引用</li>
                          )}
                        </ul>
                      )}
                      <footer className="lib-agent-actions">
                        <small className="lib-muted">模块封装与编辑将在后续任务接入。</small>
                      </footer>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="lib-empty-line">
                  {group.scope === 'project' ? '工程中还没有专属模块。' : '没有内置模块。'}
                </p>
              )}
            </section>
          ))}
          {!modules.length && (
            <div className="lib-empty">
              <strong>模块库为空</strong>
              <p>内置模块或工程模块出现后会显示在这里。</p>
              <button
                type="button"
                className="proj-btn"
                onClick={() => {
                  setLoading(true);
                  void load();
                }}
              >
                重试
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
