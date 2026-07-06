/**
 * Build the full URL used to serve a stored image from object storage.
 * storageKey is like /objects/uploads/<uuid>
 * The serve path is /api/storage/objects/<uuid>
 */
export function buildStorageUrl(storageKey: string): string {
  const base =
    process.env.EXPO_PUBLIC_API_URL ||
    (typeof __DEV__ !== 'undefined' && __DEV__
      ? 'https://' + (process.env.REPLIT_DEV_DOMAIN ?? 'localhost')
      : '');
  // storageKey: /objects/uploads/uuid → serve: /api/storage/objects/uploads/uuid
  return `${base}/api/storage${storageKey}`;
}
