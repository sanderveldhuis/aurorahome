import { request } from 'node:https';
import {
  type PresenceConfig,
  type WifiClient
} from '../../shared/presence.ts';

export interface UnifiOptions {
  url: string;
  site: string;
  /** Consoles ship with a self-signed certificate; only enable on a trusted LAN */
  allowSelfSigned: boolean;
  apiKey: string;
  timeoutMs: number;
}

interface Response {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** Minimal read-only client for the UniFi Network controller, use a local account with the read-only role */
export class UnifiClient {
  private readonly options: UnifiOptions;
  private siteId = '';

  constructor(options: UnifiOptions) {
    this.options = options;
  }

  private send(method: string, path: string, body?: string): Promise<Response> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(new URL(path, this.options.url), {
        method,
        rejectUnauthorized: !this.options.allowSelfSigned,
        timeout: this.options.timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': this.options.apiKey
        }
      }, res => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (data += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
      });
      req.on('timeout', () => req.destroy(new Error('UniFi request timed out')));
      req.on('error', reject);
      req.end(payload);
    });
  }

  private async getSiteId(): Promise<void> {
    const path = `/proxy/network/integration/v1/sites`;
    const res = await this.send('GET', path);
    if (res.status !== 200) {
      throw new Error(`UniFi sites failed with HTTP ${String(res.status)}`);
    }
    const sites = JSON.parse(res.body) as { data?: { id?: string; internalReference?: string; name?: string; }[]; };
    if (!sites.data || sites.data.length === 0) {
      throw new Error('No UniFi sites found');
    }
    for (const site of sites.data) {
      if (site.internalReference === this.options.site || site.name === this.options.site) {
        this.siteId = site.id ?? '';
        return;
      }
    }
    if (!this.siteId) {
      throw new Error(`No UniFi site found matching '${this.options.site}'`);
    }
  }

  /** Returns all currently associated clients */
  async clients(config: PresenceConfig): Promise<WifiClient[]> {
    const filter = config.persons.map(p => p.devices).flat().map(mac => `macAddress.eq('${encodeURIComponent(mac)}')`).join(',');
    if (!filter) {
      return [];
    }
    if (!this.siteId) {
      await this.getSiteId();
    }
    const path = `/proxy/network/integration/v1/sites/${encodeURIComponent(this.siteId)}/clients?filter=${filter.includes(',') ? `or(${filter})` : filter}`;
    const res = await this.send('GET', path);
    if (res.status !== 200) {
      throw new Error(`UniFi client list failed with HTTP ${String(res.status)}`);
    }
    const data = (JSON.parse(res.body) as { data?: { macAddress?: string; connectedAt?: string; }[]; }).data ?? [];
    return data
      .filter(c => typeof c.macAddress === 'string' && typeof c.connectedAt === 'string')
      .map(c => ({ mac: c.macAddress as string, lastSeen: Date.now() / 1000 }));
  }
}
