import {
  describe,
  expect,
  it
} from 'vitest';
import {
  type ClimateConfig,
  updateClimate
} from '../shared/climate.ts';
import { simulateRoomClimate } from '../shared/simulation.ts';

const config: ClimateConfig = {
  pollMs: 900000,
  rooms: [
    { id: 'living', name: 'Living room', profile: 'living' },
    { id: 'bathroom', name: 'Bathroom', profile: 'bathroom' }
  ]
};

describe('updateClimate', () => {
  it('keeps the last known values and age of a sensor that does not answer', () => {
    const first = updateClimate(null, new Map([['living', { temperatureC: 20.5, humidity: 48 }], ['bathroom', null]]), config, 1000);
    expect(first.rooms).toEqual([
      { id: 'living', name: 'Living room', temperatureC: 20.5, humidity: 48, updatedAt: 1000 },
      { id: 'bathroom', name: 'Bathroom', temperatureC: null, humidity: null, updatedAt: null }
    ]);
    expect(first.intervalMs).toBe(900000);

    const second = updateClimate(first, new Map([['living', { temperatureC: null, humidity: null }], ['bathroom', { temperatureC: 22, humidity: 70 }]]), config, 2000);
    expect(second.timestamp).toBe(2000);
    expect(second.rooms[0]).toEqual({ id: 'living', name: 'Living room', temperatureC: 20.5, humidity: 48, updatedAt: 1000 });
    expect(second.rooms[1]).toEqual({ id: 'bathroom', name: 'Bathroom', temperatureC: 22, humidity: 70, updatedAt: 2000 });
  });
});

describe('simulateRoomClimate', () => {
  it('stays within indoor ranges all day', () => {
    const start = new Date(2026, 11, 4).getTime();
    for (let t = start; t < start + 86400000; t += 900000) {
      for (const room of config.rooms) {
        const { temperatureC, humidity } = simulateRoomClimate(room, t);
        expect(temperatureC).toBeGreaterThan(15);
        expect(temperatureC).toBeLessThan(25);
        expect(humidity).toBeGreaterThanOrEqual(20);
        expect(humidity).toBeLessThanOrEqual(95);
      }
    }
  });

  it('makes the bathroom humid during the morning shower', () => {
    const day = new Date(2026, 11, 4);
    const shower = simulateRoomClimate(config.rooms[1], day.setHours(7, 20));
    const afternoon = simulateRoomClimate(config.rooms[1], day.setHours(14, 0));
    expect(shower.humidity).toBeGreaterThan(afternoon.humidity + 10);
  });
});
