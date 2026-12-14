// The settle-up search is exponential in the number of people with a balance; it runs here so the page stays responsive.
import { settleUp } from '../../../shared/src/settle';

self.onmessage = (ev: MessageEvent<{ bal: [string, number][]; order: string[] }>) => {
  postMessage(settleUp(new Map(ev.data.bal), ev.data.order));
};
