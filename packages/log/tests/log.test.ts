import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagnostics, redactor, usage } from '@weave/log';
test('跨块标记、认证头、续传块和实际用量', () => {
  const r = redactor(['private-marker']);
  const s = r.stream();
  const text =
    ['a pri', 'vate-mar', 'ker b\\nAuthor', 'ization: Bearer secret', '\\n']
      .map((x) => s.write(x.replaceAll('\\n', '\n')))
      .join('') + s.end();
  assert.doesNotMatch(text, /private|marker|secret/);
  assert.deepEqual(r.clean([{ type: 'provider-data', data: 'no' }, { text: 'ok' }]), [{ text: 'ok' }]);
  assert.equal(usage([{ usage: { input: 4, output: 0 } }, {}]).incomplete, true);
});
test('轮转只清理自己的文件', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = diagnostics(dir, { known: ['private-marker'], maxFile: 240, maxTotal: 480 });
  for (let i = 0; i < 20; i++) write('INFO', 'request', { run: i, detail: 'private-marker' });
  const output = readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('');
  assert.ok(output.length <= 480);
  assert.match(output, /"run":19/);
  assert.doesNotMatch(output, /private-marker/);
});
