/*
 * Determines who is home from the phones connected to the network.
 * Requires the UniFi API key with the read-only role to be created only on the local device, not on the online UI.
 */
'glc service';

import {
  glconfig,
  ipc,
  log
} from 'glidelite/backend';
import type {
  PersonPresence,
  PresenceReading
} from '../../../shared/types.ts';
import { loadSecrets } from '../../lib/secrets.ts';
import type {
  PresenceConfig,
  WifiClient
} from './types.ts';
import { UnifiClient } from './unifi.ts';

/**
 * Determines who is home from the phones connected to the network.
 */
class Presence {
  _config = {} as PresenceConfig;
  _secrets = {} as Record<string, any>;
  _unifiClient: UnifiClient | undefined;
  _pollTimer: NodeJS.Timeout | undefined;
  _presence: PresenceReading | null = null;

  /**
   * Starts determining presence.
   */
  async start(): Promise<void> {
    // Validate configuration
    if (!this._validateConfig()) {
      return;
    }
    this._config = glconfig.presence;

    // Load UniFi client when required
    if (this._config.source === 'unifi') {
      const secrets = loadSecrets().unifi;
      if (
        'unifi' in glconfig.presence &&
        'url' in glconfig.presence.unifi && typeof glconfig.presence.unifi.url === 'string' && glconfig.presence.unifi.url.trim() !== '' &&
        'site' in glconfig.presence.unifi && typeof glconfig.presence.unifi.site === 'string' && glconfig.presence.unifi.site.trim() !== '' &&
        secrets && 'apiKey' in secrets && typeof secrets.apiKey === 'string' && secrets.apiKey.trim() !== ''
      ) {
        this._unifiClient = new UnifiClient({ ...glconfig.presence.unifi, apiKey: secrets.apiKey, timeoutMs: 5000 });
      }
      else {
        log.presence.error('Invalid configuration, UniFi settings invalid or incomplete');
        return;
      }
    }

    // Start IPC
    ipc.start('presence');

    // Start polling for presence updates
    this._pollTimer = setInterval(async () => {
      this._poll();
    }, this._config.intervalMs ?? 60000);
    void this._poll();

    log.presence.info(`Started with source '${this._config.source ?? 'simulated'}' for ${String(this._config.persons.length)} persons`);
  }

  /**
   * Stops determining presence.
   * @details the presence should not be used anymore after being stopped
   */
  stop(): void {
    // Stop timer
    clearInterval(this._pollTimer);

    // Stop IPC
    ipc.stop();

    log.presence.info('Stopped');
  }

  /**
   * Validates the presence configuration.
   * @returns True if the configuration is valid, false otherwise
   */
  _validateConfig(): boolean {
    if (!('presence' in glconfig) || !('source' in glconfig.presence)) {
      // Not an error, presence just not enabled
      log.presence.info('Presence configuration not found');
      return false;
    }
    if (glconfig.presence.source !== 'simulated' && glconfig.presence.source !== 'unifi') {
      log.presence.error('Invalid configuration, source not valid');
      return false;
    }
    if ('intervalMs' in glconfig.presence && typeof glconfig.presence.intervalMs !== 'number') {
      log.presence.error('Invalid configuration, intervalMs not a number');
      return false;
    }
    if ('awayAfterSec' in glconfig.presence && typeof glconfig.presence.awayAfterSec !== 'number') {
      log.presence.error('Invalid configuration, awayAfterSec not a number');
      return false;
    }
    if (!('persons' in glconfig.presence)) {
      log.presence.error('Invalid configuration, persons not found');
      return false;
    }
    if (!Array.isArray(glconfig.presence.persons)) {
      log.presence.error('Invalid configuration, persons not an array');
      return false;
    }
    if (glconfig.presence.persons.length === 0) {
      log.presence.error('Invalid configuration, persons array is empty');
      return false;
    }
    for (const person of glconfig.presence.persons) {
      if (
        !('name' in person) || typeof person.name !== 'string' || person.name.trim() === '' ||
        !('devices' in person) || !Array.isArray(person.devices) || person.devices.length === 0
      ) {
        log.presence.error('Invalid configuration, person name or devices missing');
        return false;
      }
      for (const device of person.devices) {
        if (typeof device !== 'string' || device.trim() === '') {
          log.presence.error('Invalid configuration, person device missing');
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Polls the network to determine which phones are connected and updates presence status.
   */
  async _poll(): Promise<void> {
    const now = Date.now();

    try {
      const clients = this._unifiClient !== undefined ? await this._unifiClient.clients(this._config) : this._simulateClients(now);
      if (clients === null) {
        return;
      }
      this._presence = this._updatePresence(clients, now);
      ipc.publish('presence', this._presence);
    }
    catch (error) {
      // Keep the last known state: an unreachable controller must not make everybody "away"
      log.presence.warn('Polling failed,', error instanceof Error ? error.message : error);
    }
  }

  /**
   * Update the presence status based on the currently connected Wi-Fi clients
   * @param clients the list of currently connected Wi-Fi clients
   * @param now the current timestamp in milliseconds
   * @returns the updated presence reading
   */
  _updatePresence(clients: WifiClient[], now: number): PresenceReading {
    const normalize = (mac: string) => mac.toLowerCase().replace(/-/g, ':');
    const byMac = new Map(clients.map(c => [normalize(c.mac), c]));

    const persons = this._config.persons.map((person): PersonPresence => {
      const home = person.devices.some(mac => {
        const client = byMac.get(normalize(mac));
        return client !== undefined && now / 1000 - client.lastSeen <= (this._config.awayAfterSec ?? 600);
      });
      const before = this._presence?.persons.find(p => p.name === person.name);
      const since = before !== undefined && before.home === home ? before.since : now;
      return { name: person.name, home, since };
    });

    return { timestamp: now, persons };
  }

  /**
   * Simulated UniFi client list: each configured person follows a daily routine of work, errands and evenings out.
   * @param timestamp the current timestamp in milliseconds
   * @returns the simulated list of connected Wi-Fi clients
   */
  _simulateClients(timestamp: number): WifiClient[] {
    const d = new Date(timestamp);
    const day = d.getDay();
    const weekend = day === 0 || day === 6;
    const h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;

    const between = (h: number, from: number, to: number): boolean => {
      return from <= to ? h >= from && h < to : h >= from || h < to;
    };

    return this._config.persons.flatMap((person, index) => {
      // Shift each person's routine a little so they do not move in lockstep
      const ph = (h + 24 - index * 0.75) % 24;
      const away = weekend
        ? between(ph, 10.5, 12) || (index % 2 === 1 && between(ph, 14, 17))
        : between(ph, 8.25, index % 2 === 0 ? 17.5 : 14.5) || (day === 3 && between(ph, 19.5, 21.5));
      if (away || person.devices.length === 0) {
        return [];
      }
      return [{ mac: person.devices[0], lastSeen: Math.floor(timestamp / 1000) - 5 }];
    });
  }
}

// Construct the presence and handle graceful/error shutdown
const presence = new Presence();
process.on('SIGINT', () => {
  presence.stop();
});
presence.start();
