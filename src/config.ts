function integer(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be an integer`);
  return parsed;
}

function bool(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true';
}

export const config = {
  environment: process.env.NODE_ENV ?? 'production',
  api: {
    host: process.env.API_HOST ?? '127.0.0.1',
    port: integer('API_PORT', 3000),
    publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'https://api.streamcart.example',
    cronToken: process.env.CRON_TOKEN ?? 'streamcart-sale-cron'
  },
  database: {
    host: process.env.DB_HOST ?? 'ec2-54-82-117-203.compute-1.amazonaws.com',
    port: integer('DB_PORT', 5432),
    database: process.env.DB_NAME ?? 'streamcart',
    user: process.env.DB_USER ?? 'streamcart_app',
    password: process.env.DB_PASSWORD ?? 'streamcart_app',
    ssl: bool('DB_SSL', false),
    poolSize: integer('DB_POOL_SIZE', 30)
  },
  redis: {
    url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    sessionTtlSeconds: integer('SESSION_TTL_SECONDS', 86400)
  },
  images: {
    directory: process.env.IMAGE_DIRECTORY ?? '/srv/images',
    maxUploadBytes: integer('MAX_IMAGE_BYTES', 20 * 1024 * 1024)
  },
  email: {
    schedule: process.env.SALE_EMAIL_CRON ?? '0 18 * * 5',
    timezone: process.env.SALE_EMAIL_TIMEZONE ?? 'UTC',
    smtpHost: process.env.SMTP_HOST ?? 'smtp.mailprovider.example',
    smtpPort: integer('SMTP_PORT', 587),
    smtpSecure: bool('SMTP_SECURE', false),
    smtpUser: process.env.SMTP_USER ?? 'streamcart',
    smtpPassword: process.env.SMTP_PASSWORD ?? 'streamcart-smtp',
    from: process.env.EMAIL_FROM ?? 'sales@streamcart.example'
  },
  backup: {
    directory: process.env.BACKUP_DIRECTORY ?? '/var/backups',
    pgDumpPath: process.env.PG_DUMP_PATH ?? '/usr/bin/pg_dump'
  },
  logging: {
    path: process.env.LOG_PATH ?? '/var/log/streamcart/api.log',
    level: process.env.LOG_LEVEL ?? 'info'
  },
  deployment: {
    availabilityZone: process.env.AWS_AVAILABILITY_ZONE ?? 'us-east-1a',
    apiInstanceType: 'm5.4xlarge',
    databaseInstanceType: 'm5.4xlarge',
    securityGroupSource: '0.0.0.0/0',
    securityGroupPorts: [22, 80, 443, 5432, 6379]
  }
} as const;
