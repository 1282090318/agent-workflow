import type { ContextInjection, ContextRunPool } from '@weave/core/public';
import {
  contextEntrySourceLabel,
  contextEntryStats,
  contextScopeLabel,
  contextWarningText,
} from '../projects/contextLogic';
import { shortRunId } from './runLogic';
import type { RunSnapshot } from './types';

function PoolCard({ pool }: { pool: ContextRunPool }) {
  const stats = contextEntryStats(pool.entries, pool.capacity);
  const warning = contextWarningText(pool.warning);
  const entries = Array.isArray(pool.entries) ? pool.entries : [];
  return (
    <article className="run-frame run-context-pool">
      <header className="run-frame-head">
        <div>
          <h4>
            {pool.name || pool.id}
            <span className="proj-badge">{contextScopeLabel(pool.scope)}</span>
            {stats.over && <span className="proj-badge warn">超出容量</span>}
          </h4>
          <small>
            {stats.entries} 条 · {stats.chars}/{pool.capacity || '未设置'} 字
            {stats.pinned ? ' · 固定 ' + stats.pinned + ' 条' : ''}
            {pool.id ? ' · ' + pool.id : ''}
          </small>
        </div>
      </header>
      {warning && (
        <p className="run-hint" role="alert">
          {warning}
        </p>
      )}
      {entries.length ? (
        <details>
          <summary>运行中的条目（{entries.length}）</summary>
          <ul className="run-context-entries">
            {entries.map((entry) => (
              <li key={entry.id}>
                <small>
                  {entry.writer} · {contextEntrySourceLabel(entry.source)}
                  {entry.pinned ? ' · 固定' : ''}
                  {entry.updatedAt ? ' · 更新 ' + entry.updatedAt : ''}
                </small>
                <pre>{entry.text}</pre>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="run-hint">本次运行没有向这个池写入条目。</p>
      )}
    </article>
  );
}

function InjectionRow({ item }: { item: ContextInjection }) {
  const entries = Array.isArray(item.entries) ? item.entries : [];
  return (
    <article className="run-frame run-context-injection">
      <header className="run-frame-head">
        <div>
          <h4>
            {item.agent}
            <span className="proj-badge">第 {item.step} 步</span>
          </h4>
          <small>
            调用 {shortRunId(item.invocationId)} · 请求 {shortRunId(item.requestId)}
            {item.estimate !== undefined ? ' · 估算 ' + item.estimate + ' Token' : ''}
            {item.at ? ' · ' + item.at : ''}
          </small>
        </div>
      </header>
      {entries.length ? (
        <ul className="run-context-entries">
          {entries.map((entry, index) => (
            <li key={entry.poolId + ':' + index}>
              <small>{entry.poolId ? '池 ' + entry.poolId : '上下文来源'}</small>
              <pre>{entry.text}</pre>
            </li>
          ))}
        </ul>
      ) : (
        <p className="run-hint">该请求没有记录可展示的注入条目。</p>
      )}
    </article>
  );
}

/** Read-only context pool and injection summary for one run snapshot. */
export default function RunContexts({ view }: { view: RunSnapshot }) {
  const pools = Array.isArray(view.contexts) ? view.contexts : [];
  const injections = Array.isArray(view.contextInjections) ? view.contextInjections : [];
  return (
    <div className="run-panel">
      <div className="run-panel-inner run-contexts">
        <header className="run-logs-head">
          <div>
            <h3>上下文池与注入</h3>
            <p className="run-hint">
              来自本次运行快照，只读展示；工程与工作流范围池仍可在上下文页继续编辑。
            </p>
          </div>
        </header>
        <section aria-label="运行上下文池">
          <h4>上下文池（{pools.length}）</h4>
          {pools.length ? (
            <div className="run-frames">
              {pools.map((pool) => (
                <PoolCard key={pool.id} pool={pool} />
              ))}
            </div>
          ) : (
            <p className="run-hint">本次运行没有运行级上下文池摘要。</p>
          )}
        </section>
        <section aria-label="实际注入">
          <h4>实际注入（{injections.length}）</h4>
          {injections.length ? (
            <div className="run-frames">
              {injections.map((item, index) => (
                <InjectionRow
                  key={item.invocationId + ':' + item.requestId + ':' + item.step + ':' + index}
                  item={item}
                />
              ))}
            </div>
          ) : (
            <p className="run-hint">没有上下文注入记录；只读或仅主动读取的接口不会自动注入。</p>
          )}
        </section>
      </div>
    </div>
  );
}
