import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Snapshot } from '@weave/core/public';
import RunContexts from '../src/run/RunContexts';
import { runTabs } from '../src/run/runLogic';
import type { RunSnapshot } from '../src/run/types';

const snapshot = (over: Partial<Snapshot> = {}): RunSnapshot => ({
  id: 'run-1',
  version: 2,
  lastEventSeq: 2,
  status: 'completed',
  title: '一次运行',
  workspaceId: 'project-1',
  workflowId: 'wf-1',
  createdAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:01:00.000Z',
  pending: 0,
  usage: { input: 0, output: 0, cachedInput: 0, incomplete: false, cacheUnknown: false },
  discussion: [],
  specifications: [],
  workflow: { name: '流程', graph: { nodes: [], edges: [] } },
  workflowVersion: 2,
  workspace: { name: '工程', path: '/tmp/project-1', grants: {} },
  graph: { id: 'root', status: 'completed', history: [], graph: { nodes: [], edges: [] }, slots: [] },
  interactions: [],
  operations: [],
  actions: [],
  artifacts: [],
  live: true,
  ...over,
});

test('运行上下文页只读展示池摘要、警告与条目', () => {
  const html = renderToStaticMarkup(
    createElement(RunContexts, {
      view: snapshot({
        contexts: [
          {
            id: 'notes',
            name: '共享笔记',
            scope: 'project',
            capacity: 200,
            entries: [
              {
                id: 'e1',
                version: 1,
                text: '分析结论：先去掉首尾空白',
                writer: '分析者',
                source: 'final_reply',
                createdAt: '2026-12-18T00:00:01.000Z',
                pinned: true,
              },
            ],
            warning: 'OVER_CAPACITY',
          },
        ],
      }),
    }),
  );
  assert.match(html, /共享笔记/);
  assert.match(html, /工程/);
  assert.match(html, /1 条/);
  assert.match(html, /超出容量/);
  assert.match(html, /分析者/);
  assert.match(html, /最终回复/);
  assert.match(html, /分析结论：先去掉首尾空白/);
});

test('运行上下文页按请求列出实际注入文本', () => {
  const html = renderToStaticMarkup(
    createElement(RunContexts, {
      view: snapshot({
        contextInjections: [
          {
            invocationId: 'inv-1',
            agent: '开发者',
            requestId: 'req-1',
            step: 1,
            at: '2026-12-18T00:00:02.000Z',
            estimate: 128,
            entries: [{ poolId: 'notes', text: '分析结论：先去掉首尾空白' }],
          },
        ],
      }),
    }),
  );
  assert.match(html, /开发者/);
  assert.match(html, /第 1 步/);
  assert.match(html, /估算 128 Token/);
  assert.match(html, /池 notes/);
  assert.match(html, /分析结论：先去掉首尾空白/);
});

test('有上下文池或注入时才出现上下文页签', () => {
  assert.deepEqual(runTabs(snapshot()), ['canvas', 'logs', 'frames']);
  assert.deepEqual(
    runTabs(
      snapshot({
        contexts: [
          {
            id: 'notes',
            name: '共享笔记',
            scope: 'run',
            capacity: 100,
            entries: [],
          },
        ],
      }),
    ),
    ['canvas', 'logs', 'contexts', 'frames'],
  );
  assert.ok(
    runTabs(
      snapshot({
        contextInjections: [
          {
            invocationId: 'inv-1',
            agent: '开发者',
            requestId: 'req-1',
            step: 1,
            at: '',
            entries: [],
          },
        ],
      }),
    ).includes('contexts'),
  );
});
