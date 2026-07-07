/**
 * Build the full URL used to serve a stored image from object storage.
 * storageKey is like /objects/uploads/<uuid>
 * The serve path is /api/storage/objects/<uuid>
 *
 * EXPO_PUBLIC_API_URL is the full API base (e.g. https://domain/api), so
 * storage URLs are constructed as: <apiBase>/storage<storageKey>
 * Guard against an empty REPLIT_DEV_DOMAIN producing 'https:///api'.
 */
const _rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
const _apiBase =
  (_rawApiUrl && !_rawApiUrl.includes(':///') ? _rawApiUrl : null) ||
  (process.env.EXPO_PUBLIC_DOMAIN
    ? 'https://' + process.env.EXPO_PUBLIC_DOMAIN + '/api'
    : 'http://localhost:8080');

export function buildStorageUrl(storageKey: string): string {
  // storageKey: /objects/uploads/uuid → serve: /api/storage/objects/uploads/uuid
  return `${_apiBase}/storage${storageKey}`;
}
