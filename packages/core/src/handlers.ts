import { binding } from '@weave/agent-node';
import { askUser } from '@weave/tool-ask-user';
import { createShellTools } from '@weave/tool-shell';
import { createFileTools } from '@weave/tool-file';
import { Registry } from '@weave/tool';
import {
  type Handler,
  type Kind,
  type Node,
  type Ports,
  type Values,
  type Graph,
  validate,
  kinds,
} from '@weave/workflow';
import type { Catalog, NodeType } from './public';
import { definition, modelFor, type Runtime } from './runtime';
import { builtins } from './catalog';
import { baseHandler } from './base-nodes';

export type Extensions = {
  strictForms?: boolean;
  stages?: (runtime: Runtime) => Record<string, Handler>;
  modules?: (runtime?: Runtime) => Record<string, Handler>;
  records?: Record<string, (v: unknown) => boolean>;
};
const toolRegistry = new Registry([
  ...createFileTools({ cwd: '.' }),
  askUser(),
  ...createShellTools({
    cwd: '.',
    stream: () => ({ write: (s) => s, end: () => '' }),
    owner: { id: 'catalog', notify() {} },
  }).tools,
]);
export function handlers(c: Catalog, ext: Extensions = {}, rt?: Runtime) {
  const modules = ext.modules?.(rt) ?? {};
  const handler = (node: Node): Handler => {
    if (rt?.job.run && ext.stages) {
      const stages = ext.stages(rt);
      const key =
        node.type === 'agent' && node.config.execution
          ? 'task-agent'
          : node.type === 'module'
            ? String(node.config.name)
            : '';
      if (Object.hasOwn(stages, key)) return stages[key];
    }
    if (
      node.config.execution !== undefined ||
      (node.type === 'module' &&
        ['task-prepare', 'task-collect', 'task-agent'].includes(String(node.config.name)))
    )
      throw Error('INTERNAL_STAGE');
    const base = baseHandler(node, rt);
    if (base) return base;
    if (node.type === 'agent')
      return {
        version: 1,
        ports: () => ({ inputs: { task: 'String' }, outputs: { text: 'String', data: 'JSON' } }),
        validate(config) {
          if (Boolean(config.template) === Boolean(config.definition)) throw Error('INVALID_AGENT_SOURCE');
          const d = definition(c, config);
          const model = modelFor(c, d);
          binding(d, model, toolRegistry);
          if (rt) {
            rt.checkModel(model);
            for (const name of d.tools ?? [])
              if (rt.policy(name) === 'deny') throw Error('TOOL_REVOKED ' + name);
          }
        },
        async execute(ctx) {
          const { agent, outcome } = await rt!.agent(ctx, {
            key: 'agent',
            task: String(ctx.input.task),
            definition: definition(c, node.config),
          });
          if (
            ['completed', 'failed', 'blocked'].includes(outcome.status) &&
            !(await rt!.release(agent, ctx.slot.id))
          )
            return { status: 'failed', reason: 'CLEANUP_UNCONFIRMED' };
          return outcome;
        },
      };
    if (node.type === 'tool')
      return {
        version: 1,
        ports: (config) => ({
          inputs: (config.inputs as Ports) ?? {},
          outputs: { result: 'JSON', text: 'String' },
        }),
        validate(config) {
          const name = String(config.name);
          if (
            !builtins.includes(name) ||
            name === 'shell_stop' ||
            (name === 'shell' && (config.arguments as Values)?.background)
          )
            throw Error('UNKNOWN_INDEPENDENT_TOOL ' + name);
          if (rt?.policy(name) === 'deny') throw Error('TOOL_REVOKED ' + name);
          const params = toolRegistry.get(name)!.definition.parameters;
          const fields = Object.keys(params.properties as Values);
          for (const k of [...Object.keys(config.arguments ?? {}), ...Object.keys(config.inputs ?? {})])
            if (!fields.includes(k)) throw Error('INVALID_ARGUMENT ' + k);
          for (const k of params.required as string[])
            if (!Object.hasOwn(config.arguments ?? {}, k) && !Object.hasOwn(config.inputs ?? {}, k))
              throw Error('MISSING_ARGUMENT ' + k);
        },
        execute: (ctx) => rt!.independent(ctx),
      };
    if (node.type === 'module' && Object.hasOwn(modules, String(node.config.name))) {
      const handler = modules[String(node.config.name)];
      if (!ext.strictForms) return handler;
      return {
        ...handler,
        validate(config) {
          handler.validate?.(config);
          const form = handler.form ?? {};
          for (const key of Object.keys(config))
            if (!['name', 'implementation'].includes(key) && !Object.hasOwn(form, key))
              throw Error('INVALID_MODULE_FIELD ' + key);
          for (const [k, desc] of Object.entries(form)) {
            const field = desc as Values,
              value = config[k] ?? field.default;
            if (field.resource !== 'agent-templates') continue;
            for (const template of field.type === 'array' ? (value as string[]) : [value]) {
              if (typeof template !== 'string' || !template) throw Error('INVALID_TEMPLATE ' + k);
              const role = definition(c, { template }),
                model = modelFor(c, role);
              rt?.checkModel(model);
              if (model.tools === false) throw Error('TOOLS_NOT_SUPPORTED ' + template);
              binding(role, model, toolRegistry);
            }
          }
        },
      };
    }
    throw Error('UNKNOWN_HANDLER ' + node.config.name);
  };
  return handler;
}
export function checkGraph(c: Catalog, g: Graph, ext: Extensions, rt?: Runtime) {
  return validate(g, handlers(c, ext, rt), ext.records);
}
export function checkGraphMode(
  c: Catalog,
  g: Graph,
  ext: Extensions,
  rt?: Runtime,
  mode: 'run' | 'draft' = 'run',
) {
  return validate(g, handlers(c, ext, rt), ext.records, 'root', mode);
}
export function types(ext: Extensions): NodeType[] {
  const titles: Partial<Record<Kind, string>> = {
    start: '入口',
    end: '出口',
    condition: '条件',
    agent: 'Agent',
    subgraph: '子图',
    input: '用户输入',
    file: '文件',
    directory: '目录',
    text: '文本',
    template: '文本模板',
    result: '结果展示',
    concat: '文本拼接',
    extract: 'JSON 提取',
    branch: '分支',
    merge: '合并',
    wait: '等待',
    loop: '循环',
    question: '提问',
    confirm: '人工确认',
  };
  const implemented: Kind[] = ['start', 'end', 'condition', 'agent', 'subgraph'];
  const base: NodeType[] = [
    { type: 'input', name: 'input', title: '用户输入', version: 1, inputs: {}, outputs: { value: 'String' } },
    { type: 'file', name: 'file', title: '文件', version: 1, inputs: {}, outputs: { value: 'File' } },
    { type: 'directory', name: 'directory', title: '目录', version: 1, inputs: {}, outputs: { value: 'Directory' } },
    { type: 'text', name: 'text', title: '文本', version: 1, inputs: {}, outputs: { text: 'String' } },
    { type: 'template', name: 'template', title: '文本模板', version: 1, inputs: {}, outputs: { text: 'String' } },
    { type: 'result', name: 'result', title: '结果展示', version: 1, inputs: { text: 'String?', data: 'JSON?' }, outputs: {} },
    { type: 'concat', name: 'concat', title: '文本拼接', version: 1, inputs: { a: 'String', b: 'String' }, outputs: { text: 'String' } },
    { type: 'extract', name: 'extract', title: 'JSON 提取', version: 1, inputs: { value: 'JSON' }, outputs: { value: 'JSON', text: 'String' } },
    { type: 'branch', name: 'branch', title: '分支', version: 1, inputs: { value: 'JSON' }, outputs: { value: 'JSON', result: 'String' } },
    { type: 'merge', name: 'merge', title: '合并', version: 1, inputs: { a: 'String?', b: 'String?' }, outputs: { a: 'String?', b: 'String?' } },
    { type: 'wait', name: 'wait', title: '等待', version: 1, inputs: { a: 'String?', b: 'String?' }, outputs: { a: 'String?', b: 'String?' } },
    { type: 'loop', name: 'loop', title: '循环', version: 1, inputs: { a: 'String?', b: 'String?' }, outputs: { a: 'String?', b: 'String?' } },
    { type: 'question', name: 'question', title: '提问', version: 1, inputs: {}, outputs: { answer: 'String' } },
    { type: 'confirm', name: 'confirm', title: '人工确认', version: 1, inputs: {}, outputs: { confirmed: 'Boolean', answer: 'String' } },
  ];
  const result: NodeType[] = kinds
    .filter((type) => implemented.includes(type))
    .map((type) => ({
      type,
      name: type,
      title: titles[type]!,
      version: 1,
      inputs: type === 'agent' ? ({ task: 'String' } as Ports) : {},
      outputs: type === 'agent' ? ({ text: 'String', data: 'JSON' } as Ports) : {},
    }));
  // The base-node handlers and engine support exist, but the editor still has to grow the
  // node-specific forms, constant/edge switching and run form UI before exposing them here.
  void base;
  for (const d of toolRegistry.definitions())
    if (d.name !== 'shell_stop')
      result.push({
        type: 'tool',
        name: d.name,
        title: d.name,
        version: 1,
        inputs: {},
        outputs: { result: 'JSON', text: 'String' },
        form: d.parameters,
      });
  for (const [name, m] of Object.entries(ext.modules?.() ?? {}))
    result.push({
      type: 'module',
      name,
      title: m.title ?? name,
      version: m.version,
      form: m.form,
      defaults: Object.fromEntries(
        Object.entries(m.form ?? {}).map(([key, field]) => [key, (field as Values).default]),
      ),
      ...m.ports({}),
    });
  return result;
}
