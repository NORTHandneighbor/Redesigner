/**
 * Build the full URL used to serve a stored image from object storage.
 * storageKey is like /objects/uploads/<uuid>
 * The serve path is /api/storage/objects/<uuid>
 *
 * On web we use a relative URL (same origin) since the Replit proxy routes
 * /api/* to the API server on the expo domain too. On native we need an
 * absolute URL.
 */
import { Platform } from 'react-native';

let _origin = '';
if (Platform.OS !== 'web') {
  const _rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
  _origin =
    (_rawApiUrl && !_rawApiUrl.includes(':///') ? _rawApiUrl : null) ||
    (process.env.EXPO_PUBLIC_DOMAIN
      ? 'https://' + process.env.EXPO_PUBLIC_DOMAIN
      : 'http://localhost:8080');
}

export function buildStorageUrl(storageKey: string): string {
  // storageKey: /objects/uploads/uuid → serve: /api/storage/objects/uploads/uuid
  return `${_origin}/api/storage${storageKey}`;
}
