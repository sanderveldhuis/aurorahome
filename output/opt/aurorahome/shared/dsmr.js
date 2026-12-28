import {} from "./types.js";
export class DsmrError extends Error {
}
/** CRC-16/ARC (poly 0x8005 reflected, init 0x0000) as specified by DSMR 4+ over '/' up to and including '!' */
export function crc16(data) {
    let crc = 0;
    for (let i = 0; i < data.length; i++) {
        crc ^= data.charCodeAt(i) & 0xff;
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
        }
    }
    return crc;
}
/** Appends the CRC to a telegram body which ends with '!' */
export function signTelegram(body) {
    return `${body}${crc16(body).toString(16).toUpperCase().padStart(4, '0')}\r\n`;
}
/**
 * Splits a byte stream from a P1 port into complete telegrams, the port may deliver telegrams in arbitrary chunks.
 */
export class TelegramFramer {
    buffer = '';
    /** Feeds a chunk and returns every complete telegram it finished */
    push(chunk) {
        this.buffer += chunk;
        const telegrams = [];
        for (;;) {
            const start = this.buffer.indexOf('/');
            if (start < 0) {
                this.buffer = '';
                break;
            }
            const match = /![0-9A-Fa-f]{0,4}\r?\n/.exec(this.buffer.slice(start));
            if (match === null) {
                this.buffer = this.buffer.slice(start);
                // A telegram is at most a few kB; drop garbage that never terminates
                if (this.buffer.length > 16384) {
                    this.buffer = '';
                }
                break;
            }
            const end = start + match.index + match[0].length;
            telegrams.push(this.buffer.slice(start, end));
            this.buffer = this.buffer.slice(end);
        }
        return telegrams;
    }
}
/** Parses a DSMR timestamp YYMMDDhhmmssX where X is W (CET, UTC+1) or S (CEST, UTC+2) */
export function parseDsmrTimestamp(value) {
    const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})([WS])?$/.exec(value);
    if (m === null) {
        return null;
    }
    const offsetHours = m[7] === 'S' ? 2 : 1;
    return Date.UTC(2000 + Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) - offsetHours, Number(m[5]), Number(m[6]));
}
/** Converts a "value*unit" field to the base unit used in MeterReading (W, kWh, V, A, m3) */
function quantity(field) {
    if (field === undefined) {
        return null;
    }
    const [raw, unit] = field.split('*');
    const value = Number(raw);
    if (raw === '' || Number.isNaN(value)) {
        return null;
    }
    switch (unit) {
        case 'kW':
            return Math.round(value * 1000);
        case 'Wh':
            return value / 1000;
        default:
            return value;
    }
}
/**
 * Parses a full telegram into a MeterReading.
 * @throws DsmrError when the telegram is malformed or the CRC does not match
 */
export function parseTelegram(telegram, now = Date.now()) {
    const bang = telegram.lastIndexOf('!');
    if (!telegram.startsWith('/') || bang < 0) {
        throw new DsmrError('Not a DSMR telegram');
    }
    const crcText = telegram.slice(bang + 1).trim();
    if (crcText.length > 0) {
        const expected = parseInt(crcText, 16);
        const actual = crc16(telegram.slice(0, bang + 1));
        if (expected !== actual) {
            throw new DsmrError(`CRC mismatch: expected ${crcText}, computed ${actual.toString(16).toUpperCase().padStart(4, '0')}`);
        }
    }
    // Map each OBIS reference to its parenthesised fields; values may continue on the next line (DSMR 2/3 gas)
    const objects = new Map();
    let last = null;
    for (const line of telegram.slice(0, bang).split(/\r?\n/).slice(1)) {
        const fields = [...line.matchAll(/\(([^)]*)\)/g)].map(f => f[1]);
        const obis = /^(\d+-\d+:\d+\.\d+\.\d+)/.exec(line);
        if (obis !== null) {
            last = fields;
            objects.set(obis[1], fields);
        }
        else if (line.startsWith('(') && last !== null) {
            last.push(...fields);
        }
    }
    const first = (obis) => quantity(objects.get(obis)?.[0]);
    const importW = first('1-0:1.7.0');
    const exportW = first('1-0:2.7.0') ?? 0;
    if (importW === null) {
        throw new DsmrError('Telegram has no actual power (1-0:1.7.0)');
    }
    // Netto per phase: import minus export; fall back to the total on single-phase meters
    const phase = (imp, exp) => {
        const i = first(imp);
        return i === null ? null : i - (first(exp) ?? 0);
    };
    const p1 = phase('1-0:21.7.0', '1-0:22.7.0');
    const phasesW = [p1 ?? importW - exportW, phase('1-0:41.7.0', '1-0:42.7.0') ?? 0, phase('1-0:61.7.0', '1-0:62.7.0') ?? 0];
    const sum = (...obis) => obis.reduce((total, o) => total + (first(o) ?? 0), 0);
    const tariffRaw = first('0-0:96.14.0');
    // Gas lives on an M-Bus channel n with device type 3; Belgian meters use 24.2.3 instead of 24.2.1
    let gasM3 = null;
    let gasTimestamp = null;
    for (let n = 1; n <= 4 && gasM3 === null; n++) {
        const type = objects.get(`0-${String(n)}:24.1.0`)?.[0];
        const reading = objects.get(`0-${String(n)}:24.2.1`) ?? objects.get(`0-${String(n)}:24.2.3`) ?? objects.get(`0-${String(n)}:24.3.0`);
        if (reading === undefined || (type !== undefined && Number(type) !== 3)) {
            continue;
        }
        const valueField = reading.find(f => f.endsWith('*m3')) ?? reading[reading.length - 1];
        const value = quantity(valueField);
        if (value !== null && value > 0) {
            gasM3 = value;
            gasTimestamp = parseDsmrTimestamp(reading[0]);
        }
    }
    return {
        timestamp: parseDsmrTimestamp(objects.get('0-0:1.0.0')?.[0] ?? '') ?? now,
        importW,
        exportW,
        phasesW,
        voltagesV: [first('1-0:32.7.0'), first('1-0:52.7.0'), first('1-0:72.7.0')],
        currentsA: [first('1-0:31.7.0'), first('1-0:51.7.0'), first('1-0:71.7.0')],
        importKWh: sum('1-0:1.8.1', '1-0:1.8.2') || (first('1-0:1.8.0') ?? 0),
        exportKWh: sum('1-0:2.8.1', '1-0:2.8.2') || (first('1-0:2.8.0') ?? 0),
        tariff: tariffRaw === 1 || tariffRaw === 2 ? tariffRaw : null,
        gasM3,
        gasTimestamp
    };
}
