import {
  glconfig,
  ipc,
  log,
  websocket
} from 'glidelite/backend';
import { type WebSocket } from 'ws';
import {
  type AlertConfig,
  computeBalance,
  detectAlerts,
  type GroupConfig,
  TodayTracker
} from '../../shared/energy.ts';
import {
  type ClimateReading,
  type GroupsReading,
  isClimateReading,
  isGroupsReading,
  isMeterReading,
  isPresenceReading,
  type LiveMessage,
  type LivePoint,
  type MeterReading,
  type PresenceReading,
  type Snapshot
} from '../../shared/types.ts';

/*
 * Combines all worker publications into one snapshot per second and pushes it to every dashboard.
 */

const STALE_MS = 15000;
const HISTORY_INTERVAL_MS = 10000;
const HISTORY_POINTS = 720;

const groupConfigs = (glconfig.groups?.list ?? []) as GroupConfig[];
const alertConfig = glconfig.alerts as AlertConfig;
const sources = {
  meter: String(glconfig.meter?.source ?? 'none'),
  groups: String(glconfig.groups?.source ?? 'none'),
  presence: String(glconfig.presence?.source ?? 'none'),
  climate: String(glconfig.climate?.source ?? 'none')
};

const clients = new Set<WebSocket>();
const today = new TodayTracker();
const history: LivePoint[] = [];
let meter: MeterReading | null = null;
let groups: GroupsReading | null = null;
let presence: PresenceReading | null = null;
let climate: ClimateReading | null = null;

ipc.start('live', 'meter', 'groups', 'presence', 'climate');
ipc.to.meter.subscribe('meter', (_name, payload) => {
  if (isMeterReading(payload)) {
    meter = payload;
    today.addMeter(payload);
  }
});
ipc.to.groups.subscribe('groups', (_name, payload) => {
  if (isGroupsReading(payload)) {
    groups = payload;
    const production = payload.groups.filter(g => g.role === 'producer').reduce((sum, g) => sum + (g.powerW ?? 0), 0);
    today.addProduction(payload.timestamp, production);
  }
});
ipc.to.presence.subscribe('presence', (_name, payload) => {
  if (isPresenceReading(payload)) {
    presence = payload;
  }
});
ipc.to.climate.subscribe('climate', (_name, payload) => {
  if (isClimateReading(payload)) {
    climate = payload;
  }
});

function snapshot(now: number): Snapshot {
  const freshMeter = meter !== null && now - meter.timestamp < STALE_MS ? meter : null;
  const freshGroups = groups !== null && now - groups.timestamp < STALE_MS ? groups : null;
  const balance = freshMeter === null ? null : computeBalance(freshMeter, freshGroups);
  const alerts = detectAlerts(freshMeter, balance, freshGroups, presence, groupConfigs, alertConfig);
  if (freshMeter === null) {
    alerts.unshift({ id: 'meter-stale', level: 'warning', message: 'No recent smart meter reading' });
  }
  return { timestamp: now, sources, meter: freshMeter, groups: freshGroups, presence, climate, balance, today: today.totals(), alerts };
}

function broadcast(message: LiveMessage): void {
  const data = JSON.stringify(message);
  for (const ws of clients) {
    if (ws.readyState === ws.OPEN) {
      ws.send(data);
    }
  }
}

let lastHistory = 0;
const timer = setInterval(() => {
  const now = Date.now();
  const current = snapshot(now);
  if (current.balance !== null && now - lastHistory >= HISTORY_INTERVAL_MS) {
    lastHistory = now;
    history.push({ t: now, homeW: current.balance.homeW, gridW: current.balance.gridW, productionW: current.balance.productionW });
    history.splice(0, Math.max(0, history.length - HISTORY_POINTS));
  }
  if (clients.size > 0) {
    broadcast({ type: 'snapshot', snapshot: current });
  }
}, 1000);

process.on('SIGINT', () => {
  clearInterval(timer);
  ipc.stop();
});

const socket = websocket({
  path: '/live',
  // The dashboard is LAN-only for now; add authentication before exposing it outside the house
  authorize: () => true,
  maxPayloadBytes: 1024,
  onConnection: ws => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.on('error', error => log.live.warn('Client error:', error.message));
    ws.send(JSON.stringify({ type: 'history', points: history } satisfies LiveMessage));
    ws.send(JSON.stringify({ type: 'snapshot', snapshot: snapshot(Date.now()) } satisfies LiveMessage));
  }
});

export default socket;
