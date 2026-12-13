import {
  type PersonPresence,
  type PresenceReading
} from './types.ts';

export interface PresenceConfig {
  /** A phone that has not been seen for this long counts as away; phones sleep their Wi-Fi so keep it at several minutes */
  awayAfterSec: number;
  persons: { name: string; devices: string[]; }[];
}

export interface WifiClient {
  mac: string;
  /** Unix seconds */
  lastSeen: number;
}
