import { useCallback, useEffect, useRef, useState } from 'react';
import { parseApiCatalog, type MockProduct } from './catalog';

export function useLiveCatalog() {
  const [catalog, setCatalog] = useState<MockProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    setLoading(true); setError(null);
    try {
      // The API is a separate artifact mounted at /api in the same shared proxy.
      // Signed image URLs stay in memory only and are refreshed with this list.
      const response = await fetch('/api/catalog', { signal: request.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`Could not load saved products (HTTP ${response.status}).`);
      const products = parseApiCatalog(await response.json());
      if (!request.signal.aborted) setCatalog(products);
    } catch (cause) {
      if (!request.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'Could not load saved products.');
      }
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    const refresh = () => { if (document.visibilityState === 'visible') void reload(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { controller.current?.abort(); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [reload]);
  return { catalog, loading, error, reload };
}