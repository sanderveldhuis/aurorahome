import {
  describe,
  expect,
  it
} from 'vitest';
import {
  crc16,
  DsmrError,
  parseDsmrTimestamp,
  parseTelegram,
  TelegramFramer
} from '../shared/dsmr.ts';
import {
  formatDsmrTimestamp,
  simulateTelegram
} from '../shared/simulation.ts';

// Reference telegrams and CRCs from the independent dsmr_parser project (test/example_telegrams.py)
const telegram = (...lines: string[]) => lines.join('\r\n') + '\r\n';

const TELEGRAM_V5 = telegram(
  '/ISk5\\2MT382-1000',
  '',
  '1-3:0.2.8(50)',
  '0-0:1.0.0(170102192002W)',
  '0-0:96.1.1(4B384547303034303436333935353037)',
  '1-0:1.8.1(000004.426*kWh)',
  '1-0:1.8.2(000002.399*kWh)',
  '1-0:2.8.1(000002.444*kWh)',
  '1-0:2.8.2(000000.000*kWh)',
  '0-0:96.14.0(0002)',
  '1-0:1.7.0(00.244*kW)',
  '1-0:2.7.0(00.000*kW)',
  '0-0:96.7.21(00013)',
  '0-0:96.7.9(00000)',
  '1-0:99.97.0(0)(0-0:96.7.19)',
  '1-0:32.32.0(00000)',
  '1-0:52.32.0(00000)',
  '1-0:72.32.0(00000)',
  '1-0:32.36.0(00000)',
  '1-0:52.36.0(00000)',
  '1-0:72.36.0(00000)',
  '0-0:96.13.0()',
  '1-0:32.7.0(0230.0*V)',
  '1-0:52.7.0(0230.0*V)',
  '1-0:72.7.0(0229.0*V)',
  '1-0:31.7.0(0.48*A)',
  '1-0:51.7.0(0.44*A)',
  '1-0:71.7.0(0.86*A)',
  '1-0:21.7.0(00.070*kW)',
  '1-0:41.7.0(00.032*kW)',
  '1-0:61.7.0(00.142*kW)',
  '1-0:22.7.0(00.000*kW)',
  '1-0:42.7.0(00.000*kW)',
  '1-0:62.7.0(00.000*kW)',
  '0-1:24.1.0(003)',
  '0-1:96.1.0(3232323241424344313233343536373839)',
  '0-1:24.2.1(170102161005W)(00000.107*m3)',
  '0-2:24.1.0(003)',
  '0-2:96.1.0()',
  '!6EEE'
);

const TELEGRAM_V5_TWO_MBUS = telegram(
  '/ISK5\\2M550T-1012',
  '',
  '1-3:0.2.8(50)',
  '0-0:1.0.0(200426223325S)',
  '0-0:96.1.1(4530303434303037333832323436303139)',
  '1-0:1.8.1(002130.115*kWh)',
  '1-0:1.8.2(000245.467*kWh)',
  '1-0:2.8.1(000000.000*kWh)',
  '1-0:2.8.2(000000.000*kWh)',
  '0-0:96.14.0(0001)',
  '1-0:1.7.0(00.111*kW)',
  '1-0:2.7.0(00.000*kW)',
  '0-0:96.7.21(00005)',
  '0-0:96.7.9(00003)',
  '1-0:99.97.0(1)(0-0:96.7.19)(190326095015W)(0000002014*s)',
  '1-0:32.32.0(00001)',
  '1-0:52.32.0(00001)',
  '1-0:72.32.0(00192)',
  '1-0:32.36.0(00001)',
  '1-0:52.36.0(00001)',
  '1-0:72.36.0(00001)',
  '0-0:96.13.0()',
  '1-0:32.7.0(229.9*V)',
  '1-0:52.7.0(229.2*V)',
  '1-0:72.7.0(222.9*V)',
  '1-0:31.7.0(000*A)',
  '1-0:51.7.0(000*A)',
  '1-0:71.7.0(001*A)',
  '1-0:21.7.0(00.056*kW)',
  '1-0:41.7.0(00.000*kW)',
  '1-0:61.7.0(00.055*kW)',
  '1-0:22.7.0(00.000*kW)',
  '1-0:42.7.0(00.000*kW)',
  '1-0:62.7.0(00.000*kW)',
  '0-1:24.1.0(003)',
  '0-1:96.1.0()',
  '0-1:24.2.1(700101010000W)(00000000)',
  '0-2:24.1.0(003)',
  '0-2:96.1.0(4730303339303031393336393930363139)',
  '0-2:24.2.1(200426223001S)(00246.138*m3)',
  '!56DD'
);

const TELEGRAM_FLUVIUS_V171 = telegram(
  '/FLU5\\253769484_A',
  '',
  '0-0:96.1.4(50217)',
  '0-0:96.1.1(3153414733313031303231363035)',
  '0-0:1.0.0(200512135409S)',
  '1-0:1.8.1(000000.034*kWh)',
  '1-0:1.8.2(000015.758*kWh)',
  '1-0:2.8.1(000000.000*kWh)',
  '1-0:2.8.2(000000.011*kWh)',
  '1-0:1.4.0(02.351*kW)',
  '1-0:1.6.0(200509134558S)(02.589*kW)',
  '0-0:98.1.0(3)(1-0:1.6.0)(1-0:1.6.0)(200501000000S)(200423192538S)(03.695*kW)(200401000000S)(200305122139S)(05.980*kW)(200301000000S)(200210035421W)(04.318*kW)',
  '0-0:96.14.0(0001)',
  '1-0:1.7.0(00.000*kW)',
  '1-0:2.7.0(00.000*kW)',
  '1-0:21.7.0(00.000*kW)',
  '1-0:41.7.0(00.000*kW)',
  '1-0:61.7.0(00.000*kW)',
  '1-0:22.7.0(00.000*kW)',
  '1-0:42.7.0(00.000*kW)',
  '1-0:62.7.0(00.000*kW)',
  '1-0:32.7.0(234.7*V)',
  '1-0:52.7.0(234.7*V)',
  '1-0:72.7.0(234.7*V)',
  '1-0:31.7.0(000.00*A)',
  '1-0:51.7.0(000.00*A)',
  '1-0:71.7.0(000.00*A)',
  '0-0:96.3.10(1)',
  '0-0:17.0.0(999.9*kW)',
  '1-0:31.4.0(999*A)',
  '0-0:96.13.0()',
  '0-1:24.1.0(003)',
  '0-1:96.1.1(37464C4F32313139303333373333)',
  '0-1:24.4.0(1)',
  '0-1:24.2.3(200512134558S)(00112.384*m3)',
  '0-2:24.1.0(007)',
  '0-2:96.1.1(3853414731323334353637383930)',
  '0-2:24.2.1(200512134558S)(00872.234*m3)',
  '!3AD7'
);

const TELEGRAM_SAGEMCOM_T210_D_R = telegram(
  '/EST5\\253710000_A',
  '',
  '1-3:0.2.8(50)',
  '0-0:1.0.0(221006155014S)',
  '1-0:1.8.0(006545766*Wh)',
  '1-0:1.8.1(005017120*Wh)',
  '1-0:1.8.2(001528646*Wh)',
  '1-0:1.7.0(000000286*W)',
  '1-0:2.8.0(000000058*Wh)',
  '1-0:2.8.1(000000000*Wh)',
  '1-0:2.8.2(000000058*Wh)',
  '1-0:2.7.0(000000000*W)',
  '1-0:3.8.0(000000747*varh)',
  '1-0:3.8.1(000000000*varh)',
  '1-0:3.8.2(000000747*varh)',
  '1-0:3.7.0(000000000*var)',
  '1-0:4.8.0(003897726*varh)',
  '1-0:4.8.1(002692848*varh)',
  '1-0:4.8.2(001204878*varh)',
  '1-0:4.7.0(000000166*var)',
  '!7EF9'
);

describe('crc16', () => {
  it('matches the published CRC-16/ARC check value', () => {
    expect(crc16('123456789')).toBe(0xbb3d);
  });
});

describe('parseTelegram', () => {
  it('decodes a DSMR 5 telegram', () => {
    const r = parseTelegram(TELEGRAM_V5);
    expect(r.timestamp).toBe(Date.UTC(2017, 0, 2, 18, 20, 2));
    expect(r.importW).toBe(244);
    expect(r.exportW).toBe(0);
    expect(r.phasesW).toEqual([70, 32, 142]);
    expect(r.voltagesV).toEqual([230, 230, 229]);
    expect(r.currentsA).toEqual([0.48, 0.44, 0.86]);
    expect(r.importKWh).toBeCloseTo(6.825, 6);
    expect(r.exportKWh).toBeCloseTo(2.444, 6);
    expect(r.tariff).toBe(2);
    expect(r.gasM3).toBe(0.107);
  });

  it('finds gas on the second M-Bus channel and applies summer time', () => {
    const r = parseTelegram(TELEGRAM_V5_TWO_MBUS);
    expect(r.gasM3).toBe(246.138);
    expect(r.gasTimestamp).toBe(Date.UTC(2020, 3, 26, 20, 30, 1));
    expect(r.tariff).toBe(1);
  });

  it('reads Belgian 24.2.3 gas values', () => {
    expect(parseTelegram(TELEGRAM_FLUVIUS_V171).gasM3).toBe(112.384);
  });

  it('converts W and Wh units', () => {
    const r = parseTelegram(TELEGRAM_SAGEMCOM_T210_D_R);
    expect(r.importW).toBe(286);
    expect(r.importKWh).toBeCloseTo(6545.766, 6);
    expect(r.exportKWh).toBeCloseTo(0.058, 6);
  });

  it('rejects a telegram with a corrupted digit', () => {
    expect(() => parseTelegram(TELEGRAM_V5.replace('00.244*kW', '00.245*kW'))).toThrow(DsmrError);
  });
});

describe('TelegramFramer', () => {
  it('reassembles telegrams from arbitrary chunks and skips leading garbage', () => {
    const stream = `xx!12\r\n${TELEGRAM_V5}${TELEGRAM_V5_TWO_MBUS}/partial`;
    const framer = new TelegramFramer();
    const out: string[] = [];
    for (let i = 0; i < stream.length; i += 7) {
      out.push(...framer.push(stream.slice(i, i + 7)));
    }
    expect(out).toEqual([TELEGRAM_V5, TELEGRAM_V5_TWO_MBUS]);
  });
});

describe('simulated telegrams', () => {
  it('round-trips DSMR timestamps across winter and summer time', () => {
    for (const t of [Date.UTC(2026, 0, 15, 11, 30, 5), Date.UTC(2026, 6, 15, 11, 30, 5), Date.UTC(2026, 2, 29, 0, 59, 59), Date.UTC(2026, 2, 29, 1, 0, 0)]) {
      expect(parseDsmrTimestamp(formatDsmrTimestamp(t))).toBe(t);
    }
  });

  it('produces telegrams with a valid CRC', () => {
    const groups = [{ id: 'pv', name: 'Solar', phase: '3P' as const, role: 'producer' as const, profile: 'solar' }];
    for (let h = 0; h < 24; h++) {
      expect(() => parseTelegram(simulateTelegram(groups, Date.UTC(2026, 5, 21, h)))).not.toThrow();
    }
  });
});
