/**
 * Represents a Wi-Fi client detected on the network
 */
export interface WifiClient {
  mac: string;
  lastSeen: number;
}

/**
 * Represents the presence configuration
 */
export interface PresenceConfig {
  source: 'simulated' | 'unifi';
  intervalMs?: number;
  awayAfterSec?: number;
  persons: {
    name: string;
    devices: string[];
  }[];
}
