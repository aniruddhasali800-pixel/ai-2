import { describe, expect, it, vi } from 'vitest';
import { requirePermission } from '../src/middleware/rbac';
import type { Permission, Role } from '../src/types/constants';

describe('role permissions at the API boundary', () => {
  it.each([
    ['OWNER', 'staff:write', true], ['MANAGER', 'staff:write', true],
    ['CASHIER', 'payments:write', true], ['CASHIER', 'staff:write', false],
    ['WAITER', 'payments:write', false], ['WAITER', 'tables:write', true],
    ['KITCHEN', 'kitchen:operate', true], ['COOK', 'kitchen:operate', true],
    ['KITCHEN', 'payments:read', false], ['COOK', 'staff:read', false],
  ] as [Role, Permission, boolean][])( '%s / %s', (role, permission, allowed) => {
    const next = vi.fn();
    requirePermission(permission)({ auth: { role, permissions: [] } } as any, {} as any, next);
    expect(next).toHaveBeenCalledOnce();
    if (allowed) expect(next.mock.calls[0][0]).toBeUndefined();
    else expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });
});
