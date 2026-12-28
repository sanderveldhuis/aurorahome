import {} from "./types.js";
export function computeBalance(meter, groups) {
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
function localDay(timestamp) {
    const d = new Date(timestamp);
    return `${String(d.getFullYear())}-${String(d.getMonth() + 1)}-${String(d.getDate())}`;
}
/** Derives today's totals from the cumulative meter counters and integrates production power over time */
export class TodayTracker {
    day = '';
    start = null;
    productionKWh = 0;
    lastProduction = null;
    latest = null;
    addMeter(meter) {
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
    addProduction(timestamp, powerW) {
        // Ignore gaps longer than 5 minutes instead of assuming constant power across them
        if (this.lastProduction !== null && localDay(timestamp) === this.day) {
            const dtMs = timestamp - this.lastProduction.timestamp;
            if (dtMs > 0 && dtMs < 300000) {
                this.productionKWh += ((powerW + this.lastProduction.powerW) / 2) * (dtMs / 3600000) / 1000;
            }
        }
        this.lastProduction = { timestamp, powerW };
    }
    totals() {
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
export function detectAlerts(meter, balance, groups, presence, groupConfigs, config) {
    const alerts = [];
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
