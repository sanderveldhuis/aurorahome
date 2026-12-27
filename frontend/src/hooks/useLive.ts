import { websocket } from 'glidelite/frontend';
import {
  useEffect,
  useState
} from 'react';
import {
  isLiveMessage,
  type LivePoint,
  type Snapshot
} from '../../../shared/types.ts';

const HISTORY_INTERVAL_MS = 10000;
const HISTORY_POINTS = 720;

/**
 * @brief Subscribes to the live stream
 * @details Reconnects with a back-off when the connection drops
 * @returns An object containing the current snapshot, the history of live points, and the connection status
 */
function useLive(): { snapshot: Snapshot | null; history: LivePoint[]; connected: boolean; } {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [history, setHistory] = useState<LivePoint[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let ws: WebSocket | undefined;
    let timer: number | undefined;
    let running = true;
    let retryMs = 1000;

    const connect = () => {
      ws = websocket('/live');
      ws.onopen = () => {
        setConnected(true);
        retryMs = 1000;
      };
      ws.onmessage = event => {
        const message: unknown = JSON.parse(String(event.data));
        if (!isLiveMessage(message)) {
          return;
        }
        if (message.type === 'history') {
          setHistory(message.points);
          return;
        }
        const s = message.snapshot;
        setSnapshot(s);
        const balance = s.balance;
        if (balance !== null) {
          setHistory(previous => {
            const last = previous[previous.length - 1];
            if (last !== undefined && s.timestamp - last.t < HISTORY_INTERVAL_MS) {
              return previous;
            }
            return [...previous, { t: s.timestamp, homeW: balance.homeW, gridW: balance.gridW, productionW: balance.productionW }].slice(-HISTORY_POINTS);
          });
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (running) {
          timer = setTimeout(connect, retryMs);
          retryMs = Math.min(retryMs * 2, 15000);
        }
      };
    };

    connect();

    return () => {
      running = false;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return { snapshot, history, connected };
}

export default useLive;
