import {
  baseType,
  checkValue,
  publicInputs,
  shape,
  type Describe,
  type Graph,
  type Node,
  type Ports,
  type Values,
} from './graph';

export type RunInput = {
  key: string;
  node: string;
  port: string;
  name: string;
  description?: string;
  type: string;
  required: boolean;
  defaultValue?: unknown;
  order: number;
  source: 'start' | 'input';
};

/**
 * 运行表单汇总顶层入口节点和公开输入节点。入口端口保持原名，
 * 公开输入节点在同名或与入口冲突时使用 `节点标识.名称` 消歧。
 */
export function runInputs(
  graph: Graph,
  describe: Describe,
  records: Record<string, (v: unknown) => boolean> = {},
): RunInput[] {
  if (!Array.isArray(graph?.nodes)) throw Error('INVALID_GRAPH');
  const starts = graph.nodes.filter((n) => n.type === 'start');
  if (starts.length > 1) throw Error('INVALID_ENDPOINTS');
  const start = starts[0];
  const inputs: RunInput[] = [];
  const ports = (start?.config.outputs as Ports) ?? {};
  const taken = new Set<string>();
  let index = 0;
  for (const [port, type] of Object.entries(ports)) {
    inputs.push({
      key: port,
      node: start!.id,
      port,
      name: port,
      type,
      required: !type.endsWith('?'),
      order: index++,
      source: 'start',
    });
    taken.add(port);
  }
  const nodes = graph.nodes.filter((n) => publicInputs.includes(n.type));
  const names = new Map<string, number>();
  for (const n of nodes) {
    const base = inputName(n);
    names.set(base, (names.get(base) ?? 0) + 1);
  }
  for (const n of nodes) {
    const s = shape(n, describe);
    const port = Object.keys(s.outputs)[0];
    if (!port) throw Error('INVALID_INPUT_NODE ' + n.id);
    const base = inputName(n),
      type = s.outputs[port];
    const key = taken.has(base) || (names.get(base) ?? 0) > 1 ? n.id + '.' + base : base;
    taken.add(base);
    inputs.push({
      key,
      node: n.id,
      port,
      name: base,
      description: typeof n.config.description === 'string' ? n.config.description : undefined,
      type,
      required: n.config.required !== false && !type.endsWith('?'),
      defaultValue: n.config.defaultValue,
      order: Number.isFinite(n.config.order) ? Number(n.config.order) : index++,
      source: 'input',
    });
  }
  return inputs
    .map((item, position) => ({ item, position }))
    .sort((a, b) => a.item.order - b.item.order || a.position - b.position)
    .map(({ item }) => item);
}

function inputName(n: Node) {
  return String(n.config.name ?? n.label ?? n.id).trim() || n.id;
}

/**
 * 校验一次运行的表单值，并把公开输入注入本次运行使用的图副本。
 * 原图和保存的默认值不被修改；未提供的必填项直接拒绝启动。
 */
export function prepareRun(
  graph: Graph,
  describe: Describe,
  records: Record<string, (v: unknown) => boolean>,
  values: Values = {},
) {
  const form = runInputs(graph, describe, records);
  const allowed = new Set(form.map((f) => f.key));
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('INVALID_VALUES');
  for (const key of Object.keys(values)) if (!allowed.has(key)) throw Error('UNDECLARED_PORT ' + key);
  const next = structuredClone(graph);
  const input: Values = {};
  const resolved: Values = {};
  for (const field of form) {
    const provided = Object.hasOwn(values, field.key);
    const raw = provided ? values[field.key] : field.defaultValue;
    const empty = raw === undefined || raw === null || raw === '';
    if (empty) {
      if (field.required) throw Error('MISSING_REQUIRED_INPUT ' + field.name);
      continue;
    }
    checkValue(field.key, field.type, raw, records);
    if (field.source === 'start') input[field.port] = raw;
    else {
      const node = next.nodes.find((n) => n.id === field.node)!;
      node.config = { ...node.config, value: raw };
    }
    resolved[field.key] = raw;
  }
  return { graph: next, input, form, resolved };
}

export const inputValue = (node: Node) =>
  node.config.value ?? node.config.defaultValue ?? (baseType(String(node.config.type ?? 'String')) === 'String' ? '' : undefined);
