import {
  type RoomConfig,
  type SensorValue
} from '../../shared/climate.ts';
import { type GroupConfig } from '../../shared/energy.ts';

type Device = NonNullable<GroupConfig['device']>;

const RPC: Record<Device['type'], { method: string; field: string; }> = {
  // Shelly Pro 4PM / Plus 1PM / Plus 2PM output channel
  'shelly-switch': { method: 'Switch.GetStatus', field: 'apower' },
  // Shelly Pro 3EM in triphase profile: total of all three phases
  'shelly-em': { method: 'EM.GetStatus', field: 'total_act_power' },
  // Shelly Pro 3EM in monophase profile or Shelly Pro EM-50: one clamp per channel
  'shelly-em1': { method: 'EM1.GetStatus', field: 'act_power' }
};

/**
 * Reads temperature and humidity through the Shelly Gen2+ local RPC API. Battery-powered H&T devices sleep between
 * reports and do not answer; power them over USB or use a mains device with a sensor add-on.
 * @returns the values per room id, or `null` for unreachable devices
 */
export async function readShellyClimate(rooms: RoomConfig[], timeoutMs: number): Promise<Map<string, SensorValue | null>> {
  const read = async (host: string, method: string, channel: number, field: string) => {
    try {
      const res = await fetch(`http://${host}/rpc/${method}?id=${String(channel)}`, { signal: AbortSignal.timeout(timeoutMs) });
      const value = res.ok ? (await res.json() as Record<string, unknown>)[field] : null;
      return typeof value === 'number' ? value : null;
    }
    catch {
      return null;
    }
  };

  const result = new Map<string, SensorValue | null>();
  await Promise.all(rooms.map(async room => {
    if (room.sensor === undefined) {
      result.set(room.id, null);
      return;
    }
    const channel = room.sensor.channel ?? 0;
    const [temperatureC, humidity] = await Promise.all([
      read(room.sensor.host, 'Temperature.GetStatus', channel, 'tC'),
      read(room.sensor.host, 'Humidity.GetStatus', channel, 'rh')
    ]);
    result.set(room.id, { temperatureC, humidity });
  }));
  return result;
}

/**
 * Reads the active power of every configured group through the Shelly Gen2+ local RPC API.
 * @returns the power per group id in watts, or `null` for unreachable devices
 */
export async function readShellyGroups(groups: GroupConfig[], timeoutMs: number): Promise<Map<string, number | null>> {
  const cache = new Map<string, Promise<Record<string, unknown> | null>>();
  const status = (device: Device) => {
    const url = `http://${device.host}/rpc/${RPC[device.type].method}?id=${String(device.channel ?? 0)}`;
    let pending = cache.get(url);
    if (pending === undefined) {
      pending = fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
        .then(async res => (res.ok ? await res.json() as Record<string, unknown> : null))
        .catch(() => null);
      cache.set(url, pending);
    }
    return pending;
  };

  const result = new Map<string, number | null>();
  await Promise.all(groups.map(async group => {
    if (group.device === undefined) {
      result.set(group.id, null);
      return;
    }
    const value = (await status(group.device))?.[RPC[group.device.type].field];
    // Clamp orientation does not matter: the configured role decides whether it is consumption or production
    result.set(group.id, typeof value === 'number' ? Math.abs(value) : null);
  }));
  return result;
}
