import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFragment, discussionGroups } from '../src/conversation/discussionRows';

test('提前建题、重命名、独立审查复用 T1 时，各条发言保留原议题归属', () => {
  const row = (id: string, type: string, discussion?: string, topic?: string, text?: string) => ({
    id,
    type,
    time: '',
    nodeInvocationId: 'node',
    detail: { discussion, topic, text },
  });
  const groups = discussionGroups([
    row('1', 'discussion.topic', 'a', 'T1', '保存'),
    row('2', 'discussion.topic', 'a', 'T2', '读取'),
    row('3', 'discussion.topic', 'a', 'T1', '写入'),
    row('4', 'discussion.speech', 'a', 'T1'),
    row('5', 'discussion.speech', 'a', 'T2'),
    row('6', 'discussion.summary', 'a'),
    row('7', 'discussion.topic', 'b', 'T1', '核验'),
    row('8', 'review.result'),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.title, g.rows.map((r) => r.id)]),
    [
      ['写入', ['1', '3', '4']],
      ['读取', ['2', '5', '6']],
      ['核验', ['7', '8']],
    ],
  );
});

test('同一调用的重试片段不会拼接上次正文，非公开请求不继承公开角色', () => {
  const publicSpeaker = { discussion: 's', role: '审查', nodeInvocationId: 'n', topic: 'T1' };
  const first = appendFragment({}, 'one', { requestId: '1', text: '发', publicSpeaker });
  const second = appendFragment(first, 'one', { requestId: '1', text: '言', publicSpeaker });
  assert.equal(second.one.text, '发言');
  const retry = appendFragment(second, 'one', { requestId: '2', text: '新请求' });
  assert.deepEqual(retry.one, { requestId: '2', text: '新请求' });
  const other = appendFragment(second, 'two', { requestId: '3', text: '另一调用' });
  assert.equal(other.one.text, '发言');
});
