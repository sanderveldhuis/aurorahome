/*
 * Determines who is home from the phones connected to the network.
 * Requires the unifi API key to be created only on the local device, not on the online UI.
 */
'glc service';

import {
  glconfig,
  ipc,
  log
} from 'glidelite/backend';
import {
  type PresenceConfig,
  type WifiClient
} from '../../../shared/presence.ts';
import { simulateWifiClients } from '../../../shared/simulation.ts';
import {
  type PersonPresence,
  type PresenceReading
} from '../../../shared/types.ts';
import { loadSecrets } from '../../lib/secrets.ts';
import { UnifiClient } from '../../lib/unifi.ts';

// Previous presence reading, used to determine changes in presence status
let previous: PresenceReading | null = null;

// Load the configuration
const config = glconfig.presence as PresenceConfig & {
  source: 'simulated' | 'unifi';
  pollMs: number;
  controller: { url: string; site: string; allowSelfSigned: boolean; };
};

// Create the UniFi client if needed
let unifi: UnifiClient | null = null;
if (config.source === 'unifi') {
  const secrets = loadSecrets().unifi;
  if (secrets?.apiKey === undefined) {
    log.presence.error('Missing unifi.apiKey in secrets.json, presence disabled');
  }
  else {
    unifi = new UnifiClient({ ...config.controller, apiKey: secrets.apiKey, timeoutMs: 5000 });
  }
}

function updatePresence(previous: PresenceReading | null, clients: WifiClient[], config: PresenceConfig, now: number): PresenceReading {
  const normalize = (mac: string) => mac.toLowerCase().replace(/-/g, ':');
  const byMac = new Map(clients.map(c => [normalize(c.mac), c]));

  const persons = config.persons.map((person): PersonPresence => {
    const home = person.devices.some(mac => {
      const client = byMac.get(normalize(mac));
      return client !== undefined && now / 1000 - client.lastSeen <= config.awayAfterSec;
    });
    const before = previous?.persons.find(p => p.name === person.name);
    const since = before !== undefined && before.home === home ? before.since : now;
    return { name: person.name, home, since };
  });

  return { timestamp: now, persons };
}

// Poll for presence of devices on the network
async function poll(): Promise<void> {
  const now = Date.now();
  try {
    const clients = config.source === 'unifi' ? (unifi === null ? null : await unifi.clients(config)) : simulateWifiClients(config, now);
    if (clients === null) {
      return;
    }
    previous = updatePresence(previous, clients, config, now);
    ipc.publish('presence', previous);
  }
  catch (error) {
    // Keep the last known state: an unreachable controller must not make everybody "away"
    log.presence.warn('Polling failed:', error instanceof Error ? error.message : error);
  }
}

// Start IPC
ipc.start('presence');

// Start polling for presence updates
const timer = setInterval(() => void poll(), config.pollMs);
void poll();

// Handle signals for gracefully shutdown
process.on('SIGINT', () => {
  clearInterval(timer);
  ipc.stop();
  log.presence.info('Stopped');
});

log.presence.info(`Started with source '${config.source}' for ${String(config.persons.length)} persons`);
