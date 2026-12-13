'glc service';

import {
  glconfig,
  ipc,
  log
} from 'glidelite/backend';
import { Socket } from 'node:net';
import {
  DsmrError,
  parseTelegram,
  TelegramFramer
} from '../../shared/dsmr.ts';
import { simulateTelegram } from '../../shared/simulation.ts';

/*
 * Reads the smart meter P1 port. In production the port is exposed over TCP by a P1-to-Wi-Fi/Ethernet bridge
 * (an own ESP32 PCB or an off-the-shelf "P1 to TCP" dongle in raw mode).
 */

const config = glconfig.meter as { source: 'simulated' | 'tcp'; host: string; port: number; reconnectMs: number; };
const STALE_MS = 30000;

ipc.start('meter');

let lastTelegram = 0;

function handle(telegram: string): void {
  try {
    ipc.publish('meter', parseTelegram(telegram));
    lastTelegram = Date.now();
  }
  catch (error) {
    if (error instanceof DsmrError) {
      log.meter.warn('Dropped telegram:', error.message);
    }
    else {
      throw error;
    }
  }
}

const timers: NodeJS.Timeout[] = [];
let socket: Socket | null = null;

if (config.source === 'tcp') {
  const connect = () => {
    const framer = new TelegramFramer();
    socket = new Socket();
    socket.setEncoding('latin1');
    socket.on('data', (chunk: string) => framer.push(chunk).forEach(handle));
    socket.on('error', error => log.meter.warn('P1 connection error:', error.message));
    socket.on('close', () => {
      socket = null;
      timers.push(setTimeout(connect, config.reconnectMs));
    });
    socket.connect(config.port, config.host, () => log.meter.info(`Connected to P1 bridge ${config.host}:${String(config.port)}`));
  };
  connect();

  // A bridge can keep the TCP connection open while the meter stopped sending; force a reconnect
  timers.push(setInterval(() => {
    if (socket !== null && Date.now() - lastTelegram > STALE_MS) {
      log.meter.warn('No telegram received for 30 s, reconnecting');
      lastTelegram = Date.now();
      socket.destroy();
    }
  }, 5000));
}
else {
  const groups = (glconfig.groups?.list ?? []) as Parameters<typeof simulateTelegram>[0];
  timers.push(setInterval(() => handle(simulateTelegram(groups, Date.now())), 1000));
}

process.on('SIGINT', () => {
  timers.forEach(t => clearTimeout(t));
  socket?.destroy();
  ipc.stop();
  log.meter.info('Stopped');
});

log.meter.info(`Started with source '${config.source}'`);
