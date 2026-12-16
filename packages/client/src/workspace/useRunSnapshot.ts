import { useEffect, useState } from 'react';
import type { Snapshot } from '@weave/core/public';
import { api, prefix } from '../api/index';
import { appendFragment, type Live } from '../conversation/discussionRows';

export function useRunSnapshot(id: string, changed: () => void) {
  const [view, set] = useState<Snapshot>();
  const [online, connect] = useState(false);
  const [loadingError, setLoadingError] = useState('');
  const [notice, notify] = useState('');
  const [refreshToken, bump] = useState(0);
  const [live, stream] = useState<Live>({});
  const [deliveryRevision, updateDelivery] = useState(0);
  const refresh = () => bump((v) => v + 1);
  useEffect(() => {
    let source: EventSource | undefined,
      removed = false,
      retry = 0,
      timer = 0,
      request = 0;
    async function load() {
      const current = ++request;
      try {
        const snap = await api.snapshot(id);
        if (removed || current !== request) return;
        set((old) => (old && old.version > snap.version ? old : snap));
        if (source?.readyState === EventSource.OPEN) connect(true);
        changed();
        if (!source) {
          let last = snap.lastEventSeq;
          source = new EventSource(prefix + 'runs/' + id + '/events?after=' + last);
          source.addEventListener('artifact.changed', () => void load());
          source.addEventListener('delivery.changed', () => updateDelivery((n) => n + 1));
          source.addEventListener('stream.delta', (e) => {
            const { invocationId, payload } = JSON.parse((e as MessageEvent).data).payload;
            if (payload.type === 'text' && payload.text)
              stream((old) => appendFragment(old, invocationId, payload));
          });
          source.addEventListener('workspace.policy', () => void load());
          source.onopen = () => {
            connect(true);
            setLoadingError('');
          };
          source.onerror = () => {
            if (removed) return;
            notify('实时预览可能有缺口，请以调用报告为准。');
            connect(false);
            stream({});
            source?.close();
            source = undefined;
            retry = window.setTimeout(load, 1200);
          };
          const event = (e: MessageEvent) => {
            if (e.type === 'stream.gap') {
              stream({});
              notify('部分实时内容未能显示，请以最终报告为准。');
              return;
            }
            if (e.type === 'snapshot.required') {
              connect(false);
              stream({});
              source?.close();
              source = undefined;
              void load();
              return;
            }
            const seq = Number(e.lastEventId);
            if (seq <= last) return;
            last = seq;
            if (!timer)
              timer = window.setTimeout(() => {
                ((timer = 0), (request = 0));
                void load();
              }, 80);
          };
          for (const name of [
            'snapshot.required',
            'stream.gap',
            'run.updated',
            'agent.created',
            'agent.injection',
            'node.ready',
            'node.completed',
            'node.waiting',
            'node.running',
            'node.failed',
            'node.checkpoint',
            'node.claimed',
            'node.expanded',
            'run.completed',
            'run.waiting',
            'run.running',
            'run.pausing',
            'run.paused',
            'run.cancelling',
            'run.cancelled',
            'run.failed',
            'run.blocked',
            'interaction.answered',
            'interaction.draft',
            'tool.checkpoint',
            'operation.intent',
            'operation.reconciled',
            'artifact.exported',
            'artifact.failed',
            'module.progress',
            'discussion.spoken',
            'requirements.proposed',
            'requirements.reviewed',
            'requirements.decision',
            'document.published',
            'integration.completed',
            'execution.reviewed',
            'execution.repair',
            'plan.approved',
            'plan.revised',
            'plan.amendment',
            'plan.repair',
            'git.cleanup',
            'git.resolved',
            'operation.confirmed',
            'node.blocked',
            'node.paused',
            'node.cancelled',
            'node.skipped',
            'subgraph.completed',
          ])
            source.addEventListener(name, event as EventListener);
        }
      } catch (e) {
        if (!removed && current === request) {
          source?.close();
          source = undefined;
          setLoadingError((e as Error).message);
          connect(false);
          stream({});
          clearTimeout(retry);
          retry = window.setTimeout(load, 3000);
        }
      }
    }
    void load();
    return () => {
      removed = true;
      source?.close();
      clearTimeout(retry);
      clearTimeout(timer);
    };
  }, [id, refreshToken]);
  return { view, online, notice, notify, live, deliveryRevision, refresh, loadingError };
}
