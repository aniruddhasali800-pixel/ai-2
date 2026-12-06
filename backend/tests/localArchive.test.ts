import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { OrderModel } from '../src/models';
import { signAccessToken } from '../src/middleware/auth';
import { connectTestDb, disconnectTestDb, makeRestaurant, makeUser, resetDb } from './helpers';

let server: Server;
let base: string;
beforeAll(async () => {
  await connectTestDb(); await resetDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/reports/local-archive`;
});
afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); await disconnectTestDb(); });

describe('owner archive export', () => {
  it('returns only the owner restaurant and rejects staff', async () => {
    const first = await makeRestaurant();
    const second = await makeRestaurant();
    const waiter = await makeUser(first.restaurant._id, 'WAITER', 'Waiter');
    const makeOrder = (restaurantId: unknown, orderNumber: string) => OrderModel.create({ restaurantId, orderNumber, source: 'CASHIER', items: [], trackingToken: `secret-${orderNumber}` });
    await makeOrder(first.restaurant._id, 'one');
    await makeOrder(second.restaurant._id, 'two');
    const token = (user: any) => signAccessToken({ sub: String(user._id), rid: String(user.restaurantId), role: user.role, name: user.name });
    const owner = await fetch(base, { headers: { Authorization: `Bearer ${token(first.owner)}` } });
    expect(owner.status).toBe(200);
    const result = await owner.json() as any;
    expect(result.orders.map((order: any) => order.orderNumber)).toEqual(['one']);
    expect(result.orders[0].trackingToken).toBeUndefined();
    expect((await fetch(base, { headers: { Authorization: `Bearer ${token(waiter)}` } })).status).toBe(403);
    expect((await fetch(base)).status).toBe(401);
    expect(await OrderModel.countDocuments()).toBe(2);
  });
});
