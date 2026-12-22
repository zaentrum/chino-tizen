// A renewal of the sign-in can end three ways: renewed, refused by the sign-in
// service, or not answered (no answer in time, 408, 429, a 5xx, a page in the
// answer's place). Only a refusal says the sign-in no longer holds. Pure:
// renewal.test.ts runs it under node --test.

/** Whether the token endpoint's answer to a renewal says the refresh token no
 *  longer holds: a 401, or a 400 whose OAuth error is `invalid_grant`
 *  (RFC 6749, 5.2), as Android TV reads it. */
export function signInRefused(status: number, body: unknown): boolean {
  if (status === 401) return true;
  return status === 400 && !!body && typeof body === 'object' && (body as { error?: unknown }).error === 'invalid_grant';
}
