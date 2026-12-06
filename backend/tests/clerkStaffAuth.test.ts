import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { requireAuth } from '../src/middleware/auth';
import { syncClerkSession } from '../src/modules/auth/auth.service';
import { UserModel } from '../src/models';
import { connectTestDb, disconnectTestDb, makeRestaurant, makeUser, resetDb } from './helpers';
import type { Role } from '../src/types/constants';

beforeEach(async () => { await connectTestDb(); await resetDb(); });
afterAll(disconnectTestDb);

describe('staff identity and roles', () => {
  it('rejects a forged token carrying a linked Clerk user ID', async () => {
    const { restaurant } = await makeRestaurant();
    const user = await makeUser(restaurant._id, 'OWNER', 'Owner');
    user.clerkUserId = 'user_victim'; await user.save();
    const token = jwt.sign({ sub: 'user_victim' }, 'attacker-controlled-secret');
    const next = vi.fn();
    await requireAuth({ headers: { authorization: `Bearer ${token}` } } as any, {} as any, next);
    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
  });
  it.each(['OWNER', 'MANAGER', 'CASHIER', 'KITCHEN', 'COOK', 'WAITER'] as Role[])(
    'links verified identity to the existing %s role', async (role) => {
      const { restaurant } = await makeRestaurant();
      const user = await makeUser(restaurant._id, role, 'Staff');
      const result = await syncClerkSession({ clerkUserId: `user_${role}`, email: String(user.email) });
      expect('user' in result && result.user?.role).toBe(role);
      expect((await UserModel.findById(user._id))?.clerkUserId).toBe(`user_${role}`);
    },
  );
  it('links a verified email to its uniquely invited restaurant account', async () => {
    const oldRestaurant = await makeRestaurant();
    const newRestaurant = await makeRestaurant();
    const oldUser = await makeUser(oldRestaurant.restaurant._id, 'CASHIER', 'Previous cashier');
    const newUser = await makeUser(newRestaurant.restaurant._id, 'CASHIER', 'Invited cashier');
    newUser.email = oldUser.email; newUser.invitationStatus = 'PENDING'; newUser.invitationId = 'inv_test'; await newUser.save();
    const result = await syncClerkSession({ clerkUserId: 'user_invited', email: String(oldUser.email) });
    expect('user' in result && result.user?._id).toBe(String(newUser._id));
    expect((await UserModel.findById(oldUser._id))?.clerkUserId).toBeFalsy();
  });
  it('does not link an inactive account or an account linked to another identity', async () => {
    const { restaurant } = await makeRestaurant();
    const user = await makeUser(restaurant._id, 'WAITER', 'Staff');
    user.status = 'SUSPENDED'; await user.save();
    await expect(syncClerkSession({ clerkUserId: 'user_new', email: String(user.email) })).rejects.toMatchObject({ statusCode: 403 });
    user.status = 'ACTIVE'; user.clerkUserId = 'user_other'; await user.save();
    await expect(syncClerkSession({ clerkUserId: 'user_new', email: String(user.email) })).resolves.toMatchObject({ isNewUser: true });
  });
});
