import { createClerkClient, verifyToken } from '@clerk/backend';
import { env, allowedOrigins } from '../config/env';
import { ApiError } from '../utils/httpError';

/** Only verified session tokens and Clerk-verified email addresses can establish a staff identity. */
export async function verifiedClerkIdentity(authorization?: string) {
  const secretKey = env.CLERK_SECRET_KEY;
  if (!secretKey) throw new ApiError(503, 'Clerk authentication is not configured', 'CLERK_NOT_CONFIGURED');
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) throw ApiError.unauthorized('Please sign in with Clerk');
  try {
    // The public SDK returns the verified payload directly (its internal verifier wraps it).
    const verified = await verifyToken(token, { secretKey, authorizedParties: allowedOrigins });
    const result = verified as unknown as { sub?: string; sid?: string; data?: { sub?: string; sid?: string } };
    const claims = result.data ?? result;
    if (!claims.sub || !claims.sid) throw new Error('Invalid session');
    const clerk = createClerkClient({ secretKey });
    const account = await clerk.users.getUser(claims.sub);
    const email = account.emailAddresses.find((address) =>
      address.id === account.primaryEmailAddressId && address.verification?.status === 'verified',
    )?.emailAddress.toLowerCase();
    if (!email) throw ApiError.forbidden('A verified primary email address is required');
    return { clerkUserId: account.id, email, name: [account.firstName, account.lastName].filter(Boolean).join(' ') || undefined };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw ApiError.unauthorized('Invalid or expired Clerk session');
  }
}
