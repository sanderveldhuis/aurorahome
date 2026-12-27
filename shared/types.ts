export type Phase = 'L1' | 'L2' | 'L3' | '3P';

/** A decoded P1 (DSMR) telegram, power in watts and energy in kWh. Positive power is import. */
export interface MeterReading {
  timestamp: number;
  importW: number;
  exportW: number;
  phasesW: [number, number, number];
  voltagesV: [number | null, number | null, number | null];
  currentsA: [number | null, number | null, number | null];
  importKWh: number;
  exportKWh: number;
  tariff: 1 | 2 | null;
  gasM3: number | null;
  gasTimestamp: number | null;
}

export type GroupRole = 'consumer' | 'producer';

export interface GroupPower {
  id: string;
  name: string;
  phase: Phase;
  role: GroupRole;
  /** Always positive: consumption for consumers, production for producers. `null` when the device is unreachable. */
  powerW: number | null;
}

export interface GroupsReading {
  timestamp: number;
  groups: GroupPower[];
}

export interface PersonPresence {
  name: string;
  home: boolean;
  /** Unix ms since when `home` last changed */
  since: number;
}

export interface PresenceReading {
  timestamp: number;
  persons: PersonPresence[];
}

export interface RoomClimate {
  id: string;
  name: string;
  /** `null` until the sensor has reported at least once */
  temperatureC: number | null;
  /** Relative humidity in percent */
  humidity: number | null;
  /** Unix ms of the last successful sensor reading, kept when a later poll fails */
  updatedAt: number | null;
}

export interface ClimateReading {
  timestamp: number;
  /** Poll interval of the climate worker, lets the dashboard tell a late reading from a missing one */
  intervalMs: number;
  rooms: RoomClimate[];
}

export interface EnergyBalance {
  /** Total house consumption: grid import - export + local production */
  homeW: number;
  gridW: number;
  productionW: number;
  measuredConsumptionW: number;
  /** Consumption the meter sees that no group meter explains, the closure error of the per-group metering */
  unaccountedW: number;
  /** Fraction of production consumed in the house, `null` without production */
  selfConsumption: number | null;
}

export type AlertLevel = 'info' | 'warning';

export interface Alert {
  id: string;
  level: AlertLevel;
  message: string;
}

export interface TodayTotals {
  importKWh: number;
  exportKWh: number;
  productionKWh: number;
  gasM3: number;
}

export interface Snapshot {
  timestamp: number;
  sources: { meter: string; groups: string; presence: string; climate: string; };
  meter: MeterReading | null;
  groups: GroupsReading | null;
  presence: PresenceReading | null;
  climate: ClimateReading | null;
  balance: EnergyBalance | null;
  today: TodayTotals | null;
  alerts: Alert[];
}

function isObject(payload: unknown): payload is Record<string, unknown> {
  return typeof payload === 'object' && payload !== null;
}

export function isMeterReading(payload: unknown): payload is MeterReading {
  return isObject(payload) &&
    typeof payload.timestamp === 'number' &&
    typeof payload.importW === 'number' &&
    typeof payload.exportW === 'number' &&
    Array.isArray(payload.phasesW) && payload.phasesW.length === 3;
}

export function isGroupsReading(payload: unknown): payload is GroupsReading {
  return isObject(payload) && typeof payload.timestamp === 'number' && Array.isArray(payload.groups);
}

export function isPresenceReading(payload: unknown): payload is PresenceReading {
  return isObject(payload) && typeof payload.timestamp === 'number' && Array.isArray(payload.persons);
}

export function isClimateReading(payload: unknown): payload is ClimateReading {
  return isObject(payload) && typeof payload.timestamp === 'number' && typeof payload.intervalMs === 'number' && Array.isArray(payload.rooms);
}

export function isSnapshot(payload: unknown): payload is Snapshot {
  return isObject(payload) && typeof payload.timestamp === 'number' && isObject(payload.sources) && Array.isArray(payload.alerts);
}

export interface HouseMsg {
  version: string;
  mainFuse: number;
  groups: { id: string; name: string; phase: Phase; role: GroupRole; }[];
  persons: string[];
}

export function isHouseMsg(payload: unknown): payload is HouseMsg {
  return isObject(payload) &&
    typeof payload.version === 'string' &&
    typeof payload.mainFuse === 'number' &&
    Array.isArray(payload.groups) && Array.isArray(payload.persons);
}

export interface LivePoint {
  t: number;
  homeW: number;
  gridW: number;
  productionW: number;
}

export type LiveMessage =
  | { type: 'snapshot'; snapshot: Snapshot; }
  | { type: 'history'; points: LivePoint[]; };

export function isLiveMessage(payload: unknown): payload is LiveMessage {
  return isObject(payload) &&
    ((payload.type === 'snapshot' && isSnapshot(payload.snapshot)) || (payload.type === 'history' && Array.isArray(payload.points)));
}
