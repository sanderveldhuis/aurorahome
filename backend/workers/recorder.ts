'glc service';

import {
  glconfig,
  ipc,
  log
} from 'glidelite/backend';
import {
  createPool,
  type Pool
} from 'mariadb';
import { type GroupConfig } from '../../shared/energy.ts';
import {
  type GroupsReading,
  isGroupsReading,
  isMeterReading,
  isPresenceReading,
  type MeterReading
} from '../../shared/types.ts';
import { loadSecrets } from '../lib/secrets.ts';

/*
 * Stores measurements in MariaDB. Raw samples are kept for `rawRetentionDays`, 15-minute summaries (the interval
 * of dynamic tariffs and grid settlement) are kept forever; analyses such as baseload and cost per group run on these.
 * All timestamps are stored in UTC.
 */

const config = glconfig.recorder as {
  enabled: boolean;
  host: string;
  port: number;
  database: string;
  user: string;
  sampleSeconds: number;
  rawRetentionDays: number;
};
const groupConfigs = (glconfig.groups?.list ?? []) as GroupConfig[];
const SAMPLE_MS = config.sampleSeconds * 1000;
const STALE_MS = 30000;
const SLOT_MS = 900000;
const DELETE_BATCH = 5000;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS circuit_group (
    id VARCHAR(32) NOT NULL PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    phase ENUM('L1', 'L2', 'L3', '3P') NOT NULL,
    role ENUM('consumer', 'producer') NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS meter_raw (
    ts DATETIME(3) NOT NULL PRIMARY KEY,
    import_w INT NOT NULL,
    export_w INT NOT NULL,
    l1_w INT NOT NULL,
    l2_w INT NOT NULL,
    l3_w INT NOT NULL,
    l1_v DECIMAL(5,1) NULL,
    l2_v DECIMAL(5,1) NULL,
    l3_v DECIMAL(5,1) NULL,
    import_kwh DECIMAL(12,3) NOT NULL,
    export_kwh DECIMAL(12,3) NOT NULL,
    tariff TINYINT NULL,
    gas_m3 DECIMAL(12,3) NULL
  )`,
  `CREATE TABLE IF NOT EXISTS group_raw (
    ts DATETIME(3) NOT NULL,
    group_id VARCHAR(32) NOT NULL,
    power_w INT NULL,
    PRIMARY KEY (ts, group_id)
  )`,
  `CREATE TABLE IF NOT EXISTS presence_event (
    ts DATETIME(3) NOT NULL,
    person VARCHAR(64) NOT NULL,
    home BOOLEAN NOT NULL,
    PRIMARY KEY (person, ts)
  )`,
  // Cumulative counters at the end of each slot; use meter_15m_delta for the energy within a slot
  `CREATE TABLE IF NOT EXISTS meter_15m (
    slot DATETIME NOT NULL PRIMARY KEY,
    import_kwh DECIMAL(12,3) NOT NULL,
    export_kwh DECIMAL(12,3) NOT NULL,
    gas_m3 DECIMAL(12,3) NULL,
    avg_import_w INT NOT NULL,
    avg_export_w INT NOT NULL,
    max_import_w INT NOT NULL,
    max_export_w INT NOT NULL,
    samples INT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS group_15m (
    slot DATETIME NOT NULL,
    group_id VARCHAR(32) NOT NULL,
    avg_w DOUBLE NULL,
    max_w INT NULL,
    energy_wh DOUBLE NULL,
    samples INT NOT NULL,
    PRIMARY KEY (slot, group_id)
  )`,
  // A gap in the data makes the next slot hold the energy of the whole gap
  `CREATE OR REPLACE VIEW meter_15m_delta AS
    SELECT slot,
      import_kwh - LAG(import_kwh) OVER (ORDER BY slot) AS import_kwh,
      export_kwh - LAG(export_kwh) OVER (ORDER BY slot) AS export_kwh,
      gas_m3 - LAG(gas_m3) OVER (ORDER BY slot) AS gas_m3
    FROM meter_15m`
];

const SLOT = 'FROM_UNIXTIME(FLOOR(UNIX_TIMESTAMP(ts) / 900) * 900)';

const ROLLUP_METER = `INSERT INTO meter_15m (slot, import_kwh, export_kwh, gas_m3, avg_import_w, avg_export_w, max_import_w, max_export_w, samples)
  SELECT ${SLOT} AS s, MAX(import_kwh), MAX(export_kwh), MAX(gas_m3), ROUND(AVG(import_w)), ROUND(AVG(export_w)), MAX(import_w), MAX(export_w), COUNT(*)
  FROM meter_raw WHERE ts >= ? AND ts < ? GROUP BY s
  ON DUPLICATE KEY UPDATE import_kwh = VALUES(import_kwh), export_kwh = VALUES(export_kwh), gas_m3 = VALUES(gas_m3),
    avg_import_w = VALUES(avg_import_w), avg_export_w = VALUES(avg_export_w), max_import_w = VALUES(max_import_w),
    max_export_w = VALUES(max_export_w), samples = VALUES(samples)`;

// Energy assumes the average power holds for the whole slot; `samples` shows how well the slot was covered
const ROLLUP_GROUPS = `INSERT INTO group_15m (slot, group_id, avg_w, max_w, energy_wh, samples)
  SELECT ${SLOT} AS s, group_id, AVG(power_w), MAX(power_w), AVG(power_w) * 0.25, COUNT(power_w)
  FROM group_raw WHERE ts >= ? AND ts < ? GROUP BY s, group_id
  ON DUPLICATE KEY UPDATE avg_w = VALUES(avg_w), max_w = VALUES(max_w), energy_wh = VALUES(energy_wh), samples = VALUES(samples)`;

let pool: Pool | null = null;
let latestMeter: MeterReading | null = null;
let latestGroups: GroupsReading | null = null;
let storedMeterTs = 0;
let storedGroupsTs = 0;
const lastPresence = new Map<string, boolean>();
let rolledUntil = 0;
const timers: NodeJS.Timeout[] = [];

/** Formats unix ms as a UTC DATETIME literal; Date parameters are serialized in Node's local time by the connector */
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');

const fail = (what: string) => (error: Error) => log.recorder.error(`${what} failed:`, error.message);

async function sample(db: Pool): Promise<void> {
  const now = Date.now();
  const meter = latestMeter;
  const groups = latestGroups;
  // Only store fresh readings once, a stopped worker must not produce a flat line of copies
  if (meter !== null && meter.timestamp !== storedMeterTs && now - meter.timestamp < STALE_MS) {
    storedMeterTs = meter.timestamp;
    await db.query(
      'INSERT IGNORE INTO meter_raw (ts, import_w, export_w, l1_w, l2_w, l3_w, l1_v, l2_v, l3_v, import_kwh, export_kwh, tariff, gas_m3) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [utc(meter.timestamp), meter.importW, meter.exportW, ...meter.phasesW, ...meter.voltagesV, meter.importKWh, meter.exportKWh, meter.tariff, meter.gasM3]
    );
  }
  if (groups !== null && groups.timestamp !== storedGroupsTs && now - groups.timestamp < STALE_MS && groups.groups.length > 0) {
    storedGroupsTs = groups.timestamp;
    await db.batch('INSERT IGNORE INTO group_raw (ts, group_id, power_w) VALUES (?, ?, ?)', groups.groups.map(g => [utc(groups.timestamp), g.id, g.powerW]));
  }
}

/** Summarises every completed slot since the last run; re-running a slot is harmless */
async function rollup(db: Pool): Promise<void> {
  const until = Math.floor(Date.now() / SLOT_MS) * SLOT_MS;
  if (until <= rolledUntil) {
    return;
  }
  const from = utc(Math.max(0, rolledUntil - SLOT_MS));
  await db.query(ROLLUP_METER, [from, utc(until)]);
  await db.query(ROLLUP_GROUPS, [from, utc(until)]);
  rolledUntil = until;
}

/** Deletes raw samples older than the retention in small batches to keep locks short */
async function cleanup(db: Pool): Promise<void> {
  const before = utc(Date.now() - config.rawRetentionDays * 86400000);
  for (const table of ['meter_raw', 'group_raw']) {
    let deleted: number;
    do {
      deleted = Number(((await db.query(`DELETE FROM ${table} WHERE ts < ? LIMIT ${String(DELETE_BATCH)}`, [before])) as { affectedRows: number; }).affectedRows);
    }
    while (deleted === DELETE_BATCH);
  }
}

async function start(): Promise<void> {
  const password = loadSecrets().mariadb?.password;
  if (password === undefined) {
    throw new Error('Missing mariadb.password in secrets.json');
  }
  const db = createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password,
    database: config.database,
    connectionLimit: 2,
    // Makes the session time zone UTC, so UNIX_TIMESTAMP and FROM_UNIXTIME in the rollups work in UTC
    timezone: 'Z',
    bigIntAsNumber: true
  });
  pool = db;

  for (const statement of SCHEMA) {
    await db.query(statement);
  }
  if (groupConfigs.length > 0) {
    await db.batch(
      'INSERT INTO circuit_group (id, name, phase, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), phase = VALUES(phase), role = VALUES(role)',
      groupConfigs.map(g => [g.id, g.name, g.phase, g.role])
    );
  }
  const [last] = await db.query<{ slot: number | null; }[]>('SELECT UNIX_TIMESTAMP(MAX(slot)) AS slot FROM meter_15m');
  rolledUntil = last.slot === null ? 0 : Number(last.slot) * 1000 + SLOT_MS;

  ipc.start('recorder', 'meter', 'groups', 'presence');
  ipc.to.meter.subscribe('meter', (_name, payload) => {
    if (isMeterReading(payload)) {
      latestMeter = payload;
    }
  });
  ipc.to.groups.subscribe('groups', (_name, payload) => {
    if (isGroupsReading(payload)) {
      latestGroups = payload;
    }
  });
  ipc.to.presence.subscribe('presence', (_name, payload) => {
    if (!isPresenceReading(payload)) {
      return;
    }
    // Store an event per person whose state changed, at the moment it changed
    const changed = payload.persons.filter(p => lastPresence.get(p.name) !== p.home);
    if (changed.length > 0) {
      changed.forEach(p => lastPresence.set(p.name, p.home));
      db.batch('INSERT IGNORE INTO presence_event (ts, person, home) VALUES (?, ?, ?)', changed.map(p => [utc(p.since), p.name, p.home]))
        .catch(fail('Presence insert'));
    }
  });

  timers.push(setInterval(() => void sample(db).catch(fail('Sample insert')), SAMPLE_MS));
  timers.push(setInterval(() => void rollup(db).catch(fail('Rollup')), 60000));
  timers.push(setInterval(() => void cleanup(db).catch(fail('Cleanup')), 3600000));
  void rollup(db).catch(fail('Rollup'));
  void cleanup(db).catch(fail('Cleanup'));

  log.recorder.info(`Recording every ${String(config.sampleSeconds)} s to ${config.host}/${config.database}`);
}

if (config.enabled) {
  start().catch((error: Error) => {
    log.recorder.error('Cannot start recorder:', error.message);
    // Exit so the service supervisor (cron in production) retries later
    void pool?.end().finally(() => process.exit(1));
    if (pool === null) {
      process.exit(1);
    }
  });
}
else {
  log.recorder.info('Disabled, set recorder.enabled in glconfig.json to store history');
}

process.on('SIGINT', () => {
  timers.forEach(t => clearInterval(t));
  if (config.enabled) {
    ipc.stop();
  }
  void pool?.end();
});
