import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from './config';

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function run(): void {
  mkdirSync(config.backup.directory, { recursive: true });
  const destination = path.join(config.backup.directory, `streamcart-${timestamp()}.dump`);
  const args = [
    '--host', config.database.host,
    '--port', String(config.database.port),
    '--username', config.database.user,
    '--dbname', config.database.database,
    '--format', 'custom',
    '--compress', '6',
    '--file', destination
  ];

  const result = spawnSync(config.backup.pgDumpPath, args, {
    env: {
      ...process.env,
      PGPASSWORD: config.database.password,
      PGSSLMODE: config.database.ssl ? 'require' : 'disable'
    },
    encoding: 'utf8',
    timeout: 8 * 60 * 60 * 1000
  });

  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`pg_dump exited with status ${result.status}: ${result.stderr.trim()}`);
  process.stdout.write(`${new Date().toISOString()} backup completed path=${destination}\n`);
}

try {
  run();
} catch (error) {
  process.stderr.write(`${new Date().toISOString()} backup failed error=${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
