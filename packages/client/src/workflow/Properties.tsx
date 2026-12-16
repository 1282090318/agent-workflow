import type { Catalog, Node, Values } from '@weave/core/public';
import type { NodeCatalog } from '../api/index';
import { JsonField } from '../primitives/JsonField';

export function Properties({
  node: n,
  catalog,
  types,
  change,
  enter,
}: {
  node: Node;
  catalog: Catalog;
  types: NodeCatalog;
  change: (node: Node) => void;
  enter: () => void;
}) {
  const c = n.config;
  const patch = (v: Values) => change({ ...n, config: { ...c, ...v } });
  const meta = types.nodes.find((t) => t.name === c.name && t.type === n.type);
  return (
    <>
      <label>
        显示名称
        <input value={n.label ?? ''} onChange={(e) => change({ ...n, label: e.target.value })} />
      </label>
      <small>{n.id}</small>
      {n.type === 'agent' && (
        <>
          <label>
            角色模板
            <select
              value={
                c.template &&
                c.version != null &&
                c.version !== catalog['agent-templates'].find((r) => r.id === c.template)?.version
                  ? 'pinned/' + String(c.template)
                  : String(c.template ?? '')
              }
              onChange={(e) => {
                if (e.target.value.startsWith('pinned/')) return;
                const row = catalog['agent-templates'].find((r) => r.id === e.target.value);
                change({
                  ...n,
                  config: row
                    ? { template: row.id, version: row.version }
                    : { definition: { name: '临时角色', systemPrompt: '请完成所给任务。' } },
                });
              }}
            >
              <option value="">临时角色</option>
              {!!c.template &&
                c.version != null &&
                c.version !== catalog['agent-templates'].find((r) => r.id === c.template)?.version && (
                  <option value={'pinned/' + String(c.template)}>
                    {catalog['agent-templates'].find((r) => r.id === c.template)?.value.name ??
                      String(c.template)}{' '}
                    · 固定 v{String(c.version)}
                  </option>
                )}
              {catalog['agent-templates'].map((r) => (
                <option key={r.id} value={r.id}>
                  {r.value.name} v{r.version}
                </option>
              ))}
            </select>
          </label>
          {!c.template && (
            <label>
              系统提示词
              <textarea
                value={String((c.definition as Values)?.systemPrompt ?? '')}
                onChange={(e) =>
                  patch({ definition: { ...(c.definition as Values), systemPrompt: e.target.value } })
                }
              />
            </label>
          )}
          <label>
            模型
            <select
              value={String(c.model ?? '')}
              onChange={(e) => patch({ model: e.target.value || undefined })}
            >
              <option value="">角色默认</option>
              {catalog.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.value.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>可用工具</legend>
            {types.tools.map((tool) => {
              const bound =
                (c.tools as string[]) ??
                catalog['agent-templates'].find((t) => t.id === c.template)?.value.tools ??
                [];
              return (
                <label className="choice" key={tool}>
                  <input
                    type="checkbox"
                    checked={bound.includes(tool)}
                    onChange={(e) =>
                      patch({
                        tools: e.target.checked ? [...bound, tool] : bound.filter((v) => v !== tool),
                      })
                    }
                  />
                  {tool}
                </label>
              );
            })}
          </fieldset>
        </>
      )}
      {n.type === 'module' && meta && (
        <>
          <strong>
            {meta.title} · v{meta.version}
          </strong>
          {Object.entries(meta.form ?? {}).map(([key, field]) => {
            const f = field as Values,
              value = c[key] ?? f.default,
              title = String(f.title ?? key);
            if (f.type === 'boolean')
              return (
                <label key={key} className="choice">
                  <input
                    type="checkbox"
                    checked={value === true}
                    onChange={(e) => patch({ [key]: e.target.checked })}
                  />
                  {title}
                </label>
              );
            if (f.type === 'integer')
              return (
                <label key={key}>
                  {title}
                  <input
                    type="number"
                    min={Number(f.minimum ?? 1)}
                    step={1}
                    value={String(value)}
                    onChange={(e) => patch({ [key]: e.target.value === '' ? '' : Number(e.target.value) })}
                  />
                </label>
              );
            if (f.resource !== 'agent-templates')
              return (
                <JsonField key={key} label={title} value={value} change={(v) => patch({ [key]: v })} />
              );
            if (f.type === 'array')
              return (
                <fieldset key={key}>
                  <legend>{title}</legend>
                  {catalog['agent-templates'].map((row) => {
                    const selected = Array.isArray(value) ? value : [];
                    return (
                      <label key={row.id} className="choice">
                        <input
                          type="checkbox"
                          checked={selected.includes(row.id)}
                          onChange={(e) =>
                            patch({
                              [key]: e.target.checked
                                ? [...selected, row.id]
                                : selected.filter((id) => id !== row.id),
                            })
                          }
                        />
                        {row.value.name}
                      </label>
                    );
                  })}
                </fieldset>
              );
            return (
              <label key={key}>
                {title}
                <select value={String(value)} onChange={(e) => patch({ [key]: e.target.value })}>
                  {catalog['agent-templates'].map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.value.name} · v{row.version}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <small>
            输入{' '}
            {Object.entries(meta.inputs)
              .map(([key, type]) => key + ' · ' + type)
              .join('，')}
          </small>
          <small>
            输出{' '}
            {Object.entries(meta.outputs)
              .map(([key, type]) => key + ' · ' + type)
              .join('，')}
          </small>
        </>
      )}
      {n.type === 'tool' && (
        <>
          <small>参数名 · {Object.keys(meta?.form?.properties ?? {}).join('、')}</small>
          <JsonField label="固定参数" value={c.arguments ?? {}} change={(v) => patch({ arguments: v })} />
          <JsonField
            label="由连线提供的输入端口"
            value={c.inputs ?? {}}
            change={(v) => patch({ inputs: v })}
          />
        </>
      )}
      {n.type === 'condition' && (
        <>
          <small>可用运算符 · {types.operators.join('、')}</small>
          <JsonField label="比较条件" value={c.predicate} change={(v) => patch({ predicate: v })} />
        </>
      )}
      {n.type === 'subgraph' ? (
        <button onClick={enter}>进入子图</button>
      ) : (
        <details className="advanced">
          <summary>高级设置</summary>
          <JsonField
            label="节点配置 JSON"
            value={c}
            change={(v) => {
              if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error();
              for (const p of [v.inputs, v.outputs])
                if (
                  p != null &&
                  (!p ||
                    typeof p !== 'object' ||
                    Array.isArray(p) ||
                    Object.values(p).some((t) => typeof t !== 'string'))
                )
                  throw Error();
              if (v.tools !== undefined && !Array.isArray(v.tools)) throw Error();
              change({ ...n, config: v });
            }}
          />
        </details>
      )}
    </>
  );
}
