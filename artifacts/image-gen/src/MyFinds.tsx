import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CustomerFind, CustomerFindInput } from '@workspace/api-client-react';
import { CATALOG_TAXONOMY, productAllowedForCustomerChanges } from '@workspace/catalog-browser';
import { btn, ghost, img } from './draftUi';
import type { FindsApi } from './customerFinds';
import './myFinds.css';

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const FIT_MISSING = 'Fit not verified — add dimensions to check fit.';
const NO_IMAGE = 'Add a product image before rendering.';
const SUBS = CATALOG_TAXONOMY.flatMap((c) => c.subcategories.map((s) => ({ id: s.id, label: s.label, group: c.label })));

type Method = 'link' | 'upload' | 'manual';
type Form = {
  name: string; category: string; sub: string; sourceUrl: string; brand: string; store: string;
  w: string; d: string; h: string; color: string; material: string; price: string; currency: string;
  variant: string; notes: string; importImageUrl: string;
};
const EMPTY: Form = { name: '', category: '', sub: '', sourceUrl: '', brand: '', store: '', w: '', d: '', h: '', color: '', material: '', price: '', currency: 'USD', variant: '', notes: '', importImageUrl: '' };
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const nul = (v: string) => (v.trim() ? v.trim() : null);

function fromFind(f: CustomerFind): Form {
  return {
    name: f.name, category: f.category, sub: f.productSubcategory, sourceUrl: f.sourceUrl ?? '', brand: f.brand ?? '', store: f.store ?? '',
    w: n(f.widthIn), d: n(f.depthIn), h: n(f.heightIn), color: f.color ?? '', material: f.material ?? '', price: n(f.price),
    currency: f.currency ?? 'USD', variant: f.configurationVariant ?? '', notes: f.notes ?? '', importImageUrl: '',
  };
}
/** Only copies values the importer actually returned. Variant is never filled. */
function fromImport(d: Record<string, unknown>, url: string): Form {
  const sub = s(d.productSubcategory) || s(d.browseSubcategory);
  return {
    ...EMPTY, sourceUrl: url, name: s(d.name), category: s(d.category) || s(d.productType), sub: SUBS.some((x) => x.id === sub) ? sub : '',
    brand: s(d.brand), store: s(d.retailer), w: n(d.widthIn), d: n(d.depthIn), h: n(d.heightIn), color: s(d.color), material: s(d.material),
    price: n(d.price), currency: s(d.currency).length === 3 ? s(d.currency) : 'USD', notes: s(d.description),
    importImageUrl: '',
  };
}
function dimErr(v: string, label: string) {
  if (!v.trim()) return null;
  const x = Number(v);
  return !Number.isFinite(x) || x <= 0 || x > 1200 ? `${label} must be more than 0 and at most 1200 inches.` : null;
}

export function FindDialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (!d || !open) return undefined;
    back.current = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; if (d.open) d.close(); back.current?.focus(); };
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return (
    <dialog ref={ref} className="cc-sheet mf-sheet" aria-modal="true" aria-labelledby="mf-title" data-testid="my-finds-dialog" onKeyDown={onKeyDown}
      onCancel={(e) => { e.preventDefault(); closeRef.current(); }} onClick={(e) => { if (e.target === ref.current) closeRef.current(); }}>
      {open && (
        <div className="cc-sheet-panel">
          <header className="cc-sheet-head">
            <h2 id="mf-title">{title}</h2>
            <button type="button" className="cc-btn" onClick={onClose} data-testid="button-close-find-dialog">Close</button>
          </header>
          <div className="cc-sheet-body">{children}</div>
        </div>
      )}
    </dialog>
  );
}

function FindEditor({ api, existing, onDone }: { api: FindsApi; existing: CustomerFind | null; onDone: () => void }) {
  const [imported, setImported] = useState<Record<string, unknown> | null>(null);
  const [savedId, setSavedId] = useState<string | undefined>(existing?.id);
  const [method, setMethod] = useState<Method>(existing ? 'manual' : 'link');
  const [f, setF] = useState<Form>(existing ? fromFind(existing) : EMPTY);
  const [url, setUrl] = useState('');
  const [fetched, setFetched] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [touchedDims, setTouchedDims] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const set = (k: keyof Form, v: string) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const showForm = !!existing || method !== 'link' || fetched;
  const errs = useMemo(() => ({
    name: f.name.trim() ? null : 'Enter a name.',
    category: f.category.trim() ? null : 'Enter the exact product type, such as sofa or sectional.',
    sub: f.sub ? null : 'Choose a subcategory.',
    w: dimErr(f.w, 'Width'), d: dimErr(f.d, 'Depth'), h: dimErr(f.h, 'Height'),
    price: f.price.trim() && (!Number.isFinite(Number(f.price)) || Number(f.price) < 0) ? 'Price must be 0 or more.' : null,
    currency: /^[A-Za-z]{3}$/.test(f.currency.trim()) ? null : 'Use a 3-letter currency code.',
    notes: f.notes.length > 1000 ? 'Shorten the imported notes to 1000 characters before saving. Nothing has been removed.' : null,
  }), [f]);
  const bad = Object.values(errs).some(Boolean);

  const doImport = async () => {
    setFetching(true); setImportErr(null);
    try {
      const d = await api.preview(url);
      setImported(d); setF(fromImport(d, url)); setFetched(true); setTouchedDims(false);
    } catch (e) { setImportErr(String((e as Error).message || 'We could not read that link.')); }
    setFetching(false);
  };
  const onFile = (x: File | undefined) => {
    setFileErr(null);
    if (!x) return;
    if (x.size > 12 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(x.type)) { setFileErr('Use a PNG, JPEG or WebP image up to 12 MB.'); return; }
    setFile(x); setPreview(URL.createObjectURL(x));
  };
  const submit = async () => {
    setTried(true);
    if (bad || saving) return;
    setSaving(true); setSaveErr(null);
    const hasDims = !!(f.w.trim() || f.d.trim() || f.h.trim());
    const input: CustomerFindInput = {
      name: f.name.trim(), category: f.category.trim(), productSubcategory: f.sub,
      sourceUrl: existing ? existing.sourceUrl ?? null : f.sourceUrl ? f.sourceUrl : null,
      brand: nul(f.brand), store: nul(f.store),
      widthIn: f.w.trim() ? Number(f.w) : null, depthIn: f.d.trim() ? Number(f.d) : null, heightIn: f.h.trim() ? Number(f.h) : null,
      dimensionProvenance: !hasDims ? 'unknown' : touchedDims || (!existing && !fetched) ? 'customer-supplied' : existing ? existing.dimensionProvenance ?? 'customer-supplied' : 'product-page',
      color: nul(f.color), material: nul(f.material), price: f.price.trim() ? Number(f.price) : null,
      currency: f.currency.trim().toUpperCase(), configurationVariant: nul(f.variant), notes: nul(f.notes),
      importImageUrl: !file && f.importImageUrl ? f.importImageUrl : null,
    };
    try {
      const r = await api.save(input, file, savedId);
      setSavedId(r.find.id);
      if (r.imageError) setSaveErr(`Saved, but the image did not upload: ${r.imageError} Edit this find to try again.`);
      else onDone();
    } catch (e) { setSaveErr(String((e as Error).message || 'We could not save this find.')); }
    setSaving(false);
  };
  const T = (k: keyof Form, label: string, extra: { ro?: boolean; mode?: 'decimal'; list?: string; max?: number; hint?: string } = {}) => {
    const er = (errs as Record<string, string | null>)[k];
    return (
      <label>{label}
        <input value={f[k]} readOnly={extra.ro} inputMode={extra.mode} list={extra.list} maxLength={extra.max} aria-invalid={tried && !!er}
          data-testid={`input-find-${k}`} onChange={(e) => { set(k, e.target.value); if (k === 'w' || k === 'd' || k === 'h') setTouchedDims(true); }} />
        {extra.hint && <span className="mf-note">{extra.hint}</span>}
        {tried && er && <span role="alert" className="mf-err">{er}</span>}
      </label>
    );
  };

  return (
    <div className="mf-form">
      {existing && (
        <p className="mf-warn" role="note" data-testid="text-find-edit-notice">
          You are editing version {existing.version}. Changes apply to future selections only. Rooms and arrangements you already saved keep the version they used. Create a new selection to use the update.
        </p>
      )}
      {!existing && (
        <div className="mf-seg" role="group" aria-label="How to add a find">
          <button type="button" aria-pressed={method === 'link'} onClick={() => setMethod('link')} data-testid="button-find-method-link">Product link</button>
          <button type="button" aria-pressed={method === 'upload'} onClick={() => setMethod('upload')} data-testid="button-find-method-upload">Screenshot / photo</button>
          <button type="button" aria-pressed={method === 'manual'} onClick={() => setMethod('manual')} data-testid="button-find-method-manual">Add product details</button>
        </div>
      )}
      {!existing && method === 'link' && (
        <div className="mf-form">
          <label>Product page link
            <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" data-testid="input-find-import-url" />
          </label>
          <button type="button" style={{ ...btn }} disabled={!url || fetching} onClick={() => void doImport()} data-testid="button-find-import">{fetching ? 'Reading the page...' : 'Continue'}</button>
          {importErr && <p role="alert" className="mf-err">We couldn't read that page: {importErr}</p>}
          {!fetched && importErr && (
            <button type="button" style={ghost} onClick={() => { setF({ ...EMPTY, sourceUrl: url }); setFetched(true); }} data-testid="button-find-continue-manual">Continue and fill in details myself</button>
          )}
           {fetched && <p className="mf-note">Imported details are only what the page gave us. Check every field and edit anything that looks off. Choose your own configuration or variant.</p>}
           {fetched && typeof imported?.reviewMessage === 'string' && <p className="mf-warn">{imported.reviewMessage}</p>}
           {fetched && Array.isArray(imported?.availableVariants) && imported.availableVariants.length > 0 && (
             <label>Variants listed on the page — choose only the one you want
               <select value={f.variant} onChange={e => set('variant', e.target.value)} data-testid="select-find-import-variant">
                 <option value="">No variant chosen</option>
                 {imported.availableVariants.filter((v): v is string => typeof v === 'string').map(v => <option key={v} value={v}>{v}</option>)}
               </select>
             </label>
           )}
           {fetched && Array.isArray(imported?.imageUrls) && imported.imageUrls.length > 0 && (
             <fieldset style={{ border: 0, padding: 0 }}>
               <legend>Review product images — choose the exact product or upload your own</legend>
               <label><input type="radio" name="find-import-image" checked={!f.importImageUrl} onChange={() => set('importImageUrl', '')} />Save without a page image</label>
               {imported.imageUrls.filter((v): v is string => typeof v === 'string').map((v, index) => (
                 <label key={v} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                   <input type="radio" name="find-import-image" checked={f.importImageUrl === v} onChange={() => set('importImageUrl', v)} data-testid={`select-find-import-image-${index}`} />
                   <img src={v} alt={`Product page image ${index + 1}`} style={{ width: 76, height: 76, objectFit: 'contain' }} />
                   Image {index + 1}
                 </label>
               ))}
             </fieldset>
           )}
        </div>
      )}
      {showForm && (
        <>
          {!existing && method === 'upload' && <p className="mf-note">Add a screenshot or photo of the product, then fill in what you know.</p>}
          <label>Product image (optional)
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => onFile(e.target.files?.[0])} data-testid="input-find-image" />
          </label>
          {fileErr && <p role="alert" className="mf-err">{fileErr}</p>}
          {(preview || existing?.imageUrl) && <img src={preview ?? existing?.imageUrl ?? ''} alt="Product preview" style={{ ...img, maxWidth: 200, aspectRatio: '1', objectFit: 'contain' }} />}
          {!preview && !existing?.imageUrl && f.importImageUrl && <p className="mf-note">The product page image will be saved with this find.</p>}
          {!preview && !existing?.imageUrl && !f.importImageUrl && <p className="mf-note">You can save without an image, but add one before rendering.</p>}
          {T('name', 'Name', { max: 200 })}
          {T('category', 'Product type (be specific: sofa and sectional are different)', { list: 'mf-types', max: 80 })}
          <datalist id="mf-types">{SUBS.map((x) => <option key={x.id} value={x.label} />)}</datalist>
          <label>Catalog subcategory
            <select value={f.sub} onChange={(e) => set('sub', e.target.value)} aria-invalid={tried && !!errs.sub} data-testid="select-find-sub">
              <option value="">Choose one</option>
              {SUBS.map((x) => <option key={x.id} value={x.id}>{x.group} · {x.label}</option>)}
            </select>
            {tried && errs.sub && <span role="alert" className="mf-err">{errs.sub}</span>}
          </label>
          <label>Original product link
             <input value={existing ? existing.sourceUrl ?? '' : f.sourceUrl} readOnly={!!existing || fetched} maxLength={4096}
              onChange={(e) => set('sourceUrl', e.target.value)} data-testid="input-find-sourceUrl" />
            {existing && <span className="mf-note">The original link is saved exactly as entered and can't be changed.</span>}
          </label>
          <div className="mf-row2">{T('brand', 'Brand', { max: 200 })}{T('store', 'Store', { max: 200 })}</div>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontSize: 14 }}>Size in inches (optional)</legend>
            <div className="mf-row3">{T('w', 'Width', { mode: 'decimal' })}{T('d', 'Depth', { mode: 'decimal' })}{T('h', 'Height', { mode: 'decimal' })}</div>
          </fieldset>
          <div className="mf-row2">{T('color', 'Color', { max: 200 })}{T('material', 'Material', { max: 200 })}</div>
          <div className="mf-row2">{T('price', 'Price', { mode: 'decimal' })}{T('currency', 'Currency', { max: 3 })}</div>
          {T('variant', 'Configuration or variant (for example, left-facing chaise)', { max: 500 })}
          <label>Notes (optional)
            <textarea rows={3} maxLength={1000} value={f.notes} onChange={(e) => set('notes', e.target.value)} data-testid="input-find-notes" />
            {tried && errs.notes && <span role="alert" className="mf-err">{errs.notes}</span>}
          </label>
          <p className="mf-note">{FIT_MISSING.replace(' — add dimensions to check fit.', '. Your sizes are shown as you entered them and never confirm a physical fit.')}</p>
          {saveErr && <p role="alert" className="mf-err">{saveErr}</p>}
          <button type="button" className="cs-primary" style={btn} disabled={saving} onClick={() => void submit()} data-testid="button-save-find">{saving ? 'Saving...' : existing ? 'Save new version' : 'Save find'}</button>
          {saveErr?.startsWith('Saved,') && <button type="button" style={ghost} onClick={onDone}>Done</button>}
        </>
      )}
    </div>
  );
}

type Props = { api: FindsApi; pickedIds: readonly string[]; maxPick: number; onToggle: (id: string) => void;
  locked?: boolean; changeCategories?: readonly string[] };

export function MyFinds({ api, pickedIds, maxPick, onToggle, locked = false,
  changeCategories = [] }: Props) {
  const [dlg, setDlg] = useState<{ find: CustomerFind | null } | null>(null);
  const finds = api.finds ?? [];
  return (
    <section className="cs-card" aria-labelledby="mf-h" data-testid="my-finds">
      <span className="mf-badge">Customer Find</span>
      <h2 id="mf-h" style={{ marginTop: 6 }}>My Finds</h2>
      <p className="mf-note">Products you’ve found and want to try in your room.</p>
      {locked && <p className="mf-warn" role="note" data-testid="text-finds-locked">Your selection is saved. Editing a find only changes future selections. Start a new project to use an updated version.</p>}
      <button type="button" style={btn} onClick={() => setDlg({ find: null })} data-testid="button-add-find">Add to My Finds</button>
      {api.error && <p role="alert" className="mf-err">We couldn't load your finds: {api.error} <button type="button" style={ghost} onClick={api.reload} data-testid="button-retry-finds">Try again</button></p>}
      {api.access && !api.finds && !api.error && <p role="status">Loading your finds...</p>}
      {!api.error && api.finds && finds.length === 0 && <p className="mf-note" data-testid="finds-empty">No finds yet. Add a product link, a screenshot, or enter one by hand.</p>}
      {!api.access && <p className="mf-note" data-testid="finds-empty">No finds yet. Add a product link, a screenshot, or enter one by hand.</p>}
      {finds.length > 0 && (
        <ul className="cs-grid" style={{ marginTop: 12 }}>
          {finds.map((c) => {
            const on = pickedIds.includes(c.id);
            const categoryAllowed = changeCategories.length === 0 || productAllowedForCustomerChanges({
              name: c.name, category: c.category, productSubcategory: c.productSubcategory,
              browseCategory: c.browseCategory, browseSubcategory: c.browseSubcategory,
            }, changeCategories);
            const disabled = locked || !categoryAllowed || (!on && pickedIds.length >= maxPick);
             const dims = c.widthIn && c.depthIn && c.heightIn;
            return (
              <li key={c.id} className={`cs-prod mf-card${on ? ' on' : ''}`} data-testid={`card-find-${c.id}`}>
                {c.imageUrl ? <img src={c.imageUrl} alt={c.name} loading="lazy" style={{ ...img, aspectRatio: '1', objectFit: 'contain' }} /> : <div className="mf-ph">No image yet</div>}
                <span className="mf-badge" style={{ justifySelf: 'start' }}>Customer Find</span>
                <div style={{ fontSize: 14 }}><strong>{c.name}</strong><br /><small className="cc-card-meta">{c.category}{c.brand ? ` - ${c.brand}` : ''}{typeof c.price === 'number' ? ` - ${c.currency ?? 'USD'} ${c.price}` : ''} - v{c.version}</small></div>
                {c.configurationVariant && <p className="mf-note">Variant: {c.configurationVariant}</p>}
                <p className="mf-note">{dims ? `Size you entered: ${c.widthIn ?? '?'} W x ${c.depthIn ?? '?'} D x ${c.heightIn ?? '?'} H in. Fit not verified.` : FIT_MISSING}</p>
                {!c.imageUrl && <p className="mf-warn" role={on ? 'alert' : undefined}>{NO_IMAGE}</p>}
                {c.sourceUrl && <a className="cs-link" href={c.sourceUrl} target="_blank" rel="noopener noreferrer" data-testid={`link-find-original-${c.id}`}>View original product</a>}
                {!categoryAllowed && <p className="mf-note" role="note">To select this product, add its category under “What would you like to change?”</p>}
                <div className="mf-actions">
                  <button type="button" style={{ ...(on ? btn : ghost), width: '100%', opacity: disabled ? 0.5 : 1 }} disabled={disabled} aria-pressed={on} onClick={() => onToggle(c.id)} data-testid={`button-find-${c.id}`}>{on ? 'Selected ✓' : 'Select'}</button>
                  <button type="button" style={{ ...ghost, width: '100%' }} onClick={() => setDlg({ find: c })} data-testid={`button-edit-find-${c.id}`}>Edit</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <FindDialog open={!!dlg} onClose={() => setDlg(null)} title={dlg?.find ? 'Edit find' : 'Add a find'}>
        {dlg && <FindEditor key={dlg.find?.id ?? 'new'} api={api} existing={dlg.find} onDone={() => setDlg(null)} />}
      </FindDialog>
    </section>
  );
}
