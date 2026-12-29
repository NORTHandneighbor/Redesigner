import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftReview as ReviewData, DraftCorrection, DraftCorrectionKind, DraftEditRegion as Region } from '@workspace/api-client-react';
import { btn, card, danger, field, ghost, img, line, notice, type Status } from './draftUi';
import { DraftEditRegion } from './DraftEditRegion';
import { GuidedRevisionFlow } from './GuidedRevisionFlow';
import { formatChange } from './guidedRevisionCopy';
import { RevisionNoteField } from './RevisionNoteField';

type Props = { draftId: string; token: string; products: Status['products']; originalUrl?: string; customer?: boolean };
type Row = { key: number; kind: DraftCorrectionKind; productId: string | null; text: string; region: Region | null; architectureChange: boolean };

const KINDS: Array<[DraftCorrectionKind, string]> = [
  ['move', 'Move an item to a different spot'], ['resize-reposition', 'Resize and reposition an item'], ['remove', 'Remove an item'], ['restore', 'Restore an item that was changed or removed'],
  ['wrong-product', 'This is the wrong product'], ['orientation', 'Change which way an item faces'], ['scale', 'Item looks too big or too small'], ['other', 'Something else'],
];
const noProduct = (k: DraftCorrectionKind) => k === 'restore' || k === 'other';
const MAX = 1000;
const HINT: Partial<Record<DraftCorrectionKind, string>> = {
  move: 'Draw a region that includes both the item’s current position and its destination. Describe where it should go, such as which wall or beside what.',
  remove: 'Draw region around the original footprint of the item to remove.',
};

export function PostRenderReview({ draftId, token, products, originalUrl, customer = false }: Props) {
  const base = `/api/image-gen/drafts/${encodeURIComponent(draftId)}`;
  const [review, setReview] = useState<ReviewData | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const made = useRef<string[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [editingOpen, setEditingOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [dirty, setDirty] = useState(false);
  const seq = useRef(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);
  const [guidedDirty, setGuidedDirty] = useState(false);
  const [signal, setSignal] = useState(0);
  const [openRegion, setOpenRegion] = useState<number | null>(null);

  const headers = useCallback((extra?: Record<string, string>) => ({ 'X-Draft-Token': token, ...extra }), [token]);
  const errOf = async (r: Response) => {
    if (customer) return "We couldn't complete that action. Your images and entered changes are kept. Please check your inputs and try again.";
    try { const j = await r.json(); return j.error ?? `Request failed (${r.status})`; } catch { return `Request failed (${r.status})`; }
  };

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const r = await fetch(`${base}/review`, { headers: headers() });
      if (!r.ok) throw new Error(await errOf(r));
      setReview(await r.json()); setLoadErr(null); return true;
    } catch (e) { setLoadErr(customer ? "We couldn't load your images. Please try again." : e instanceof Error ? e.message : 'Could not load review.'); return false; }
  }, [base, headers, customer]);

  useEffect(() => { void refresh(); }, [refresh]);
  const rendering = !!review?.revisions.some((v) => v.status === 'rendering');
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, rendering ? 3000 : 30000);
    const onF = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onF); document.addEventListener('visibilitychange', onF);
    return () => { clearInterval(t); window.removeEventListener('focus', onF); document.removeEventListener('visibilitychange', onF); };
  }, [refresh, rendering]);

  // Fetch assets as blobs; revoke on unmount.
  useEffect(() => {
    for (const v of review?.revisions ?? []) {
      const n = v.assetName;
      if (!n || v.status !== 'rendered' || asked.current.has(n)) continue;
      asked.current.add(n);
      fetch(`${base}/assets/${encodeURIComponent(n)}`, { headers: headers() })
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((b) => { const u = URL.createObjectURL(b); made.current.push(u); setUrls((m) => ({ ...m, [n]: u })); })
        .catch(() => { asked.current.delete(n); });
    }
  }, [review, base, headers]);
  useEffect(() => () => { made.current.forEach(URL.revokeObjectURL); made.current = []; }, []);

  const revs = [...(review?.revisions ?? [])].sort((a, b) => a.number - b.number);
  const rendered = revs.filter((v) => v.status === 'rendered' && v.assetName);
  const selId = sel && rendered.some((v) => v.id === sel) ? sel : rendered[rendered.length - 1]?.id ?? null;
  const selRev = rendered.find((v) => v.id === selId);
  const selUrl = selRev?.assetName ? urls[selRev.assetName] : undefined;
  const opts = products.filter((p) => p.productId && (!selRev || selRev.productIds.length === 0 || selRev.productIds.includes(p.productId)));
  const arrNames = (v: { correctionSetId?: string }) => review?.requests.find((q) => q.id === v.correctionSetId)?.preparedArrangement?.products;
  const nameOf = (id: string | null, v?: { correctionSetId?: string }) => (id ? arrNames(v ?? {})?.find((x) => x.productId === id)?.name ?? products.find((p) => p.productId === id)?.name ?? id : 'No product');
  const cur = review?.requests.find((q) => q.id === review.currentRequestId);
  const req = cur && cur.baseRevisionId === selId ? cur : undefined;
  const reqMatches = !!req;
  const consumed = !!req && !!review?.revisions.some((v) => v.correctionSetId === req.id);
  const initKey = useRef<string | null>(null);
  const reqKey = `${selId}:${req?.id ?? 'none'}`;
  useEffect(() => {
    if (dirty || !selId || initKey.current === reqKey) return;
    initKey.current = reqKey;
    setRows(req ? req.corrections.map((c) => ({ key: seq.current++, kind: c.kind, productId: c.productId, text: c.text, region: c.region, architectureChange: c.architectureChange })) : []);
  }, [reqKey, dirty, selId, req]);

  const rowErr = (r: Row) =>
    (!noProduct(r.kind) && !r.productId ? 'Choose a product.' : '') || (!r.text.trim() ? 'Describe the change.' : '') || (r.text.length > MAX ? `Shorten by ${r.text.length - MAX}.` : '') || (!r.region ? 'Mark an area on the picture.' : '');
  const invalid = rows.some((r) => rowErr(r));
  const edit = (key: number, p: Partial<Row>) => { setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r))); setDirty(true); setSavedMsg(false); };

  const post = async (path: string, body: unknown, extra?: Record<string, string>) => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json', ...extra }), body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await errOf(r));
    return r.json() as Promise<ReviewData>;
  };
  const run = async (name: string, fn: () => Promise<void>) => {
    if (busy) return; setBusy(name); setActErr(null);
    try { await fn(); } catch (e) { setActErr(customer ? "We couldn't complete that action. Your images and entered changes are kept. Please try again." : e instanceof Error ? e.message : 'Something went wrong. Nothing was retried.'); } finally { setBusy(null); }
  };
  const save = () => run('save', async () => {
    if (!review || !selId || rows.length === 0 || invalid) return;
    const corrections: DraftCorrection[] = rows.map((r) => ({ kind: r.kind, productId: noProduct(r.kind) ? r.productId : r.productId, text: r.text, region: r.region as Region, architectureChange: r.architectureChange }));
    const nr = await post('/corrections', { expectedVersion: review.version, baseRevisionId: selId, corrections });
    initKey.current = `${selId}:${nr.currentRequestId ?? 'none'}`;
    setReview(nr);
    setDirty(false); setSavedMsg(true);
  });
  const approve = (id: string) => run(`approve-${id}`, async () => {
    const r = await fetch(`${base}/approve`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ revisionId: id }) });
    if (!r.ok) throw new Error(await errOf(r));
    await refresh();
  });
  const revise = () => run('revise', async () => {
    if (!review || !req || dirty || rendering || consumed) return;
    setReview(await post('/revise', { expectedVersion: review.version, correctionSetId: req.id }, { 'X-Draft-Intent': 'one-paid-revision' }));
    setSavedMsg(false);
  });

  const addRow = () => { setRows((rs) => [...rs, { key: seq.current++, kind: 'move', productId: null, text: '', region: null, architectureChange: false }]); setDirty(true); setSavedMsg(false); };
  const lbl = { fontSize: 13, display: 'block', marginBottom: 2 } as const;

  return (
    <section style={card} data-testid="panel-draft-review">
      <h2 style={{ marginTop: 0 }}>{customer ? 'Your room designs' : 'Review this draft'}</h2>
      {loadErr && <p role="alert" style={{ color: danger }} data-testid="text-review-error">{loadErr} <button type="button" style={ghost} onClick={() => void refresh()} data-testid="button-review-retry">Retry</button></p>}
      {!review && !loadErr && <div style={{ height: 120, background: '#f3efe4', borderRadius: 8 }} aria-busy="true" data-testid="skeleton-review" />}
      {review && (
        <>
          <h3 style={{ margin: '0 0 8px' }} data-testid="heading-draft-history">Draft history</h3>
          <div className={customer ? 'pr-grid' : undefined} style={customer ? undefined : { display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
            {originalUrl && <figure className={customer ? 'pr-card' : undefined} style={customer ? undefined : { margin: 0 }}><img src={originalUrl} alt="Original room" style={img} data-testid="img-review-original" /><figcaption style={{ fontSize: 13 }}>Original room</figcaption></figure>}
            {revs.map((v) => (
              <figure key={v.id} className={customer ? 'pr-card' : undefined} style={customer ? undefined : { margin: 0 }} data-testid={`revision-${v.id}`}>
                {v.status === 'rendered' && v.assetName ? (
                  urls[v.assetName] ? <img src={urls[v.assetName]} alt={`Draft ${v.number}`} style={img} /> : <div style={{ ...img, aspectRatio: '4 / 3' }} aria-busy="true" />
                ) : (
                  <div style={{ ...img, aspectRatio: '4 / 3', display: 'grid', placeItems: 'center', fontSize: 14, padding: 8, textAlign: 'center' }} role="status">
                    {v.status === 'rendering' ? 'Creating this revision...' : customer ? "This revision couldn't finish. Earlier images are kept. Another attempt needs your approval." : `${v.status === 'stopped' ? 'Stopped' : 'Interrupted'}. Nothing was retried.${v.error ? ` ${v.error}` : ''}`}
                  </div>
                )}
                <figcaption style={{ fontSize: 13, marginTop: 4 }}>
                  <strong>Draft {v.number}</strong>{v.approved ? ' (approved)' : ''}
                  {!customer && v.productIds.length > 0 && <div>{v.productIds.map((id) => nameOf(id, v)).join(', ')}</div>}
                  {customer && (() => {
                    const pa = review.requests.find((q) => q.id === v.correctionSetId)?.preparedArrangement;
                    if (!pa || pa.changes.length === 0) return null;
                    const prior = arrNames(revs.find(r => r.id === v.baseRevisionId) ?? {});
                    const find = (id: string) => {
                      const saved = pa.products.find(x => x.productId === id) ?? prior?.find(x => x.productId === id);
                      if (saved) return saved;
                      const original = products.find(x => x.productId === id);
                      return original?.name ? { productId: id, name: original.name, category: 'Other' } : undefined;
                    };
                    return <ul data-testid={`list-draft-changes-${v.id}`}>{pa.changes.map((c, i) => <li key={i}>{formatChange(c, find).short}</li>)}</ul>;
                  })()}
                  {v.status === 'rendered' && v.assetName && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                      <button type="button" style={{ ...btn, opacity: v.approved || busy ? 0.5 : 1 }} disabled={v.approved || !!busy} onClick={() => approve(v.id)} data-testid={`button-approve-${v.id}`}>{v.approved ? 'Approved' : 'Approve draft'}</button>
                      {urls[v.assetName] ? <a href={urls[v.assetName]} download={`draft-${v.number}.png`} style={{ ...ghost, textDecoration: 'none', display: 'inline-block' }} data-testid={`link-download-${v.id}`}>Download draft PNG</a>
                        : <span style={{ ...ghost, opacity: 0.5, display: 'inline-block' }}>Download draft PNG</span>}
                      <button type="button" style={ghost} aria-pressed={v.id === selId && editingOpen} onClick={() => {
                        if (v.id !== selId) {
                          if ((dirty || (customer && guidedDirty)) && !window.confirm('You have unsaved edits. Discard them and switch revisions?')) return;
                          setGuidedDirty(false); initKey.current = null; setRows([]); setDirty(false); setSavedMsg(false);
                        }
                        setSel(v.id); setEditingOpen(true);
                        if (customer) setSignal((n) => n + 1);
                      }} data-testid={`button-select-${v.id}`}>Request changes</button>
                    </div>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>

          {selRev && customer && (editingOpen || !!req?.preparedArrangement) && (
            <div style={{ marginTop: 20, borderTop: `1px solid ${line}`, paddingTop: 12 }}>
              <h3 style={{ margin: '0 0 8px' }}>Changes to Draft {selRev.number}</h3>
              <GuidedRevisionFlow key={selRev.id} base={base} token={token} review={review} baseRevisionId={selRev.id} imageUrl={selUrl}
                revisionProductIds={selRev.productIds} arrangement={req?.preparedArrangement} requestId={req?.id} consumed={consumed} rendering={rendering}
                onReview={setReview} refresh={refresh} openSignal={signal} summary={req?.summary ?? []} onDirtyChange={setGuidedDirty} />
            </div>
          )}
          {selRev && editingOpen && !customer && (
            <div style={{ marginTop: 20, borderTop: `1px solid ${line}`, paddingTop: 12 }}>
              <h3 style={{ margin: '0 0 4px' }}>Changes to Draft {selRev.number}</h3>
              <p style={{ fontSize: 13, margin: '0 0 10px' }}>Everything outside the areas you mark is kept exactly as it is. Mark where each change happens.</p>
              {rows.map((r, i) => {
                const e = rowErr(r), over = r.text.length > MAX;
                return (
                  <fieldset key={r.key} disabled={!!busy} style={{ border: `1px solid ${line}`, borderRadius: 8, padding: 10, margin: '0 0 12px', display: 'grid', gap: 8 }} data-testid={`correction-row-${i}`}>
                    <legend style={{ fontSize: 14, padding: '0 4px' }}>Change {i + 1}</legend>
                    <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
                      <div><label style={lbl} htmlFor={`k-${r.key}`}>Kind of change</label>
                        <select id={`k-${r.key}`} style={field} value={r.kind} onChange={(ev) => edit(r.key, { kind: ev.target.value as DraftCorrectionKind })} data-testid={`select-kind-${i}`}>
                          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select></div>
                      <div><label style={lbl} htmlFor={`p-${r.key}`}>Product{noProduct(r.kind) ? ' (optional)' : ''}</label>
                        <select id={`p-${r.key}`} style={field} value={r.productId ?? ''} onChange={(ev) => edit(r.key, { productId: ev.target.value || null })} data-testid={`select-product-${i}`}>
                          <option value="">{noProduct(r.kind) ? 'No specific product' : 'Choose a product'}</option>
                          {opts.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}
                        </select></div>
                    </div>
                    <div><label style={lbl} htmlFor={`t-${r.key}`}>Tell us what you want changed</label>
                      <RevisionNoteField id={`t-${r.key}`} style={{ ...field, borderColor: over ? danger : line }} value={r.text} aria-invalid={over} onChange={(text) => edit(r.key, { text })} onSubmit={save} data-testid={`input-text-${i}`} />
                      <div style={{ fontSize: 12, color: over ? danger : undefined }}>{r.text.length}/{MAX}{over ? '. Nothing is trimmed for you; shorten it to save.' : ''}</div>
                      {HINT[r.kind] && <div style={{ fontSize: 12 }}>{HINT[r.kind]}</div>}</div>
                    <div>
                      <button type="button" style={ghost} onClick={() => setOpenRegion(openRegion === r.key ? null : r.key)} aria-expanded={openRegion === r.key} data-testid={`button-region-${i}`}>{r.region ? 'Adjust marked area' : 'Draw region on picture'}</button>
                      {(openRegion === r.key || !r.region) && openRegion === r.key && <div style={{ marginTop: 8 }}><DraftEditRegion src={selUrl} value={r.region} onChange={(g) => edit(r.key, { region: g })} testId={`region-${i}`} /></div>}
                      {r.region && openRegion !== r.key && <span style={{ fontSize: 12, marginLeft: 8 }}>Area marked.</span>}
                    </div>
                    <label style={{ display: 'flex', gap: 8, fontSize: 13, alignItems: 'flex-start' }}>
                      <input type="checkbox" checked={r.architectureChange} onChange={(ev) => edit(r.key, { architectureChange: ev.target.checked })} data-testid={`check-architecture-${i}`} />
                      <span>This change intentionally alters the room's architecture (walls, openings, built-ins)</span></label>
                    {e && <div style={{ fontSize: 12, color: danger }} role="status">{e}</div>}
                    <div><button type="button" style={ghost} onClick={() => { setRows((rs) => rs.filter((x) => x.key !== r.key)); setDirty(true); setSavedMsg(false); }} data-testid={`button-remove-row-${i}`}>Remove this change</button></div>
                  </fieldset>
                );
              })}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={{ ...ghost, opacity: rows.length >= 20 ? 0.5 : 1 }} disabled={rows.length >= 20 || !!busy} onClick={addRow} data-testid="button-add-correction">Add a change</button>
                <button type="button" style={{ ...btn, opacity: rows.length && !invalid && dirty && !busy ? 1 : 0.5 }} disabled={!rows.length || invalid || !dirty || !!busy} onClick={save} data-testid="button-save-corrections">{busy === 'save' ? 'Saving...' : 'Save changes'}</button>
              </div>
              {dirty && rows.length > 0 && <p role="status" style={{ fontSize: 13 }} data-testid="text-unsaved">Unsaved edits. Save them before creating a revised picture.</p>}
              {savedMsg && !dirty && <p role="status" style={{ fontSize: 13 }}>Saved.</p>}
              {reqMatches && req && (
                <div style={{ ...notice, marginTop: 12 }} data-testid="panel-requested-changes">
                  <strong>Requested changes</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{req.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </div>
              )}
              {reqMatches && !dirty && consumed && (
                <p style={{ ...notice, marginTop: 12, fontSize: 13 }} data-testid="text-request-consumed">This request was already used for a paid render attempt. To try again, change or re-save the requested changes to make a new request, which is a separate explicitly authorized attempt.</p>
              )}
              {reqMatches && !dirty && !consumed && (
                <div style={{ marginTop: 12 }}>
                  <button type="button" style={{ ...btn, opacity: rendering || busy ? 0.5 : 1 }} disabled={rendering || !!busy} onClick={revise} data-testid="button-create-revision">Create revised picture — one paid render</button>
                </div>
              )}
            </div>
          )}
          {rendering && <p role="status" style={{ fontSize: 14 }} data-testid="text-revision-rendering">A revised picture is rendering. This page checks for the result.</p>}
          {actErr && <p role="alert" style={{ color: danger }} data-testid="text-review-action-error">{actErr}</p>}
        </>
      )}
    </section>
  );
}
