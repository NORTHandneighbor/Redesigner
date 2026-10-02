import { useCallback, useEffect, useRef, useState } from 'react';

const BASE = import.meta.env.BASE_URL;
const LS_KEY = 'image-gen.draft.ref';
type Ref = { id: string; token: string };
type Status = {
  id: string; status: 'prepared' | 'rendering' | 'draft-review-required' | 'stopped' | 'interrupted';
  roomType?: string; direction?: string;
  compilerWordCount?: number;
  products: Array<{ name: string; placementIntent?: string }>; error?: string;
};
type CatalogItem = { id: string; name: string; category: string; imageUrl: string; imageVerification?: { eligibleForRedesign?: boolean } };
type Upload = { storageKey: string; previewUrl: string; generateToken: string };
type Assets = { id?: string; original?: string; draft?: string; products: string[]; request?: string; receipt?: string };

const ROOMS = ['living-room', 'bedroom', 'dining-room', 'kitchen', 'home-office', 'entryway'];
const ink = '#292923', line = '#d9d2bf', panel = '#fbf8ef';
const card = { background: panel, border: `1px solid ${line}`, borderRadius: 8, padding: 16, marginTop: 16 } as const;
const btn = { padding: '10px 16px', borderRadius: 8, border: `1px solid ${ink}`, background: ink, color: '#f6f1e4', cursor: 'pointer', font: 'inherit' } as const;
const field = { width: '100%', padding: 8, border: `1px solid ${line}`, borderRadius: 6, font: 'inherit', boxSizing: 'border-box' } as const;
const img = { display: 'block', width: '100%', height: 'auto', objectFit: 'contain', background: '#f3efe4', border: `1px solid ${line}`, borderRadius: 8 } as const;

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
  const [preparing, setPreparing] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const execRef = useRef<Set<string>>(new Set());
  const currentRef = useRef<Ref | null>(ref);
  currentRef.current = ref;
  const blobsRef = useRef<string[]>([]);
  const formKey = JSON.stringify([upload?.storageKey, picked, roomType, direction]);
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
      if (!d || d.id !== r.id) throw new Error('Status response did not match this draft');
      setStatus(d); setStatusErr(null);
    } catch (e) {
      if (currentRef.current?.id !== r.id) return;
      setStatus(null); setStatusErr(String((e as Error).message || e));
    }
  }, []);

  // rehydrate + cross-tab sync
  useEffect(() => {
    setStatus(null); setStatusErr(null); setAssetErr(null); setAssets({ products: [] });
    if (ref) void fetchStatus(ref);
  }, [ref?.id, ref?.token, fetchStatus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: StorageEvent) => { if (e.key === LS_KEY || e.key === null) setRef(loadRef()); };
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);

  // poll GET only while rendering
  const valid = !!ref && status?.id === ref.id;
  const rendering = valid && status?.status === 'rendering';
  useEffect(() => {
    if (!rendering || !ref) return;
    const t = setInterval(() => { void fetchStatus(ref); }, 2000);
    return () => clearInterval(t);
  }, [rendering, ref, fetchStatus]);

  const revokeAll = () => { blobsRef.current.forEach((u) => URL.revokeObjectURL(u)); blobsRef.current = []; };
  useEffect(() => () => revokeAll(), []);

  // protected assets
  const ready = valid && status?.status === 'draft-review-required';
  const pre = valid && (status?.status === 'prepared' || status?.status === 'rendering' || ready);
  const stage = ready ? 2 : pre ? 1 : 0;
  const nProducts = valid ? status?.products.length ?? 0 : 0;
  useEffect(() => {
    if (stage === 0 || !ref) return;
    let dead = false;
    const made: string[] = [];
    const get = async (name: string, optional = false) => {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(ref.id)}/assets/${name}`, { headers: { 'X-Draft-Token': ref.token } });
      if (!r.ok) { if (optional) return undefined; throw new Error(`${name}: ${await errText(r)}`); }
      const u = URL.createObjectURL(await r.blob()); made.push(u); return u;
    };
    (async () => {
      try {
        const [original, request] = await Promise.all([get('original-room.png'), get('outbound-request-body.json', true)]);
        const [draft, receipt] = stage === 2 ? await Promise.all([get('draft.png'), get('completion-receipt.json', true)]) : [undefined, undefined];
        const products = (await Promise.all(Array.from({ length: nProducts }, (_, i) => get(`product-${i + 2}.png`)))).filter((u): u is string => !!u);
        if (dead) { made.forEach((u) => URL.revokeObjectURL(u)); return; }
        revokeAll(); blobsRef.current = made;
        setAssets({ id: ref.id, original, draft, request, receipt, products }); setAssetErr(null);
      } catch (e) { made.forEach((u) => URL.revokeObjectURL(u)); if (!dead) setAssetErr(String((e as Error).message || e)); }
    })();
    return () => { dead = true; };
  }, [stage, ref?.id, ref?.token, nProducts]); // eslint-disable-line react-hooks/exhaustive-deps
  const A: Assets = assets.id === ref?.id ? assets : { products: [] };
  const frozenReviewReady = !!A.original && A.products.length === nProducts && nProducts > 0 && !assetErr;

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

  const toggle = (id: string) => setPicked((p) => p.some((x) => x.id === id) ? p.filter((x) => x.id !== id) : p.length >= 3 ? p : [...p, { id, intent: '' }]);
  const intentsOk = picked.length >= 1 && picked.every((p) => p.intent.trim().length >= 1 && p.intent.length <= 500);
  const dirOk = direction.trim().length >= 1 && direction.length <= 300;
  const canPrepare = !!upload && intentsOk && dirOk && roomType.trim().length > 0 && !preparing;

  const prepare = async () => {
    if (!upload || !canPrepare) return;
    setPreparing(true); setFormErr(null);
    const submittedFormKey = formKey;
    try {
      const r = await fetch('/api/image-gen/drafts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storageKey: upload.storageKey, sourceToken: upload.generateToken, roomType: roomType.trim(), direction: direction.trim(),
          products: picked.map((p) => ({ productId: p.id, placementIntent: p.intent.trim() })),
        }),
      });
      if (!r.ok) throw new Error(await errText(r));
      const d = await r.json();
      if (latestFormKey.current !== submittedFormKey) return;
      const nr = { id: String(d.id), token: String(d.token) };
      localStorage.setItem(LS_KEY, JSON.stringify(nr));
      setAmbiguous(null); setAssets({ products: [] }); setStatus(null); setRef(nr);
    } catch (e) {
      if (latestFormKey.current === submittedFormKey) setFormErr(String((e as Error).message || e));
    } finally { setPreparing(false); }
  };

  const execute = async () => {
    if (!ref || !valid || status?.status !== 'prepared' || status.id !== ref.id || ambiguous || !frozenReviewReady) return;
    if (execRef.current.has(ref.id)) return;
    execRef.current.add(ref.id); // synchronous guard, never cleared
    setExecuting(true);
    try {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(ref.id)}/execute`, {
        method: 'POST', headers: { 'X-Draft-Token': ref.token, 'X-Draft-Intent': 'single-attempt-no-grading' },
      });
      if (r.status !== 202) throw new Error(`Execute returned HTTP ${r.status}`);
      setStatus((s) => (s ? { ...s, status: 'rendering' } : s));
    } catch (e) {
      setAmbiguous(`The execute request did not confirm (${String((e as Error).message || e)}). The server may have consumed this draft. It will not be retried here; check status below.`);
    }
    setExecuting(false);
    void fetchStatus(ref);
  };

  const startOver = () => { localStorage.removeItem(LS_KEY); setRef(null); setAmbiguous(null); setAssets({ products: [] }); };
  const st = valid ? status?.status : undefined;

  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: 24, color: ink }}>
      <nav style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 14 }}>
        <a href={BASE} style={{ color: ink }} data-testid="link-archived-draft">View archived successful draft</a>
        <a href={`${BASE}?studio=1`} style={{ color: ink }} data-testid="link-main-studio">Open main studio</a>
      </nav>
      <h1 style={{ fontSize: 'clamp(24px, 4vw, 36px)', fontFamily: 'var(--app-font-serif)', margin: '12px 0 4px' }}>Generate draft</h1>
      <p style={{ marginTop: 0 }}>Choose a room photo, one to three products and where each goes. Preparing a draft makes no provider call.</p>

      {!ref && (
        <>
          <section style={card} aria-labelledby="s1">
            <h2 id="s1" style={{ fontSize: 20, marginTop: 0 }}>1. Room photo</h2>
            <input type="file" accept="image/*" data-testid="input-room-photo" onChange={(e) => void onFile(e.target.files?.[0])} />
            {uploading && <p role="status">Uploading photo...</p>}
            {uploadErr && <p role="alert" style={{ color: '#9b2c1f' }}>Upload failed: {uploadErr}</p>}
            {upload && <img src={upload.previewUrl} alt="Uploaded room, uncropped" style={{ ...img, maxWidth: 420, marginTop: 12 }} />}
          </section>

          <section style={card} aria-labelledby="s2">
            <h2 id="s2" style={{ fontSize: 20, marginTop: 0 }}>2. Products ({picked.length}/3)</h2>
            {catalogErr && <p role="alert" style={{ color: '#9b2c1f' }}>Catalog failed: {catalogErr} <button style={{ ...btn, padding: '4px 10px' }} onClick={loadCatalog} data-testid="button-retry-catalog">Retry</button></p>}
            {!catalog && !catalogErr && <p role="status">Loading catalog...</p>}
            {catalog && catalog.length === 0 && <p>The catalog is empty. Nothing to select.</p>}
            {catalog && (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
                {catalog.map((c) => {
                  const on = picked.some((p) => p.id === c.id);
                  const eligible = c.imageVerification?.eligibleForRedesign === true;
                  const disabled = !eligible || (!on && picked.length >= 3);
                  return (
                    <li key={c.id} style={{ border: `2px solid ${on ? ink : line}`, borderRadius: 8, padding: 8, opacity: eligible ? 1 : 0.55 }}>
                      <img src={c.imageUrl} alt={c.name} style={{ ...img, aspectRatio: '1', objectFit: 'contain' }} />
                      <div style={{ fontSize: 14, margin: '6px 0' }}>{c.name}<br /><small>{c.category}{eligible ? '' : ' - not eligible'}</small></div>
                      <button style={{ ...btn, width: '100%', opacity: disabled ? 0.5 : 1 }} disabled={disabled} aria-pressed={on} onClick={() => toggle(c.id)} data-testid={`button-product-${c.id}`}>{on ? 'Selected' : 'Select'}</button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {picked.length > 0 && (
            <section style={card} aria-labelledby="s3">
              <h2 id="s3" style={{ fontSize: 20, marginTop: 0 }}>3. Placement per product</h2>
              {picked.map((p, i) => {
                const name = catalog?.find((c) => c.id === p.id)?.name ?? p.id;
                return (
                  <label key={p.id} style={{ display: 'block', marginBottom: 12 }}>
                    {i + 1}. {name} - where should it go? ({p.intent.length}/500)
                    <textarea style={field} rows={3} value={p.intent} data-testid={`input-placement-${p.id}`}
                      onChange={(e) => setPicked((x) => x.map((y) => y.id === p.id ? { ...y, intent: e.target.value } : y))} />
                    {p.intent.length > 500 && <span role="alert">Placement exceeds 500 characters. Nothing was cut off; shorten it explicitly before preparing.</span>}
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
            <label style={{ display: 'block' }}>Direction ({direction.length}/300)
              <textarea style={field} rows={3} value={direction} onChange={(e) => setDirection(e.target.value)} data-testid="input-direction" />
              {direction.length > 300 && <span role="alert">Direction exceeds 300 characters. Nothing was cut off; shorten it explicitly before preparing.</span>}
            </label>
            {formErr && <p role="alert" style={{ color: '#9b2c1f' }}>Could not prepare: {formErr}</p>}
            <button style={{ ...btn, marginTop: 12, opacity: canPrepare ? 1 : 0.5 }} disabled={!canPrepare} onClick={() => void prepare()} data-testid="button-prepare-draft">
              {preparing ? 'Preparing...' : 'Prepare draft (no render yet)'}
            </button>
          </section>
        </>
      )}

      {ref && (
        <section style={card} aria-labelledby="st" data-testid="panel-draft-status">
          <h2 id="st" style={{ fontSize: 20, marginTop: 0 }}>Draft {ref.id}</h2>
          {!status && !statusErr && <p role="status">Loading draft status...</p>}
          {statusErr && <p role="alert" style={{ color: '#9b2c1f' }}>Status unavailable: {statusErr}. <button style={{ ...btn, padding: '4px 10px' }} onClick={() => void fetchStatus(ref)} data-testid="button-refresh-status">Refresh status</button></p>}
          {valid && status && (
            <>
              <p data-testid="text-draft-status">Status: <strong>{st}</strong>{status.error ? ` - ${status.error}` : ''}</p>
              <p style={{ fontSize: 14 }}>Products: {status.products.map((p) => p.name).join(', ') || 'none'}</p>
              {pre && (
                <div data-testid="panel-frozen-review">
                  <h3 style={{ marginBottom: 4 }}>Frozen instructions{st === 'prepared' ? ' - review before rendering' : ''}</h3>
                  <p style={{ margin: '4px 0' }}>Room type: <strong>{status.roomType ?? 'not reported'}</strong></p>
                  <p style={{ margin: '4px 0' }}>Direction: {status.direction ?? 'not reported'}</p>
                  {status.compilerWordCount != null && <p data-testid="text-compiled-word-count">Compiled prompt: {status.compilerWordCount} words (draft maximum 450). Full Direction and placement notes retained.</p>}
                  <p role="note" data-testid="text-sectional-configuration-lock">
                    Selected sectionals must retain their catalog module order, proportions, arms and chaise orientation.
                    Rotation moves the entire assembly—not individual modules. No mirroring or second chaise.
                    Radley front view: left chaise, two middle seats, corner, backed right return.
                    From the rear, its catalog-left chaise reads image-right.
                    These are rendering instructions, not verification that the result complies.
                  </p>
                  <p role="note" style={{ padding: 12, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 }}>
                    <strong>Estimated fit—concept only.</strong> Room dimensions, product fit, and circulation clearances have not been verified.
                  </p>
                  {assetErr && <p role="alert" style={{ color: '#9b2c1f' }}>Could not load review files: {assetErr}</p>}
                  {!A.original && !assetErr && <p role="status">Loading frozen source and references...</p>}
                  {A.original && (
                    <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                      <figure style={{ margin: 0, flex: '1 1 300px', minWidth: 0 }}>
                        <img src={A.original} alt="Frozen source room photo, shown uncropped" style={img} />
                        <figcaption style={{ fontSize: 14, marginTop: 6 }}>Frozen source room</figcaption>
                      </figure>
                      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap', flex: '2 1 360px' }}>
                        {status.products.map((p, i) => (
                          <li key={i} style={{ flex: '1 1 160px', maxWidth: 240 }}>
                            {A.products[i] && <img src={A.products[i]} alt={p.name} style={img} />}
                            <div style={{ fontSize: 14, marginTop: 6 }}><strong>{p.name}</strong><br />Placement: {p.placementIntent ?? 'not reported'}</div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {A.request && <p><a href={A.request} download={`outbound-request-body-${ref.id}.json`} style={{ color: ink }}>Download exact request</a></p>}
                </div>
              )}
              {ambiguous && <p role="alert" style={{ color: '#9b2c1f' }}>{ambiguous}</p>}
              {st === 'prepared' && !ambiguous && (
                <>
                  <p role="note" style={{ padding: 12, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 }}>
                    Generate draft runs exactly one paid render. There is no grading and no retries. It starts only when you click.
                  </p>
                  <button style={{ ...btn, opacity: executing || !frozenReviewReady ? 0.5 : 1 }} disabled={executing || !frozenReviewReady} onClick={() => void execute()} data-testid="button-generate-draft">
                    {executing ? 'Starting...' : 'Generate draft (one paid render)'}
                  </button>
                </>
              )}
              {st === 'rendering' && <p role="status">Rendering. Checking status every 2 seconds. Do not expect a result until review is required.</p>}
              {(st === 'stopped' || st === 'interrupted') && <p role="alert">This draft is {st}. No result is available and it will not be retried.</p>}
              {(ambiguous || !valid || st !== 'rendering') && <button style={{ ...btn, background: 'transparent', color: ink, marginTop: 8 }} onClick={() => void fetchStatus(ref)} data-testid="button-read-status">Read status</button>}
            </>
          )}
          <button style={{ ...btn, background: 'transparent', color: ink, marginTop: 8, marginLeft: 8 }} onClick={startOver} data-testid="button-new-draft">Start another room</button>
          <p style={{ fontSize: 13 }}>This never retries this attempt. It leaves all server evidence intact, and another paid attempt requires another explicit click.</p>
        </section>
      )}

      {ref && ready && (
        <section style={card} aria-labelledby="res" data-testid="panel-draft-result">
          <h2 id="res" style={{ fontSize: 26, marginTop: 0 }}>Draft—review required</h2>
          <p role="note" style={{ padding: 14, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 }}>
            <strong>Estimated fit—concept only.</strong> Room dimensions, product fit, and circulation clearances have not been verified.
          </p>
          {assetErr && <p role="alert" style={{ color: '#9b2c1f' }}>Could not load files: {assetErr}</p>}
          {!A.draft && !assetErr && <p role="status">Loading protected images...</p>}
          {A.draft && (
            <>
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                <figure style={{ margin: 0, flex: '1 1 320px', minWidth: 0 }}>
                  {A.original && <img src={A.original} alt="Original room photo, shown uncropped" style={img} />}
                  <figcaption style={{ fontSize: 14, marginTop: 6 }}>Original room</figcaption>
                </figure>
                <figure style={{ margin: 0, flex: '1 1 320px', minWidth: 0 }}>
                  <img src={A.draft} alt="Unapproved draft render, shown uncropped" style={img} />
                  <figcaption style={{ fontSize: 14, marginTop: 6 }}>Draft (unapproved)</figcaption>
                </figure>
              </div>
              <h3>Selected product references</h3>
              <ul style={{ listStyle: 'none', padding: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                {A.products.map((u, i) => (
                  <li key={i} style={{ flex: '1 1 180px', maxWidth: 260 }}>
                    <img src={u} alt={status?.products[i]?.name ?? `Product ${i + 1}`} style={img} />
                    <div style={{ fontSize: 14, marginTop: 6 }}>{status?.products[i]?.name}</div>
                  </li>
                ))}
              </ul>
              <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
                <a href={A.draft} download={`draft-${ref.id}.png`} style={{ color: ink }} data-testid="link-download-draft">Download draft PNG</a>
                {A.request && <a href={A.request} download={`outbound-request-body-${ref.id}.json`} style={{ color: ink }}>Download exact request</a>}
                {A.receipt && <a href={A.receipt} download={`completion-receipt-${ref.id}.json`} style={{ color: ink }}>Download receipt</a>}
              </div>
            </>
          )}
        </section>
      )}
    </main>
  );
}
