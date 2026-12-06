import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Types } from 'mongoose';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

let mongod: MongoMemoryServer;
let db: typeof import('../src/config/db');
let models: typeof import('../src/models');
let store: typeof import('../src/store');

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({ binary: { version: '7.0.24' } });
  process.env.DATA_STORE = 'mongodb';
  process.env.MONGODB_URI = mongod.getUri('sizzle_test');
  db = await import('../src/config/db');
  models = await import('../src/models');
  store = await import('../src/store');
  await db.connectDb();
}, 60000);

afterAll(async () => { if (db) await db.disconnectDb(); if (mongod) await mongod.stop(); });

describe('MongoDB storage', () => {
  it('migrates only the requested restaurant without overwriting the target', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'sizzle-migrate-'));
    const rid = new Types.ObjectId();
    const uid = new Types.ObjectId();
    const other = new Types.ObjectId();
    await mkdir(join(folder, '_index'), { recursive: true });
    await mkdir(join(folder, 'Test'), { recursive: true });
    await writeFile(join(folder, '_index', 'restaurants.jsonl'), JSON.stringify({ _id: String(rid), ownerId: String(uid), name: 'Migrated', slug: 'migrated' }) + '\n' + JSON.stringify({ _id: String(other), ownerId: String(uid), name: 'Other', slug: 'other' }) + '\n');
    await writeFile(join(folder, 'Test', 'login-ids.jsonl'), JSON.stringify({ _id: String(uid), restaurantId: String(rid), role: 'OWNER', name: 'Owner', email: 'migrate@test.local', status: 'ACTIVE' }) + '\n');
    const run = promisify(execFile);
    const script = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const args = [script, 'src/scripts/migrateRestaurant.ts', String(rid)];
    const options = { cwd: process.cwd(), env: { ...process.env, DATA_STORE: 'archive', ARCHIVE_DIR: folder, MONGODB_URI: mongod.getUri('migrate_test') } };
    const preview = await run(process.execPath, args, options);
    expect(preview.stdout).toContain('dry-run');
    await run(process.execPath, [...args, '--apply', '--offline-confirmed'], options);
    const conn = await (await import('mongoose')).default.createConnection(mongod.getUri('migrate_test')).asPromise();
    try {
      expect(await conn.collection('restaurants').countDocuments({})).toBe(1);
      const user = await conn.collection('users').findOne({ _id: uid });
      expect(String(user?.restaurantId)).toBe(String(rid));
      await expect(run(process.execPath, [...args, '--apply', '--offline-confirmed'], options)).rejects.toThrow();
    } finally { await conn.close(); }
  }, 30000);
  it('enforces staff API permissions using MongoDB-backed users', async () => {
    const rid = new Types.ObjectId();
    const owner = await models.UserModel.create({ restaurantId: rid, role: 'OWNER', name: 'Owner', email: 'owner-role@test.local' });
    await models.RestaurantModel.create({ _id: rid, ownerId: owner._id, name: 'Role test', slug: 'role-test' });
    const waiter = await models.UserModel.create({ restaurantId: rid, role: 'WAITER', name: 'Waiter', email: 'waiter-role@test.local' });
    const { issueTokens } = await import('../src/modules/auth/auth.service');
    const ownerToken = (await issueTokens(owner)).accessToken;
    const waiterToken = (await issueTokens(waiter)).accessToken;
    const { createApp } = await import('../src/app');
    const server = createApp().listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const request = (token: string) => fetch(`http://127.0.0.1:${port}/api/staff`, { headers: { authorization: `Bearer ${token}` } });
      expect((await request(ownerToken)).status).toBe(200);
      expect((await request(waiterToken)).status).toBe(403);
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  }, 30000);
  it('persists and retrieves tenant records and report files', async () => {
    const restaurantId = new Types.ObjectId();
    const owner = await models.UserModel.create({ restaurantId, role: 'OWNER', name: 'Test owner', email: 'mongo@test.local' });
    await models.RestaurantModel.create({ _id: restaurantId, ownerId: owner._id, name: 'Mongo test', slug: 'mongo-test' });
    expect((await models.UserModel.findOne({ restaurantId }).lean())?.name).toBe('Test owner');
    const path = `${restaurantId}/report/2026-01-01-day-close.json`;
    await store.writeArchiveFile(path, '{"ok":true}');
    expect(await store.readArchiveFile(path)).toBe('{"ok":true}');
    expect(await store.listArchiveFiles(`${restaurantId}/report`)).toEqual(['2026-01-01-day-close.json']);
    expect(store.folderForRestaurant(restaurantId)).toBe(String(restaurantId));
  });
});
