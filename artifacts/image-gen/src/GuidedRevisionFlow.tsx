import { useEffect, useMemo, useRef, useState } from 'react';
import type { DraftEditRegion as Region, DraftReview, GuidedRevisionChange, GuidedRevisionInput, GuidedRevisionOptions, GuidedRevisionProduct, GuidedRevisionArrangement } from '@workspace/api-client-react';
import { classifyProduct } from '@workspace/catalog-browser';
import { btn, danger, field, ghost, notice } from './draftUi';
import { DraftEditRegion } from './DraftEditRegion';
import { CATEGORY_LABEL, fitMessages, formatChange, friendlyRole, unchangedRoles } from './guidedRevisionCopy';
import './guidedRevision.css';
import { RevisionNoteField } from './RevisionNoteField';

type Cat = GuidedRevisionChange['category'];
type Act = GuidedRevisionChange['action'];
type Props = {
  base: string; token: string; review: DraftReview; baseRevisionId: string; imageUrl?: string;
  revisionProductIds: string[]; arrangement?: GuidedRevisionArrangement; requestId?: string;
  consumed: boolean; rendering: boolean; openSignal: number; summary: string[]; onDirtyChange: (d: boolean) => void;
  onReview: (r: DraftReview) => void; refresh: () => Promise<boolean>;
};
type Draft = { key: number; category: Cat; productId: string; action: Act | ''; replacementProductId: string; destinationZoneId: string; text: string; region: Region | null };

const CATS: Cat[] = ['Furniture', 'Rug', 'Lighting', 'Storage / cabinetry', 'Placement / layout', 'Color / finish', 'Something else'];
const MAX = 1000;
const ACT_LABEL: Record<Act, string> = { smaller: 'Try a smaller size', larger: 'Try a larger size', move: 'Move it', color: 'Try a different color', style: 'Try a different style', swap: 'Swap for another product', remove: 'Remove this item', other: 'Another change' };
const sem = (p: GuidedRevisionProduct): Cat[] => {
  const category = classifyProduct(p).browseCategory;
  if (category === 'rugs') return ['Rug'];
  if (category === 'lighting') return ['Lighting'];
  if (category === 'storage-built-ins') return ['Storage / cabinetry'];
  return ['Furniture'];
};
const kind = (x: GuidedRevisionProduct) => { const c = classifyProduct({ name: x.name, category: x.category }); return `${c.browseCategory}/${c.browseSubcategory}`; };
const pairs = (a: GuidedRevisionProduct, b: GuidedRevisionProduct) => ([['widthIn'], ['depthIn'], ['heightIn']] as const).map(([k]) => [a[k], b[k]] as const).filter((q): q is readonly [number, number] => typeof q[0] === 'number' && typeof q[1] === 'number' && q[0] > 0 && q[1] > 0);
const cmp = (cand: GuidedRevisionProduct, base: GuidedRevisionProduct, dir: 'smaller' | 'larger') => { const q = pairs(cand, base); if (!q.length) return false; return dir === 'smaller' ? q.every(([c, b]) => c <= b) && q.some(([c, b]) => c < b) : q.every(([c, b]) => c >= b) && q.some(([c, b]) => c > b); };
const dims = (x: GuidedRevisionProduct) => [x.widthIn && `${x.widthIn}in W`, x.depthIn && `${x.depthIn}in D`, x.heightIn && `${x.heightIn}in H`].filter(Boolean).join(' x ');
const errText = async (r: Response) => { try { const j = await r.json(); const d = j.detail ?? j.error ?? j.message; if (typeof d === 'string' && d) return d; } catch { /* ignore */ } return `The request could not be completed (status ${r.status}).`; };

export function GuidedRevisionFlow(p: Props) {
  const dlg = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const seq = useRef(1);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'edit' | 'summary'>('edit');
  const [opts, setOpts] = useState<GuidedRevisionOptions | null>(null);
  const [optErr, setOptErr] = useState<string | null>(null);
  const [changes, setChanges] = useState<Draft[]>([]);
  const [cur, setCur] = useState<Draft>(() => blank());
  const [err, setErr] = useState<string | null>(null);
  const [ambiguous, setAmbiguous] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const seen = useRef(0);
  function blank(): Draft { return { key: seq.current++, category: 'Furniture', productId: '', action: '', replacementProductId: '', destinationZoneId: '', text: '', region: null }; }

  const loadOpts = async () => {
    setOptErr(null);
    try {
      const r = await fetch(`${p.base}/revision-options/${encodeURIComponent(p.baseRevisionId)}`, { headers: { 'X-Draft-Token': p.token } });
      if (!r.ok) throw new Error(await errText(r));
      setOpts(await r.json());
    } catch (e) { setOptErr(e instanceof Error ? e.message : 'Could not load options.'); }
  };
  const openDlg = () => {
    if (!(opener.current instanceof HTMLElement) || !opener.current.isConnected) opener.current = document.activeElement as HTMLElement | null;
    setOpen(true); setStep('edit'); setErr(null);
    void loadOpts();
  };
  useEffect(() => {
    if (p.openSignal > seen.current) { seen.current = p.openSignal; opener.current = document.activeElement as HTMLElement | null; openDlg(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.openSignal]);
  const dirtyRef = useRef(p.onDirtyChange); dirtyRef.current = p.onDirtyChange;
  const isDirty = changes.length > 0 || !!cur.action;
  useEffect(() => { dirtyRef.current(isDirty); }, [isDirty]);
  useEffect(() => () => dirtyRef.current(false), []);
  const backToEdit = () => {
    if (!arr || busy || ambiguous) return;
    setChanges(arr.changes.map((c) => ({ key: seq.current++, category: c.category, productId: c.productId, action: c.action, replacementProductId: c.replacementProductId ?? '', destinationZoneId: c.destinationZoneId ?? '', text: c.text, region: c.region })));
    setCur(blank()); openDlg();
  };
  useEffect(() => { const d = dlg.current; if (!d) return; if (open && !d.open) d.showModal(); }, [open]);
  const close = (force = false) => { if (busyRef.current && !force) return; dlg.current?.close(); setOpen(false); opener.current?.focus(); };
  useEffect(() => { setReviewed(false); }, [p.requestId]);

  const draftProducts = useMemo(() => (opts?.products ?? []).filter((x) => p.revisionProductIds.length === 0 || p.revisionProductIds.includes(x.productId)), [opts, p.revisionProductIds]);
  const catalog = opts?.catalog ?? [];
  const byId = (id: string) => [...(opts?.products ?? []), ...catalog].find((x) => x.productId === id);
  const prodsInCat = draftProducts.filter((x) => !changes.some((c) => c.productId === x.productId)).filter((x) => cur.category === 'Placement / layout' || cur.category === 'Color / finish' || cur.category === 'Something else' || sem(x).includes(cur.category));
  const prod = draftProducts.find((x) => x.productId === cur.productId);
  const variants = (pr: GuidedRevisionProduct) => pr.variantIds.map(byId).filter((v): v is GuidedRevisionProduct => !!v && v.productId !== pr.productId);
  const replacements = (pr: GuidedRevisionProduct, a: Act): GuidedRevisionProduct[] => {
    if (a === 'smaller' || a === 'larger') return variants(pr).filter((v) => cmp(v, pr, a));
    if (a === 'color') return variants(pr).filter((v) => !!v.color?.trim() && !!pr.color?.trim() && v.color.trim().toLowerCase() !== pr.color.trim().toLowerCase());
    if (a === 'style' || a === 'swap') return catalog.filter((c) => c.productId !== pr.productId && kind(c) === kind(pr) &&
      !draftProducts.some((d) => d.productId === c.productId) &&
      (a !== 'style' || (!!pr.styleTags?.length && !!c.styleTags?.length && c.styleTags.some(tag => !pr.styleTags!.includes(tag)))));
    return [];
  };
  const actions: Act[] = prod ? (['smaller', 'larger', 'move', 'color', 'style', 'swap', 'remove', 'other'] as Act[]).filter((a) => ['move', 'remove', 'other'].includes(a) || replacements(prod, a).length > 0) : [];
  const needsRepl = ['smaller', 'larger', 'color', 'style', 'swap'].includes(cur.action);
  const reps = prod && cur.action ? replacements(prod, cur.action as Act) : [];
  const needsText = cur.action === 'move' || cur.action === 'other';
  const curErr = !cur.productId ? 'Choose a product.' : !cur.action ? 'Choose what to do.' : needsRepl && !cur.replacementProductId ? 'Choose the replacement.'
    : cur.action === 'move' && !cur.destinationZoneId ? 'Choose where it should go.' : needsText && !cur.text.trim() ? 'Describe the change.'
    : cur.text.length > MAX ? `Shorten by ${cur.text.length - MAX}.` : !cur.region ? 'Mark a narrow area on the picture.' : '';
  const unchanged = draftProducts.filter((d) => !changes.some((c) => c.productId === d.productId));

  const guard = async (fn: () => Promise<void>) => {
    if (busyRef.current) return; busyRef.current = true; setBusy(true); setErr(null);
    try { await fn(); } finally { busyRef.current = false; setBusy(false); }
  };
  const post = async (path: string, body: unknown, extra?: Record<string, string>) => {
    let r: Response;
    try { r = await fetch(`${p.base}${path}`, { method: 'POST', headers: { 'X-Draft-Token': p.token, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) }); }
    catch { throw Object.assign(new Error('We lost the connection, so we cannot tell whether this went through. Check the current status before trying again.'), { ambiguous: true }); }
    const paid = path === '/revise';
    if (!r.ok) { const m = await errText(r); throw Object.assign(new Error(paid ? `${m} We cannot confirm whether a render started. Check the current status before trying again.` : m), { ambiguous: paid || r.status >= 500 }); }
    try { return (await r.json()) as DraftReview; } catch { throw Object.assign(new Error('The response could not be read, so we cannot confirm what happened. Check the current status before continuing.'), { ambiguous: true }); }
  };
  const fail = (e: unknown) => { setErr(e instanceof Error ? e.message : 'Something went wrong. Nothing was retried.'); if ((e as { ambiguous?: boolean })?.ambiguous) setAmbiguous(true); };
  const addChange = () => { if (curErr) return; setChanges((c) => [...c, cur]); setCur(blank()); };
  const prepare = () => guard(async () => {
    if (changes.length === 0 || ambiguous) return;
    try {
      const body: GuidedRevisionInput = { expectedVersion: p.review.version, baseRevisionId: p.baseRevisionId, changes: changes.map((c) => ({ category: c.category, action: c.action as Act, productId: c.productId, text: c.text.trim(), region: c.region as Region, ...(c.replacementProductId ? { replacementProductId: c.replacementProductId } : {}), ...(c.destinationZoneId ? { destinationZoneId: c.destinationZoneId } : {}) })) };
      p.onReview(await post('/prepare-revision', body));
      setChanges([]); setCur(blank()); setReviewed(false); close(true);
    } catch (e) { fail(e); }
  });
  const revise = () => guard(async () => {
    if (!p.requestId || !reviewed || ambiguous) return;
    try { p.onReview(await post('/revise', { expectedVersion: p.review.version, correctionSetId: p.requestId, arrangementAccepted: true }, { 'X-Draft-Intent': 'one-paid-revision' })); setReviewed(false); }
    catch (e) { fail(e); }
  });
  const recheck = () => guard(async () => { if (await p.refresh()) setAmbiguous(false); else setErr('Still unable to reach the server. Try again shortly.'); });

  const arr = p.arrangement;
  const lookup = (id: string) => arr?.products.find((x) => x.productId === id) ?? byId(id);
  const fmt = (c: Parameters<typeof formatChange>[0]) => formatChange(c, lookup, (id) => opts?.zones.find((z) => z.id === id)?.description);
  const changedIds = arr?.changes.map((c) => c.productId) ?? [];
  const stay = arr ? unchangedRoles(arr.products.filter((x) => !arr.changes.some((c) => c.replacementProductId === x.productId)), changedIds) : [];
  const changedProducts = arr ? arr.changes.filter((c) => c.action !== 'remove').map((c) => lookup(c.replacementProductId ?? c.productId)).filter((x): x is GuidedRevisionProduct => !!x) : [];
  const canRevise = !!arr && !!p.requestId && !p.consumed && !p.rendering;
  const region = (
    <div>{cur.region ? null : <p className="gr-note">Mark the smallest area that covers the item{cur.action === 'move' ? ', including both where it is now and where it should go' : ''}.</p>}
      <DraftEditRegion src={p.imageUrl} value={cur.region} onChange={(g) => setCur((c) => ({ ...c, region: g }))} testId="guided-region" /></div>
  );

  return (
    <div data-testid="panel-guided-revision">
      <p className="gr-note" style={{ marginTop: 6 }}>Your room stays the same. Only your listed changes will be updated.</p>

      {arr && (
        <div style={{ ...notice, marginTop: 12 }} data-testid="panel-arrangement-review">
          <strong>Revised arrangement for your review</strong>
          <div className="gr-sec">What’s changing</div>
          <ul className="gr-list" data-testid="list-saved-summary">{arr.changes.map((c, i) => { const f = fmt(c); return <li key={i}>{f.label}{f.note && <div className="gr-notefull">{f.note}</div>}</li>; })}</ul>
          <div className="gr-sec">Staying the same</div>
          <ul className="gr-list" data-testid="list-arrangement-products">{stay.map((x, i) => <li key={i}>{x}</li>)}<li>{arr.changes.some((c) => c.action === 'move') ? 'Room architecture' : 'Room layout and architecture'}</li></ul>
          <div className="gr-sec">Fit check</div>
          <ul className="gr-list" data-testid="list-fit-checks">{fitMessages(arr.fitChecks, changedProducts).map((f, i) => <li key={i}>{f}</li>)}</ul>
          <p className="gr-note" style={{ marginTop: 8 }}>Nothing has been rendered yet. Review these changes before creating the revised image.</p>
          <details className="gr-details" data-testid="details-arrangement"><summary>View details</summary>
            <ul className="gr-list">{p.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>
            <ul className="gr-list">{arr.products.map((x) => <li key={x.productId}>{x.name}{x.placementIntent ? `. Placement: ${x.placementIntent}` : ''}{x.zoneId ? `. Zone: ${opts?.zones.find((z) => z.id === x.zoneId)?.description ?? x.zoneId}` : ''}{x.orientation ? `. Facing: ${x.orientation}` : ''}{dims(x) ? `. Size: ${dims(x)}` : ''}</li>)}</ul>
            <ul className="gr-list">{arr.fitChecks.map((f, i) => <li key={i}>{f}</li>)}</ul>
            <p className="gr-note">The room architecture, camera angle, windows, doors, walls, built-ins, and room proportions are locked.</p>
          </details>
          {!p.consumed && <div style={{ marginTop: 8 }}><button type="button" style={ghost} disabled={busy || ambiguous} onClick={backToEdit} data-testid="button-back-to-edit-prepared">Back to edit</button></div>}
          {p.consumed ? <p className="gr-note" data-testid="text-request-consumed">This arrangement was already used for a render. Prepare a new revised draft to try again.</p> : (
            <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14 }}>
                <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} disabled={busy || !canRevise} data-testid="check-arrangement-reviewed" />
                <span>I’ve reviewed these changes and I’m ready to create the revised image.</span></label>
              <div><button type="button" className="cs-primary" style={{ ...btn, opacity: reviewed && canRevise && !busy && !ambiguous ? 1 : 0.5 }} disabled={!reviewed || !canRevise || busy || ambiguous} onClick={revise} data-testid="button-create-revision">Create revised image — 1 render</button></div>
            </div>)}
        </div>
      )}
      {ambiguous && <div role="alert" style={{ ...notice, marginTop: 12 }} data-testid="panel-ambiguous"><p style={{ margin: '0 0 8px' }}>We could not confirm the last request. Resubmission is paused until the current status is known.</p><button type="button" style={ghost} disabled={busy} onClick={recheck} data-testid="button-recheck-status">Check current status</button></div>}
      {err && !open && <p role="alert" style={{ color: danger }} data-testid="text-guided-error">{err}</p>}

      <dialog ref={dlg} className="gr-dialog" aria-labelledby="gr-title" onCancel={(e) => { e.preventDefault(); close(); }} onClose={() => { if (!busyRef.current) setOpen(false); }} data-testid="dialog-guided-revision">
        {open && <>
          <div className="gr-head"><h2 id="gr-title">What would you like to change?</h2><span className="cs-step">{step === 'edit' ? 'Step 1 of 2' : 'Step 2 of 2: Your changes'}</span></div>
          <div className="gr-body">
            {optErr && <p role="alert" className="gr-err">{optErr} <button type="button" style={ghost} onClick={() => void loadOpts()}>Retry</button></p>}
            {!opts && !optErr && <div style={{ height: 80, background: '#f3efe4', borderRadius: 8 }} aria-busy="true" />}
            {opts && step === 'edit' && <>
              {changes.length > 0 && <div className="gr-card" data-testid="list-queued-changes"><strong>Changes so far</strong>
                <ul className="gr-list">{changes.map((c, i) => { const f = fmt({ ...c, action: c.action as Act }); return <li key={c.key}>{f.label}{f.note && <div className="gr-notefull">{f.note}</div>} <button type="button" style={{ ...ghost, padding: '2px 8px', minHeight: 32 }} onClick={() => { setCur(c); setChanges((x) => x.filter((_, j) => j !== i)); }} data-testid={`button-edit-change-${i}`}>Edit</button> <button type="button" style={{ ...ghost, padding: '2px 8px', minHeight: 32 }} onClick={() => setChanges((x) => x.filter((_, j) => j !== i))} data-testid={`button-remove-change-${i}`}>Remove</button></li>; })}</ul></div>}
              <div role="group" aria-label="Category" className="gr-chips">
                {CATS.map((c) => <button key={c} type="button" className="gr-chip" aria-pressed={cur.category === c} onClick={() => setCur({ ...blank(), category: c, text: cur.text })} data-testid={`chip-category-${c.replace(/\W+/g, '-').toLowerCase()}`}>{CATEGORY_LABEL[c]}</button>)}
              </div>
              <div><label htmlFor="gr-prod">Product in this draft</label>
                <select id="gr-prod" style={field} value={cur.productId} onChange={(e) => setCur((c) => ({ ...c, productId: e.target.value, action: '', replacementProductId: '', destinationZoneId: '', region: null }))} data-testid="select-guided-product">
                  <option value="">Choose a product</option>{prodsInCat.map((x) => <option key={x.productId} value={x.productId}>{x.name}</option>)}</select>
                {prodsInCat.length === 0 && <p className="gr-note">No more products in this draft match this category. Each product can have one change; use Edit above to adjust a queued change.</p>}</div>
              {prod && <div role="group" aria-label="What to do" className="gr-chips">
                {actions.map((a) => <button key={a} type="button" className="gr-chip" aria-pressed={cur.action === a} onClick={() => setCur((c) => ({ ...c, action: a, replacementProductId: '', destinationZoneId: '', region: null }))} data-testid={`chip-action-${a}`}>{ACT_LABEL[a]}</button>)}
                <p className="gr-note" style={{ flexBasis: '100%' }}>We’ll only show options that work for this item.</p></div>}
              {needsRepl && <div><label htmlFor="gr-rep">Choose your option</label>
                <select id="gr-rep" style={field} value={cur.replacementProductId} onChange={(e) => setCur((c) => ({ ...c, replacementProductId: e.target.value }))} data-testid="select-replacement">
                  <option value="">Choose</option>{reps.map((x) => <option key={x.productId} value={x.productId}>{x.name}{x.color ? `, ${x.color}` : ''}{x.widthIn ? `, ${x.widthIn}in wide` : ''}</option>)}</select></div>}
              {cur.action === 'move' && <div><label htmlFor="gr-zone">Where should it go?</label>
                <select id="gr-zone" style={field} value={cur.destinationZoneId} onChange={(e) => setCur((c) => ({ ...c, destinationZoneId: e.target.value }))} data-testid="select-destination">
                  <option value="">Choose a spot</option>{opts.zones.map((z) => <option key={z.id} value={z.id}>{z.description}</option>)}</select></div>}
              {cur.action === 'other' && <p className="gr-note">Describe what to change about this item only. We cannot redesign the room or alter architecture.</p>}
              {cur.action && <div><label htmlFor="gr-text">Tell us what you’d like to change{needsText ? '' : ' (optional)'}</label>
                <RevisionNoteField id="gr-text" style={field} value={cur.text} placeholder="Try a warmer sofa color and a larger rug." onChange={(text) => setCur((c) => ({ ...c, text }))} onSubmit={addChange} data-testid="input-guided-text" />
                <div className="gr-note">{cur.text.length}/{MAX}</div></div>}
              {cur.action && region}
              {cur.action && curErr && <div className="gr-err" role="status" data-testid="text-guided-validation">{curErr}</div>}
              <div><button type="button" style={ghost} disabled={!!curErr || changes.length >= 20} onClick={addChange} data-testid="button-add-change">Add change</button></div>
            </>}
            {opts && step === 'summary' && <div data-testid="panel-change-summary">
              <h3 style={{ margin: 0, fontSize: 18 }}>Your changes</h3>
              <ul className="gr-list">{changes.map((c) => { const f = formatChange({ ...c, action: c.action as Act }, byId, (id) => opts?.zones.find((z) => z.id === id)?.description); return <li key={c.key}>{f.label}{f.note && <div className="gr-notefull">{f.note}</div>}</li>; })}
                {unchanged.map((x) => <li key={x.productId}>{friendlyRole(x)}: no change</li>)}</ul>
              <p className="gr-note" style={{ marginTop: 8 }}>Your room stays the same. Only the changes listed above will be updated.</p>
            </div>}
            {err && <p role="alert" className="gr-err" data-testid="text-guided-dialog-error">{err}</p>}
          </div>
          <div className="gr-foot">
            {step === 'edit' ? <>
              <button type="button" style={ghost} disabled={busy} onClick={() => close()} data-testid="button-guided-cancel">Cancel</button>
              <button type="button" className="cs-primary" style={btn} disabled={changes.length === 0 || !!cur.action || busy || ambiguous} onClick={() => { setErr(null); setStep('summary'); }} data-testid="button-guided-review">Review changes</button>
            </> : <>
              <button type="button" style={ghost} disabled={busy} onClick={() => setStep('edit')} data-testid="button-back-to-edit">Back to edit</button>
              <button type="button" className="cs-primary" style={btn} disabled={busy || ambiguous || changes.length === 0} onClick={prepare} data-testid="button-prepare-revision">{busy ? 'Preparing...' : 'Prepare revised draft'}</button>
            </>}
          </div>
        </>}
      </dialog>
    </div>
  );
}
