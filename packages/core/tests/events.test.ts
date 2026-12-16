import { EventEmitter } from 'node:events';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { Database } from '@weave/dao';
import { Events } from '../src/events';
class Sink extends EventEmitter {
  frames: string[] = [];
  blocked = false;
  ended = false;
  writeHead() {}
  flushHeaders() {}
  write(frame: string) {
    this.frames.push(frame);
    return !this.blocked;
  }
  end() {
    this.ended = true;
  }
  drain() {
    this.blocked = false;
    this.emit('drain');
  }
  ids() {
    return this.frames.flatMap((f) => (f.startsWith('id: ') ? [Number(f.split('\n')[0].slice(4))] : []));
  }
}
function fixture(t: TestContext, capacity = 512) {
  const db = new Database();
  const stream = new Events(db, capacity);
  t.after(() => {
    stream.close();
    db.close();
  });
  let expectedVersion = 0;
  const send = () =>
    stream.publish(
      db.save({
        id: 'r',
        expectedVersion: expectedVersion++,
        status: 'running',
        type: 'run.updated',
        ready: [],
        summary: {},
        snapshot: {},
      }).event,
    );
  const open = (after: number, slow = false) => {
    const sink = new Sink();
    sink.blocked = slow;
    stream.subscribe('r', after, sink as unknown as Response);
    return sink;
  };
  return { send, open, stream };
}
test('补读超过一页时加入的新事件排在高水位之后，没有重复和缺号', (t) => {
  const { send, open } = fixture(t);
  for (let i = 0; i < 135; i++) send();
  const sink = open(0, true);
  assert.deepEqual(sink.ids(), [1]);
  send();
  send();
  sink.drain();
  send();
  assert.deepEqual(
    sink.ids(),
    Array.from({ length: 138 }, (_, i) => i + 1),
  );
  const invalid = open(200);
  assert.equal(invalid.ended, true);
  assert.match(invalid.frames[0], /snapshot.required/);
});
test('慢连接提示瞬时缺口，持久队列满则按最后序号重连，独立订阅不受影响', (t) => {
  const { send, open, stream } = fixture(t, 2);
  send();
  const slow = open(1, true),
    fast = open(1);
  const delta = () => stream.publish({ runId: 'r', type: 'stream.delta', payload: { invocationId: 'x' } });
  delta();
  delta();
  delta();
  delta();
  slow.drain();
  assert.match(slow.frames.at(-1)!, /^event: stream.gap/);
  assert.ok(fast.frames.every((f) => !f.includes('stream.gap')));
  slow.blocked = true;
  send();
  send();
  send();
  send();
  assert.equal(slow.ended, true);
  assert.deepEqual(slow.ids(), [2]);
  assert.deepEqual(open(2).ids(), [3, 4, 5]);
  assert.deepEqual(fast.ids(), [2, 3, 4, 5]);
});
