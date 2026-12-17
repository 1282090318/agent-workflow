import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, relative, dirname, sep } from 'node:path';
import ts from 'typescript';
const rules = {
  web: ['client'],
  client: ['core'],
  server: ['core'],
  core: ['workflow', 'workflow-modules', 'llm-api', 'context', 'agent-node', 'tool', 'tool-file', 'tool-ask-user', 'tool-shell', 'tool-agent-manage', 'dao', 'log'],
  workflow: [],
  'workflow-modules': ['workflow', 'agent-node', 'tool', 'tool-file'],
  'agent-node': ['context', 'tool', 'llm-api'],
  context: ['llm-api'],
  'tool-ask-user': ['tool'],
  'tool-agent-manage': ['tool'],
  'tool-file': ['tool'],
  'tool-shell': ['tool'],
  'llm-api': [],
  tool: [],
  dao: [],
  log: [],
};
for (const base of ['packages', 'apps']) {
  if (!existsSync(base)) continue;
  for (const name of readdirSync(base)) {
    const dir = join(base, name);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (
      !rules[name] ||
      pkg.name !== '@weave/' + name ||
      !pkg.private ||
      pkg.type !== 'module' ||
      !existsSync(join(dir, 'README.md'))
    )
      throw Error(dir + ' 需要私有 ESM 配置及包文档');
    for (const path of Object.values(pkg.exports))
      if (!existsSync(join(dir, path))) throw Error(dir + ' 导出不存在 ' + path);
    for (const file of readdirSync(join(dir, 'src'), { recursive: true })) {
      if (!/\.[cm]?[tj]sx?$/.test(file)) continue;
      const path = join(dir, 'src', file);
      const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node) => {
        const literal =
          ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
            ? node.moduleSpecifier
            : ts.isCallExpression(node) &&
                (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                  node.expression.getText() === 'require')
              ? node.arguments[0]
              : ts.isImportTypeNode(node)
                ? node.argument.literal
                : undefined;
        if (literal && ts.isStringLiteral(literal)) {
          const spec = literal.text;
          const fail = () => {
            throw Error(path + ' 非法依赖 ' + spec);
          };
          if (spec.startsWith('.') || spec.startsWith('/')) {
            if (relative(dir, resolve(dirname(path), spec)).split(sep)[0] === '..') fail();
          } else if (spec.startsWith('@weave/')) {
            const [, dep, ...rest] = spec.split('/');
            if (!rules[name].includes(dep) || !pkg.dependencies['@weave/' + dep] || rest.includes('src'))
              fail();
            if (name === 'client' && (!node.importClause?.isTypeOnly || spec !== '@weave/core/public')) fail();
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
}
