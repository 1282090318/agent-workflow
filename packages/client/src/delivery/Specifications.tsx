import { useEffect, useState } from 'react';
import type { Catalog, Handoff, Ports, Resource, Workflow } from '@weave/core/public';
import { request } from '../api/index';
type DesignItem = { id: string; version: number; title: string; runId?: string };
export function targets(catalog: Catalog) {
  return catalog.workflows.flatMap((w) => {
    const ports = (w.value.graph.nodes.find((n) => n.type === 'start')?.config.outputs ?? {}) as Ports;
    const input = Object.keys(ports).find((k) => ports[k] === 'DesignSpec');
    if (!input || Object.entries(ports).some(([key, t]) => key !== input && !t.endsWith('?'))) return [];
    return [{ workflowId: w.id, version: w.version, title: w.value.name, input }];
  });
}
export function HandoffField({
  source,
  catalog,
  value,
  change,
}: {
  source: Resource<Workflow>;
  catalog: Catalog;
  value?: Handoff;
  change: (value?: Handoff) => void;
}) {
  const fields = (source.value.graph.nodes.find((n) => n.type === 'end')?.config.inputs ?? {}) as Ports;
  const output = Object.keys(fields).find((k) => fields[k] === 'DesignSpec');
  const options = targets(catalog).filter((t) => t.workflowId !== source.id);
  if (!output || !options.length) return null;
  return (
    <label className="handoff">
      完成后
      <select
        aria-label="完成后交接"
        value={value?.workflowId ?? ''}
        onChange={(e) => {
          const t = options.find((t) => t.workflowId === e.target.value);
          change(t ? { workflowId: t.workflowId, version: t.version, input: t.input, output } : undefined);
        }}
      >
        <option value="">仅交付规格</option>
        {options.map((t) => (
          <option key={t.workflowId} value={t.workflowId}>
            自动启动 · {t.title} v{t.version}
          </option>
        ))}
      </select>
    </label>
  );
}
export function SpecField({
  workspaceId,
  value,
  change,
}: {
  workspaceId: string;
  value: string;
  change: (v: string) => void;
}) {
  const [rows, set] = useState<DesignItem[]>([]),
    [error, problem] = useState(''),
    [open, toggle] = useState(false),
    [busy, pending] = useState(false);
  const [title, name] = useState(''),
    [markdown, edit] = useState(''),
    [criteria, check] = useState('');
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    request<DesignItem[]>('specs?workspaceId=' + encodeURIComponent(workspaceId))
      .then((list) => {
        if (active) set(list);
      })
      .catch((e) => problem(e.message));
    return () => {
      active = false;
    };
  }, [workspaceId]);
  async function create() {
    pending(true);
    problem('');
    try {
      const d = await request<DesignItem>('specs/import', {
        workspaceId,
        title,
        markdown,
        criteria: criteria
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
      });
      set([...rows, { ...d, title }]);
      change(JSON.stringify(d));
      toggle(false);
      name('');
      edit('');
      check('');
    } catch (e) {
      problem((e as Error).message);
    } finally {
      pending(false);
    }
  }
  return (
    <div className="spec-picker stack">
      <label>
        设计规格
        <select value={value} disabled={!workspaceId} onChange={(e) => change(e.target.value)}>
          <option value="">{!workspaceId ? '请先选择工作区' : '选择已发布的设计版本'}</option>
          {rows.map(({ id, version, title }) => (
            <option key={id + version} value={JSON.stringify({ id, version })}>
              {title} · v{version} · {id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      {workspaceId && (
        <button className="quiet" type="button" onClick={() => toggle(!open)}>
          {open ? '收起导入' : '导入外部设计'}
        </button>
      )}
      {open && (
        <div className="stack">
          <label>
            读取本地 Markdown
            <input
              type="file"
              accept=".md,.txt,text/plain,text/markdown"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const data = new Uint8Array(await f.arrayBuffer());
                  const encoding =
                    data[0] === 255 && data[1] === 254
                      ? 'utf-16le'
                      : data[0] === 254 && data[1] === 255
                        ? 'utf-16be'
                        : 'utf-8';
                  const body = new TextDecoder(encoding, { fatal: true }).decode(data);
                  if (body.includes('\0')) throw Error('文件含二进制内容');
                  edit(body);
                  name(f.name.replace(/\.[^.]+$/, ''));
                  problem('');
                } catch {
                  problem('请使用 UTF-8 或带字节序标记的 UTF-16 文本。');
                }
              }}
            />
          </label>
          <label>
            设计名称
            <input value={title} onChange={(e) => name(e.target.value)} />
          </label>
          <label>
            规格正文
            <textarea rows={4} value={markdown} onChange={(e) => edit(e.target.value)} />
          </label>
          <label>
            验收条件，每行一项
            <textarea rows={3} value={criteria} onChange={(e) => check(e.target.value)} />
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || !title.trim() || !markdown.trim() || !criteria.trim()}
            onClick={create}
          >
            保存内部版本
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
