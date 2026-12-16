import { randomUUID } from 'node:crypto';
import { commit, type Invocation } from '@weave/agent-node';
import { define, fail, ok, schema, type Tool } from '@weave/tool';
import type { Decision } from '../multi-agent-debate';
export type Ref = { id: string; version: number };
type Section = { id: string; order: number; title: string; markdown: string };
type Requirement = { id: string; text: string; sectionId: string };
type Criterion = { id: string; text: string; requirementIds: string[] };
type Base = Ref & { title: string; sections: Section[] };
export type RequirementSpec = Base & {
  kind: 'requirement';
  requirements: Requirement[];
  decisions: Decision[];
};
export type DesignSpec = Base & { kind: 'design'; requirementSpec?: Ref; acceptanceCriteria: Criterion[] };
export type Spec = RequirementSpec | DesignSpec;
export const ref = ({ id, version }: Ref): Ref => ({ id, version });
export const validRef = (v: any): v is Ref =>
  !!v &&
  typeof v.id === 'string' &&
  /^[a-z0-9-]+$/i.test(v.id) &&
  Number.isSafeInteger(v.version) &&
  v.version > 0;
const filled = (value: unknown) => typeof value === 'string' && !!value.trim();
const text = { type: 'string', pattern: '\\S' };
function validIds(rows: { id: string }[]) {
  return (
    Array.isArray(rows) &&
    rows.length &&
    rows.every((row) => filled(row?.id)) &&
    new Set(rows.map((row) => row.id)).size === rows.length
  );
}
export function checkSpec(s: Spec, req?: RequirementSpec) {
  if (
    !validRef(s) ||
    !filled(s.title) ||
    !validIds(s.sections) ||
    s.sections.some((x, i) => x.order !== i + 1 || !filled(x.title) || !filled(x.markdown))
  )
    throw Error('INVALID_SECTIONS');
  if (s.kind === 'requirement') {
    if (
      !validIds(s.requirements) ||
      s.requirements.some((r) => !filled(r.text) || !s.sections.some((x) => x.id === r.sectionId))
    )
      throw Error('INVALID_REQUIREMENT_REFERENCE');
    return;
  }
  if (s.kind !== 'design' || !validIds(s.acceptanceCriteria)) throw Error('MISSING_ACCEPTANCE_CRITERIA');
  if (
    req
      ? !s.requirementSpec || req.id !== s.requirementSpec.id || req.version !== s.requirementSpec.version
      : s.requirementSpec
  )
    throw Error('WRONG_REQUIREMENT_VERSION');
  const ids = new Set(req?.requirements.map((r) => r.id)),
    remaining = new Set(ids);
  for (const ac of s.acceptanceCriteria) {
    if (
      !filled(ac.text) ||
      !Array.isArray(ac.requirementIds) ||
      (req && !ac.requirementIds.length) ||
      new Set(ac.requirementIds).size !== ac.requirementIds.length
    )
      throw Error('INVALID_CRITERION');
    for (const id of ac.requirementIds) {
      if (!ids.has(id)) throw Error('UNKNOWN_REQUIREMENT ' + id);
      remaining.delete(id);
    }
  }
  if (remaining.size) throw Error('UNCOVERED_REQUIREMENTS ' + [...remaining].join(','));
}
export function importDesign(title: string, markdown: string, criteria: string[]): DesignSpec {
  if (!Array.isArray(criteria)) throw Error('MISSING_ACCEPTANCE_CRITERIA');
  const s: DesignSpec = {
    kind: 'design',
    id: randomUUID(),
    version: 1,
    title,
    sections: [{ id: 'S1', order: 1, title: '设计', markdown }],
    acceptanceCriteria: criteria.map((text, i) => ({ id: 'AC-' + (i + 1), text, requirementIds: [] })),
  };
  checkSpec(s);
  return s;
}
export type Draft = {
  sections: Section[];
  requirements: Requirement[];
  criteria: Criterion[];
  serial: number;
  item: number;
};
export function draft(previous?: RequirementSpec): Draft {
  const sections = structuredClone(previous?.sections ?? []),
    requirements = structuredClone(previous?.requirements ?? []);
  return {
    sections,
    requirements,
    criteria: [],
    serial: Math.max(0, ...sections.map((s) => Number(s.id.slice(1)))),
    item: Math.max(0, ...requirements.map((r) => Number(r.id.slice(2)))),
  };
}
export function specTools(
  inv: Invocation,
  d: Draft,
  v: Ref,
  decisions: Decision[],
  req?: RequirementSpec,
): Tool[] {
  const kind = req ? 'design' : 'requirement';
  const sections = d.sections;
  const order = { type: 'integer', minimum: 1 };
  function reorder() {
    sections.forEach((s, i) => (s.order = i + 1));
  }
  function body() {
    const step = inv.requests.at(-1);
    if (
      step?.batch?.entries.filter(
        (e) =>
          ['submit_section', 'update_section'].includes(e.call.name) &&
          (e.call.arguments as any)?.moveOnly !== true,
      ).length !== 1
    )
      return fail('AMBIGUOUS_SECTION_BODY', '一条回复只能提交或改写一章，请逐章操作。');
    const md = step.reply?.text;
    return md?.trim()
      ? md
      : fail(
          'EMPTY_SECTION_BODY',
          '本次只收到了工具调用。下一条回复请先直接输出章节 Markdown 段落，紧接着在同一条回复末尾调用章节工具。工具调用之前必须已有普通文本，标题参数、推理和上一步的正文均不计入。请勿重复发送空调用。',
        );
  }
  const tools: Tool[] = [
    define(
      'submit_section',
      '先用普通文本写一段完整的 Markdown，再在本条回复末尾调用本工具保存该段。没有前置正文会报错。一次只交一章。',
      schema({ title: text, order }, ['title']),
      ({ title, order = sections.length + 1 }) => {
        const markdown = body();
        if (typeof markdown !== 'string') return markdown;
        if (order > sections.length + 1) return fail('INVALID_ORDER');
        const id = 'S' + ++d.serial;
        sections.splice(order - 1, 0, { title, order, id, markdown });
        reorder();
        return ok({ id, order });
      },
    ),
    define(
      'update_section',
      '按 ID 用同响应正文替换章节。只调整标题或顺序时设 moveOnly。',
      schema({ id: text, title: text, order, moveOnly: { type: 'boolean' } }, ['id']),
      ({ id, title, order, moveOnly }) => {
        const idx = sections.findIndex((x) => x.id === id);
        if (idx < 0 || order > sections.length) return fail('INVALID_SECTION');
        const s = sections[idx],
          markdown = moveOnly ? s.markdown : body();
        if (typeof markdown !== 'string') return markdown;
        sections.splice(idx, 1);
        sections.splice((order ?? s.order) - 1, 0, { ...s, title: title ?? s.title, markdown });
        reorder();
        return ok({ id });
      },
    ),
    define(
      'remove_section',
      '按 ID 删除草稿章节，发布前须修复失效的需求引用。',
      schema({ id: text }),
      ({ id }) => {
        const i = sections.findIndex((s) => s.id === id);
        if (i < 0) return fail('INVALID_SECTION');
        sections.splice(i, 1);
        reorder();
        return ok({ id });
      },
    ),
    define('list_sections', '查看本稿章节、条目和引用对象。', schema({}), () =>
      ok({ draft: d, source: req?.requirements }),
    ),
    ...(req
      ? [
          define<any>(
            'add_acceptance_criterion',
            '登记可观察的验收条件和适用的需求 ID。传 id 可修订。',
            schema(
              {
                text,
                requirementIds: { type: 'array', items: text, minItems: 1, uniqueItems: true },
                id: text,
              },
              ['text', 'requirementIds'],
            ),
            ({ id, text, requirementIds }) => {
              if (!requirementIds.every((id: string) => req.requirements.some((r) => r.id === id)))
                return fail('UNKNOWN_REQUIREMENT');
              const prior = d.criteria.find((a) => a.id === id);
              if (id && !prior) return fail('INVALID_CRITERION');
              if (prior) Object.assign(prior, { text, requirementIds });
              else d.criteria.push({ id: 'AC-' + ++d.item, text, requirementIds });
              return ok(prior ?? d.criteria.at(-1));
            },
          ),
        ]
      : [
          define<any>(
            'add_requirement',
            '登记需求和章节 ID。传已存在的 id 修订需求。',
            schema({ text, sectionId: text, id: text }, ['text', 'sectionId']),
            ({ id, text, sectionId }) => {
              if (!sections.some((s) => s.id === sectionId)) return fail('INVALID_SECTION');
              const prior = d.requirements.find((r) => r.id === id);
              if (id && !prior) return fail('UNKNOWN_REQUIREMENT');
              if (prior) Object.assign(prior, { text, sectionId });
              else d.requirements.push({ id: 'R-' + ++d.item, text, sectionId });
              return ok(prior ?? d.requirements.at(-1));
            },
          ),
          define<any>('remove_requirement', '删除已失效的需求。', schema({ id: text }), ({ id }) => {
            const i = d.requirements.findIndex((r) => r.id === id);
            if (i < 0) return fail('UNKNOWN_REQUIREMENT');
            d.requirements.splice(i, 1);
            return ok({ id });
          }),
        ]),
    define(
      'finalize_' + kind + '_spec',
      '校验并发布本次正式版本，成功后自然结束调用。',
      schema({ title: text }),
      ({ title }, call) => {
        if (!req && !inv.commits.discussion) return fail('DISCUSSION_REQUIRED');
        const s: Spec = req
          ? {
              ...v,
              title,
              sections,
              kind: 'design',
              acceptanceCriteria: d.criteria,
              requirementSpec: ref(req),
            }
          : { ...v, title, sections, kind: 'requirement', requirements: d.requirements, decisions };
        try {
          checkSpec(s, req);
        } catch (e) {
          return fail((e as Error).message);
        }
        const saved = commit(inv, kind, call.key, s);
        return saved.status === 'success' ? ok(v) : saved;
      },
    ),
  ];
  return tools.map((t) => ({
    ...t,
    execute: (args, c) => (inv.commits[kind] ? fail('ALREADY_COMMITTED') : t.execute(args, c)),
  }));
}
export function renderSpec(s: Spec) {
  const content = ['# ' + s.title, ...s.sections.map((x) => '## ' + x.title + '\n\n' + x.markdown)];
  if (s.kind === 'requirement') {
    content.push(
      '## 需求条目',
      ...s.requirements.map((r) => '- ' + r.id + ' (' + r.sectionId + ') ' + r.text),
    );
    if (s.decisions.length) content.push('## 用户决定', ...s.decisions.map((d) => '- ' + d.text));
  } else
    content.push(
      '## 验收条件',
      ...s.acceptanceCriteria.map(
        (a) =>
          '- ' +
          a.id +
          ' ' +
          a.text +
          (a.requirementIds.length ? ' (' + a.requirementIds.join(', ') + ')' : ''),
      ),
    );
  return content.join('\n\n') + '\n';
}
