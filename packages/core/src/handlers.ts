import { binding } from '@weave/agent-node';
import { askUser, createFileTools, createShellTools } from '@weave/tools';
import { Registry } from '@weave/tool';
import {
  type Handler,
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

export type Extensions = {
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
    if (node.type === 'agent')
      return {
        version: 1,
        ports: () => ({ inputs: { task: 'String' }, outputs: { text: 'String', data: 'JSON' } }),
        validate(config) {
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
    if (node.type === 'module' && Object.hasOwn(modules, String(node.config.name)))
      return modules[String(node.config.name)];
    throw Error('UNKNOWN_HANDLER ' + node.config.name);
  };
  return handler;
}
export function checkGraph(c: Catalog, g: Graph, ext: Extensions, rt?: Runtime) {
  return validate(g, handlers(c, ext, rt), ext.records);
}
export function types(ext: Extensions): NodeType[] {
  const result: NodeType[] = kinds
    .filter((type) => type !== 'tool' && type !== 'module')
    .map((type) => ({
      type,
      name: type,
      title: { start: '入口', end: '出口', condition: '条件', agent: 'Agent', subgraph: '子图' }[type],
      version: 1,
      inputs: type === 'agent' ? ({ task: 'String' } as Ports) : {},
      outputs: type === 'agent' ? ({ text: 'String', data: 'JSON' } as Ports) : {},
    }));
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
