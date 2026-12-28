import { request } from 'node:https';
/**
 * Minimal read-only client for the UniFi Network controller.
 */
export class UnifiClient {
    _options;
    _siteId = '';
    /**
     * Constructs the UniFi client.
     * @param options the options
     */
    constructor(options) {
        this._options = options;
    }
    /**
     * Returns all currently available clients.
     * @param config the presence configuration
     */
    async clients(config) {
        // Ensure the site ID is available before making the client request
        if (!this._siteId) {
            await this._getSiteId();
        }
        // Construct filter for UniFi query
        const filter = config.persons.map(p => p.devices).flat().map(mac => `macAddress.eq('${encodeURIComponent(mac)}')`).join(',');
        if (!filter) {
            return [];
        }
        // Execute HTTP request to get the list of clients matching the filter
        const res = await this._httpRequest('GET', `/proxy/network/integration/v1/sites/${encodeURIComponent(this._siteId)}/clients?filter=${filter.includes(',') ? `or(${filter})` : filter}`);
        if (res.status !== 200) {
            throw new Error(`UniFi client list failed with HTTP ${String(res.status)}`);
        }
        // Parse the response body to extract the list of sites
        const data = JSON.parse(res.body).data ?? [];
        return data
            .filter(c => typeof c.macAddress === 'string' && typeof c.connectedAt === 'string')
            .map(c => ({ mac: c.macAddress, lastSeen: Date.now() / 1000 }));
    }
    /**
     * Requests the list of UniFi sites and sets the site ID for the configured site.
     * @returns A promise that resolves when the site ID has been found
     */
    async _getSiteId() {
        // Execute HTTP request to get the list of sites
        const res = await this._httpRequest('GET', '/proxy/network/integration/v1/sites');
        if (res.status !== 200) {
            throw new Error(`UniFi sites failed with HTTP ${String(res.status)}`);
        }
        // Parse the response body to extract the list of sites
        const sites = JSON.parse(res.body);
        if (!sites.data || sites.data.length === 0) {
            throw new Error('No UniFi sites found');
        }
        // Find the site matching the configured site
        for (const site of sites.data) {
            if (site.internalReference === this._options.site || site.name === this._options.site) {
                this._siteId = site.id ?? '';
                return;
            }
        }
        if (!this._siteId) {
            throw new Error(`No UniFi site found matching '${this._options.site}'`);
        }
    }
    /**
     * Sends an HTTP request to the UniFi API with the specified method, path, and optional body.
     * @param method the HTTP method
     * @param path the API path
     * @param body the request body (optional)
     * @returns
     */
    _httpRequest(method, path, body) {
        return new Promise((resolve, reject) => {
            const payload = body === undefined ? undefined : JSON.stringify(body);
            const req = request(new URL(path, this._options.url), {
                method,
                rejectUnauthorized: false,
                timeout: this._options.timeoutMs,
                headers: {
                    'Content-Type': 'application/json',
                    'X-API-Key': this._options.apiKey
                }
            }, res => {
                let data = '';
                res.setEncoding('utf8');
                res.on('data', (chunk) => (data += chunk));
                res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
            });
            req.on('timeout', () => req.destroy(new Error('UniFi request timed out')));
            req.on('error', reject);
            req.end(payload);
        });
    }
}
