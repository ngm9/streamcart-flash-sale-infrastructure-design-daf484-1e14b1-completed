import { randomBytes } from 'node:crypto';
import { createClient, RedisClientType } from 'redis';
import { config } from './config';
import { UserSession } from './models';

export class SessionStore {
  private readonly client: RedisClientType = createClient({ url: config.redis.url });

  async connect(): Promise<void> {
    await this.client.connect();
  }

  async create(userId: string, email: string): Promise<{ sessionId: string; expiresIn: number }> {
    const sessionId = randomBytes(32).toString('hex');
    const session: UserSession = { userId, email, createdAt: new Date().toISOString() };
    await this.client.set(`session:${sessionId}`, JSON.stringify(session), {
      EX: config.redis.sessionTtlSeconds
    });
    return { sessionId, expiresIn: config.redis.sessionTtlSeconds };
  }

  async get(sessionId: string): Promise<UserSession | null> {
    const value = await this.client.get(`session:${sessionId}`);
    if (!value) return null;
    return JSON.parse(value) as UserSession;
  }

  async destroy(sessionId: string): Promise<void> {
    await this.client.del(`session:${sessionId}`);
  }

  async close(): Promise<void> {
    if (this.client.isOpen) await this.client.quit();
  }
}
