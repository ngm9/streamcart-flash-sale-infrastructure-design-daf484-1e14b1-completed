import { createHash, randomUUID } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { config } from './config';
import { CheckoutItem, CheckoutResult, Product, SaleRecipient } from './models';

export class StoreError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'StoreError';
  }
}

export class StoreDatabase {
  private readonly pool = new Pool({
    host: config.database.host,
    port: config.database.port,
    database: config.database.database,
    user: config.database.user,
    password: config.database.password,
    max: config.database.poolSize,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: config.database.ssl ? { rejectUnauthorized: false } : undefined
  });

  async initialize(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id uuid PRIMARY KEY,
        email text NOT NULL UNIQUE,
        display_name text NOT NULL,
        password_hash text NOT NULL,
        sale_email_enabled boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS products (
        id uuid PRIMARY KEY,
        sku text NOT NULL UNIQUE,
        name text NOT NULL,
        description text NOT NULL,
        price_cents integer NOT NULL CHECK (price_cents >= 0),
        image_key text,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS inventory (
        product_id uuid PRIMARY KEY REFERENCES products(id),
        available_quantity integer NOT NULL CHECK (available_quantity >= 0),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS orders (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id),
        items jsonb NOT NULL,
        total_cents integer NOT NULL,
        status text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS payments (
        id uuid PRIMARY KEY,
        order_id uuid NOT NULL REFERENCES orders(id),
        token_fingerprint text NOT NULL,
        amount_cents integer NOT NULL,
        status text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async health(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async listProducts(limit: number, offset: number): Promise<Product[]> {
    const result = await this.pool.query(
      `SELECT p.id, p.sku, p.name, p.description, p.price_cents,
              p.image_key, COALESCE(i.available_quantity, 0) AS available_quantity
         FROM products p
         LEFT JOIN inventory i ON i.product_id = p.id
        WHERE p.active = true
        ORDER BY p.created_at DESC
        LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    return result.rows.map((row) => ({
      id: String(row.id),
      sku: String(row.sku),
      name: String(row.name),
      description: String(row.description),
      priceCents: Number(row.price_cents),
      imageKey: row.image_key === null ? null : String(row.image_key),
      availableQuantity: Number(row.available_quantity)
    }));
  }

  async findUserByEmail(email: string): Promise<{ id: string; email: string; passwordHash: string } | null> {
    const result = await this.pool.query(
      'SELECT id, email, password_hash FROM users WHERE lower(email) = lower($1) LIMIT 1',
      [email]
    );
    if (result.rowCount === 0) return null;
    return {
      id: String(result.rows[0].id),
      email: String(result.rows[0].email),
      passwordHash: String(result.rows[0].password_hash)
    };
  }

  async checkout(userId: string, requestedItems: CheckoutItem[], paymentToken: string): Promise<CheckoutResult> {
    const quantities = new Map<string, number>();
    for (const item of requestedItems) {
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    }
    const productIds = [...quantities.keys()].sort();
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      const locked = await this.lockProducts(client, productIds);
      if (locked.length !== productIds.length) throw new StoreError('One or more products are unavailable', 409);

      let totalCents = 0;
      const committedItems: Array<{ productId: string; quantity: number; unitPriceCents: number }> = [];

      for (const row of locked) {
        const productId = String(row.id);
        const quantity = quantities.get(productId) ?? 0;
        const available = Number(row.available_quantity);
        if (quantity > available) throw new StoreError(`${String(row.name)} does not have enough inventory`, 409);
        const unitPriceCents = Number(row.price_cents);
        totalCents += unitPriceCents * quantity;
        committedItems.push({ productId, quantity, unitPriceCents });
        await client.query(
          `UPDATE inventory
              SET available_quantity = available_quantity - $1, updated_at = now()
            WHERE product_id = $2`,
          [quantity, productId]
        );
      }

      const orderId = randomUUID();
      const paymentId = randomUUID();
      await client.query(
        `INSERT INTO orders (id, user_id, items, total_cents, status)
         VALUES ($1, $2, $3::jsonb, $4, 'committed')`,
        [orderId, userId, JSON.stringify(committedItems), totalCents]
      );
      await client.query(
        `INSERT INTO payments (id, order_id, token_fingerprint, amount_cents, status)
         VALUES ($1, $2, $3, $4, 'captured')`,
        [paymentId, orderId, createHash('sha256').update(paymentToken).digest('hex'), totalCents]
      );
      await client.query('COMMIT');
      return { orderId, paymentId, status: 'committed', totalCents };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async lockProducts(client: PoolClient, productIds: string[]): Promise<any[]> {
    const result = await client.query(
      `SELECT p.id, p.name, p.price_cents, i.available_quantity
         FROM products p
         JOIN inventory i ON i.product_id = p.id
        WHERE p.active = true AND p.id = ANY($1::uuid[])
        ORDER BY p.id
        FOR UPDATE OF i`,
      [productIds]
    );
    return result.rows;
  }

  async listSaleRecipients(): Promise<SaleRecipient[]> {
    const result = await this.pool.query(
      `SELECT id, email, display_name
         FROM users
        WHERE sale_email_enabled = true
        ORDER BY created_at`
    );
    return result.rows.map((row) => ({
      id: String(row.id),
      email: String(row.email),
      displayName: String(row.display_name)
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
