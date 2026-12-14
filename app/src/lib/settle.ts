import type { Transfer } from '@pocket/shared';

export function settleInWorker(bal: Map<string, number>, order: string[]): Promise<Transfer[]> {
  const w = new Worker(new URL('../workers/settle.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (ev) => {
      resolve(ev.data as Transfer[]);
      w.terminate();
    };
    w.onerror = (e) => {
      reject(new Error(e.message));
      w.terminate();
    };
    w.postMessage({ bal: [...bal], order });
  });
}
