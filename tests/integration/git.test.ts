import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { repositoryFixture } from '../fixtures/git';
import { environment } from '../fixtures/business';
import {
  repository,
  createTree,
  merge,
  collect,
  cleanup,
  treeFor,
  reduceInputs,
  verifyTree,
  type Mutate,
} from '@weave/workflow-modules/task-execution';
const mutate: Mutate = async (_t, _s, execute, verify) => {
  let error;
  try {
    await execute();
  } catch (e) {
    error = e;
  }
  const proof = await verify();
  if (!proof) throw error ?? Error('MISSING_PROOF');
  return proof;
};
test('真实仓库有中文与空格，菱形前置提交去重，清理复核引用和未跟踪文件', async (t) => {
  const { s, dir, root } = environment(t, []);
  const { base, git } = repositoryFixture(dir);
  const repo = (await repository(dir)).base!;
  const create = async (id: string) => {
    const tr = treeFor(repo, 'run', 'plan', 1, id, join(root, 'tmp'));
    await createTree(tr, mutate);
    return tr;
  };
  const a = await create('T1');
  writeFileSync(join(a.path, '保存.ts'), 'save');
  await collect(a, mutate, ['保存.ts']);
  const [b, c] = await Promise.all(
    ['T2', 'T3'].map(async (id) => {
      const tree = await create(id);
      await merge(tree, [a.head], mutate);
      assert.equal(readFileSync(join(tree.path, '保存.ts'), 'utf8'), 'save');
      writeFileSync(join(tree.path, id), id);
      await collect(tree, mutate, [id]);
      return tree;
    }),
  );
  const d = await create('T4');
  const shas = [a.head, b.head, c.head, b.head];
  assert.deepEqual(await reduceInputs(repo, shas), [b.head, c.head]);
  await merge(d, shas, mutate);
  assert.equal(d.merges.length, 2);
  assert.ok(existsSync(join(d.path, 'T2')) && existsSync(join(d.path, 'T3')));
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.equal(await cleanup(b, { branch: 'main', sha: base }, mutate, true), false);
  const deliver = { branch: d.branch, sha: d.head };
  writeFileSync(join(c.path, '用户文件'), '保留');
  assert.equal(await cleanup(c, deliver, mutate, true), false);
  assert.equal(await cleanup(b, deliver, mutate, false), false);
  assert.equal(await cleanup(b, deliver, mutate, true), true);
  assert.ok(!existsSync(b.path));
  assert.equal(await verifyTree(d, d.head), d.head);
  await s.close();
});
test('合并冲突记录实际路径并保留现场，不能误报集成成功', async (t) => {
  const { s, dir, root } = environment(t, []);
  repositoryFixture(dir);
  const repo = (await repository(dir)).base!;
  const make = (id: string) => treeFor(repo, 'test', 'fixture', 1, id, join(root, 'trees'));
  const a = make('T1'),
    b = make('T2'),
    dest = make('integration');
  for (const tree of [a, b, dest]) await createTree(tree, mutate);
  for (const tree of [a, b]) {
    writeFileSync(join(tree.path, 'note.txt'), tree.task);
    await collect(tree, mutate, ['note.txt']);
  }
  assert.equal(await merge(dest, [a.head, b.head], mutate), b.head);
  assert.deepEqual(dest.conflicts, ['note.txt']);
  assert.ok(existsSync(dest.path));
  assert.equal(readFileSync(join(dir, 'note.txt'), 'utf8'), '旧标题\n');
  await s.close();
});
