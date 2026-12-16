import { workerData, parentPort } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';
const { search } = await tsImport('./search.ts', import.meta.url);
try {
  parentPort.postMessage({ page: await search(...workerData) });
} catch (e) {
  parentPort.postMessage({ error: e.code ?? e.message });
}
