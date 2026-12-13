import {
  type Alert,
  type EnergyBalance,
  type GroupsReading,
  type MeterReading,
  type Phase,
  type PresenceReading,
  type TodayTotals
} from './types.ts';

export interface GroupConfig {
  id: string;
  name: string;
  phase: Phase;
  role: 'consumer' | 'producer';
  /** Groups which are expected to draw power all the time, e.g. fridge or network, are not reported when nobody is home */
  alwaysOn?: boolean;
  /** Load profile used by the simulation */
  profile?: string;
  device?: { type: 'shelly-switch' | 'shelly-em' | 'shelly-em1'; host: string; channel?: number; };
}

export interface AlertConfig {
  standbyW: number;
  unaccountedW: number;
  surplusW: number;
}

export function computeBalance(meter: MeterReading, groups: GroupsReading | null): EnergyBalance {
  const gridW = meter.importW - meter.exportW;
  let productionW = 0;
  let measuredConsumptionW = 0;
  for (const group of groups?.groups ?? []) {
    if (group.powerW === null) {
      continue;
    }
    if (group.role === 'producer') {
      productionW += group.powerW;
    }
    else {
      measuredConsumptionW += group.powerW;
    }
  }
  const homeW = gridW + productionW;
  return {
    homeW,
    gridW,
    productionW,
    measuredConsumptionW,
    unaccountedW: homeW - measuredConsumptionW,
    selfConsumption: productionW > 0 ? Math.min(1, Math.max(0, (productionW - meter.exportW) / productionW)) : null
  };
}

function localDay(timestamp: number): string {
  const d = new Date(timestamp);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1)}-${String(d.getDate())}`;
}

/** Derives today's totals from the cumulative meter counters and integrates production power over time */
export class TodayTracker {
  private day = '';
  private start: { importKWh: number; exportKWh: number; gasM3: number | null; } | null = null;
  private productionKWh = 0;
  private lastProduction: { timestamp: number; powerW: number; } | null = null;
  private latest: MeterReading | null = null;

  addMeter(meter: MeterReading): void {
    const day = localDay(meter.timestamp);
    if (day !== this.day || this.start === null) {
      this.day = day;
      this.start = { importKWh: meter.importKWh, exportKWh: meter.exportKWh, gasM3: meter.gasM3 };
      this.productionKWh = 0;
    }
    if (this.start.gasM3 === null && meter.gasM3 !== null) {
      this.start.gasM3 = meter.gasM3;
    }
    this.latest = meter;
  }

  addProduction(timestamp: number, powerW: number): void {
    // Ignore gaps longer than 5 minutes instead of assuming constant power across them
    if (this.lastProduction !== null && localDay(timestamp) === this.day) {
      const dtMs = timestamp - this.lastProduction.timestamp;
      if (dtMs > 0 && dtMs < 300000) {
        this.productionKWh += ((powerW + this.lastProduction.powerW) / 2) * (dtMs / 3600000) / 1000;
      }
    }
    this.lastProduction = { timestamp, powerW };
  }

  totals(): TodayTotals | null {
    if (this.start === null || this.latest === null) {
      return null;
    }
    return {
      importKWh: this.latest.importKWh - this.start.importKWh,
      exportKWh: this.latest.exportKWh - this.start.exportKWh,
      productionKWh: this.productionKWh,
      gasM3: this.latest.gasM3 !== null && this.start.gasM3 !== null ? this.latest.gasM3 - this.start.gasM3 : 0
    };
  }
}

export function detectAlerts(
  meter: MeterReading | null,
  balance: EnergyBalance | null,
  groups: GroupsReading | null,
  presence: PresenceReading | null,
  groupConfigs: GroupConfig[],
  config: AlertConfig
): Alert[] {
  const alerts: Alert[] = [];
  const nobodyHome = presence !== null && presence.persons.length > 0 && presence.persons.every(p => !p.home);

  for (const group of groups?.groups ?? []) {
    if (group.powerW === null) {
      alerts.push({ id: `offline-${group.id}`, level: 'warning', message: `No measurement from group "${group.name}"` });
      continue;
    }
    const alwaysOn = groupConfigs.find(c => c.id === group.id)?.alwaysOn === true;
    if (nobodyHome && group.role === 'consumer' && !alwaysOn && group.powerW > config.standbyW) {
      alerts.push({ id: `left-on-${group.id}`, level: 'warning', message: `${group.name} draws ${String(Math.round(group.powerW))} W while nobody is home` });
    }
  }

  if (balance !== null && groups !== null && Math.abs(balance.unaccountedW) > config.unaccountedW) {
    alerts.push({
      id: 'unaccounted',
      level: 'info',
      message: `${String(Math.round(balance.unaccountedW))} W is not explained by any group meter`
    });
  }

  if (meter !== null && meter.exportW > config.surplusW) {
    alerts.push({ id: 'surplus', level: 'info', message: `Exporting ${String(meter.exportW)} W solar surplus, a good moment for the EV or laundry` });
  }

  return alerts;
}
