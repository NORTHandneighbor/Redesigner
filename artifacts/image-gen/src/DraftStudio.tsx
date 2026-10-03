import { useCallback, useEffect, useRef, useState } from 'react';
import { ProposedLayout } from './ProposedLayout';
import { PostRenderReview } from './PostRenderReview';
import { RoomAnalysisReview } from './RoomAnalysisReview';
import { btn, card, danger, field, ghost, img, ink, line, notice, parsePos, type Measurements, type Status } from './draftUi';

const BASE = import.meta.env.BASE_URL;
const LS_KEY = 'image-gen.draft.ref';
const MAX_PICK = 12;
type Ref = { id: string; token: string };
type CatalogItem = { id: string; name: string; category: string; imageUrl: string; imageVerification?: { eligibleForRedesign?: boolean } };
type Upload = { storageKey: string; previewUrl: string; generateToken: string };
type Assets = { id?: string; original?: string; draft?: string; products: Array<string | undefined>; request?: string; receipt?: string };

const ROOMS = ['living-room', 'bedroom', 'dining-room', 'kitchen', 'home-office', 'entryway'];

function loadRef(): Ref | null {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    return v && typeof v.id === 'string' && typeof v.token === 'string' ? { id: v.id, token: v.token } : null;
  } catch { return null; }
}
async function errText(r: Response) {
  try { const j = await r.json(); return [j.error || j.message || `HTTP ${r.status}`, j.detail].filter(Boolean).join(' '); } catch { return `HTTP ${r.status}`; }
}

export function DraftStudio() {
  const [ref, setRef] = useState<Ref | null>(loadRef);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [ambiguous, setAmbiguous] = useState<string | null>(null);
  const [assets, setAssets] = useState<Assets>({ products: [] });
  const [assetErr, setAssetErr] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<Array<{ id: string; intent: string }>>([]);
  const [roomType, setRoomType] = useState('living-room');
  const [direction, setDirection] = useState('');
  const [mRoom, setMRoom] = useState({ w: '', l: '', c: '' });
  const [arch, setArch] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeErr, setAnalyzeErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [prepping, setPrepping] = useState(false);
  const [prepErr, setPrepErr] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const execRef = useRef<Set<string>>(new Set());
  const currentRef = useRef<Ref | null>(ref);
  currentRef.current = ref;
  const blobsRef = useRef<string[]>([]);
  const formKey = JSON.stringify([upload?.storageKey, picked, roomType, direction, mRoom, arch]);
  const latestFormKey = useRef(formKey);
  latestFormKey.current = formKey;
  useEffect(() => { setFormErr(null); }, [formKey]);

  const loadCatalog = useCallback(() => {
    setCatalogErr(null); setCatalog(null);
    fetch('/api/catalog').then(async (r) => {
      if (!r.ok) throw new Error(await errText(r));
      const d = await r.json();
      setCatalog(Array.isArray(d) ? d : []);
    }).catch((e) => setCatalogErr(String(e.message || e)));
  }, []);
  useEffect(() => { loadCatalog(); }, [loadCatalog]);

  const fetchStatus = useCallback(async (r: Ref) => {
    try {
      const res = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r.id)}`, { headers: { 'X-Draft-Token': r.token } });
      if (!res.ok) throw new Error(await errText(res));
      const d = await res.json();
      if (currentRef.current?.id !== r.id) return;
      if (!d || d.id !== r.id) throw new Error('Status response did not match this selection');
      setStatus(d); setStatusErr(null);
    } catch (e) {
      if (currentRef.current?.id !== r.id) return;
      setStatus(null); setStatusErr(String((e as Error).message || e));
    }
  }, []);

  useEffect(() => {
    setStatus(null); setStatusErr(null); setAssetErr(null); setAssets({ products: [] }); setPrepErr(null);
    if (ref) void fetchStatus(ref);
  }, [ref?.id, ref?.token, fetchStatus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: StorageEvent) => { if (e.key === LS_KEY || e.key === null) setRef(loadRef()); };
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);

  const valid = !!ref && status?.id === ref.id;
  const rendering = valid && (status?.status === 'rendering' || status?.status === 'analyzing');
  useEffect(() => {
    if (!rendering || !ref) return;
    const t = setInterval(() => { void fetchStatus(ref); }, 2000);
    return () => clearInterval(t);
  }, [rendering, ref, fetchStatus]);

  const revokeAll = () => { blobsRef.current.forEach((u) => URL.revokeObjectURL(u)); blobsRef.current = []; };
  useEffect(() => () => revokeAll(), []);

  const ready = valid && status?.status === 'draft-review-required';
  const pre = valid && (status?.status === 'prepared' || status?.status === 'rendering' || ready);
  const sourceReview = valid && status && ['analysis-required', 'analyzing', 'analysis-failed', 'layout-review'].includes(status.status);
  const stage = ready ? 2 : pre ? 1 : sourceReview ? 3 : 0;
  const nProducts = valid ? status?.products.length ?? 0 : 0;
  const refAvail = JSON.stringify(valid ? status?.products.map((p) => p.referenceAvailable !== false) : []);
  useEffect(() => {
    if (stage === 0 || !ref) return;
    let dead = false;
    const made: string[] = [];
    const avail: boolean[] = JSON.parse(refAvail);
    const get = async (name: string, optional = false) => {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(ref.id)}/assets/${name}`, { headers: { 'X-Draft-Token': ref.token } });
      if (!r.ok) { if (optional) return undefined; throw new Error(`${name}: ${await errText(r)}`); }
      const u = URL.createObjectURL(await r.blob()); made.push(u); return u;
    };
    (async () => {
      try {
        const [original, request] = await Promise.all([get('original-room.png'), status?.proposal || sourceReview ? Promise.resolve(undefined) : get('outbound-request-body.json', true)]);
        const [draft, receipt] = stage === 2 ? await Promise.all([get('draft.png'), status?.proposal ? Promise.resolve(undefined) : get('completion-receipt.json', true)]) : [undefined, undefined];
        const products = await Promise.all(Array.from({ length: nProducts }, (_, i) => get(`product-${i + 2}.png`, avail[i] === false)));
        if (dead) { made.forEach((u) => URL.revokeObjectURL(u)); return; }
        revokeAll(); blobsRef.current = made;
        setAssets({ id: ref.id, original, draft, request, receipt, products }); setAssetErr(null);
      } catch (e) { made.forEach((u) => URL.revokeObjectURL(u)); if (!dead) setAssetErr(String((e as Error).message || e)); }
    })();
    return () => { dead = true; };
  }, [stage, ref?.id, ref?.token, nProducts, refAvail]); // eslint-disable-line react-hooks/exhaustive-deps
  const A: Assets = assets.id === ref?.id ? assets : { products: [] };
  const frozenReviewReady = !!A.original && A.products.length === nProducts && A.products.every(Boolean) && nProducts > 0 && !assetErr;

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 12 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) {
      setUpload(null); setUploadErr('Use a PNG, JPEG or WebP photo up to 12 MB.'); return;
    }
    setUploading(true); setUploadErr(null); setUpload(null);
    try {
      const fd = new FormData(); fd.append('file', f);
      const r = await fetch('/api/image-gen/upload', { method: 'POST', body: fd });
      if (!r.ok) throw new Error(await errText(r));
      setUpload(await r.json());
    } catch (e) { setUploadErr(String((e as Error).message || e)); }
    setUploading(false);
  };

  const toggle = (id: string) => setPicked((p) => p.some((x) => x.id === id) ? p.filter((x) => x.id !== id) : p.length >= MAX_PICK ? p : [...p, { id, intent: '' }]);
  const intentsOk = picked.length >= 1 && picked.every((p) => p.intent.length <= 500);
  const dirOk = direction.length <= 300;
  const archOk = arch.length <= 300;
  const mw = parsePos(mRoom.w, 10000), ml = parsePos(mRoom.l, 10000), mc = parsePos(mRoom.c, 10000);
  const measOk = !mw.err && !ml.err && !mc.err;
  const canSave = !!upload && intentsOk && dirOk && archOk && measOk && roomType.trim().length > 0 && !saving;

  const save = async () => {
    if (!upload || !canSave) return;
    setSaving(true); setFormErr(null);
    const submitted = formKey;
    try {
      const body: Record<string, unknown> = {
        customerFlow: true, storageKey: upload.storageKey, sourceToken: upload.generateToken, roomType: roomType.trim(),
        products: picked.map((p) => (p.intent.trim() ? { productId: p.id, placementIntent: p.intent.trim() } : { productId: p.id })),
      };
      if (direction.trim()) body.direction = direction.trim();
      if (arch.trim()) body.architectureRequest = arch.trim();
      const meas: Measurements = {};
      if (mw.v !== undefined) meas.roomWidthFt = mw.v;
      if (ml.v !== undefined) meas.roomLengthFt = ml.v;
      if (mc.v !== undefined) meas.ceilingHeightFt = mc.v;
      if (Object.keys(meas).length) body.measurements = meas;
      const r = await fetch('/api/image-gen/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(await errText(r));
      const d = await r.json();
      if (latestFormKey.current !== submitted) return;
      const nr = { id: String(d.id), token: String(d.token) };
      localStorage.setItem(LS_KEY, JSON.stringify(nr));
      setAmbiguous(null); setAssets({ products: [] }); setStatus(null); setRef(nr);
    } catch (e) {
      if (latestFormKey.current === submitted) setFormErr(String((e as Error).message || e));
    } finally { setSaving(false); }
  };

  const adopt = async (d: { id?: string; token?: string; status?: string }, r0: Ref) => {
    if (currentRef.current?.id !== r0.id) return;
    if (d && d.id && d.id !== r0.id && d.token) {
      const nr = { id: String(d.id), token: String(d.token) };
      localStorage.setItem(LS_KEY, JSON.stringify(nr));
      currentRef.current = nr;
      setAssets({ products: [] }); setStatus(null); setRef(nr);
    } else if (d && d.id === r0.id && d.status) setStatus(d as Status);
    else await fetchStatus(r0);
  };
  const analyze = async () => {
    if (!ref || !valid || analyzing) return;
    const r0 = ref;
    setAnalyzing(true); setAnalyzeErr(null);
    try {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r0.id)}/analyze`, { method: 'POST', headers: { 'X-Draft-Token': r0.token } });
      if (!r.ok) throw new Error(await errText(r));
      await adopt(await r.json(), r0);
    } catch (e) {
      if (currentRef.current?.id === r0.id) setAnalyzeErr(String((e as Error).message || e));
    } finally { setAnalyzing(false); }
  };
  const saveMeasurements = async (m: Measurements) => {
    if (!ref) return;
    const r0 = ref;
    const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r0.id)}/measurements`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Draft-Token': r0.token }, body: JSON.stringify(m) });
    if (!r.ok) throw new Error(await errText(r));
    await adopt(await r.json(), r0);
  };

  const prepareImage = async () => {
    if (!ref || !valid || status?.status !== 'layout-review' || !status.roomAnalysis || prepping) return;
    const r0 = ref;
    setPrepping(true); setPrepErr(null);
    try {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r0.id)}/prepare`, { method: 'POST', headers: { 'X-Draft-Token': r0.token } });
      if (!r.ok) throw new Error(await errText(r));
      const d = await r.json();
      if (currentRef.current?.id !== r0.id) return;
      if (d && d.id === r0.id && d.status) setStatus(d); else await fetchStatus(r0);
    } catch (e) {
      if (currentRef.current?.id === r0.id) setPrepErr(String((e as Error).message || e));
    } finally { setPrepping(false); }
  };
  const saveArrangement = async (input: import('@workspace/api-client-react').SavedArrangementUpdate) => {
    if (!ref || status?.status !== 'layout-review') throw new Error('Reopen an editable saved arrangement.');
    const r0 = ref;
    const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r0.id)}/arrangement`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Draft-Token': r0.token },
      body: JSON.stringify(input),
    });
    if (!r.ok) throw new Error(await errText(r));
    if (currentRef.current?.id !== r0.id) throw new Error('The open selection changed. Reopen it to view the saved notes.');
    await adopt(await r.json(), r0);
  };

  const execute = async () => {
    if (!ref || !valid || status?.status !== 'prepared' || !status.roomAnalysis || status.id !== ref.id || ambiguous || !frozenReviewReady) return;
    if (execRef.current.has(ref.id)) return;
    execRef.current.add(ref.id);
    setExecuting(true);
    try {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(ref.id)}/execute`, {
        method: 'POST', headers: { 'X-Draft-Token': ref.token, 'X-Draft-Intent': 'single-attempt-no-grading' },
      });
      if (r.status !== 202) throw new Error(`Execute returned HTTP ${r.status}`);
      setStatus((s) => (s ? { ...s, status: 'rendering' } : s));
    } catch (e) {
      setAmbiguous(`The render request did not confirm (${String((e as Error).message || e)}). The server may have consumed it. It will not be retried here; check status below.`);
    }
    setExecuting(false);
    void fetchStatus(ref);
  };

  const startOver = () => { localStorage.removeItem(LS_KEY); setRef(null); setAmbiguous(null); setAssets({ products: [] }); setPrepErr(null); };
  const st = valid ? status?.status : undefined;
  const thumbs: Record<string, string> = {};
  (catalog ?? []).forEach((c) => { thumbs[c.id] = c.imageUrl; });
  const legacy = !status?.proposal;

  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: 24, color: ink }}>
      <nav style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 14 }}>
        <a href={BASE} style={{ color: ink }} data-testid="link-archived-draft">View archived successful draft</a>
        <a href={`${BASE}?studio=1`} style={{ color: ink }} data-testid="link-main-studio">Open main studio</a>
      </nav>
      <h1 style={{ fontSize: 'clamp(24px, 4vw, 36px)', fontFamily: 'var(--app-font-serif)', margin: '12px 0 4px' }}>Furnish your room</h1>
      <p style={{ marginTop: 0 }}>Choose a room photo and up to {MAX_PICK} products. We suggest an arrangement for you to review first. Nothing is rendered until you say so.</p>

      {!ref && (
        <>
          <section style={card} aria-labelledby="s1">
            <h2 id="s1" style={{ fontSize: 20, marginTop: 0 }}>1. Room photo</h2>
            <input type="file" accept="image/*" data-testid="input-room-photo" onChange={(e) => void onFile(e.target.files?.[0])} />
            {uploading && <p role="status">Uploading photo...</p>}
            {uploadErr && <p role="alert" style={{ color: danger }}>Upload failed: {uploadErr}</p>}
            {upload && <img src={upload.previewUrl} alt="Uploaded room, uncropped" style={{ ...img, maxWidth: 420, marginTop: 12 }} />}
          </section>

          <section style={card} aria-labelledby="s2">
            <h2 id="s2" style={{ fontSize: 20, marginTop: 0 }}>2. Products ({picked.length}/{MAX_PICK})</h2>
            {catalogErr && <p role="alert" style={{ color: danger }}>Catalog failed: {catalogErr} <button style={{ ...btn, padding: '4px 10px' }} onClick={loadCatalog} data-testid="button-retry-catalog">Retry</button></p>}
            {!catalog && !catalogErr && <p role="status">Loading catalog...</p>}
            {catalog && catalog.length === 0 && <p>The catalog is empty. Nothing to select.</p>}
            {catalog && (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
                {catalog.map((c) => {
                  const on = picked.some((p) => p.id === c.id);
                  const eligible = c.imageVerification?.eligibleForRedesign === true;
                  const disabled = !eligible || (!on && picked.length >= MAX_PICK);
                  return (
                    <li key={c.id} style={{ border: `2px solid ${on ? ink : line}`, borderRadius: 8, padding: 8, opacity: eligible ? 1 : 0.55 }}>
                      <img src={c.imageUrl} alt={c.name} style={{ ...img, aspectRatio: '1', objectFit: 'contain' }} />
                      <div style={{ fontSize: 14, margin: '6px 0' }}>{c.name}<br /><small>{c.category}{eligible ? '' : ' - not available'}</small></div>
                      <button style={{ ...btn, width: '100%', opacity: disabled ? 0.5 : 1 }} disabled={disabled} aria-pressed={on} onClick={() => toggle(c.id)} data-testid={`button-product-${c.id}`}>{on ? 'Selected' : 'Select'}</button>
                    </li>
                  );
                })}
              </ul>
            )}
            {picked.length >= MAX_PICK && <p style={{ fontSize: 14 }}>You have reached the {MAX_PICK}-product limit for one saved selection.</p>}
          </section>

          {picked.length > 0 && (
            <section style={card} aria-labelledby="s3">
              <h2 id="s3" style={{ fontSize: 20, marginTop: 0 }}>3. Where should things go? (optional)</h2>
              <p style={{ marginTop: 0, fontSize: 14 }}>Leave any note blank and we will suggest a spot.</p>
              {picked.map((p, i) => {
                const name = catalog?.find((c) => c.id === p.id)?.name ?? p.id;
                return (
                  <label key={p.id} style={{ display: 'block', marginBottom: 12 }}>
                    {i + 1}. {name} ({p.intent.length}/500)
                    <textarea style={field} rows={2} value={p.intent} data-testid={`input-placement-${p.id}`}
                      onChange={(e) => setPicked((x) => x.map((y) => y.id === p.id ? { ...y, intent: e.target.value } : y))} />
                    {p.intent.length > 500 && <span role="alert" style={{ color: danger }}>Over 500 characters. Nothing was cut off; shorten it before saving.</span>}
                  </label>
                );
              })}
            </section>
          )}

          <section style={card} aria-labelledby="s4">
            <h2 id="s4" style={{ fontSize: 20, marginTop: 0 }}>4. Room and direction</h2>
            <label style={{ display: 'block', marginBottom: 12 }}>Room type
              <select style={field} value={roomType} onChange={(e) => setRoomType(e.target.value)} data-testid="select-room-type">
                {ROOMS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <fieldset style={{ border: `1px solid ${line}`, borderRadius: 8, margin: '0 0 12px', padding: 10 }}>
              <legend>Room measurements, optional (feet)</legend>
              <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                {([['w', 'Room width', 'input-room-width', mw], ['l', 'Room length', 'input-room-length', ml], ['c', 'Ceiling height', 'input-ceiling-height', mc]] as const).map(([k, lab, tid, pr]) => (
                  <label key={k} style={{ fontSize: 14 }}>{lab} (ft)
                    <input style={field} inputMode="decimal" value={mRoom[k]} data-testid={tid} aria-invalid={!!pr.err} onChange={(e) => setMRoom((x) => ({ ...x, [k]: e.target.value }))} />
                    {pr.err && <span role="alert" style={{ color: danger }}>{pr.err}</span>}
                  </label>
                ))}
              </div>
              <small>Blank fields are left out. Wall, door, window and zone sizes can be added after the room is analyzed.</small>
            </fieldset>
            <label style={{ display: 'block', marginBottom: 12 }}>Explicit architectural modification request, optional ({arch.length}/300)
              <textarea style={field} rows={2} value={arch} onChange={(e) => setArch(e.target.value)} data-testid="input-architecture-request" />
              <small>The room's architecture stays locked by default. Anything you list here authorizes only that change, not camera changes or unlisted features.</small>
              {arch.length > 300 && <span role="alert" style={{ display: 'block', color: danger }}>Over 300 characters. Nothing was cut off; shorten it before saving.</span>}
            </label>
            <label style={{ display: 'block' }}>Direction, optional ({direction.length}/300)
              <textarea style={field} rows={3} value={direction} onChange={(e) => setDirection(e.target.value)} data-testid="input-direction" />
              {direction.length > 300 && <span role="alert" style={{ color: danger }}>Over 300 characters. Nothing was cut off; shorten it before saving.</span>}
            </label>
            {formErr && <p role="alert" style={{ color: danger }}>Could not save: {formErr}</p>}
            <button style={{ ...btn, marginTop: 12, opacity: canSave ? 1 : 0.5 }} disabled={!canSave} onClick={() => void save()} data-testid="button-prepare-draft">
              {saving ? 'Saving...' : 'Save complete selection'}
            </button>
          </section>
        </>
      )}

      {ref && (
        <section style={card} aria-labelledby="st" data-testid="panel-draft-status">
          <h2 id="st" style={{ fontSize: 20, marginTop: 0 }}>Saved selection {ref.id}</h2>
          {!status && !statusErr && <p role="status">Loading your saved selection...</p>}
          {statusErr && <p role="alert" style={{ color: danger }}>Status unavailable: {statusErr}. <button style={{ ...btn, padding: '4px 10px' }} onClick={() => void fetchStatus(ref)} data-testid="button-refresh-status">Retry</button></p>}
          {valid && status && (
            <>
              <p data-testid="text-draft-status">Status: <strong>{st}</strong>{status.error ? ` - ${status.error}` : ''}</p>
              {sourceReview && A.original && <figure style={{ margin: '12px 0' }}>
                <img src={A.original} alt="Uploaded room, unchanged and uncropped" style={{ ...img, maxWidth: 480 }} />
                <figcaption>Uploaded room — unchanged</figcaption>
              </figure>}
              {status.architectureRequest && <p style={{ fontSize: 14 }}>Architectural change requested (only this change is authorized): {status.architectureRequest}</p>}
              {(st === 'analysis-required' || st === 'analysis-failed') && (
                <>
                  {st === 'analysis-failed' && <p role="alert" style={{ color: danger }} data-testid="text-analysis-error">{status.analysisError || 'Room analysis needs to be retried.'} Your selections, photo, notes and measurements are still saved.</p>}
                  {st === 'analysis-required' && <p role="note" style={notice}>Room analysis is required before an arrangement can be suggested. It reads your photo only and never creates a picture.</p>}
                </>
              )}
              {st === 'analyzing' && <p role="status">Analyzing your room photo. Checking status every 2 seconds.</p>}
              {(st === 'analysis-required' || st === 'analysis-failed' || (st === 'prepared' && !status.roomAnalysis)) && (
                <>
                  {st === 'prepared' && <p role="note" style={notice}>This prepared selection has no room analysis, so it cannot be rendered. Analyzing creates a new copy with the same photo and products.</p>}
                  {analyzeErr && <p role="alert" style={{ color: danger }}>Could not start analysis: {analyzeErr}</p>}
                  <button style={{ ...btn, opacity: analyzing ? 0.5 : 1 }} disabled={analyzing} onClick={() => void analyze()} data-testid="button-analyze-room">
                    {analyzing ? 'Starting...' : st === 'analysis-failed' ? 'Retry room analysis' : 'Analyze room photo'}
                  </button>
                </>
              )}
              <p style={{ fontSize: 14 }}>Products ({status.products.length}): {status.products.map((p) => p.name).join(', ') || 'none'}</p>
              {sourceReview && !status.proposal && status.products.some(p => p.preference) && <ul style={{ fontSize: 14 }}>
                {status.products.filter(p => p.preference).map((p, i) => <li key={p.productId ?? i}>{p.name} — Your note: {p.preference}</li>)}
              </ul>}
              {sourceReview && !status.proposal && status.direction && <p style={{ fontSize: 14 }}>Direction: {status.direction}</p>}
              {ambiguous && <p role="alert" style={{ color: danger }}>{ambiguous}</p>}
              {st === 'prepared' && !!status.roomAnalysis && !ambiguous && (
                <>
                  <p role="note" style={notice}>Creating the picture runs exactly one paid render. There is no grading and no retry. It starts only when you click.</p>
                  <button style={{ ...btn, opacity: executing || !frozenReviewReady ? 0.5 : 1 }} disabled={executing || !frozenReviewReady} onClick={() => void execute()} data-testid="button-generate-draft">
                    {executing ? 'Starting...' : 'Create picture (one paid render)'}
                  </button>
                </>
              )}
              {st === 'rendering' && <p role="status">Rendering. Checking status every 2 seconds.</p>}
              {(st === 'stopped' || st === 'interrupted') && <p role="alert">This attempt is {st}. No result is available and it will not be retried.</p>}
              {(ambiguous || st !== 'rendering') && <button style={{ ...ghost, marginTop: 8 }} onClick={() => void fetchStatus(ref)} data-testid="button-read-status">Refresh status</button>}
            </>
          )}
          <button style={{ ...ghost, marginTop: 8, marginLeft: 8 }} onClick={startOver} data-testid="button-new-draft">Start a new selection</button>
          <p style={{ fontSize: 13 }}>Starting a new selection keeps earlier saved selections on the server. Nothing is retried automatically.</p>
        </section>
      )}

      {ref && valid && status && st !== 'rendering' && status.roomAnalysis && (
        <>
          {status.roomAnalysis.policy !== 'replacement-aware-v1' && <section style={card}>
            <p>Your saved analysis predates replacement-aware planning. You can re-analyze the same saved photograph without re-uploading or reselecting products. This runs vision analysis, not image generation.</p>
            <button style={btn} disabled={analyzing} onClick={() => void analyze()} data-testid="button-reanalyze-saved-room">
              {analyzing ? 'Starting...' : 'Re-analyze saved room'}
            </button>
            {analyzeErr && <p role="alert" style={{ color: danger }}>Could not re-analyze: {analyzeErr}</p>}
          </section>}
          <RoomAnalysisReview key={ref.id} status={status} onSave={saveMeasurements} />
        </>
      )}
      {ref && valid && status && st === 'layout-review' && (
        <ProposedLayout status={status} thumbs={thumbs} preparing={prepping} error={prepErr} onPrepare={() => void prepareImage()} onSaveArrangement={saveArrangement} />
      )}

      {ref && valid && status && pre && (
        <section style={card} aria-labelledby="fr" data-testid="panel-frozen-review">
          <h2 id="fr" style={{ fontSize: 20, marginTop: 0 }}>Prepared arrangement{st === 'prepared' ? ' - review before rendering' : ''}</h2>
          <p style={{ margin: '4px 0' }}>Room type: <strong>{status.roomType ?? 'not reported'}</strong></p>
          {status.direction && <p style={{ margin: '4px 0' }}>Direction: {status.direction}</p>}
          <p role="note" style={notice}>
            <strong>Estimated layout, concept only.</strong> {status.roomAnalysis ? 'Room analyzed from your photo. Overall fit, circulation and rug size are not verified, and the result is not checked for matching the product pictures.' : 'Room size is unmeasured and no photo analysis has been done. Fit and rug size are not verified, and the result is not checked for matching the product pictures.'}
          </p>
          {assetErr && <p role="alert" style={{ color: danger }}>Could not load review files: {assetErr}</p>}
          {!A.original && !assetErr && <p role="status">Loading your room and references...</p>}
          {A.original && (
            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
              <figure style={{ margin: 0, flex: '1 1 300px', minWidth: 0 }}>
                <img src={A.original} alt="Your room photo, shown uncropped" style={img} />
                <figcaption style={{ fontSize: 14, marginTop: 6 }}>Your room</figcaption>
              </figure>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap', flex: '2 1 360px' }}>
                {status.products.map((p, i) => (
                  <li key={i} style={{ flex: '1 1 160px', maxWidth: 240 }}>
                    {A.products[i] ? <img src={A.products[i]} alt={p.name} style={img} /> : <div style={{ ...img, padding: 12, fontSize: 13 }}>No reference picture available</div>}
                    <div style={{ fontSize: 14, marginTop: 6 }}><strong>{p.name}</strong><br />Placement: {p.placementIntent ?? 'not reported'}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {legacy && A.request && (
            <details style={{ marginTop: 12, fontSize: 14 }}>
              <summary>Legacy evidence</summary>
              <a href={A.request} download={`outbound-request-body-${ref.id}.json`} style={{ color: ink }}>Download legacy request record</a>
            </details>
          )}
        </section>
      )}

      {ref && ready && (
        <section style={card} aria-labelledby="res" data-testid="panel-draft-result">
          <h2 id="res" style={{ fontSize: 26, marginTop: 0 }}>Your draft, ready to review</h2>
          <p role="note" style={notice}>
            <strong>Estimated layout, concept only.</strong> Room size, product fit and clearances have not been verified.
          </p>
          {assetErr && <p role="alert" style={{ color: danger }}>Could not load files: {assetErr}</p>}
          {!A.draft && !assetErr && <p role="status">Loading images...</p>}
          {A.draft && (
            <>
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                <figure style={{ margin: 0, flex: '1 1 320px', minWidth: 0 }}>
                  {A.original && <img src={A.original} alt="Original room photo, shown uncropped" style={img} />}
                  <figcaption style={{ fontSize: 14, marginTop: 6 }}>Before</figcaption>
                </figure>
                <figure style={{ margin: 0, flex: '1 1 320px', minWidth: 0 }}>
                  <img src={A.draft} alt="Draft 1 render, shown uncropped" style={img} />
                  <figcaption style={{ fontSize: 14, marginTop: 6 }}>Draft 1 — approval and history below</figcaption>
                </figure>
              </div>
              <PostRenderReview key={ref.id} draftId={ref.id} token={ref.token} products={status?.products ?? []} originalUrl={A.original} />
              <h3>Selected products</h3>
              <ul style={{ listStyle: 'none', padding: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                {status?.products.map((p, i) => (
                  <li key={i} style={{ flex: '1 1 180px', maxWidth: 260 }}>
                    {A.products[i] && <img src={A.products[i]} alt={p.name} style={img} />}
                    <div style={{ fontSize: 14, marginTop: 6 }}>{p.name}</div>
                  </li>
                ))}
              </ul>
              <a href={A.draft} download={`draft-${ref.id}.png`} style={{ color: ink }} data-testid="link-download-draft">Download draft PNG</a>
              {legacy && (A.request || A.receipt) && (
                <details style={{ marginTop: 12, fontSize: 14 }}>
                  <summary>Legacy evidence</summary>
                  <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
                    {A.request && <a href={A.request} download={`outbound-request-body-${ref.id}.json`} style={{ color: ink }}>Download legacy request record</a>}
                    {A.receipt && <a href={A.receipt} download={`completion-receipt-${ref.id}.json`} style={{ color: ink }}>Download legacy receipt</a>}
                  </div>
                </details>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}
