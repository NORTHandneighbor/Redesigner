import { setAuthTokenGetter } from '@workspace/api-client-react';

/**
 * Catalog admin auth for the web studio. The studio itself is account-free;
 * only catalog management requires signing in with an allowlisted account.
 * The JWT is kept in localStorage and attached as a Bearer header to API
 * requests via the shared client's token getter.
 */
const TOKEN_KEY = 'atelier_admin_token_v1';
const EMAIL_KEY = 'atelier_admin_email_v1';

export function getAdminToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getAdminEmail(): string | null {
  return localStorage.getItem(EMAIL_KEY);
}

export function setAdminSession(token: string, email: string): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(EMAIL_KEY, email);
}

export function clearAdminSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(EMAIL_KEY);
}

/** Wire the stored admin token into every API request. Call once at startup. */
export function initAdminAuth(): void {
  setAuthTokenGetter(() => getAdminToken());
}
