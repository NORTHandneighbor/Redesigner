import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BrowseProduct } from '@workspace/catalog-browser';
import {
  changeCategoriesAfterKeep, customerChangeCategoriesForRoom, defaultCustomerChangeCategories,
  productAllowedForCustomerChanges, selectCustomerCatalogProducts, buildCustomerDraftRequest, buildStudioDraftRequest,
  matchingCustomerChangeCategories, type CustomerChangeCategoryId,
} from '@workspace/catalog-browser';
import { CustomerCatalog } from './CustomerCatalog';
import { CustomerContinue } from './CustomerContinue';
import { EMPTY_BUDGET, type RoomBudgetSettings } from './roomBudget';
import { KeepAnythingList } from './KeepAnythingList';
import { MyFinds } from './MyFinds';
import { bindFindsToDraft, clearFindContext, findHeaders, persistFindSelection, useCustomerFinds } from './customerFinds';
import { ProposedLayout } from './ProposedLayout';
import { PostRenderReview } from './PostRenderReview';
import { RoomAnalysisReview } from './RoomAnalysisReview';
import { btn, card, danger, field, ghost, img, ink, line, notice, parsePos, type Measurements, type Status } from './draftUi';

import './customerStudio.css';
import './myFinds.css';
import { readDraftRef, persistDraftRef, DEV_DRAFT_KEY, type DraftRef } from './draftSession';

const BASE = import.meta.env.BASE_URL;
const MAX_PICK = 12;
const GENERIC = 'Something went wrong. Please try again in a moment.';
const safeShopUrl = (value?: string | null) => {
  if (!value) return null;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; }
  catch { return null; }
};
const formatPrice = (price?: number | null, currency?: string | null) => {
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(price); }
  catch { return `${currency || 'USD'} ${price}`; }
};
type Ref = DraftRef;
type CatalogItem = BrowseProduct;
type Upload = { storageKey: string; previewUrl: string; generateToken: string };
type Assets = { id?: string; original?: string; draft?: string; products: Array<string | undefined>; request?: string; receipt?: string };

const ROOMS = ['living-room', 'bedroom', 'dining-room', 'kitchen', 'home-office', 'entryway'];

async function errText(r: Response) {
  try { const j = await r.json(); return [j.error || j.message || `HTTP ${r.status}`, j.detail].filter(Boolean).join(' '); } catch { return `HTTP ${r.status}`; }
}

export function DraftStudio({ customer = false, freshStart = false, initialRef, projectPicker, onSavedStatus }: {
  customer?: boolean; freshStart?: boolean; initialRef?: Ref | null; projectPicker?: ReactNode;
  onSavedStatus?: (ref: Ref, status: Status) => void;
} = {}) {
  const [ref, setRef] = useState<Ref | null>(() => initialRef !== undefined ? initialRef : readDraftRef(customer, freshStart));
  const [mProduct, setMProduct] = useState<Record<string, { w: string; d: string; h: string }>>({});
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
  const [picked, setPicked] = useState<Array<{ id: string; intent: string; source?: 'customer_find' }>>([]);
  const [roomType, setRoomType] = useState('living-room');
  const [changeCategories, setChangeCategories] = useState<CustomerChangeCategoryId[]>(() => defaultCustomerChangeCategories('living-room'));
  const [keepCategories, setKeepCategories] = useState<CustomerChangeCategoryId[]>([]);
  const [categoryErr, setCategoryErr] = useState<string | null>(null);
  const [autoGenerate, setAutoGenerate] = useState(false);
  const [roomBudget, setRoomBudget] = useState<RoomBudgetSettings>(() => ({ ...EMPTY_BUDGET }));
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
  const formKey = JSON.stringify([upload?.storageKey, picked, roomType, changeCategories, keepCategories, direction, mRoom, mProduct, arch]);
  const latestFormKey = useRef(formKey);
  latestFormKey.current = formKey;
  useEffect(() => { setFormErr(null); }, [formKey]);

  const finds = useCustomerFinds(customer, ref?.id ?? null, ref?.token);
  // Price-only browsing inputs, not catalog additions or changes to Find records.
  // Include selected private Finds in the existing estimate. Foreign-currency
  // prices remain pending rather than being silently treated as USD.
  const budgetProducts = useMemo<BrowseProduct[]>(() => [
    ...(catalog ?? []),
    ...(finds.finds ?? []).filter(f => picked.some(p => p.source === 'customer_find' && p.id === f.id))
      .map(f => ({ id: f.id, name: f.name, category: f.category, imageUrl: f.imageUrl ?? '',
        productSubcategory: f.productSubcategory, browseCategory: f.browseCategory,
        browseSubcategory: f.browseSubcategory,
        price: !f.currency || f.currency.toUpperCase() === 'USD' ? f.price : null })),
  ], [catalog, finds.finds, picked]);
  const continueToRoomDetails = () => {
    const heading = document.getElementById('c5');
    if (!heading || !upload || uploading) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !finds.finds) return;
    restored.current = true;
    const ids = finds.initialSelected.filter((id) => finds.finds!.some((x) => x.id === id)).slice(0, MAX_PICK);
    if (ids.length) setPicked((p) => [...p, ...ids.filter((id) => !p.some((x) => x.id === id)).map((id) => ({ id, intent: '', source: 'customer_find' as const }))].slice(0, MAX_PICK));
  }, [finds.finds]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedFindKey = picked.filter((x) => x.source === 'customer_find').map((x) => x.id).join(',');
  useEffect(() => { if (customer && !ref && restored.current) persistFindSelection(pickedFindKey ? pickedFindKey.split(',') : []); }, [customer, ref, pickedFindKey]);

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
    if (customer) return;
    const h = (e: StorageEvent) => { if (e.key === DEV_DRAFT_KEY || e.key === null) setRef(readDraftRef(false)); };
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, [customer]);

  const valid = !!ref && status?.id === ref.id;
  useEffect(() => {
    if (ref && status?.id === ref.id) onSavedStatus?.(ref, status);
  }, [ref, status, onSavedStatus]);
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
  const activeProducts = valid && status ? status.products.filter(p => !status.omittedProductIds?.includes(p.productId ?? '')) : [];
  const nProducts = activeProducts.length;
  const refAvail = JSON.stringify(activeProducts.map((p) => p.referenceAvailable !== false));
  const productAssetFiles = JSON.stringify(activeProducts.map(p => `product-${status!.products.indexOf(p) + 2}.png`));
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
        const [original, request] = await Promise.all([get('original-room.png'), status?.proposal || sourceReview || customer ? Promise.resolve(undefined) : get('outbound-request-body.json', true)]);
        const [draft, receipt] = stage === 2 ? await Promise.all([get('draft.png'), status?.proposal || customer ? Promise.resolve(undefined) : get('completion-receipt.json', true)]) : [undefined, undefined];
        const files: string[] = JSON.parse(productAssetFiles);
        const products = await Promise.all(files.map((file, i) => get(file, avail[i] === false)));
        if (dead) { made.forEach((u) => URL.revokeObjectURL(u)); return; }
        revokeAll(); blobsRef.current = made;
        setAssets({ id: ref.id, original, draft, request, receipt, products }); setAssetErr(null);
      } catch (e) { made.forEach((u) => URL.revokeObjectURL(u)); if (!dead) setAssetErr(String((e as Error).message || e)); }
    })();
    return () => { dead = true; };
  }, [stage, ref?.id, ref?.token, nProducts, refAvail, productAssetFiles]); // eslint-disable-line react-hooks/exhaustive-deps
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

  const pickedProduct = (id: string): BrowseProduct | undefined => {
    const item = catalog?.find((product) => product.id === id);
    if (item) return item;
    const found = finds.finds?.find((product) => product.id === id);
    return found ? {
      id: found.id, name: found.name, category: found.category, imageUrl: found.imageUrl ?? '',
      productSubcategory: found.productSubcategory, browseCategory: found.browseCategory,
      browseSubcategory: found.browseSubcategory,
    } : undefined;
  };
  const toggleCategory = (id: CustomerChangeCategoryId) => {
    setCategoryErr(null);
    const next = changeCategories.includes(id)
      ? changeCategories.filter((category) => category !== id)
      : [...changeCategories, id];
    if (!next.length) { setCategoryErr('Choose at least one category to change.'); return; }
    const incompatible = picked.find((product) => {
      const selected = pickedProduct(product.id);
      return selected && !productAllowedForCustomerChanges(selected, next);
    });
    if (incompatible) {
      setCategoryErr(`Keep ${incompatible.id} selected only if its product category stays selected, or remove that product first.`);
      return;
    }
    setChangeCategories(next);
  };
  const changeRoomType = (nextRoomType: string) => {
    if (customer) {
      setRoomType(nextRoomType);
      setKeepCategories([]);
      setCategoryErr(null);
      return;
    }
    const defaults = defaultCustomerChangeCategories(nextRoomType);
    const incompatible = picked.find((product) => {
      const selected = pickedProduct(product.id);
      return selected && !productAllowedForCustomerChanges(selected, defaults);
    });
    if (incompatible) {
      setCategoryErr('Remove or reselect products before changing the room type.');
      return;
    }
    setRoomType(nextRoomType);
    setChangeCategories(defaults);
    setKeepCategories([]);
    setCategoryErr(null);
  };
  const toggleKeepCategory = (id: CustomerChangeCategoryId) => {
    setCategoryErr(null);
    setKeepCategories((current) => current.includes(id) ? current.filter((category) => category !== id) : [...current, id]);
  };
  const toggleProduct = (id: string, source?: 'customer_find') => {
    setCategoryErr(null);
    if (picked.some((product) => product.id === id)) {
      setPicked((current) => current.filter((product) => product.id !== id));
      return;
    }
    const product = pickedProduct(id);
    if (customer && product && !productAllowedForCustomerChanges(product, changeCategories)) {
      setCategoryErr('Add this product’s category under “What would you like to change?” before selecting it.');
      return;
    }
    setPicked((current) => current.length >= MAX_PICK
      ? current : [...current, { id, intent: '', ...(source ? { source } : {}) }]);
  };
  const toggle = (id: string) => toggleProduct(id);
  const toggleFind = (id: string) => toggleProduct(id, 'customer_find');
  const intentsOk = picked.length >= 1 && picked.every((p) => p.intent.length <= 500);
  const dirOk = direction.length <= 300;
  const archOk = arch.length <= 300;
  const mw = parsePos(mRoom.w, 10000), ml = parsePos(mRoom.l, 10000), mc = parsePos(mRoom.c, 10000);
  const measOk = !mw.err && !ml.err && !mc.err;
  const pdParsed = picked.map((p) => {
    const d = mProduct[p.id] ?? { w: '', d: '', h: '' };
    return { id: p.id, w: parsePos(d.w, 100000), d: parsePos(d.d, 100000), h: parsePos(d.h, 100000) };
  });
  const pdOk = pdParsed.every((p) => !p.w.err && !p.d.err && !p.h.err);
  const customerChangeCategories = changeCategoriesAfterKeep(roomType, keepCategories);
  const customerAutoProducts = catalog ? selectCustomerCatalogProducts(catalog, roomType, customerChangeCategories) : [];
  const canGenerateCustomer = !!upload && !uploading && roomType.trim().length > 0 &&
    customerChangeCategories.length > 0 && !!catalog && customerAutoProducts.length > 0 && !saving && !catalogErr;
  const canSave = !!upload && intentsOk && dirOk && archOk && measOk && pdOk &&
    roomType.trim().length > 0 &&
    picked.every((product) => pickedProduct(product.id) !== undefined) && !saving;

  const markAutoGenerate = (id: string) => {
    try { sessionStorage.setItem('north-neighbor.customer.autogen', id); } catch { /* ignore */ }
    setAutoGenerate(true);
  };
  const generateCustomerRedesign = async () => {
    if (!upload || !canGenerateCustomer) return;
    setSaving(true); setFormErr(null);
    const submitted = formKey;
    try {
      const body = buildCustomerDraftRequest({
        storageKey: upload.storageKey, sourceToken: upload.generateToken, roomType,
        changeCategories: customerChangeCategories, productIds: customerAutoProducts.map((product) => product.id),
      });
      const r = await fetch('/api/image-gen/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) {
        const rejected = await r.json().catch(() => null) as { detail?: string } | null;
        if (r.status === 400 && rejected?.detail) console.error('Customer draft request rejected', rejected.detail);
        throw new Error(rejected?.detail || 'Draft request failed');
      }
      const d = await r.json();
      if (latestFormKey.current !== submitted) return;
      const nr = { id: String(d.id), token: String(d.token) };
      persistDraftRef(customer, nr);
      markAutoGenerate(nr.id);
      setAmbiguous(null); setAssets({ products: [] }); setStatus(null); setRef(nr);
    } catch (e) {
      if (latestFormKey.current === submitted) setFormErr(String((e as Error).message || e));
    } finally { setSaving(false); }
  };

  const save = async () => {
    if (!upload || !canSave) return;
    setSaving(true); setFormErr(null);
    const submitted = formKey;
    try {
      const meas: Measurements = {};
      if (mw.v !== undefined) meas.roomWidthFt = mw.v;
      if (ml.v !== undefined) meas.roomLengthFt = ml.v;
      if (mc.v !== undefined) meas.ceilingHeightFt = mc.v;
      const pdi: Record<string, { widthIn?: number; depthIn?: number; heightIn?: number }> = {};
      pdParsed.forEach((p) => {
        const o: { widthIn?: number; depthIn?: number; heightIn?: number } = {};
        if (p.w.v !== undefined) o.widthIn = p.w.v;
        if (p.d.v !== undefined) o.depthIn = p.d.v;
        if (p.h.v !== undefined) o.heightIn = p.h.v;
        if (Object.keys(o).length) pdi[p.id] = o;
      });
      if (Object.keys(pdi).length) meas.productDimensionsIn = pdi;
      const hasFind = picked.some((p) => p.source === 'customer_find') && !!finds.access;
      const body = customer ? {
        customerFlow: true, storageKey: upload.storageKey, sourceToken: upload.generateToken, roomType: roomType.trim(),
        changeCategories,
        products: picked.map((p) => ({ productId: p.id, ...(p.source === 'customer_find' ? { productSource: 'customer_find' } : {}), ...(p.intent.trim() ? { placementIntent: p.intent.trim() } : {}) })),
        ...(direction.trim() ? { direction: direction.trim() } : {}),
        ...(arch.trim() ? { architectureRequest: arch.trim() } : {}),
        ...(Object.keys(meas).length ? { measurements: meas } : {}),
        ...(hasFind && finds.access ? { customerProjectId: finds.access.projectId } : {}),
      } : buildStudioDraftRequest({
        storageKey: upload.storageKey, sourceToken: upload.generateToken, roomType,
        keepCategories,
        products: picked.map((p) => ({ productId: p.id, ...(p.source === 'customer_find' ? { productSource: 'customer_find' as const } : {}), ...(p.intent.trim() ? { placementIntent: p.intent.trim() } : {}) })),
        direction, architectureRequest: arch, measurements: meas,
        ...(hasFind && finds.access ? { customerProjectId: finds.access.projectId } : {}),
      });
      const r = await fetch('/api/image-gen/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(hasFind && finds.access ? findHeaders(finds.access.token) : {}) }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(await errText(r));
      const d = await r.json();
      if (latestFormKey.current !== submitted) return;
      const nr = { id: String(d.id), token: String(d.token) };
      if (customer) bindFindsToDraft(nr.id, finds.access);
      persistDraftRef(customer, nr);
      setAmbiguous(null); setAssets({ products: [] }); setStatus(null); setRef(nr);
    } catch (e) {
      if (latestFormKey.current === submitted) setFormErr(String((e as Error).message || e));
    } finally { setSaving(false); }
  };

  const adopt = async (d: { id?: string; token?: string; status?: string }, r0: Ref) => {
    if (currentRef.current?.id !== r0.id) return;
    if (d && d.id && d.id !== r0.id && d.token) {
      const nr = { id: String(d.id), token: String(d.token) };
      if (customer) bindFindsToDraft(nr.id, finds.access);
      persistDraftRef(customer, nr);
      currentRef.current = nr;
      setAssets({ products: [] }); setStatus(null); setRef(nr);
    } else if (d && d.id === r0.id && d.status) setStatus(d as Status);
    else await fetchStatus(r0);
  };
  const analyzeLock = useRef<string | null>(null);
  const analyze = async () => {
    if (!ref || !valid || analyzing) return;
    const r0 = ref;
    if (analyzeLock.current === r0.id) return;
    analyzeLock.current = r0.id;
    setAnalyzing(true); setAnalyzeErr(null);
    try {
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r0.id)}/analyze`, { method: 'POST', headers: { 'X-Draft-Token': r0.token } });
      // A second analyze while the first is still running is expected protection, not a failed redesign.
      if (r.status === 409) { await fetchStatus(r0); return; }
      if (!r.ok) throw new Error(await errText(r));
      await adopt(await r.json(), r0);
    } catch (e) {
      if (currentRef.current?.id === r0.id) setAnalyzeErr(String((e as Error).message || e));
    } finally {
      setAnalyzing(false);
      if (analyzeLock.current === r0.id) analyzeLock.current = null;
    }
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
      const r = await fetch(`/api/image-gen/drafts/${encodeURIComponent(r0.id)}/prepare`, { method: 'POST', headers: {
        'X-Draft-Token': r0.token, ...(customer ? { 'X-Customer-Auto-Flow': '1' } : {}),
      } });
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

  const startOver = () => { localStorage.removeItem(DEV_DRAFT_KEY); setRef(null); setAmbiguous(null); setAssets({ products: [] }); setPrepErr(null); };
  useEffect(() => {
    if (!customer || !ref) { setAutoGenerate(false); return; }
    try { setAutoGenerate(sessionStorage.getItem('north-neighbor.customer.autogen') === ref.id); }
    catch { setAutoGenerate(false); }
  }, [customer, ref?.id]);
  useEffect(() => {
    if (!customer || !autoGenerate || !ref || !valid || !status || prepErr || analyzeErr) return;
    if (status.status === 'analysis-required' && !analyzing) void analyze();
    else if (status.status === 'layout-review' && status.roomAnalysis && !prepping) void prepareImage();
    else if (status.status === 'prepared' && status.roomAnalysis && frozenReviewReady && !executing && !ambiguous) void execute();
  }, [customer, autoGenerate, ref, valid, status, analyzing, prepping, executing, ambiguous, frozenReviewReady, prepErr, analyzeErr]);
  const st = valid ? status?.status : undefined;
  const thumbs: Record<string, string> = {};
  if (valid && status) activeProducts.forEach((p, i) => { if (p.productId && A.products[i]) thumbs[p.productId] = A.products[i]!; });
  else (catalog ?? []).forEach((c) => { thumbs[c.id] = c.imageUrl; });
  const legacy = !status?.proposal;

  if (customer) {
    const roomName = (s?: string) => (s ?? '').replace(/-/g, ' ');
    const failed = !!analyzeErr || !!prepErr || st === 'analysis-failed' || st === 'stopped' || st === 'interrupted';
    const generating = !!ref && !failed && (st === 'analyzing' || st === 'rendering' || (autoGenerate && !!st && !['draft-review-required', 'analysis-failed', 'stopped', 'interrupted'].includes(st)));
    const loadingCopy = !status ? 'Opening your room...'
      : st === 'analysis-required' || st === 'analyzing' ? 'Looking at your room photo...'
      : st === 'layout-review' || st === 'prepared' ? 'Choosing furnishings and preparing your redesign...'
      : st === 'rendering' ? 'Creating your image. This can take a minute.'
      : 'Working on your redesign...';

    return (
      <main className="cs-root">
        <header className="cs-header">
          <span className="cs-brand">North + Neighbor</span>
          <span className="cs-sub">Image Studio</span>
        </header>
        <h1 className="cs-title">Furnish your room</h1>
        <p className="cs-lede">Add a photo, pick the room type, and tell us if anything should stay. We will furnish the rest from the North + Neighbor catalog.</p>
        {projectPicker}

        {!ref && (
          <>
            <section className="cs-card" aria-labelledby="c1">
              <span className="cs-step">Step 1</span><h2 id="c1">Your room photo</h2>
              <input type="file" accept="image/*" data-testid="input-room-photo" onChange={(e) => void onFile(e.target.files?.[0])} style={{ ...field, padding: 10 }} />
              {uploading && <p role="status">Uploading photo...</p>}
              {uploadErr && <p role="alert" style={{ color: danger }}>{uploadErr.startsWith('Use a PNG') ? uploadErr : `We couldn't upload that photo. ${GENERIC}`}</p>}
              {upload && <img src={upload.previewUrl} alt="Your uploaded room" style={{ ...img, maxWidth: 420, marginTop: 12 }} />}
            </section>

            <section className="cs-card" id="customer-step2" aria-labelledby="c2">
              <span className="cs-step">Step 2</span><h2 id="c2">Room type</h2>
              <label style={{ display: 'block' }}>Room type
                <select style={field} value={roomType} onChange={(e) => changeRoomType(e.target.value)} data-testid="select-room-type">
                  {[...ROOMS, 'bathroom', 'outdoor'].map((room) => <option key={room} value={room}>{roomName(room)}</option>)}
                </select>
              </label>
            </section>

            <section className="cs-card" aria-labelledby="c3">
              <span className="cs-step">Step 3 · optional</span><h2 id="c3">Keep anything?</h2>
              <p style={{ marginTop: 0, fontSize: 14 }}>Leave everything unchecked to restyle the movable pieces. Check only what should stay exactly as it is.</p>
              <KeepAnythingList roomType={roomType} keepCategories={keepCategories} onToggle={toggleKeepCategory} testId="customer-keep-categories" />
              {customerChangeCategories.length === 0 && <p role="alert" style={{ color: danger }}>Leave at least one kind of item unchecked so we can restyle the room.</p>}
            </section>

            <section className="cs-card" aria-labelledby="c4">
              <span className="cs-step">Step 4</span><h2 id="c4">Create your redesign</h2>
              {catalogErr && <p role="alert" style={{ color: danger }}>We couldn't load the furnishings. <button style={btn} onClick={loadCatalog} data-testid="button-retry-catalog">Try again</button></p>}
              {!catalog && !catalogErr && <p role="status">Loading furnishings...</p>}
              {catalog && customerChangeCategories.length > 0 && customerAutoProducts.length === 0 && <p role="alert" style={{ color: danger }}>No catalog pieces are available for this room right now.</p>}
              {formErr && <p role="alert" style={{ color: danger }}>We couldn't start your redesign. {GENERIC}</p>}
              <button className="cs-primary" style={{ ...btn, marginTop: 8, opacity: canGenerateCustomer ? 1 : 0.5 }} disabled={!canGenerateCustomer} onClick={() => void generateCustomerRedesign()} data-testid="button-generate-redesign">
                {saving ? 'Starting...' : 'Redesign my room'}
              </button>
              {!upload && <p style={{ fontSize: 13 }}>Add a room photo to continue.</p>}
            </section>
          </>
        )}

        {ref && (
          <section className="cs-card" aria-labelledby="cst" data-testid="panel-draft-status">
            <h2 id="cst">Your redesign</h2>
            {!status && !statusErr && <p role="status">Loading your project...</p>}
            {statusErr && <p role="alert" style={{ color: danger }}>We couldn't open your project. <button style={btn} onClick={() => void fetchStatus(ref)} data-testid="button-refresh-status">Try again</button></p>}
            {valid && status && (
              <>
                <p data-testid="text-draft-status" style={{ margin: '4px 0' }}>
                  {st === 'draft-review-required' ? 'Your image is ready.' : generating ? loadingCopy : failed ? "We couldn't finish this redesign." : "This redesign isn't finished yet."}
                </p>
                {generating && st !== 'draft-review-required' && (
                  <div className="cs-generating" data-testid="customer-generating" role="status">
                    <span className="cs-spinner" aria-hidden="true" />
                    <p>{loadingCopy}</p>
                    <p style={{ fontSize: 14, margin: 0 }}>You can leave this page open. We will keep going on our own.</p>
                  </div>
                )}
                {failed && (
                  <>
                    <p role="alert" style={{ color: danger }}>We couldn't finish this redesign. Your room is saved.</p>
                    <button className="cs-primary" style={btn} disabled={analyzing || prepping} onClick={() => {
                      analyzeLock.current = null; setAnalyzeErr(null); setPrepErr(null); markAutoGenerate(ref.id);
                      if (st === 'analysis-failed' || st === 'analysis-required') void analyze();
                    }} data-testid="button-analyze-room">
                      {analyzing || prepping ? 'Starting...' : 'Try again'}
                    </button>
                  </>
                )}
                {!autoGenerate && st && !['draft-review-required', 'rendering', 'analyzing', 'analysis-failed', 'stopped', 'interrupted'].includes(st) && (
                  <button className="cs-primary" style={{ ...btn, marginTop: 8 }} onClick={() => markAutoGenerate(ref.id)} data-testid="button-continue-redesign">
                    Continue redesign
                  </button>
                )}
                {ambiguous && <p role="alert" style={{ color: danger }}>We couldn't confirm that your image started. Check the status below rather than starting again.</p>}
                {(st === 'stopped' || st === 'interrupted') && <p role="alert">This attempt didn't finish. You can start a new project below.</p>}
                {!!status.products.length && st !== 'draft-review-required' && (
                  <p style={{ fontSize: 14 }}>Furnishings: {status.products.map((p) => p.name).join(', ')}</p>
                )}
              </>
            )}
            <p style={{ marginTop: 14 }}><a className="cs-link" href={`${BASE}customer/start`} onClick={() => { clearFindContext(); try { sessionStorage.removeItem('north-neighbor.customer.autogen'); } catch { /* ignore */ } }} data-testid="link-new-draft">Start a new project</a></p>
          </section>
        )}

        {ref && ready && (
          <section className="cs-card" aria-labelledby="cres" data-testid="panel-draft-result">
            <h2 id="cres">Your image is ready</h2>
            {assetErr && <p role="alert" style={{ color: danger }}>We couldn't load your images. <button style={ghost} onClick={() => void fetchStatus(ref)}>Try again</button></p>}
            {!A.draft && !assetErr && <p role="status">Loading images...</p>}
            {A.draft && (
              <>
                <div className="cs-two">
                  <figure style={{ margin: 0 }}>
                    {A.original && <img src={A.original} alt="Your original room" style={img} />}
                    <figcaption style={{ fontSize: 14, marginTop: 6 }}>Before</figcaption>
                  </figure>
                  <figure style={{ margin: 0 }}>
                    <img src={A.draft} alt="Your redesigned room" style={img} />
                    <figcaption style={{ fontSize: 14, marginTop: 6 }}>After</figcaption>
                  </figure>
                </div>
                <PostRenderReview customer key={ref.id} draftId={ref.id} token={ref.token} products={status?.products ?? []} originalUrl={A.original} />
                <h3>Shop the furnishings</h3>
                <ul className="cs-grid">
                  {status?.products.map((p, i) => (
                    <li key={i}>
                      {A.products[i] && <img src={A.products[i]} alt={p.name} style={img} />}
                      <div style={{ fontSize: 14, marginTop: 6 }}>{p.name}</div>
                      {formatPrice(p.price, p.currency) && <div>{formatPrice(p.price, p.currency)}</div>}
                      {safeShopUrl(p.shopUrl) && <a className="cs-link" href={safeShopUrl(p.shopUrl)!}
                        target="_blank" rel="noopener noreferrer" data-testid={`link-shop-product-${p.productId ?? i}`}>Shop</a>}
                    </li>
                  ))}
                </ul>
                <a className="cs-link" href={A.draft} download="north-neighbor-room.png" data-testid="link-download-draft">Save image</a>
              </>
            )}
          </section>
        )}
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: 24, color: ink }}>
      <nav style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 14 }}>
        <a href={BASE} style={{ color: ink }} data-testid="link-archived-draft">View archived successful draft</a>
        <a href={`${BASE}?atelier=1`} style={{ color: ink }} data-testid="link-main-studio">Open main studio</a>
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

          <section style={card} aria-labelledby="s-keep">
            <h2 id="s-keep" style={{ fontSize: 20, marginTop: 0 }}>Keep anything? (optional)</h2>
            <p style={{ marginTop: 0, fontSize: 14 }}>Nothing is checked by default. Checked items stay exactly as photographed: the same piece, position, and look. This does not limit which products you can pick.</p>
            <KeepAnythingList roomType={roomType} keepCategories={keepCategories} onToggle={toggleKeepCategory} testId="studio-keep-categories" />
            {picked.flatMap((product) => {
              const selected = pickedProduct(product.id);
              if (!selected) return [];
              const conflict = matchingCustomerChangeCategories(selected, roomType).find((category) => keepCategories.includes(category));
              if (!conflict) return [];
              const label = customerChangeCategoriesForRoom(roomType).categories.find((category) => category.id === conflict)?.label ?? conflict;
              return [<p key={product.id} role="status" data-testid={`studio-keep-conflict-${product.id}`} style={{ fontSize: 14 }}>
                You kept {label} and also picked {selected.name}. The photographed {label.toLowerCase()} will stay exactly as it is. Remove the product or uncheck Keep if you want to use the new piece. Saving is still allowed.
              </p>];
            })}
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
              {!!status.keepCategories?.length && <p style={{ fontSize: 14 }} data-testid="studio-saved-keep">Kept exactly as photographed: {status.keepCategories.map((id) => customerChangeCategoriesForRoom(status.roomType ?? roomType).categories.find((category) => category.id === id)?.label ?? id).join(', ')}.</p>}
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
                {activeProducts.map((p, i) => (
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
