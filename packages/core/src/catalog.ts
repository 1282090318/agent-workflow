import { realpathSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { Database, Conflict } from '@weave/dao';
import { validateModel, type Model } from '@weave/llm-api';
import { json, type Values } from '@weave/workflow';
import type { Catalog, Resources, Workspace, ModelResource, Provider } from './public';
export const collections = ['providers', 'models', 'workspaces', 'agent-templates', 'workflows'] as const;
export type Collection = (typeof collections)[number];
export const builtins = [
  'read_file',
  'glob',
  'grep',
  'write_file',
  'apply_patch',
  'ask_user',
  'shell',
  'shell_stop',
];
export const defaultGrants: Workspace['grants'] = {
  read_file: 'allow',
  glob: 'allow',
  grep: 'allow',
  ask_user: 'allow',
  shell: 'ask',
  shell_stop: 'allow',
  write_file: 'allow',
  apply_patch: 'allow',
};
export function workspace(value: Workspace): Workspace {
  const path = realpathSync(value.path);
  if (!isAbsolute(value.path) || !statSync(path).isDirectory()) throw Error('INVALID_DIRECTORY');
  const grants = { ...defaultGrants, ...value.grants };
  if (
    Object.entries(grants).some(([k, v]) => !builtins.includes(k) || !['allow', 'ask', 'deny'].includes(v))
  )
    throw Error('INVALID_GRANTS');
  const roots = value.roots?.map((r) => {
    const p = realpathSync(r.path);
    if (!statSync(p).isDirectory() || typeof r.write !== 'boolean') throw Error('INVALID_ROOT');
    return { path: p, write: r.write };
  });
  return { name: value.name, path, grants, write: value.write !== false, roots };
}
export function resolveModel(model: ModelResource, provider: Provider): Model {
  const { name, providerId, ...rest } = model;
  return {
    ...rest,
    provider: provider.vendor ?? providerId,
    baseURL: provider.baseURL,
    protocol: provider.protocol,
    credential: providerId,
  };
}
export const item = <K extends Collection>(c: Catalog, key: K, id: string) => {
  const row = (c[key] as { id: string; version: number; value: Resources[K] }[]).find((r) => r.id === id);
  if (!row) throw Error('RESOURCE_NOT_FOUND ' + key + '/' + id);
  return row;
};
export class Library {
  private credentials = new Map<string, string>();
  constructor(
    readonly db: Database,
    readonly defaults?: { provider: Provider; model: ModelResource; key?: string },
  ) {
    if (defaults) {
      if (!db.resource('providers', 'default')) db.publish('providers', 'default', 0, defaults.provider);
      if (!db.resource('models', 'default')) db.publish('models', 'default', 0, defaults.model);
      if (defaults.key)
        this.credentials.set(this.credentialKey('default', defaults.provider), defaults.key);
    }
  }
  private credentialKey(id: string, p: Provider) {
    return JSON.stringify([id, p.baseURL, p.protocol]);
  }
  credential(id: string, p: Provider) {
    return this.credentials.get(this.credentialKey(id, p));
  }
  secrets() {
    return [...this.credentials.values()];
  }
  setCredential(id: string, version: number, key: string) {
    const provider = this.current('providers', id);
    if (provider.version !== version) throw new Conflict('VERSION_CONFLICT', provider.version);
    if (typeof key !== 'string') throw Error('INVALID_CREDENTIAL');
    const result = this.db.publish('providers', id, version, provider.value);
    this.db.afterCommit(() => this.credentials.set(this.credentialKey(id, provider.value), key));
    return { id, version: result.version, available: !!key };
  }
  current<K extends Collection>(key: K, id: string) {
    const r = this.db.resource<Resources[K]>(key, id);
    if (!r || r.deleted) throw Error('RESOURCE_NOT_FOUND ' + key + '/' + id);
    return r;
  }
  catalog(): Catalog {
    const out = Object.fromEntries(collections.map((k) => [k, this.db.list(k)])) as unknown as Catalog;
    for (const p of out.providers) p.value.available = !!this.credential(p.id, p.value);
    return out;
  }
  publish<K extends Collection>(key: K, value: Resources[K], id?: string, expected = 0) {
    if (!collections.includes(key) || !value?.name?.trim()) throw Error('INVALID_RESOURCE');
    json(value);
    if (id) {
      const row = this.current(key, id);
      if ('builtIn' in row.value && row.value.builtIn) throw Error('BUILTIN_READ_ONLY');
    }
    let body: Values = { ...value };
    if (key === 'workspaces') body = workspace(value as Workspace);
    if (key === 'providers') {
      const p = value as Provider;
      const url = new URL(p.baseURL);
      if (
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        !['http:', 'https:'].includes(url.protocol) ||
        !['chat', 'responses'].includes(p.protocol)
      )
        throw Error('INVALID_PROVIDER');
      delete body.available;
    }
    if (key === 'models') {
      const m = value as ModelResource;
      validateModel(resolveModel(m, this.current('providers', m.providerId).value));
    }
    if (key === 'agent-templates') {
      const a = value as Resources['agent-templates'];
      if (!a.systemPrompt?.trim() || a.tools?.some((n) => !builtins.includes(n)))
        throw Error('INVALID_AGENT_TEMPLATE');
      if (a.model) this.current('models', a.model);
    }
    if (key === 'workflows') delete body.builtIn;
    return this.db.publish(key, id ?? randomUUID(), expected, body);
  }
}
