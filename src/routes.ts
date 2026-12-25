import bcrypt from 'bcryptjs';
import { NextFunction, Request, Response, Router } from 'express';
import { config } from './config';
import { StoreDatabase, StoreError } from './db';
import { SaleEmailCron } from './emailCron';
import { ImageStore } from './imageStore';
import { CheckoutItem, UserSession } from './models';
import { SessionStore } from './sessionStore';

type AsyncAction = (request: Request, response: Response, next: NextFunction) => Promise<void>;

function asyncRoute(action: AsyncAction) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void action(request, response, next).catch(next);
  };
}

function bearerToken(request: Request): string | null {
  const value = request.header('authorization');
  if (!value?.startsWith('Bearer ')) return null;
  return value.slice(7).trim() || null;
}

async function requireSession(request: Request, sessions: SessionStore): Promise<UserSession> {
  const token = bearerToken(request);
  if (!token) throw new StoreError('Authentication required', 401);
  const session = await sessions.get(token);
  if (!session) throw new StoreError('Session expired', 401);
  return session;
}

export function buildRouter(
  database: StoreDatabase,
  sessions: SessionStore,
  imageStore: ImageStore,
  emailCron: SaleEmailCron
): Router {
  const router = Router();

  router.get('/health', asyncRoute(async (_request, response) => {
    await database.health();
    response.json({ status: 'ok' });
  }));

  router.get('/v1/products', asyncRoute(async (request, response) => {
    const requestedLimit = Number.parseInt(String(request.query.limit ?? '50'), 10);
    const requestedOffset = Number.parseInt(String(request.query.offset ?? '0'), 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 200) : 50;
    const offset = Number.isFinite(requestedOffset) ? Math.max(requestedOffset, 0) : 0;
    const products = await database.listProducts(limit, offset);
    response.json({
      products: products.map((product) => ({
        ...product,
        imageUrl: product.imageKey ? `${config.api.publicBaseUrl}/images/${encodeURIComponent(product.imageKey)}` : null
      })),
      limit,
      offset
    });
  }));

  router.post('/v1/auth/login', asyncRoute(async (request, response) => {
    const email = typeof request.body?.email === 'string' ? request.body.email.trim() : '';
    const password = typeof request.body?.password === 'string' ? request.body.password : '';
    if (!email || !password) throw new StoreError('Email and password are required', 400);

    const user = await database.findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new StoreError('Invalid email or password', 401);
    }

    const session = await sessions.create(user.id, user.email);
    response.json(session);
  }));

  router.post('/v1/auth/logout', asyncRoute(async (request, response) => {
    const token = bearerToken(request);
    if (token) await sessions.destroy(token);
    response.status(204).end();
  }));

  router.post('/v1/checkout', asyncRoute(async (request, response) => {
    const session = await requireSession(request, sessions);
    const rawItems = Array.isArray(request.body?.items) ? request.body.items : [];
    const paymentToken = typeof request.body?.paymentToken === 'string' ? request.body.paymentToken : '';
    if (rawItems.length === 0 || !paymentToken) throw new StoreError('Items and payment token are required', 400);

    const items: CheckoutItem[] = rawItems.map((item: any) => ({
      productId: String(item.productId ?? ''),
      quantity: Number(item.quantity)
    }));
    if (items.some((item) => !/^[0-9a-f-]{36}$/i.test(item.productId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20)) {
      throw new StoreError('Checkout contains invalid items', 400);
    }

    const result = await database.checkout(session.userId, items, paymentToken);
    response.status(201).json(result);
  }));

  router.post('/v1/admin/images', imageStore.upload.single('image'), asyncRoute(async (request, response) => {
    await requireSession(request, sessions);
    if (!request.file) throw new StoreError('Image is required', 400);
    response.status(201).json({
      key: request.file.filename,
      url: `${config.api.publicBaseUrl}/images/${encodeURIComponent(request.file.filename)}`,
      bytes: request.file.size
    });
  }));

  router.post('/internal/sale-email', asyncRoute(async (request, response) => {
    if (request.header('x-cron-token') !== config.api.cronToken) throw new StoreError('Invalid cron token', 403);
    const result = await emailCron.run();
    response.json(result);
  }));

  return router;
}
