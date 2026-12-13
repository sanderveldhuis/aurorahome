import {
  describe,
  expect,
  it
} from 'vitest';
import { parseTelegram } from '../shared/dsmr.ts';
import {
  computeBalance,
  detectAlerts,
  type GroupConfig,
  TodayTracker
} from '../shared/energy.ts';
import {
  type PresenceConfig,
  updatePresence
} from '../shared/presence.ts';
import {
  simulateGroupPower,
  simulateTelegram,
  simulateWifiClients
} from '../shared/simulation.ts';
import {
  type GroupsReading,
  type MeterReading,
  type PresenceReading
} from '../shared/types.ts';

const groups: GroupConfig[] = [
  { id: 'g1', name: 'Kitchen', phase: 'L1', role: 'consumer', profile: 'kitchen' },
  { id: 'g4', name: 'Laundry', phase: 'L1', role: 'consumer', profile: 'laundry' },
  { id: 'g5', name: 'Floor heating', phase: 'L2', role: 'consumer', profile: 'heating', alwaysOn: true },
  { id: 'ev', name: 'EV', phase: '3P', role: 'consumer', profile: 'ev' },
  { id: 'pv', name: 'Solar', phase: '3P', role: 'producer', profile: 'solar' }
];

const reading = (t: number, overrides: Record<string, number | null> = {}): GroupsReading => ({
  timestamp: t,
  groups: groups.map(g => ({ id: g.id, name: g.name, phase: g.phase, role: g.role, powerW: g.id in overrides ? overrides[g.id] : simulateGroupPower(g, t) }))
});

const meter = (overrides: Partial<MeterReading>): MeterReading => ({
  timestamp: 0,
  importW: 0,
  exportW: 0,
  phasesW: [0, 0, 0],
  voltagesV: [null, null, null],
  currentsA: [null, null, null],
  importKWh: 0,
  exportKWh: 0,
  tariff: null,
  gasM3: null,
  gasTimestamp: null,
  ...overrides
});

const alertConfig = { standbyW: 60, unaccountedW: 250, surplusW: 1500 };

describe('computeBalance', () => {
  it('closes the energy balance: meter + production - group meters leaves only the unmeasured base load', () => {
    // Sample a summer day every 7 minutes, covering export, import and EV charging
    for (let t = Date.UTC(2026, 5, 21, 0); t < Date.UTC(2026, 5, 22, 0); t += 7 * 60000) {
      const balance = computeBalance(parseTelegram(simulateTelegram(groups, t)), reading(t));
      // 90 W unmeasured base load; the meter resolves 1 W per phase so allow a few watts of rounding
      expect(balance.unaccountedW).toBeGreaterThan(85);
      expect(balance.unaccountedW).toBeLessThan(95);
    }
  });

  it('computes self-consumption from production and export', () => {
    const balance = computeBalance(meter({ exportW: 1000 }), reading(0, { pv: 4000, g1: 0, g4: 0, g5: 0, ev: 0 }));
    expect(balance.homeW).toBe(3000);
    expect(balance.selfConsumption).toBe(0.75);
  });
});

describe('detectAlerts', () => {
  const away: PresenceReading = { timestamp: 0, persons: [{ name: 'A', home: false, since: 0 }] };
  const home: PresenceReading = { timestamp: 0, persons: [{ name: 'A', home: true, since: 0 }] };
  const groupsNow = reading(0, { g1: 30, g4: 1900, g5: 300, ev: 0, pv: 0 });

  it('flags a running appliance only when nobody is home and the group is not always on', () => {
    const ids = detectAlerts(null, null, groupsNow, away, groups, alertConfig).map(a => a.id);
    expect(ids).toContain('left-on-g4');
    expect(ids).not.toContain('left-on-g5');
    expect(ids).not.toContain('left-on-g1');
    expect(detectAlerts(null, null, groupsNow, home, groups, alertConfig).map(a => a.id)).not.toContain('left-on-g4');
  });

  it('reports unreachable group meters', () => {
    expect(detectAlerts(null, null, reading(0, { g1: null }), null, groups, alertConfig).map(a => a.id)).toContain('offline-g1');
  });
});

describe('TodayTracker', () => {
  it('starts counting at the first reading of a local day and integrates production', () => {
    const tracker = new TodayTracker();
    const day = new Date(2026, 5, 21, 10, 0, 0).getTime();
    tracker.addMeter(meter({ timestamp: day, importKWh: 100, exportKWh: 50, gasM3: 10 }));
    tracker.addProduction(day, 2000);
    tracker.addProduction(day + 60000, 2000);
    tracker.addMeter(meter({ timestamp: day + 60000, importKWh: 101, exportKWh: 52, gasM3: 10.5 }));
    expect(tracker.totals()).toEqual({ importKWh: 1, exportKWh: 2, productionKWh: 2000 / 60 / 1000, gasM3: 0.5 });

    const nextDay = new Date(2026, 5, 22, 0, 0, 5).getTime();
    tracker.addMeter(meter({ timestamp: nextDay, importKWh: 110, exportKWh: 60, gasM3: 12 }));
    expect(tracker.totals()).toEqual({ importKWh: 0, exportKWh: 0, productionKWh: 0, gasM3: 0 });
  });
});

describe('updatePresence', () => {
  const config: PresenceConfig = {
    awayAfterSec: 600,
    persons: [{ name: 'Sander', devices: ['AA-BB-CC-00-00-01', 'aa:bb:cc:00:00:09'] }]
  };
  const now = 1_800_000_000_000;

  it("is home when any of the person's devices was seen recently, ignoring MAC notation", () => {
    const r = updatePresence(
      null,
      [
        { mac: 'aa:bb:cc:00:00:01', lastSeen: now / 1000 - 900 },
        { mac: 'aa:bb:cc:00:00:09', lastSeen: now / 1000 - 5 }
      ],
      config,
      now
    );
    expect(r.persons[0]).toEqual({ name: 'Sander', home: true, since: now });
  });

  it('marks a person away after the threshold and keeps "since" while nothing changes', () => {
    const clients = [{ mac: 'aa:bb:cc:00:00:01', lastSeen: now / 1000 }];
    const first = updatePresence(null, clients, config, now);
    expect(updatePresence(first, clients, config, now + 300000).persons[0].since).toBe(now);
    const later = updatePresence(first, clients, config, now + 601000);
    expect(later.persons[0]).toEqual({ name: 'Sander', home: false, since: now + 601000 });
  });
});

describe('simulateWifiClients', () => {
  const config: PresenceConfig = {
    awayAfterSec: 600,
    persons: [{ name: 'A', devices: ['aa:bb:cc:00:00:01'] }, { name: 'B', devices: ['aa:bb:cc:00:00:02'] }]
  };
  const homeAt = (t: number) => updatePresence(null, simulateWifiClients(config, t), config, t).persons.map(p => p.home);

  it('follows a daily routine: away during working hours, home in the evening and at night', () => {
    // Tuesday 2026-12-01 in local time
    expect(homeAt(new Date(2026, 11, 1, 11, 0).getTime())).toEqual([false, false]);
    expect(homeAt(new Date(2026, 11, 1, 16, 0).getTime())).toEqual([false, true]);
    expect(homeAt(new Date(2026, 11, 1, 20, 0).getTime())).toEqual([true, true]);
    expect(homeAt(new Date(2026, 11, 1, 3, 0).getTime())).toEqual([true, true]);
  });
});
