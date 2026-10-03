import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createCustomerFind, createCustomerProject, listCustomerFinds, previewCustomerFindImport,
  updateCustomerFind, uploadCustomerFindImage,
  type CustomerFind, type CustomerFindInput,
} from '@workspace/api-client-react';

const CUR_KEY = 'north-neighbor.customer.finds';
const DRAFT_KEY = 'north-neighbor.customer.finds.drafts';
export type FindAccess = { projectId: string; token: string };
type Stored = FindAccess & { selected: string[] };

const hdr = (a: FindAccess): RequestInit => ({ headers: { 'X-Customer-Project-Token': a.token }, credentials: 'include' });
export const findHeaders = (token: string) => ({ 'X-Customer-Project-Token': token });

function readCur(): Stored | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(CUR_KEY) || 'null');
    if (v && typeof v.projectId === 'string' && typeof v.token === 'string') {
      return { projectId: v.projectId, token: v.token, selected: Array.isArray(v.selected) ? v.selected.filter((x: unknown) => typeof x === 'string') : [] };
    }
  } catch { /* ignore */ }
  return null;
}
function readDrafts(): Record<string, FindAccess> {
  try { const v = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
export function clearFindContext() {
  try { window.sessionStorage.removeItem(CUR_KEY); } catch { /* ignore */ }
}
export function persistFindSelection(selected: string[]) {
  const cur = readCur();
  if (!cur) return;
  try { window.sessionStorage.setItem(CUR_KEY, JSON.stringify({ ...cur, selected })); } catch { /* ignore */ }
}
export function bindFindsToDraft(draftId: string, access: FindAccess | null) {
  try {
    if (access) window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...readDrafts(), [draftId]: access }));
    window.sessionStorage.removeItem(CUR_KEY);
  } catch { /* ignore */ }
}

export type FindsApi = ReturnType<typeof useCustomerFinds>;

/** Customer Finds for one project. Never touches the network until a project exists. */
export function useCustomerFinds(customer: boolean, draftId: string | null, draftToken?: string) {
  const [init] = useState(() => {
    if (!customer) return { access: null as FindAccess | null, selected: [] as string[] };
    if (draftId) { const a = readDrafts()[draftId]; return { access: a ?? null, selected: [] as string[] }; }
    const c = readCur();
    return { access: c ? { projectId: c.projectId, token: c.token } : null, selected: c?.selected ?? [] };
  });
  const [access, setAccess] = useState<FindAccess | null>(init.access);
  const [finds, setFinds] = useState<CustomerFind[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const creating = useRef<Promise<FindAccess> | null>(null);
  const revision = useRef(0);
  const accessRef = useRef(access);
  accessRef.current = access;

  const load = useCallback(async (a: FindAccess) => {
    setError(null);
    const started = revision.current;
    try {
      const list = await listCustomerFinds(a.projectId, hdr(a));
      if (accessRef.current?.projectId === a.projectId && revision.current === started) setFinds(list);
    } catch (e) {
      if (accessRef.current?.projectId === a.projectId) { setFinds(null); setError(String((e as Error).message || 'Could not load your finds.')); }
    }
  }, []);
  useEffect(() => { if (access && !draftId) void load(access); }, [access?.projectId, access?.token, load, draftId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!customer || !draftId || !draftToken) return;
    let disposed = false;
    setFinds(null); setError(null);
    fetch(`/api/image-gen/drafts/${encodeURIComponent(draftId)}/finds`, { cache: 'no-store', headers: { 'X-Draft-Token': draftToken } })
      .then(async r => { if (!r.ok) throw new Error('Could not load this project’s Finds.'); return r.json(); })
      .then(list => { if (!disposed) setFinds(Array.isArray(list) ? list : []); })
      .catch(() => { if (!disposed) setError('Could not load this project’s Finds.'); });
    return () => { disposed = true; };
  }, [customer, draftId, draftToken]);

  const ensureProject = useCallback(async (): Promise<FindAccess> => {
    if (accessRef.current) return accessRef.current;
    if (!creating.current) {
      creating.current = createCustomerProject({ credentials: 'include' }).then((p) => {
        const a = { projectId: p.id, token: p.token };
        try { window.sessionStorage.setItem(CUR_KEY, JSON.stringify({ ...a, selected: [] })); } catch { /* ignore */ }
        accessRef.current = a; setAccess(a); setFinds([]);
        return a;
      }).finally(() => { creating.current = null; });
    }
    return creating.current;
  }, []);

  const preview = useCallback(async (url: string) => {
    const a = await ensureProject();
    return (await previewCustomerFindImport(a.projectId, { url }, hdr(a))) as unknown as Record<string, unknown>;
  }, [ensureProject]);

  const save = useCallback(async (input: CustomerFindInput, file: File | null, findId?: string) => {
    const a = await ensureProject();
    let f = findId ? await updateCustomerFind(a.projectId, findId, input, hdr(a)) : await createCustomerFind(a.projectId, input, hdr(a));
    revision.current++;
    setFinds((l) => { const rest = (l ?? []).filter((x) => x.id !== f.id); return [...rest, f].sort((x, y) => x.createdAt.localeCompare(y.createdAt)); });
    let imageError: string | null = null;
    if (file) {
      try {
        f = await uploadCustomerFindImage(a.projectId, f.id, { image: file }, hdr(a));
        const saved = f;
        setFinds((l) => (l ?? []).map((x) => (x.id === saved.id ? saved : x)));
      } catch (e) { imageError = String((e as Error).message || 'Image upload failed.'); }
    }
    return { find: f, imageError };
  }, [ensureProject]);

  return { access, finds, error, reload: () => { if (!draftId && accessRef.current) void load(accessRef.current); }, preview, save, initialSelected: init.selected };
}
