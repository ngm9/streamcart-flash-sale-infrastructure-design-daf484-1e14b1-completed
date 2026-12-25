import { spawnSync } from 'node:child_process';
import cron, { ScheduledTask } from 'node-cron';
import { Logger } from 'pino';
import { config } from './config';
import { StoreDatabase } from './db';
import { SaleRecipient } from './models';

export interface EmailRunResult {
  recipients: number;
  sent: number;
  failed: number;
  elapsedMs: number;
}

export class SaleEmailCron {
  private task: ScheduledTask | null = null;
  private running = false;

  constructor(private readonly database: StoreDatabase, private readonly logger: Logger) {}

  start(): void {
    this.task = cron.schedule(
      config.email.schedule,
      () => {
        void this.run().catch((error) => this.logger.error({ err: error }, 'sale_email failed'));
      },
      { timezone: config.email.timezone }
    );
  }

  stop(): void {
    this.task?.stop();
  }

  async run(): Promise<EmailRunResult> {
    if (this.running) throw new Error('Sale email job is already running');
    this.running = true;
    const started = Date.now();
    let sent = 0;
    let failed = 0;

    try {
      const recipients = await this.database.listSaleRecipients();
      this.logger.info({ recipients: recipients.length }, 'sale_email started');

      for (let index = 0; index < recipients.length; index += 1) {
        const recipient = recipients[index];
        try {
          this.sendSmtp(recipient);
          sent += 1;
        } catch (error) {
          failed += 1;
          this.logger.warn({ err: error, recipientId: recipient.id }, 'sale_email recipient failed');
        }

        if ((index + 1) % 100 === 0) {
          this.logger.info(
            { batch: index + 1, sent, failed, elapsed_ms: Date.now() - started },
            'sale_email progress'
          );
        }
      }

      const result = { recipients: recipients.length, sent, failed, elapsedMs: Date.now() - started };
      this.logger.info(result, 'sale_email completed');
      return result;
    } finally {
      this.running = false;
    }
  }

  private sendSmtp(recipient: SaleRecipient): void {
    const safeAddress = recipient.email.replace(/[\r\n]/g, '');
    const safeName = recipient.displayName.replace(/[<>]/g, '');
    const scheme = config.email.smtpSecure ? 'smtps' : 'smtp';
    const message = [
      `From: ${config.email.from}`,
      `To: ${safeAddress}`,
      'Subject: The StreamCart flash sale is live',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=UTF-8',
      '',
      `<html><body><h1>The sale is live</h1><p>Hello ${safeName}, shop today’s offers while inventory lasts.</p><p><a href="https://streamcart.example/sale">Shop the sale</a></p></body></html>`
    ].join('\r\n');

    const args = [
      '--silent',
      '--show-error',
      '--ssl-reqd',
      '--url',
      `${scheme}://${config.email.smtpHost}:${config.email.smtpPort}`,
      '--user',
      `${config.email.smtpUser}:${config.email.smtpPassword}`,
      '--mail-from',
      config.email.from,
      '--mail-rcpt',
      safeAddress,
      '--upload-file',
      '-'
    ];

    const result = spawnSync('/usr/bin/curl', args, {
      input: message,
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 1024 * 1024
    });

    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`SMTP exited with status ${result.status}: ${result.stderr.trim()}`);
    }
  }
}
