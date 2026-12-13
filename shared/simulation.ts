import { type RoomConfig } from './climate.ts';
import { signTelegram } from './dsmr.ts';
import { type GroupConfig } from './energy.ts';
import {
  type PresenceConfig,
  type WifiClient
} from './presence.ts';

/**
 * Deterministic household simulation: every value is a pure function of time, so separately running workers
 * (meter, groups, presence) agree with each other without sharing state.
 */

/** Power drawn by appliances that have no group meter; it shows up as unaccounted power on purpose */
const UNMEASURED_BASE_W = 90;

/** Origin of the simulated cumulative counters, so they look like a meter installed in 2024 */
const SIMULATION_EPOCH = Date.UTC(2024, 0, 1);

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/** Smooth pseudo-random signal in [0, 1] */
function wobble(t: number, seed: string): number {
  const s = hash(seed) * 1000;
  return 0.5 + (Math.sin(t / 97000 + s) + Math.sin(t / 23000 + 2 * s) * 0.6 + Math.sin(t / 7100 + 3 * s) * 0.3) / 3.8;
}

function localHour(t: number): number {
  const d = new Date(t);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

function between(h: number, from: number, to: number): boolean {
  return from <= to ? h >= from && h < to : h >= from || h < to;
}

export function simulateGroupPower(group: GroupConfig, t: number): number {
  const h = localHour(t);
  const minute = new Date(t).getMinutes();
  const w = wobble(t, group.id);
  switch (group.profile) {
    case 'solar': {
      const sun = Math.max(0, Math.sin((Math.PI * (h - 7)) / 12));
      return Math.round(3600 * sun ** 1.3 * (0.6 + 0.4 * w));
    }
    case 'kitchen': {
      const meal = between(h, 7, 8.5) || between(h, 17.5, 19);
      return Math.round(45 + (meal && minute % 20 < 3 ? 2100 : 0) + (between(h, 17.5, 19) ? 1400 * w : 0));
    }
    case 'living':
      return Math.round(110 + (between(h, 18, 23.5) ? 160 + 60 * w : 0));
    case 'airco':
      return Math.round(between(h, 1, 6) ? 15 : 250 + 700 * w);
    case 'laundry':
      return Math.round(between(h, 10, 12) ? (minute < 20 ? 2000 : 180 + 300 * w) : 2);
    case 'ev':
      return Math.round(between(h, 23, 2) ? 10800 + 200 * w : 0);
    case 'heating':
      return Math.round(40 + 25 * w);
    default:
      return Math.round(30 + 40 * w);
  }
}

/** Formats unix ms as a DSMR timestamp in Dutch local time, including the W/S suffix for winter/summer time */
export function formatDsmrTimestamp(t: number): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Amsterdam',
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(t).map(p => [p.type, p.value])
  );
  const second = Math.floor(t / 1000) * 1000;
  const asUtc = Date.UTC(2000 + Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  const suffix = asUtc - second === 7200000 ? 'S' : 'W';
  return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}${suffix}`;
}

const kw = (w: number) => (w / 1000).toFixed(3).padStart(6, '0');
const kwh = (v: number) => v.toFixed(3).padStart(10, '0');

/** Builds a signed DSMR 5 telegram for the simulated house at time t */
export function simulateTelegram(groups: GroupConfig[], t: number): string {
  const phases = [UNMEASURED_BASE_W, 0, 0];
  for (const group of groups) {
    const power = simulateGroupPower(group, t) * (group.role === 'producer' ? -1 : 1);
    if (group.phase === '3P') {
      phases[0] += power / 3;
      phases[1] += power / 3;
      phases[2] += power / 3;
    }
    else {
      phases[Number(group.phase[1]) - 1] += power;
    }
  }
  const net = phases[0] + phases[1] + phases[2];
  const hours = (t - SIMULATION_EPOCH) / 3600000;
  const dayFraction = Math.min(1, Math.max(0, (localHour(t) - 7) / 12));
  const voltages = [0, 1, 2].map(i => 229 + 3 * wobble(t, `v${String(i)}`));
  const gasSlot = Math.floor(t / 300000) * 300000;
  const h = localHour(t);

  const body = [
    '/ISk5\\2MT382-1000',
    '',
    '1-3:0.2.8(50)',
    `0-0:1.0.0(${formatDsmrTimestamp(t)})`,
    '0-0:96.1.1(4B384547303034303436333935353037)',
    `1-0:1.8.1(${kwh(9000 + hours * 0.2)}*kWh)`,
    `1-0:1.8.2(${kwh(7000 + hours * 0.25)}*kWh)`,
    `1-0:2.8.1(${kwh(2500 + Math.floor(hours / 24) * 4 + 4 * dayFraction)}*kWh)`,
    `1-0:2.8.2(${kwh(1500 + Math.floor(hours / 24) * 3 + 3 * dayFraction)}*kWh)`,
    `0-0:96.14.0(000${between(h, 7, 23) ? '2' : '1'})`,
    `1-0:1.7.0(${kw(Math.max(0, net))}*kW)`,
    `1-0:2.7.0(${kw(Math.max(0, -net))}*kW)`,
    ...voltages.map((v, i) => `1-0:${String(32 + 20 * i)}.7.0(${v.toFixed(1).padStart(5, '0')}*V)`),
    ...phases.map((p, i) => `1-0:${String(31 + 20 * i)}.7.0(${String(Math.round(Math.abs(p) / voltages[i])).padStart(3, '0')}*A)`),
    ...phases.map((p, i) => `1-0:${String(21 + 20 * i)}.7.0(${kw(Math.max(0, p))}*kW)`),
    ...phases.map((p, i) => `1-0:${String(22 + 20 * i)}.7.0(${kw(Math.max(0, -p))}*kW)`),
    '0-1:24.1.0(003)',
    '0-1:96.1.0(4730303339303031393336393930363139)',
    `0-1:24.2.1(${formatDsmrTimestamp(gasSlot)})(${(4000 + ((gasSlot - SIMULATION_EPOCH) / 3600000) * 0.06).toFixed(3).padStart(9, '0')}*m3)`,
    '!'
  ].join('\r\n');
  return signTelegram(body);
}

/** Simulated room climate: thermostat program plus room character, varying over hours like a real house */
export function simulateRoomClimate(room: RoomConfig, t: number): { temperatureC: number; humidity: number; } {
  const h = localHour(t);
  const s = hash(room.id) * 1000;
  // Slow drift over hours, unlike wobble() which is tuned for power that changes within minutes
  const drift = (Math.sin(t / 5400000 + s) + Math.sin(t / 1900000 + 2 * s) * 0.5) / 1.5;
  const heated = between(h, 6.5, 22.5);
  let temperature = heated ? 20.5 : 18;
  let humidity = 48;
  switch (room.profile) {
    case 'bedroom':
      temperature = between(h, 6.5, 8) ? 19 : 17;
      humidity = 52;
      break;
    case 'bathroom': {
      temperature += 1;
      const shower = between(h, 7, 7.75) || between(h, 21.5, 22);
      humidity = shower ? 80 : 58;
      break;
    }
    case 'kitchen':
      temperature += between(h, 17.5, 19) ? 1.5 : 0;
      humidity = between(h, 17.5, 19) ? 62 : 50;
      break;
    case 'office':
      temperature = between(h, 8.5, 17.5) ? 20 : temperature - 1.5;
      humidity = 42;
      break;
    default:
      break;
  }
  return {
    temperatureC: Math.round((temperature + drift * 0.8) * 10) / 10,
    humidity: Math.round(Math.min(95, Math.max(20, humidity + drift * 5)))
  };
}

/** Simulated UniFi client list: each configured person follows a daily routine of work, errands and evenings out */
export function simulateWifiClients(config: PresenceConfig, t: number): WifiClient[] {
  const day = new Date(t).getDay();
  const weekend = day === 0 || day === 6;
  const h = localHour(t);

  return config.persons.flatMap((person, index) => {
    // Shift each person's routine a little so they do not move in lockstep
    const ph = (h + 24 - index * 0.75) % 24;
    const away = weekend
      ? between(ph, 10.5, 12) || (index % 2 === 1 && between(ph, 14, 17))
      : between(ph, 8.25, index % 2 === 0 ? 17.5 : 14.5) || (day === 3 && between(ph, 19.5, 21.5));
    if (away || person.devices.length === 0) {
      return [];
    }
    return [{ mac: person.devices[0], lastSeen: Math.floor(t / 1000) - 5 }];
  });
}
