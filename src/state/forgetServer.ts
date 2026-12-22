// Change server, from settings and from the sign-in code: the accounts on the
// TV are this server's, so they go with it, and no account's token is ever
// sent to another server.

import { authStore } from '@/auth/session';
import { serverConfigStore } from './serverConfig';

export function forgetServer(): void {
  serverConfigStore.clear();
  for (const account of authStore.getAccounts()) authStore.remove(account.sub);
}
