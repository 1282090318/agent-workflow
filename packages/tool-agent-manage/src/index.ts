import { define, fail, ok, schema } from '@weave/tool';
type Scope = {
  owner: string;
  templates: string[];
  temporary?: boolean;
  members: string[];
  released: string[];
  create: (definition: { template?: string; role?: string }) => Promise<string> | string;
  stop: (id: string) => void | Promise<void>;
  release: (id: string) => void | Promise<void>;
};
export function agentManagement(scope: Scope) {
  const id = { type: 'string', minLength: 1 };
  return [
    define<{ template?: string; role?: string }>(
      'create_agent',
      '按授权模板或临时只读角色创建模块内实例',
      schema({ template: id, role: id }, []),
      async (definition) => {
        if (
          !!definition.template === !!definition.role ||
          (definition.template
            ? !scope.templates.includes(definition.template)
            : !scope.temporary || !definition.role?.trim())
        )
          return fail('FORBIDDEN');
        const id = await scope.create(definition);
        if (!id || id === scope.owner || scope.members.includes(id) || scope.released.includes(id))
          return fail('INVALID_INSTANCE');
        scope.members.push(id);
        return ok({ id });
      },
    ),
    ...(['stop', 'release'] as const).map((action) =>
      define<{ id: string }>(
        action + '_agent',
        action === 'stop' ? '停止当前调用' : '回收本模块的实例',
        schema({ id }),
        async ({ id }) => {
          if (id === scope.owner || !scope.members.includes(id)) return fail('FORBIDDEN');
          if (scope.released.includes(id))
            return action === 'release' ? ok({ id, released: true }) : fail('RELEASED');
          await scope[action](id);
          if (action === 'release') scope.released.push(id);
          return ok({ id });
        },
      ),
    ),
  ];
}
