import type { Interaction, Values } from '@weave/core/public';
import { toText } from '../api/index';

type Task = {
  id: string;
  title: string;
  description: string;
  dependencies: string[];
  acceptanceCriteria: string[];
};
type Plan = { version: number; tasks: Task[]; deferred: unknown[] };
function Changes({ plan, previous }: { plan: Plan; previous?: Plan }) {
  const removed = previous?.tasks.filter((old) => !plan.tasks.some((t) => old.id === t.id)) ?? [];
  return (
    <>
      {previous && <strong>相对 v{previous.version} 的变化</strong>}
      {removed.map((t) => (
        <s key={t.id}>
          移除 {t.id} · {t.title}
        </s>
      ))}
      {plan.tasks.map((t) => {
        const old = previous?.tasks.find((x) => x.id === t.id);
        const tag = !previous ? '' : !old ? '新增 · ' : toText(old) === toText(t) ? '沿用 · ' : '修改 · ';
        return (
          <details key={t.id}>
            <summary>
              {tag}
              {t.id} · {t.title}　
              <small>
                依赖 {t.dependencies.join('、') || '无'}　验收 {t.acceptanceCriteria.join('、') || '无'}
              </small>
            </summary>
            <p>{t.description}</p>
            <pre>{toText(t)}</pre>
            {old && toText(old) !== toText(t) && (
              <>
                <strong>上一版</strong>
                <pre>{toText(old)}</pre>
              </>
            )}
          </details>
        );
      })}
      {!!plan.deferred.length && (
        <>
          <strong>延期验收</strong>
          <pre>{toText(plan.deferred)}</pre>
        </>
      )}
    </>
  );
}
export default function PromptDetails({ item }: { item: Interaction }) {
  if (item.details == null) return null;
  const data = item.details as Values;
  if (item.kind === 'model_interrupted') {
    const reasons: Record<string, string> = {
      TRUNCATED: '模型输出已截断',
      DISCONNECTED: '响应流已断开',
      TIMEOUT: '模型请求超时',
      SERVICE_STOPPED: '本机服务已停止',
      CHECKPOINT_INTERRUPTED: '请求在保存完整响应前中断',
      CONTEXT_CAPACITY: '可用输入空间不足',
      NO_INPUT_BUDGET: '当前额度没有为输入留出空间',
    };
    const code = String(data.code ?? '');
    const usage = data.usage as Values | undefined;
    return (
      <div className="stack">
        <strong>{reasons[code] || (code ? '模型服务返回错误' : '模型响应中断')}</strong>
        <small>{[data.role, data.model, code].filter(Boolean).map(String).join(' · ')}</small>
        {data.output != null && <small>请求输出额度 {String(data.output)} Token</small>}
        {usage && (
          <small>
            已上报输入 {String(usage.input ?? '未知')} · 输出 {String(usage.output ?? '未知')} Token
          </small>
        )}
        {data.maxOutput != null && <small>可重试额度 1–{String(data.maxOutput)} Token</small>}
        <p>重新请求会从完整检查点开始，可能产生新的 Token 用量。中断片段只供查阅。</p>
        {!!data.fragment && (
          <details>
            <summary>中断前正文</summary>
            <pre>{String(data.fragment)}</pre>
          </details>
        )}
      </div>
    );
  }
  if (item.kind === 'plan' && data.plan)
    return (
      <>
        <strong>任务计划 v{String((data.plan as Plan).version)}</strong>
        <Changes plan={data.plan as Plan} previous={data.previous as Plan | undefined} />
        <small>
          基线 <code>{String(data.base)}</code>
        </small>
        <details>
          <summary>完整计划</summary>
          <pre>{toText(data.plan)}</pre>
        </details>
      </>
    );
  if (item.kind === 'approval' && typeof data.target === 'string') {
    let target: Values | undefined;
    try {
      target = JSON.parse(data.target);
    } catch {
      /* 其他工具可使用普通路径 */
    }
    if (typeof target?.command === 'string')
      return (
        <>
          <strong>在本机执行命令</strong>
          <pre>{target.command}</pre>
          <code>{String(target.cwd)}</code>
          <small>
            {String(target.interpreter)} ·{' '}
            {target.background
              ? '后台运行，无自动超时'
              : '前台运行，超时 ' + String(target.timeout) + ' 毫秒'}
          </small>
        </>
      );
  }
  return <pre>{toText(item.details)}</pre>;
}
export function RequestUsage({ data }: { data: Values }) {
  const estimate = data.estimate as { window: number; occupancy: number; value: number } | undefined;
  const usage = (data.reply as { usage?: { input?: number; output?: number } })?.usage;
  if (!estimate) return null;
  return (
    <p>
      请求输入估算 {estimate.value} / {estimate.window} Token（{(estimate.occupancy * 100).toFixed(1)}
      %）　供应商上报输入 {usage?.input ?? '未知'} · 输出 {usage?.output ?? '未知'}
    </p>
  );
}
