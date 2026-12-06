import { createClerkClient } from '@clerk/backend';
import { env } from '../config/env';
import { ApiError } from '../utils/httpError';

/** Invite the address; a staff record is linked only after the person verifies it with Clerk. */
export async function syncOrInviteClerkStaff(input: {
  email: string; name: string; role: string; restaurantId: string; redirectUrl?: string; resend?: boolean;
}): Promise<{ clerkUserId: null; invitationId: string | null; status: 'PENDING'; message: string }> {
  if (!env.CLERK_SECRET_KEY) {
    throw new ApiError(503, 'Clerk is not configured; no invitation was sent.', 'CLERK_NOT_CONFIGURED');
  }
  const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
  const email = input.email.trim().toLowerCase();
  try {
    const existing = await clerk.users.getUserList({ emailAddress: [email] });
    if (existing.data.some((user) => user.emailAddresses.some((address) =>
      address.emailAddress.toLowerCase() === email && address.verification?.status === 'verified',
    ))) {
      return { clerkUserId: null, invitationId: null, status: 'PENDING', message: 'Existing Clerk user can sign in with their verified email.' };
    }
    const invitation = await clerk.invitations.createInvitation({
      emailAddress: email, redirectUrl: input.redirectUrl || `${env.PUBLIC_BASE_URL}/login`, notify: true,
      ignoreExisting: input.resend === true,
    });
    return { clerkUserId: null, invitationId: invitation.id, status: 'PENDING', message: 'Clerk invitation sent.' };
  } catch (error) {
    const details = error as { status?: number; errors?: Array<{ code?: string }> };
    if (details.errors?.some((item) => item.code === 'duplicate_record')) {
      const pending = await clerk.invitations.getInvitationList({ status: 'pending', limit: 500 });
      const existing = pending.data.find((item) => item.emailAddress.toLowerCase() === email);
      if (existing) return { clerkUserId: null, invitationId: existing.id, status: 'PENDING', message: 'An existing Clerk invitation is pending.' };
    }
    console.warn('[clerk] Invitation failed:', details.status ?? 'network', details.errors?.map((item) => item.code).join(',') ?? 'unknown');
    throw new ApiError(502, 'Could not send the Clerk invitation. Check Clerk settings and try again.', 'CLERK_INVITE_FAILED');
  }
}
