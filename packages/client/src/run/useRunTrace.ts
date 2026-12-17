import { useCallback, useEffect, useState } from 'react';
import type { Trace } from '@weave/core/public';
import { projects } from '../api/projects';
import { simpleError } from '../projects/logic';
import type { TraceQuery } from './types';

const PAGE = 100;
const MAX = 500;

/**
 * Fetch project run trace rows with the given filter. Live runs pass a changing refresh key so
 * appended rows show up; history runs keep a fixed key and read the run file once.
 */
export function useRunTrace(
  projectId: string,
  runId: string,
  query: TraceQuery,
  refreshKey = 0,
  enabled = true,
) {
  const [entries, setEntries] = useState<Trace[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [windowSize, setWindowSize] = useState(PAGE);
  const [reloadToken, bump] = useState(0);
  const filterKey = [query.node ?? '', query.invocation ?? '', query.evidence ?? ''].join('\u0000');

  useEffect(() => {
    setWindowSize(PAGE);
    setEntries([]);
    setMore(false);
    setError('');
  }, [projectId, runId, filterKey]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError('');
    projects
      .trace(
        projectId,
        runId,
        {
          ...(query.node ? { node: query.node } : {}),
          ...(query.invocation ? { invocation: query.invocation } : {}),
          ...(query.evidence ? { evidence: query.evidence } : {}),
          after: 0,
          limit: Math.min(MAX, windowSize),
        },
        controller.signal,
      )
      .then((page) => {
        if (!active) return;
        setEntries(page.entries);
        // The project trace endpoint caps a page at 500 rows; stop offering "load more" there.
        setMore(page.more && windowSize < MAX);
      })
      .catch((failure) => {
        if (!active || controller.signal.aborted) return;
        setError(simpleError(failure, '无法读取调用记录，请重试。'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
    // The three filter fields are represented by filterKey; refreshKey and reloadToken force a read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, runId, filterKey, windowSize, refreshKey, reloadToken, enabled]);

  const loadMore = useCallback(() => setWindowSize((size) => Math.min(MAX, size + PAGE)), []);
  const reload = useCallback(() => bump((token) => token + 1), []);
  return { entries, more, loading, error, loadMore, reload };
}
