import { glconfig } from 'glidelite/backend';
import {
  existsSync,
  readFileSync
} from 'node:fs';
import {
  dirname,
  join,
  resolve
} from 'node:path';

type Secrets = Record<string, Record<string, string> | undefined>;

/**
 * Loads secrets.json, kept out of glconfig.json because that file is committed.
 * @details on the deployment system it lives in /etc/[project] because every install wipes /opt/[project]; during
 * development it lives in the project root next to glconfig.json
 */
export function loadSecrets(): Secrets {
  const candidates: string[] = typeof glconfig.name === 'string' ? [join('/etc', glconfig.name, 'secrets.json')] : [];
  for (const start of [dirname(resolve(process.argv[1] ?? '.')), process.cwd()]) {
    for (let dir = start;; dir = dirname(dir)) {
      if (existsSync(join(dir, 'glconfig.json'))) {
        candidates.push(join(dir, 'secrets.json'));
        break;
      }
      if (dir === dirname(dir)) {
        break;
      }
    }
  }
  const file = candidates.find(f => existsSync(f));
  return file === undefined ? {} : JSON.parse(readFileSync(file).toString()) as Secrets;
}
