import {
  type ClimateReading,
  type RoomClimate
} from './types.ts';

export interface RoomConfig {
  id: string;
  name: string;
  /** Climate profile used by the simulation */
  profile?: string;
  /** Shelly Gen2+ device with a temperature and humidity sensor, e.g. a USB-powered H&T or a Plus Add-on with DHT22 */
  sensor?: { host: string; channel?: number; };
}

export interface ClimateConfig {
  pollMs: number;
  rooms: RoomConfig[];
}

export interface SensorValue {
  temperatureC: number | null;
  humidity: number | null;
}

/** Combines a new poll with the previous reading: a sensor that does not answer keeps its last known values and age */
export function updateClimate(previous: ClimateReading | null, values: Map<string, SensorValue | null>, config: ClimateConfig, now: number): ClimateReading {
  const rooms = config.rooms.map((room): RoomClimate => {
    const value = values.get(room.id) ?? null;
    if (value !== null && (value.temperatureC !== null || value.humidity !== null)) {
      return { id: room.id, name: room.name, temperatureC: value.temperatureC, humidity: value.humidity, updatedAt: now };
    }
    const before = previous?.rooms.find(r => r.id === room.id);
    return { id: room.id, name: room.name, temperatureC: before?.temperatureC ?? null, humidity: before?.humidity ?? null, updatedAt: before?.updatedAt ?? null };
  });
  return { timestamp: now, intervalMs: config.pollMs, rooms };
}
