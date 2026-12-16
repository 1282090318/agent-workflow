import { useState } from 'react';
import type { Catalog, Resource, Values } from '@weave/core/public';
import { JsonField } from '../primitives/JsonField';
import { request, type NodeCatalog } from '../api/index';
const labels = {
  workspaces: '工作区',
  providers: '供应商',
  models: '模型',
  'agent-templates': 'Agent 模板',
};
type Key = keyof typeof labels;
export default function Resources({
  agents,
  catalog,
  types,
  reload,
}: {
  agents: boolean;
  catalog: Catalog;
  types: NodeCatalog;
  reload: () => void;
}) {
  const [key, group] = useState<Key>(agents ? 'agent-templates' : 'workspaces');
  const [draft, set] = useState<Resource<Values>>(),
    [error, problem] = useState(''),
    [secret, credential] = useState(''),
    [busy, pending] = useState(false);
  const values = draft?.value ?? {};
  const change = (k: string, v: unknown) =>
    set((old) => old && { ...old, value: { ...old.value, [k]: v } });
  function edit(row?: Resource<Values>) {
    set(row);
    credential('');
    problem('');
  }
  const fresh = {
    workspaces: { name: '新工作区', path: '', write: true, grants: {} },
    providers: { name: '兼容服务', baseURL: 'https://api.deepseek.com', protocol: 'chat' },
    models: {
      name: '新模型',
      providerId: catalog.providers[0]?.id,
      id: '',
      window: 128000,
      maxOutput: 65_536,
      tools: true,
    },
    'agent-templates': { name: '新角色', systemPrompt: '', tools: [], model: catalog.models[0]?.id },
  };
  async function save(action: 'save' | 'delete' | 'credential') {
    if (!draft) return;
    pending(true);
    problem('');
    try {
      if (action === 'save' && document.querySelector('.code-field + [role=alert]'))
        throw Error('请先修正配置格式。');
      if (action === 'delete') {
        if (!confirm('删除该资源？工作区中的文件会保留。')) return;
        await request(key + '/' + draft.id, { expectedVersion: draft.version }, 'DELETE');
      } else if (action === 'credential')
        await request(
          'providers/' + draft.id + '/credential',
          { key: secret, expectedVersion: draft.version },
          'PUT',
        );
      else await request(key, { id: draft.id || undefined, value: values, expectedVersion: draft.version });
      edit();
      reload();
    } catch (e) {
      problem((e as Error).message);
    } finally {
      pending(false);
    }
  }
  const input = (k: string, title: string, number = false) => (
    <label>
      {title}
      <input
        type={number ? 'number' : 'text'}
        value={String(values[k] ?? '')}
        onChange={(e) => change(k, number ? Number(e.target.value) : e.target.value)}
      />
    </label>
  );
  const picker = (k: string, title: string, options: string[][]) => (
    <label>
      {title}
      <select value={String(values[k] ?? '')} onChange={(e) => change(k, e.target.value)}>
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="page stack">
      <div className="row">
        {(Object.keys(labels) as Key[]).map((k) => (
          <button
            key={k}
            aria-pressed={key === k}
            onClick={() => {
              group(k);
              edit();
            }}
          >
            {labels[k]}
          </button>
        ))}
      </div>
      {!draft ? (
        <>
          <button className="primary" onClick={() => edit({ id: '', version: 0, value: fresh[key] })}>
            新建{labels[key]}
          </button>
          {catalog[key].map((row) => (
            <button
              className="resource-row"
              key={row.id}
              onClick={() => {
                const data = structuredClone(row) as Resource<Values>;
                if (data.value.builtIn) {
                  delete data.value.builtIn;
                  data.value.name += ' 副本';
                  data.id = '';
                  data.version = 0;
                }
                edit(data);
              }}
            >
              <strong>
                {row.value.name}
                {'builtIn' in row.value && row.value.builtIn ? ' · 复制编辑' : ''}
              </strong>
              <small>
                {'available' in row.value
                  ? row.value.available
                    ? '凭据可用'
                    : '缺少凭据'
                  : 'path' in row.value
                    ? row.value.path
                    : row.id}{' '}
                · v{row.version}
              </small>
            </button>
          ))}
        </>
      ) : (
        <section className="stack form">
          <h2>
            {labels[key]} · {draft.id ? 'v' + draft.version : '新建'}
          </h2>
          {input('name', '名称')}
          {key === 'workspaces' && (
            <>
              {input('path', '本机绝对路径')}
              <label className="choice">
                <input
                  type="checkbox"
                  checked={values.write !== false}
                  onChange={(e) => change('write', e.target.checked)}
                />
                允许文件写入
              </label>
              <h3>工具与授权</h3>
              <small>Shell 直接在本机运行，可访问工作区外的文件。自动授权前请评估风险。</small>
              {types.tools.map((name) => (
                <label className="row" key={name}>
                  {name}
                  <select
                    value={String(
                      (values.grants as Values)?.[name] ?? (name === 'shell' ? 'ask' : 'allow'),
                    )}
                    onChange={(e) =>
                      change('grants', { ...(values.grants as Values), [name]: e.target.value })
                    }
                  >
                    <option value="allow">自动执行</option>
                    <option value="ask">每次询问</option>
                    <option value="deny">禁止</option>
                  </select>
                </label>
              ))}
              <JsonField
                label="附加目录授权"
                value={values.roots ?? []}
                change={(v) => change('roots', v)}
              />
            </>
          )}
          {key === 'providers' && (
            <>
              {input('baseURL', '协议根地址')}
              {picker('protocol', '协议', [
                ['chat', 'Chat Completions'],
                ['responses', 'Responses'],
              ])}
              {draft.id && (
                <fieldset>
                  <legend>当前会话凭据 · {values.available ? '可用' : '未设置'}</legend>
                  <input
                    aria-label="新密钥"
                    autoComplete="off"
                    type="password"
                    value={secret}
                    onChange={(e) => credential(e.target.value)}
                  />
                  <button
                    disabled={
                      busy ||
                      !secret ||
                      catalog.providers.find((r) => r.id === draft.id)?.value.baseURL !== values.baseURL
                    }
                    onClick={() => save('credential')}
                  >
                    更新密钥
                  </button>
                </fieldset>
              )}
            </>
          )}
          {key === 'models' && (
            <>
              {picker(
                'providerId',
                '供应商',
                catalog.providers.map((r) => [r.id, r.value.name]),
              )}
              {input('id', '模型 ID')}
              {input('window', '上下文窗口', true)}
              {input('maxOutput', '单次最大输出 Token', true)}
              <label>
                供应商输出上限 Token
                <input
                  type="number"
                  min={1}
                  value={String(values.outputCapability ?? '')}
                  onChange={(e) =>
                    change('outputCapability', e.target.value ? Number(e.target.value) : undefined)
                  }
                />
              </label>
              <label className="choice">
                <input
                  type="checkbox"
                  checked={values.tools !== false}
                  onChange={(e) => change('tools', e.target.checked)}
                />
                支持原生工具
              </label>
            </>
          )}
          {key === 'agent-templates' && (
            <>
              {picker(
                'model',
                '模型',
                catalog.models.map((r) => [r.id, r.value.name]),
              )}
              <label>
                系统提示词
                <textarea
                  rows={6}
                  value={String(values.systemPrompt ?? '')}
                  onChange={(e) => change('systemPrompt', e.target.value)}
                />
              </label>
              <fieldset>
                <legend>默认工具</legend>
                {types.tools.map((n) => (
                  <label key={n} className="choice">
                    <input
                      type="checkbox"
                      checked={((values.tools as string[]) ?? []).includes(n)}
                      onChange={(e) =>
                        change(
                          'tools',
                          e.target.checked
                            ? [...((values.tools as string[]) ?? []), n]
                            : (values.tools as string[]).filter((k) => k !== n),
                        )
                      }
                    />
                    {n}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <details>
            <summary>高级配置</summary>
            <JsonField
              label="资源 JSON"
              value={values}
              change={(v) => {
                if (
                  !v ||
                  typeof v !== 'object' ||
                  Array.isArray(v) ||
                  (v.tools != null && key === 'agent-templates' && !Array.isArray(v.tools))
                )
                  throw Error();
                set({ ...draft, value: v });
              }}
            />
          </details>
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <button disabled={busy} className="primary" onClick={() => save('save')}>
              保存
            </button>
            <button onClick={() => edit()}>取消</button>
            {draft.id && (
              <button className="danger" disabled={busy} onClick={() => save('delete')}>
                删除
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
