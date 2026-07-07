/**
 * Build the full URL used to serve a stored image from object storage.
 * storageKey is like /objects/uploads/<uuid>
 * The serve path is /api/storage/objects/<uuid>
 *
 * Base URL is the bare origin — generated client paths already include /api,
 * so storage paths (/api/storage/...) are appended directly to the origin.
 * Guard against empty REPLIT_DEV_DOMAIN producing 'https:///' in the bundle.
 */
const _rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
const _origin =
  (_rawApiUrl && !_rawApiUrl.includes(':///') ? _rawApiUrl : null) ||
  (process.env.EXPO_PUBLIC_DOMAIN
    ? 'https://' + process.env.EXPO_PUBLIC_DOMAIN
    : 'http://localhost:8080');

export function buildStorageUrl(storageKey: string): string {
  // storageKey: /objects/uploads/uuid → serve: /api/storage/objects/uploads/uuid
  return `${_origin}/api/storage${storageKey}`;
}
