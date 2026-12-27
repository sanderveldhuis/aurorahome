'glc service';

import {
  glconfig,
  ipc,
  log
} from 'glidelite/backend';
import { type GroupConfig } from '../../shared/energy.ts';
import { simulateGroupPower } from '../../shared/simulation.ts';
import { type GroupsReading } from '../../shared/types.ts';
import { readShellyGroups } from '../lib/shelly.ts';

/*
 * Measures power per circuit group in the meter cabinet.
 */

const config = glconfig.groups as { source: 'simulated' | 'shelly'; pollMs: number; list: GroupConfig[]; };

ipc.start('groups');

let busy = false;

async function poll(): Promise<void> {
  if (busy) {
    return;
  }
  busy = true;
  try {
    const now = Date.now();
    const power = config.source === 'shelly'
      ? await readShellyGroups(config.list, Math.min(1500, config.pollMs))
      : new Map(config.list.map(g => [g.id, simulateGroupPower(g, now)]));

    const reading: GroupsReading = {
      timestamp: now,
      groups: config.list.map(g => ({ id: g.id, name: g.name, phase: g.phase, role: g.role, powerW: power.get(g.id) ?? null }))
    };
    ipc.publish('groups', reading);
  }
  catch (error) {
    log.groups.error('Polling failed:', error instanceof Error ? error.message : error);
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
  log.groups.info('Stopped');
});

log.groups.info(`Started with source '${config.source}' for ${String(config.list.length)} groups`);
