'glc service';

import {
  glconfig,
  ipc,
  log
} from 'glidelite/backend';
import {
  type ClimateConfig,
  updateClimate
} from '../../shared/climate.ts';
import { simulateRoomClimate } from '../../shared/simulation.ts';
import { type ClimateReading } from '../../shared/types.ts';
import { readShellyClimate } from '../lib/shelly.ts';

/*
 * Measures temperature and humidity per room.
 */

const config = glconfig.climate as ClimateConfig & { source: 'simulated' | 'shelly'; };

ipc.start('climate');

let previous: ClimateReading | null = null;
let busy = false;

async function poll(): Promise<void> {
  if (busy) {
    return;
  }
  busy = true;
  try {
    const now = Date.now();
    const values = config.source === 'shelly'
      ? await readShellyClimate(config.rooms, 5000)
      : new Map(config.rooms.map(r => [r.id, simulateRoomClimate(r, now)]));
    previous = updateClimate(previous, values, config, now);
    ipc.publish('climate', previous);
  }
  catch (error) {
    log.climate.error('Polling failed:', error instanceof Error ? error.message : error);
  }
  finally {
    busy = false;
  }
}

const timer = setInterval(() => void poll(), config.pollMs);
void poll();

process.on('SIGINT', () => {
  clearInterval(timer);
  ipc.stop();
  log.climate.info('Stopped');
});

log.climate.info(`Started with source '${config.source}' for ${String(config.rooms.length)} rooms`);
