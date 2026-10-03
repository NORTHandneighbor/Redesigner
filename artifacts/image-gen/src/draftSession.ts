export type DraftRef = { id: string; token: string; resumeToken?: string };
export const DEV_DRAFT_KEY = 'image-gen.draft.ref';
export const CUSTOMER_DRAFT_KEY = 'north-neighbor.customer.draft';

/** A customer fresh-start URL never reads an existing customer or developer draft. */
export function readDraftRef(customer: boolean, freshStart = false): DraftRef | null {
  if (customer && freshStart) return null;
  try {
    const storage = customer ? window.sessionStorage : window.localStorage;
    const value = JSON.parse(storage.getItem(customer ? CUSTOMER_DRAFT_KEY : DEV_DRAFT_KEY) || 'null');
    return value && typeof value.id === 'string' && typeof value.token === 'string'
      ? { id: value.id, token: value.token } : null;
  } catch { return null; }
}

export function persistDraftRef(customer: boolean, ref: DraftRef): void {
  const storage = customer ? window.sessionStorage : window.localStorage;
  storage.setItem(customer ? CUSTOMER_DRAFT_KEY : DEV_DRAFT_KEY, JSON.stringify(ref));
  // Once a new selection is explicitly saved, reload resumes this tab's journey.
  if (customer && /\/customer\/start\/?$/.test(window.location.pathname)) {
    window.history.replaceState(null, '', window.location.pathname.replace(/\/start\/?$/, ''));
  }
}