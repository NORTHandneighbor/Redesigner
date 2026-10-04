import React, { useRef, useState } from 'react';
import { CatalogImportDetails } from './CatalogImportDetails';
import { toast } from 'sonner';
import { ArrowLeft, ExternalLink, Link2, ListPlus, Loader2, LogIn, LogOut, Pencil, Plus, Star, Trash2, Upload, X } from 'lucide-react';
import {
  useListCatalogItems,
  useCreateCatalogItem,
  useUpdateCatalogItem,
  useDeleteCatalogItem,
  useLogIn,
  usePreviewCatalogProductImport,
  usePreviewBulkCatalogProductImport,
  type CatalogItem,
  type CatalogImageVerification,
  type CatalogImportDraft,
  type CatalogProductImportMetadata,
} from '@workspace/api-client-react';
import { cn, Button } from './components/ui';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog';
import { getAdminEmail, getAdminToken, setAdminSession, clearAdminSession } from './adminAuth';
import {
  CATEGORIES,
  REFERENCE_IMAGE_PREFERENCES,
  ROOM_TYPE_OPTIONS,
  STYLE_OPTIONS,
  matchesRoomFilter,
} from './catalogOptions';
import { parseProductDetails, type ParsedProductDetails } from './catalogProductDetails';

/** UI-side copy of the catalog admin allowlist (server enforces the real one). */
const ADMIN_EMAILS = ['jaioee11@gmail.com', 'snludwig@gmail.com', 'northandneighbor@gmail.com'];

function formatDims(item: CatalogItem): string {
  const parts: string[] = [];
  if (item.widthIn) parts.push(`${item.widthIn}"W`);
  if (item.depthIn) parts.push(`${item.depthIn}"D`);
  if (item.heightIn) parts.push(`${item.heightIn}"H`);
  return parts.join(' × ');
}

type UploadResult = { storageKey: string; previewUrl: string; productId: string; verified: true };

function errorData(error: any): any {
  const data = error?.data
    ?? error?.response?.data
    ?? error?.response?.body
    ?? error?.error?.data
    ?? error?.error
    ?? error?.cause?.data;
  if (typeof data === 'string') {
    try {
      return JSON.parse(data);
    } catch {
      return { error: data };
    }
  }
  return data;
}

function imageErrorsFrom(error: any): string[] {
  const data = errorData(error);
  const values = data?.imageErrors ?? data?.error?.imageErrors;
  if (Array.isArray(values)) return values.map((value) => String(value)).filter(Boolean);
  const message = typeof data?.error === 'string'
    ? data.error
    : data?.error?.error ?? data?.error?.message ?? data?.message ?? error?.message;
  return [typeof message === 'string' && message ? message : 'The image could not be verified.'];
}

async function uploadProductImage(file: File, productId?: string): Promise<UploadResult> {
  const form = new FormData();
  form.append('file', file);
  if (productId) form.append('productId', productId);
  const token = getAdminToken();
  const res = await fetch('/api/catalog/images/upload', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  const data = await res.json().catch(() => ({})) as Partial<UploadResult> & { error?: string; imageErrors?: string[] };
  if (!res.ok || data.verified !== true || !data.storageKey || !data.previewUrl || !data.productId) {
    const message = Array.isArray(data.imageErrors) && data.imageErrors.length
      ? data.imageErrors.join(' ')
      : data.error || 'The uploaded image could not be verified.';
    throw new Error(message);
  }
  if (productId && data.productId !== productId) {
    throw new Error('The server returned an image for a different product. Please retry.');
  }
  return data as UploadResult;
}

export function CatalogPage({ onBack }: { onBack: () => void }) {
  const { data: items, isLoading, refetch } = useListCatalogItems();
  const createMutation = useCreateCatalogItem();
  const updateMutation = useUpdateCatalogItem();
  const deleteMutation = useDeleteCatalogItem();
  const loginMutation = useLogIn();
  const previewImportMutation = usePreviewCatalogProductImport();
  const previewBulkImportMutation = usePreviewBulkCatalogProductImport();

  // Admin session — catalog changes require an allowlisted account.
  const [adminEmail, setAdminEmail] = useState<string | null>(() => getAdminEmail());
  const [showLogin, setShowLogin] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CatalogItem | null>(null);
  const [name, setName] = useState('');
  const [retailer, setRetailer] = useState('');
  const [brand, setBrand] = useState('');
  const [shopUrl, setShopUrl] = useState('');
  const [importMetadata, setImportMetadata] = useState<CatalogProductImportMetadata | null>(null);
  const [category, setCategory] = useState<string>('sofa');
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [productSubcategory, setProductSubcategory] = useState('');
  const [roomTypes, setRoomTypes] = useState<string[]>([]);
  const [styles, setStyles] = useState<string[]>([]);
  const [styleTagsText, setStyleTagsText] = useState('');
  const [referenceImagePreference, setReferenceImagePreference] = useState<'auto' | 'primary' | 'three-quarter' | 'front' | 'side'>('auto');
  const [price, setPrice] = useState('');
  const [widthIn, setWidthIn] = useState('');
  const [depthIn, setDepthIn] = useState('');
  const [heightIn, setHeightIn] = useState('');
  const [diameterIn, setDiameterIn] = useState('');
  const [dimensionsNote, setDimensionsNote] = useState('');
  const [availableVariantsText, setAvailableVariantsText] = useState('');
  const [notes, setNotes] = useState('');
  const [imageStorageKey, setImageStorageKey] = useState<string | null>(null);
  const [externalImageUrl, setExternalImageUrl] = useState<string | null>(null);
  const [externalImageUrls, setExternalImageUrls] = useState<string[]>([]);
  const [extraImages, setExtraImages] = useState<{ key: string; url: string }[]>([]);
  const [isUploadingExtras, setIsUploadingExtras] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saveImageErrors, setSaveImageErrors] = useState<string[]>([]);
  const formSessionRef = useRef(0);
  const draftOwnerIdRef = useRef<string | null>(null);
  const uploadBusyRef = useRef(false);
  const pendingSaveSessionRef = useRef<number | null>(null);
  const isSaving =
    createMutation.isPending ||
    updateMutation.isPending ||
    pendingSaveSessionRef.current === formSessionRef.current;
  const hasPendingSave = () =>
    createMutation.isPending ||
    updateMutation.isPending ||
    pendingSaveSessionRef.current === formSessionRef.current;
  const editorLocked = isSaving || uploadBusyRef.current;
  const [pasteProductUrl, setPasteProductUrl] = useState('');
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkProductUrls, setBulkProductUrls] = useState('');
  const [importQueue, setImportQueue] = useState<Array<{
    id: string;
    url: string;
    draft: CatalogImportDraft | null;
    error: string | null;
  }>>([]);
  const [reviewingImport, setReviewingImport] = useState(false);
  const [pastedProductDetails, setPastedProductDetails] = useState('');
  const [queueProductDetails, setQueueProductDetails] = useState<Record<string, string>>({});
  const [fieldsNeedingReview, setFieldsNeedingReview] = useState<string[]>([]);

  const resetForm = () => {
    formSessionRef.current += 1;
    draftOwnerIdRef.current = null;
    setName(''); setRetailer(''); setBrand(''); setShopUrl(''); setCategory('sofa'); setProductSubcategory('');
    setImportMetadata(null);
    setCategoryTouched(false);
    setRoomTypes([]); setStyles([]); setStyleTagsText(''); setReferenceImagePreference('auto');
    setPrice(''); setWidthIn(''); setDepthIn(''); setHeightIn('');
    setDiameterIn(''); setDimensionsNote(''); setAvailableVariantsText('');
    setNotes(''); setImageStorageKey(null); setExternalImageUrl(null); setExternalImageUrls([]);
    setImagePreview(null); setExtraImages([]); setEditingId(null); setReviewingImport(false);
    setUploadError(null); setSaveImageErrors([]);
    setIsUploadingImage(false); setIsUploadingExtras(false);
    setPastedProductDetails(''); setFieldsNeedingReview([]);
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    loginMutation.mutate(
      { data: { email: loginEmail.trim(), password: loginPassword } },
      {
        onSuccess: (res) => {
          // UI-only gate; the server independently enforces the allowlist.
          if (!ADMIN_EMAILS.includes(res.user.email.toLowerCase())) {
            toast.error("This account doesn't have permission to manage the catalog.");
            return;
          }
          setAdminSession(res.token, res.user.email);
          setAdminEmail(res.user.email);
          setShowLogin(false);
          setLoginEmail('');
          setLoginPassword('');
          toast.success('Signed in');
        },
        onError: () => toast.error('Sign in failed — check your email and password.'),
      },
    );
  };

  /** Handle 401 (expired/invalid session) on any catalog mutation. */
  const handleSessionExpired = () => {
    clearAdminSession();
    setAdminEmail(null);
    setShowForm(false);
    setPendingDelete(null);
    resetForm();
    setShowLogin(true);
    toast.error('Your session expired — please sign in again.');
  };

  const handleLogout = () => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    clearAdminSession();
    setAdminEmail(null);
    setShowForm(false);
    resetForm();
  };

  const queueImportDraft = (url: string, draft: CatalogImportDraft | null, error: string | null) => {
    setImportQueue((prev) => [
      ...prev,
      { id: crypto.randomUUID(), url, draft, error },
    ]);
  };

  const handlePreviewProductLink = () => {
    const url = pasteProductUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      toast.error('Paste a complete retailer link starting with http.');
      return;
    }
    previewImportMutation.mutate(
      { data: { url } },
      {
        onSuccess: (draft) => {
          queueImportDraft(url, draft, null);
          setPasteProductUrl('');
          toast.success('Product draft is ready to review.');
        },
        onError: (err: any) => {
          const status = err?.status ?? err?.response?.status ?? errorData(err)?.status;
          if (status === 401) handleSessionExpired();
          else if (status === 403) toast.error("This account doesn't have permission to import products.");
          else toast.error(err?.data?.error || err?.error?.error || 'Could not read that product page.');
        },
      },
    );
  };

  const handleBulkPreview = () => {
    const urls = [...new Set(
      bulkProductUrls
        .split(/\r?\n/)
        .map((url) => url.trim())
        .filter(Boolean),
    )];
    if (urls.length === 0 || urls.length > 20 || urls.some((url) => !/^https?:\/\//i.test(url))) {
      toast.error('Paste 1–20 complete product URLs, one per line.');
      return;
    }
    previewBulkImportMutation.mutate(
      { data: { urls } },
      {
        onSuccess: (results) => {
          setImportQueue((prev) => [
            ...prev,
            ...results.map((result) => ({
              id: crypto.randomUUID(),
              url: result.url,
              draft: result.draft,
              error: result.error,
            })),
          ]);
          setBulkProductUrls('');
          setShowBulkImport(false);
          toast.success(`${results.filter((result) => result.draft).length} product draft${results.filter((result) => result.draft).length === 1 ? '' : 's'} ready to review.`);
        },
        onError: (err: any) => {
          const status = err?.status ?? err?.response?.status;
          if (status === 401) handleSessionExpired();
          else if (status === 403) toast.error("This account doesn't have permission to import products.");
          else toast.error(err?.data?.error || err?.error?.error || 'Could not process those product links.');
        },
      },
    );
  };

  const reviewImportDraft = (
    queueId: string,
    draft: CatalogImportDraft,
    parsed?: ParsedProductDetails,
    replace = false,
  ) => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    resetForm();
    const choose = (existing: string, incoming: string | undefined) =>
      incoming !== undefined && (replace || !existing) ? incoming : existing;
    const baseCategory = CATEGORIES.some((option) => option.id === draft.category) ? draft.category : 'decor';
    const confirmedCategory = draft.reviewStatus === 'needs_review' && baseCategory === 'decor' ? '' : baseCategory;
    const basePrice = draft.price != null && (!draft.currency || draft.currency.toUpperCase() === 'USD') ? String(draft.price) : '';
    const baseDimensions = {
      widthIn: draft.widthIn != null ? String(draft.widthIn) : '',
      depthIn: draft.depthIn != null ? String(draft.depthIn) : '',
      heightIn: draft.heightIn != null ? String(draft.heightIn) : '',
      diameterIn: draft.diameterIn != null ? String(draft.diameterIn) : '',
    };
    const dimensionValue = (key: keyof typeof baseDimensions, incoming: string | undefined) => {
      if (parsed?.varyingDimensions?.includes(key) && (replace || !baseDimensions[key])) return '';
      return choose(baseDimensions[key], incoming);
    };
    setName(choose(draft.name, parsed?.name));
    setRetailer(choose(draft.retailer ?? '', parsed?.retailer));
    setBrand(choose(draft.brand ?? '', parsed?.brand));
    setShopUrl(choose(draft.sourceUrl, parsed?.shopUrl));
    setImportMetadata(draft.importMetadata ?? null);
    setCategory(choose(confirmedCategory, parsed?.category) || 'decor');
    setProductSubcategory(parsed?.productSubcategory ?? draft.importMetadata?.productType ?? '');
    setCategoryTouched(Boolean(parsed?.category) || Boolean(confirmedCategory));
    setRoomTypes(parsed?.roomTypes?.length ? parsed.roomTypes : []);
    setStyles(parsed?.styles?.length ? parsed.styles : []);
    setStyleTagsText(parsed?.styleTags?.join(', ') ?? '');
    if (REFERENCE_IMAGE_PREFERENCES.some((option) => option.id === parsed?.referenceImagePreference)) {
      setReferenceImagePreference(parsed!.referenceImagePreference as typeof referenceImagePreference);
    }
    setPrice(choose(basePrice, parsed?.price));
    setWidthIn(dimensionValue('widthIn', parsed?.widthIn));
    setDepthIn(dimensionValue('depthIn', parsed?.depthIn));
    setHeightIn(dimensionValue('heightIn', parsed?.heightIn));
    setDiameterIn(dimensionValue('diameterIn', parsed?.diameterIn));
    setDimensionsNote(choose(draft.dimensionsNote ?? '', parsed?.dimensionsNote));
    setAvailableVariantsText(choose(draft.availableVariants.join('\n'), parsed?.availableVariantsText));
    setNotes(choose(draft.notes ?? '', parsed?.notes));
    setImageStorageKey(null);
    const mainImage = choose(draft.imageUrls[0] ?? '', parsed?.externalImageUrl);
    setExternalImageUrl(mainImage || null);
    setExternalImageUrls(
      parsed?.externalImageUrls?.length && (replace || draft.imageUrls.length <= 1)
        ? parsed.externalImageUrls
        : draft.imageUrls.slice(1, 7),
    );
    setExtraImages([]);
    setImagePreview(mainImage || null);
    setFieldsNeedingReview(parsed?.reviewFields ?? []);
    setReviewingImport(true);
    setShowForm(true);
    setImportQueue((prev) => prev.filter((item) => item.id !== queueId));
    setQueueProductDetails((prev) => {
      const next = { ...prev };
      delete next[queueId];
      return next;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const applyParsedDetailsToForm = (replace: boolean) => {
    if (hasPendingSave()) return;
    const parsed = parseProductDetails(pastedProductDetails, CATEGORIES, ROOM_TYPE_OPTIONS, STYLE_OPTIONS);
    const fill = (current: string, incoming: string | undefined, setter: (value: string) => void) => {
      if (incoming !== undefined && (replace || !current)) setter(incoming);
    };
    fill(name, parsed.name, setName);
    fill(shopUrl, parsed.shopUrl, setShopUrl);
    fill(retailer, parsed.retailer, setRetailer);
    fill(brand, parsed.brand, setBrand);
    if (parsed.category && (replace || !categoryTouched)) {
      setCategory(parsed.category);
      setCategoryTouched(true);
    }
    if (parsed.roomTypes?.length && (replace || roomTypes.length === 0)) setRoomTypes(parsed.roomTypes);
    if (parsed.styles?.length && (replace || styles.length === 0)) setStyles(parsed.styles);
    if (parsed.styleTags?.length && (replace || !styleTagsText)) setStyleTagsText(parsed.styleTags.join(', '));
    fill(productSubcategory, parsed.productSubcategory, setProductSubcategory);
    if (
      parsed.referenceImagePreference &&
      REFERENCE_IMAGE_PREFERENCES.some((option) => option.id === parsed.referenceImagePreference) &&
      (replace || referenceImagePreference === 'auto')
    ) {
      setReferenceImagePreference(parsed.referenceImagePreference as typeof referenceImagePreference);
    }
    for (const [key, current, incoming, setter] of [
      ['widthIn', widthIn, parsed.widthIn, setWidthIn],
      ['depthIn', depthIn, parsed.depthIn, setDepthIn],
      ['heightIn', heightIn, parsed.heightIn, setHeightIn],
      ['diameterIn', diameterIn, parsed.diameterIn, setDiameterIn],
    ] as const) {
      if (parsed.varyingDimensions?.includes(key) && (replace || !current)) setter('');
      else fill(current, incoming, setter);
    }
    fill(dimensionsNote, parsed.dimensionsNote, setDimensionsNote);
    fill(price, parsed.price, setPrice);
    fill(availableVariantsText, parsed.availableVariantsText, setAvailableVariantsText);
    fill(notes, parsed.notes, setNotes);
    if (parsed.externalImageUrl && (replace || (!externalImageUrl && !imageStorageKey))) {
      setExternalImageUrl(parsed.externalImageUrl);
      setImageStorageKey(null);
      setImagePreview(parsed.externalImageUrl);
    }
    if (parsed.externalImageUrls?.length && (replace || externalImageUrls.length === 0)) {
      setExternalImageUrls(parsed.externalImageUrls);
    }
    setFieldsNeedingReview(parsed.reviewFields);
    setReviewingImport(true);
    toast.success(replace ? 'Pasted details replaced matching fields.' : 'Pasted details filled empty fields.');
  };

  const applyQueueProductDetails = (
    item: (typeof importQueue)[number],
    replace: boolean,
  ) => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    if (!item.draft) return;
    const parsed = parseProductDetails(queueProductDetails[item.id] ?? '', CATEGORIES, ROOM_TYPE_OPTIONS, STYLE_OPTIONS);
    reviewImportDraft(item.id, item.draft, parsed, replace);
  };

  const startEdit = (item: CatalogItem) => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    formSessionRef.current += 1;
    draftOwnerIdRef.current = null;
    setUploadError(null);
    setSaveImageErrors([]);
    setEditingId(item.id);
    setName(item.name);
    setRetailer(item.retailer ?? '');
    setBrand(item.brand ?? '');
    setShopUrl(item.shopUrl);
    setImportMetadata(item.importMetadata ?? null);
    setCategory(item.category);
    setCategoryTouched(true);
    setProductSubcategory(item.productSubcategory ?? '');
    setRoomTypes(item.roomTypes ?? []);
    setStyles(item.styles ?? []);
    setStyleTagsText((item.styleTags ?? []).join(', '));
    setReferenceImagePreference(item.referenceImagePreference ?? 'auto');
    setPrice(item.price != null ? String(item.price) : '');
    setWidthIn(item.widthIn != null ? String(item.widthIn) : '');
    setDepthIn(item.depthIn != null ? String(item.depthIn) : '');
    setHeightIn(item.heightIn != null ? String(item.heightIn) : '');
    setDiameterIn(item.diameterIn != null ? String(item.diameterIn) : '');
    setDimensionsNote(item.dimensionsNote ?? '');
    setAvailableVariantsText((item.availableVariants ?? []).join('\n'));
    setNotes(item.notes ?? '');
    setImageStorageKey(item.imageStorageKey ?? null);
    setExternalImageUrl(item.externalImageUrl ?? null);
    setExternalImageUrls(item.externalImageUrls ?? []);
    setExtraImages(
      (item.extraImageStorageKeys ?? []).map((key, i) => ({ key, url: item.extraImageUrls?.[i] ?? '' })),
    );
    setImagePreview(item.imageUrl ?? null);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const parseNum = (v: string): number | undefined => {
    if (!v.trim()) return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };

  const handleImageChange = async (file: File | undefined) => {
    if (!file || hasPendingSave() || uploadBusyRef.current) return;
    const session = formSessionRef.current;
    uploadBusyRef.current = true;
    setIsUploadingImage(true);
    setUploadError(null);
    setSaveImageErrors([]);
    try {
      const ownerId = editingId ?? draftOwnerIdRef.current ?? undefined;
      const result = await uploadProductImage(file, ownerId);
      if (session !== formSessionRef.current) return;
      if (!editingId) draftOwnerIdRef.current = result.productId;
      setImageStorageKey(result.storageKey);
      setExternalImageUrl(null);
      setImagePreview(result.previewUrl);
      setUploadError(null);
    } catch (error) {
      if (session !== formSessionRef.current) return;
      const message = error instanceof Error ? error.message : 'The uploaded image could not be verified.';
      setUploadError(message);
      toast.error(message);
    } finally {
      if (session === formSessionRef.current) setIsUploadingImage(false);
      uploadBusyRef.current = false;
    }
  };

  const handleExtraImagesChange = async (files: FileList | null) => {
    if (!files || files.length === 0 || hasPendingSave() || uploadBusyRef.current) return;
    const remaining = 6 - extraImages.length - externalImageUrls.length;
    const selected = Array.from(files).slice(0, remaining);
    if (selected.length === 0) return;
    const session = formSessionRef.current;
    uploadBusyRef.current = true;
    setIsUploadingExtras(true);
    setUploadError(null);
    setSaveImageErrors([]);
    try {
      for (const file of selected) {
        const ownerId = editingId ?? draftOwnerIdRef.current ?? undefined;
        const result = await uploadProductImage(file, ownerId);
        if (session !== formSessionRef.current) return;
        if (!editingId) draftOwnerIdRef.current = result.productId;
        setExtraImages((prev) => [...prev, { key: result.storageKey, url: result.previewUrl }]);
      }
      if (session === formSessionRef.current) setUploadError(null);
    } catch (error) {
      if (session !== formSessionRef.current) return;
      const message = error instanceof Error ? error.message : 'The uploaded image could not be verified.';
      setUploadError(message);
      toast.error(message);
    } finally {
      if (session === formSessionRef.current) setIsUploadingExtras(false);
      uploadBusyRef.current = false;
    }
  };

  const preferExternalImage = (index: number) => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    const selected = externalImageUrls[index];
    if (!selected) return;
    const remainingExternal = externalImageUrls.filter((_, itemIndex) => itemIndex !== index);
    if (externalImageUrl) remainingExternal.push(externalImageUrl);
    if (imageStorageKey) {
      setExtraImages((current) => [
        ...current,
        { key: imageStorageKey, url: imagePreview ?? '' },
      ]);
    }
    setImageStorageKey(null);
    setExternalImageUrl(selected);
    setExternalImageUrls(remainingExternal);
    setImagePreview(selected);
    setReferenceImagePreference('primary');
  };

  const preferUploadedImage = (index: number) => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    const selected = extraImages[index];
    if (!selected) return;
    const remainingUploads = extraImages.filter((_, itemIndex) => itemIndex !== index);
    if (imageStorageKey) {
      remainingUploads.push({ key: imageStorageKey, url: imagePreview ?? '' });
    }
    if (externalImageUrl) {
      setExternalImageUrls((current) => [...current, externalImageUrl]);
    }
    setImageStorageKey(selected.key);
    setExternalImageUrl(null);
    setExtraImages(remainingUploads);
    setImagePreview(selected.url);
    setReferenceImagePreference('primary');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasPendingSave()) return;
    if (!name.trim()) { toast.error('Please enter a product name.'); return; }
    if (!/^https?:\/\//i.test(shopUrl)) { toast.error('Please enter a valid product link (starting with http).'); return; }
    if (uploadBusyRef.current || isUploadingImage || isUploadingExtras) {
      setSaveImageErrors(['Wait for image verification to finish before saving.']);
      return;
    }
    if (uploadError) {
      setSaveImageErrors(['Resolve the failed image upload by retrying it or removing/replacing the image before saving.']);
      return;
    }
    setSaveImageErrors([]);
    const mutationSession = formSessionRef.current;
    const isUpdating = Boolean(editingId);
    pendingSaveSessionRef.current = mutationSession;
    const sharedData = {
      name: name.trim(),
      retailer: retailer.trim() || undefined,
      brand: brand.trim() || undefined,
      shopUrl,
      importMetadata,
      measurementSource: importMetadata?.dimensionSource ?? undefined,
      category,
      productSubcategory: productSubcategory.trim() || undefined,
      styleTags: styleTagsText.split(',').map((tag) => tag.trim()).filter(Boolean),
      referenceImagePreference,
      roomTypes,
      styles: styles as ('classic' | 'coastal' | 'modern' | 'transitional' | 'warm-minimal' | 'organic')[],
      imageStorageKey: imageStorageKey ?? (editingId ? null : undefined),
      externalImageUrl: externalImageUrl ?? (editingId ? null : undefined),
      externalImageUrls,
      extraImageStorageKeys: extraImages.map((i) => i.key),
      price: parseNum(price),
      widthIn: parseNum(widthIn),
      depthIn: parseNum(depthIn),
      heightIn: parseNum(heightIn),
      diameterIn: parseNum(diameterIn),
      dimensionsNote: dimensionsNote.trim() || undefined,
      availableVariants: availableVariantsText.split(/\r?\n/).map((variant) => variant.trim()).filter(Boolean),
      notes: notes.trim() || undefined,
    };
    const data = sharedData;
    const callbacks = {
      onSuccess: () => {
        if (mutationSession !== formSessionRef.current) return;
        pendingSaveSessionRef.current = null;
        toast.success(editingId ? 'Product updated' : 'Product added to catalog');
        resetForm();
        setShowForm(false);
        refetch();
      },
      onError: (err: any) => {
        if (mutationSession !== formSessionRef.current) return;
        pendingSaveSessionRef.current = null;
        const status = err?.status ?? err?.response?.status ?? errorData(err)?.status;
        if (status === 401) {
          handleSessionExpired();
          return;
        }
        else if (status === 403) toast.error("This account doesn't have permission to manage the catalog.");
        else if (isUpdating && status === 409) {
          setSaveImageErrors([
            'The product image references changed on the server while you were editing. Reload the product, then reselect or replace its images before saving again.',
          ]);
        }
        else if (status === 422 || errorData(err)?.imageErrors) {
          setSaveImageErrors(imageErrorsFrom(err));
        } else {
          setSaveImageErrors([]);
          toast.error(imageErrorsFrom(err)[0] || 'Could not save the product.');
        }
      },
    };
    if (editingId) {
      updateMutation.mutate({ id: editingId, data }, callbacks);
    } else {
      createMutation.mutate({ data }, callbacks);
    }
  };

  const handleDelete = (item: CatalogItem) => {
    if (hasPendingSave() || uploadBusyRef.current) return;
    setPendingDelete(item);
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const item = pendingDelete;
    deleteMutation.mutate(
      { id: item.id },
      {
        onSuccess: () => {
          setPendingDelete(null);
          toast.success(`Removed "${item.name}"`);
          refetch();
        },
        onError: (err: any) => {
          const status = err?.status ?? err?.response?.status;
          if (status === 401) handleSessionExpired();
          else if (status === 403) toast.error("This account doesn't have permission to manage the catalog.");
          else toast.error('Could not delete the item.');
        },
      },
    );
  };

  // Filter state — null means "show all rooms"
  const [filterRoomType, setFilterRoomType] = useState<string | null>(null);

  const inputCls =
    'w-full bg-background border border-border rounded-md px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary';
  const labelCls = 'block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5';

  return (
    <div className="min-h-[100dvh] w-full bg-background text-foreground font-sans">
      <div className="max-w-5xl mx-auto px-6 py-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => { if (!hasPendingSave()) onBack(); }}
            disabled={isSaving}
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Studio
          </button>
          <div className="flex items-center gap-2">
            {adminEmail ? (
              <>
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground hidden sm:inline">{adminEmail}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="uppercase tracking-widest text-[10px] font-bold"
                  onClick={handleLogout}
                  disabled={editorLocked}
                >
                  <LogOut className="w-3.5 h-3.5 mr-1.5" /> Sign Out
                </Button>
                <Button size="sm" disabled={editorLocked} className="uppercase tracking-widest text-[10px] font-bold" onClick={() => {
                  if (hasPendingSave() || uploadBusyRef.current) return;
                  if (showForm) resetForm();
                  setShowForm((v) => !v);
                }}>
                  {showForm ? <X className="w-3.5 h-3.5 mr-1.5" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}
                  {showForm ? 'Close' : 'Add Product'}
                </Button>
              </>
            ) : (
              <Button size="sm" className="uppercase tracking-widest text-[10px] font-bold" onClick={() => setShowLogin((v) => !v)}>
                <LogIn className="w-3.5 h-3.5 mr-1.5" /> {showLogin ? 'Close' : 'Admin Sign In'}
              </Button>
            )}
          </div>
        </div>
        <h1 className="font-serif text-3xl lg:text-4xl tracking-tight">Product Catalog</h1>
        <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
          Real, purchasable furniture and decor. Products with compatible room roles, dimensions, and reference
          photography can be selected for redesigns and rendered at true scale.
        </p>

        {/* Admin sign-in */}
        {!adminEmail && showLogin && (
          <form onSubmit={handleLogin} className="mt-8 border border-border rounded-lg bg-card p-6 max-w-md space-y-4">
            <p className="text-xs text-muted-foreground">
              Catalog changes are limited to North + Neighbor team accounts.
            </p>
            <div>
              <label className={labelCls}>Email</label>
              <input
                className={inputCls}
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="you@northandneighbor.com"
                autoComplete="email"
              />
            </div>
            <div>
              <label className={labelCls}>Password</label>
              <input
                className={inputCls}
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={loginMutation.isPending} className="uppercase tracking-widest text-[10px] font-bold">
                {loginMutation.isPending && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                Sign In
              </Button>
            </div>
          </form>
        )}

        {/* Imported products wait here until an admin explicitly reviews each one. */}
        {adminEmail && importQueue.length > 0 && (
          <section className="mt-8 border border-primary/30 rounded-lg bg-primary/5 p-5 space-y-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-primary">Import review queue</p>
              <h2 className="font-serif text-2xl mt-1">Review before saving</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Nothing below has been added to the catalog. Open each draft, correct it in the form, then save it yourself.
              </p>
            </div>
            <div className="space-y-3">
              {importQueue.map((item, index) => (
                <article key={item.id} className="border border-border rounded-md bg-card p-4 flex flex-col sm:flex-row gap-4">
                  {item.draft?.imageUrls[0] ? (
                    <img src={item.draft.imageUrls[0]} alt="" className="w-full sm:w-24 h-24 rounded-md object-cover bg-muted" />
                  ) : (
                    <div className="w-full sm:w-24 h-20 rounded-md bg-muted flex items-center justify-center text-[10px] uppercase tracking-widest text-muted-foreground">
                      No image
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Draft {index + 1}</p>
                      {item.draft?.reviewStatus === 'needs_review' && (
                        <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-800">
                          Needs Review
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold mt-1">{item.draft?.name || 'Product details needed'}</h3>
                    <p className="text-xs text-muted-foreground mt-1 truncate">{item.url}</p>
                    {item.error ? (
                      <p className="text-xs text-destructive mt-2">{item.error}</p>
                    ) : (
                      <>
                        {item.draft?.reviewMessage && (
                          <p className="text-xs text-amber-800 mt-2">{item.draft.reviewMessage}</p>
                        )}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-muted-foreground">
                          {item.draft?.brand && <span>Brand: {item.draft.brand}</span>}
                          {item.draft?.importMetadata?.size && <span>Size: {item.draft.importMetadata.size}</span>}
                          {item.draft?.importMetadata?.configurationVariant && <span>Cover: {item.draft.importMetadata.configurationVariant}</span>}
                          {item.draft?.importMetadata?.material && <span>Material: {item.draft.importMetadata.material}</span>}
                          {item.draft?.importMetadata?.color && <span>Color: {item.draft.importMetadata.color}</span>}
                          {item.draft?.importMetadata?.availability && <span>Availability: {item.draft.importMetadata.availability}</span>}
                          {item.draft?.retailer && <span>Retailer: {item.draft.retailer}</span>}
                          {item.draft?.price != null && (
                            <span>{item.draft.currency ?? 'USD'} {item.draft.price}</span>
                          )}
                          {item.draft?.dimensionsNote && <span>Dimensions: {item.draft.dimensionsNote}</span>}
                          {item.draft && item.draft.imageUrls.length > 1 && (
                            <span>{item.draft.imageUrls.length} images found</span>
                          )}
                        </div>
                      </>
                    )}
                    {item.draft && (
                      <div className="mt-4 border-t border-border pt-3 space-y-2">
                        <label className={labelCls}>Paste Product Details</label>
                        <textarea
                          className={`${inputCls} min-h-28 resize-y`}
                          value={queueProductDetails[item.id] ?? ''}
                          disabled={editorLocked}
                          onChange={(event) => setQueueProductDetails((prev) => ({
                            ...prev,
                            [item.id]: event.target.value,
                          }))}
                          placeholder="Product Name:&#10;Product Link:&#10;Retailer:&#10;Brand / Manufacturer:&#10;..."
                        />
                        <div className="flex flex-col sm:flex-row gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isSaving || uploadBusyRef.current || !(queueProductDetails[item.id] ?? '').trim()}
                            onClick={() => applyQueueProductDetails(item, false)}
                            className="uppercase tracking-widest text-[10px] font-bold"
                          >
                            Fill Empty Fields
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isSaving || uploadBusyRef.current || !(queueProductDetails[item.id] ?? '').trim()}
                            onClick={() => applyQueueProductDetails(item, true)}
                            className="uppercase tracking-widest text-[10px] font-bold"
                          >
                            Replace Existing Values
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex sm:flex-col gap-2 sm:items-stretch">
                    {item.draft && (
                      <Button
                        type="button"
                        size="sm"
                        className="uppercase tracking-widest text-[10px] font-bold"
                        onClick={() => reviewImportDraft(item.id, item.draft!)}
                        disabled={editorLocked}
                      >
                        Review & Edit
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="uppercase tracking-widest text-[10px] font-bold"
                      onClick={() => {
                        if (!hasPendingSave() && !uploadBusyRef.current) {
                          setImportQueue((prev) => prev.filter((queued) => queued.id !== item.id));
                        }
                      }}
                      disabled={editorLocked}
                    >
                      Discard
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Add / edit form */}
        {adminEmail && showForm && (
          <form onSubmit={handleSubmit} className="mt-8 border border-border rounded-lg bg-card p-6 space-y-5">
            {!editingId && (
              <section className="rounded-lg border border-border bg-background/60 p-5 space-y-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-primary">
                    {reviewingImport ? 'Review imported product' : 'Paste Product Link'}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Pull available retailer details into a review draft. Products are never saved automatically.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Link2 className="absolute left-3 top-2.5 w-4 h-4 text-muted-foreground" />
                    <input
                      className={`${inputCls} pl-9`}
                      value={pasteProductUrl}
                      onChange={(event) => setPasteProductUrl(event.target.value)}
                      placeholder="https://retailer.com/product/..."
                      inputMode="url"
                    />
                  </div>
                  <Button
                    type="button"
                    onClick={handlePreviewProductLink}
                    disabled={isSaving || previewImportMutation.isPending}
                    className="uppercase tracking-widest text-[10px] font-bold"
                  >
                    {previewImportMutation.isPending && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                    Preview Product
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowBulkImport((value) => !value)}
                    className="uppercase tracking-widest text-[10px] font-bold"
                  >
                    <ListPlus className="w-3.5 h-3.5 mr-1.5" />
                    Bulk Import
                  </Button>
                </div>
                {showBulkImport && (
                  <div className="space-y-2">
                    <label className={labelCls}>Product URLs — one per line, up to 20</label>
                    <textarea
                      className={`${inputCls} min-h-32 resize-y`}
                      value={bulkProductUrls}
                      onChange={(event) => setBulkProductUrls(event.target.value)}
                      placeholder={'https://retailer.com/product-one\nhttps://retailer.com/product-two'}
                    />
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        onClick={handleBulkPreview}
                    disabled={isSaving || previewBulkImportMutation.isPending}
                        className="uppercase tracking-widest text-[10px] font-bold"
                      >
                        {previewBulkImportMutation.isPending && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                        Queue for Review
                      </Button>
                    </div>
                  </div>
                )}
                <div className="border-t border-border pt-4 space-y-2">
                  <label className={labelCls}>Paste Product Details</label>
                  <textarea
                    className={`${inputCls} min-h-52 resize-y`}
                    value={pastedProductDetails}
                    disabled={isSaving}
                    onChange={(event) => setPastedProductDetails(event.target.value)}
                    placeholder="Product Name:&#10;Product Link:&#10;Retailer:&#10;Brand / Manufacturer:&#10;Category:&#10;Rooms: Living Room, Bedroom&#10;Width: 84&quot;&#10;Depth: 36&#10;Height: 32 in&#10;Diameter:&#10;Price: $1,299&#10;Available Sizes / Variants:&#10;Product Image URL:&#10;Additional Image URLs:&#10;Notes:"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Paste the labeled block, then choose whether to fill blanks only or replace matching values. Unknown labels are ignored.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSaving || !pastedProductDetails.trim()}
                      onClick={() => applyParsedDetailsToForm(false)}
                      className="uppercase tracking-widest text-[10px] font-bold"
                    >
                      Fill Empty Fields
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSaving || !pastedProductDetails.trim()}
                      onClick={() => applyParsedDetailsToForm(true)}
                      className="uppercase tracking-widest text-[10px] font-bold"
                    >
                      Replace Existing Values
                    </Button>
                  </div>
                </div>
              </section>
            )}

            {fieldsNeedingReview.length > 0 && (
              <div role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900">
                <strong>Check these fields:</strong> {fieldsNeedingReview.join(', ')}. The pasted value was uncertain, so it was not guessed.
              </div>
            )}

            {(uploadError || saveImageErrors.length > 0) && (
              <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
                <strong>Image verification needs attention.</strong>
                {uploadError && <p className="mt-1">{uploadError}</p>}
                {saveImageErrors.length > 0 && (
                  <ul className="mt-1 list-disc pl-4">
                    {saveImageErrors.map((error, index) => <li key={`${error}-${index}`}>{error}</li>)}
                  </ul>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className={labelCls}>Product Name *</label>
                <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Boucle Accent Sofa" />
              </div>
              <div>
                <label className={labelCls}>Product Link *</label>
                <input className={inputCls} value={shopUrl} onChange={(e) => setShopUrl(e.target.value)} placeholder="https://..." />
              </div>
              {importMetadata && (
                <div className="md:col-span-2">
                  <CatalogImportDetails metadata={importMetadata} onChange={setImportMetadata} />
                </div>
              )}
              <div>
                <label className={labelCls}>Retailer</label>
                <input className={inputCls} value={retailer} onChange={(e) => setRetailer(e.target.value)} placeholder="Retailer name" />
              </div>
              <div>
                <label className={labelCls}>Brand / Manufacturer</label>
                <input className={inputCls} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Brand name" />
              </div>
              <div>
                <label className={labelCls}>Category *</label>
                <select aria-label="Category" className={inputCls} value={category} onChange={(e) => { setCategory(e.target.value); setCategoryTouched(true); }}>
                  {CATEGORIES.map((categoryOption) => (
                    <option key={categoryOption.id} value={categoryOption.id}>{categoryOption.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Product Subcategory</label>
                <input
                  className={inputCls}
                  value={productSubcategory}
                  onChange={(event) => setProductSubcategory(event.target.value)}
                  placeholder="swivel-accent-chair"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Use a precise product type so the room planner can match the right furnishing role.
                </p>
              </div>
            </div>

            <div>
              <label className={labelCls}>Supported Styles (leave empty when not restricted to a historical style label)</label>
              <div className="flex flex-wrap gap-2">
                {STYLE_OPTIONS.map((styleOption) => {
                  const active = styles.includes(styleOption.id);
                  return (
                    <button
                      key={styleOption.id}
                      type="button"
                      onClick={() => setStyles((prev) => (
                        active ? prev.filter((id) => id !== styleOption.id) : [...prev, styleOption.id]
                      ))}
                      className={cn(
                        'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                        active ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:border-foreground/30',
                      )}
                    >
                      {styleOption.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className={labelCls}>Composition Tags</label>
                <input
                  className={inputCls}
                  value={styleTagsText}
                  onChange={(event) => setStyleTagsText(event.target.value)}
                  placeholder="low-profile, tailored, organic-form"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Add concrete visual traits, separated by commas—not broad design directions.
                </p>
              </div>
              <div>
                <label className={labelCls}>AI Reference Preference</label>
                <select
                  aria-label="AI Reference Preference"
                  className={inputCls}
                  value={referenceImagePreference}
                  onChange={(event) => setReferenceImagePreference(event.target.value as typeof referenceImagePreference)}
                >
                  {REFERENCE_IMAGE_PREFERENCES.map((option) => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className={labelCls}>Rooms (leave empty for any room)</label>
              <div className="flex flex-wrap gap-2">
                {ROOM_TYPE_OPTIONS.map((r) => {
                  const active = roomTypes.includes(r.id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRoomTypes((prev) => (active ? prev.filter((x) => x !== r.id) : [...prev, r.id]))}
                      className={cn(
                        'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                        active ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:border-foreground/30',
                      )}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <div>
                <label className={labelCls}>Width (in)</label>
                <input className={inputCls} type="number" min="0" step="any" value={widthIn} onChange={(e) => { setWidthIn(e.target.value); setImportMetadata(m => m ? { ...m, dimensionSource: 'admin-entered' } : null); }} placeholder="84" />
              </div>
              <div>
                <label className={labelCls}>Depth (in)</label>
                <input className={inputCls} type="number" min="0" step="any" value={depthIn} onChange={(e) => { setDepthIn(e.target.value); setImportMetadata(m => m ? { ...m, dimensionSource: 'admin-entered' } : null); }} placeholder="36" />
              </div>
              <div>
                <label className={labelCls}>Height (in)</label>
                <input className={inputCls} type="number" min="0" step="any" value={heightIn} onChange={(e) => { setHeightIn(e.target.value); setImportMetadata(m => m ? { ...m, dimensionSource: 'admin-entered' } : null); }} placeholder="32" />
              </div>
              <div>
                <label className={labelCls}>Diameter (in)</label>
                <input className={inputCls} type="number" min="0" step="any" value={diameterIn} onChange={(e) => { setDiameterIn(e.target.value); setImportMetadata(m => m ? { ...m, dimensionSource: 'admin-entered' } : null); }} placeholder="48" />
              </div>
              <div>
                <label className={labelCls}>Price (USD)</label>
                <input className={inputCls} type="number" min="0" step="1" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="1299" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className={labelCls}>Dimension Notes</label>
                <input
                  className={inputCls}
                  value={dimensionsNote}
                  onChange={(e) => setDimensionsNote(e.target.value)}
                  placeholder="varies by size/configuration"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  When sizes differ, keep measurements blank and preserve this note plus the variants.
                </p>
              </div>
              <div>
                <label className={labelCls}>Available Sizes / Variants (one per line)</label>
                <textarea
                  className={`${inputCls} min-h-24 resize-y`}
                  value={availableVariantsText}
                  onChange={(e) => setAvailableVariantsText(e.target.value)}
                  placeholder={'Small — 36 in\nLarge — 48 in'}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className={labelCls}>Primary Product Photo</label>
                <label
                  className={cn(
                    'flex items-center gap-3 border border-dashed border-border rounded-md px-4 py-3 cursor-pointer hover:border-foreground/40 transition-colors',
                    (editorLocked || isUploadingImage || isUploadingExtras) && 'opacity-60 pointer-events-none',
                  )}
                >
                  {imagePreview ? (
                    <img src={imagePreview} alt="" className="w-10 h-10 rounded object-cover" />
                  ) : isUploadingImage ? (
                    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                  ) : (
                    <Upload className="w-5 h-5 text-muted-foreground" />
                  )}
                  <span className="text-xs text-muted-foreground">
                    {imagePreview ? (externalImageUrl ? 'Imported photo — upload to replace' : 'Replace photo') : isUploadingImage ? 'Uploading…' : 'Upload a product photo'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={editorLocked || isUploadingImage || isUploadingExtras}
                    onChange={(e) => handleImageChange(e.target.files?.[0])}
                  />
                </label>
                {imagePreview && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                    <Star className="h-3 w-3 fill-current" />
                    Preferred AI reference
                  </div>
                )}
              </div>
              <div className="mt-3">
                <label className={labelCls}>Product Image URL</label>
                <input
                  className={inputCls}
                  value={externalImageUrl ?? ''}
                  disabled={editorLocked}
                  onChange={(event) => {
                    const value = event.target.value;
                    setExternalImageUrl(value || null);
                    setImageStorageKey(null);
                    setImagePreview(value || null);
                    setUploadError(null);
                    setSaveImageErrors([]);
                  }}
                  placeholder="https://retailer.com/images/product.jpg"
                  inputMode="url"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Paste a public image URL, or upload a product photo above.
                </p>
              </div>
              <div>
                <label className={labelCls}>Additional Photos (other angles / details for the AI, up to 6)</label>
                <div className="flex flex-wrap items-center gap-2">
                  {externalImageUrls.map((url, idx) => (
                    <div key={url + idx} className="relative group/reference">
                      <img src={url} alt="" className="w-12 h-12 rounded object-cover border border-border" />
                      <button
                        type="button"
                        onClick={() => preferExternalImage(idx)}
                        disabled={editorLocked}
                        className="absolute inset-x-0 bottom-0 rounded-b bg-black/75 px-1 py-0.5 text-[8px] font-bold text-white opacity-0 transition-opacity group-hover/reference:opacity-100 group-focus-within/reference:opacity-100"
                        title="Make this the preferred AI reference"
                      >
                        Prefer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!hasPendingSave() && !uploadBusyRef.current) {
                            setExternalImageUrls((prev) => prev.filter((_, i) => i !== idx));
                          }
                        }}
                        disabled={editorLocked}
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-foreground text-background text-[10px] leading-none flex items-center justify-center"
                        title="Remove"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {extraImages.map((img, idx) => (
                    <div key={img.key + idx} className="relative group/reference">
                      {img.url ? (
                        <img src={img.url} alt="" className="w-12 h-12 rounded object-cover border border-border" />
                      ) : (
                        <div aria-label="Image preview unavailable" className="w-12 h-12 rounded border border-border bg-muted flex items-center justify-center text-[8px] text-muted-foreground">No preview</div>
                      )}
                      <button
                        type="button"
                        onClick={() => preferUploadedImage(idx)}
                        disabled={editorLocked}
                        className="absolute inset-x-0 bottom-0 rounded-b bg-black/75 px-1 py-0.5 text-[8px] font-bold text-white opacity-0 transition-opacity group-hover/reference:opacity-100 group-focus-within/reference:opacity-100"
                        title="Make this the preferred AI reference"
                      >
                        Prefer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!hasPendingSave() && !uploadBusyRef.current) {
                            setExtraImages((prev) => prev.filter((_, i) => i !== idx));
                          }
                        }}
                        disabled={editorLocked}
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-foreground text-background text-[10px] leading-none flex items-center justify-center"
                        title="Remove"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {extraImages.length + externalImageUrls.length < 6 && (
                    <label
                      className={cn(
                        'w-12 h-12 border border-dashed border-border rounded flex items-center justify-center cursor-pointer hover:border-foreground/40 transition-colors',
                        (editorLocked || isUploadingImage || isUploadingExtras) && 'opacity-60 pointer-events-none',
                      )}
                    >
                      {isUploadingExtras ? (
                        <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
                      ) : (
                        <Upload className="w-4 h-4 text-muted-foreground" />
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        disabled={editorLocked || isUploadingImage || isUploadingExtras}
                        onChange={(e) => handleExtraImagesChange(e.target.files)}
                      />
                    </label>
                  )}
                </div>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Product Description / Material / Style Notes</label>
                <textarea
                  className={`${inputCls} min-h-28 resize-y`}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="cream boucle fabric, low profile, rounded arms"
                />
              </div>
            </div>

            <div className="flex justify-end items-center gap-3">
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    if (hasPendingSave() || uploadBusyRef.current) return;
                    resetForm();
                    setShowForm(false);
                  }}
                  disabled={editorLocked}
                  className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              )}
              <Button type="submit" disabled={isSaving || isUploadingImage || isUploadingExtras || Boolean(uploadError)} className="uppercase tracking-widest text-[10px] font-bold">
                {(createMutation.isPending || updateMutation.isPending) && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                {editingId ? 'Save Changes' : 'Save Product'}
              </Button>
            </div>
          </form>
        )}

        {/* Room filter bar */}
        {!isLoading && items && items.length > 0 && (
          <div className="mt-8 flex flex-wrap gap-2">
            <button
              onClick={() => setFilterRoomType(null)}
              className={cn(
                'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                filterRoomType === null
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border text-muted-foreground hover:border-foreground/30',
              )}
            >
              All Rooms
            </button>
            {ROOM_TYPE_OPTIONS.map((room) => (
              <button
                key={room.id}
                onClick={() => setFilterRoomType((prev) => (prev === room.id ? null : room.id))}
                className={cn(
                  'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                  filterRoomType === room.id
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border text-muted-foreground hover:border-foreground/30',
                )}
              >
                {room.label}
              </button>
            ))}
          </div>
        )}

        {/* List */}
        <div className="mt-4">
          {isLoading ? (
            <div className="flex items-center justify-center py-20 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : !items || items.length === 0 ? (
            <div className="text-center py-20 text-muted-foreground text-sm">
              No products yet. Add your first item to start furnishing redesigns with real products.
            </div>
          ) : (() => {
            const filtered = items.filter((item) => matchesRoomFilter(item.roomTypes, filterRoomType));
            return filtered.length === 0 ? (
              <div className="text-center py-20 text-muted-foreground text-sm">
                No products tagged for this room yet.
              </div>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((item) => (
                <div key={item.id} className="border border-border rounded-lg bg-card overflow-hidden group">
                  <div className="aspect-[4/3] bg-secondary/50 relative">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs">No photo</div>
                    )}
                    {adminEmail && (
                      <div className="absolute top-2 right-2 flex gap-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          disabled={editorLocked}
                          className="p-1.5 rounded-md bg-background/80 backdrop-blur text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          aria-label={`Edit ${item.name}`}
                          title="Edit"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          disabled={editorLocked}
                          className="p-1.5 rounded-md bg-background/80 backdrop-blur text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          aria-label={`Delete ${item.name}`}
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-serif text-base leading-tight">{item.name}</h3>
                      {item.price != null && <span className="text-sm text-muted-foreground shrink-0">${item.price.toLocaleString()}</span>}
                    </div>
                    <div className="text-[10px] uppercase tracking-widest font-bold text-muted-foreground">
                      {item.productSubcategory || item.category}
                    </div>
                    {formatDims(item) && <div className="text-xs text-muted-foreground">{formatDims(item)}</div>}
                    {item.roomTypes && item.roomTypes.length > 0 && (
                      <div className="text-xs text-muted-foreground">
                        {item.roomTypes.map((r) => ROOM_TYPE_OPTIONS.find((o) => o.id === r)?.label ?? r).join(', ')}
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {item.styles && item.styles.length > 0
                        ? item.styles.map((s) => STYLE_OPTIONS.find((o) => o.id === s)?.label ?? s).join(', ')
                        : 'Any style'}
                    </div>
                    {item.styleTags && item.styleTags.length > 0 && (
                      <div className="text-xs text-muted-foreground">
                        {item.styleTags.join(' · ')}
                      </div>
                    )}
                    {(() => {
                      const verification = item.imageVerification;
                      const status = verification?.status ?? 'missing';
                      const eligible = verification?.eligibleForRedesign ?? false;
                      return (
                        <div className={cn(
                          'rounded-md border px-2.5 py-2 text-[11px]',
                          eligible ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-800' : 'border-amber-500/40 bg-amber-500/10 text-amber-900',
                        )}>
                          <p className="font-semibold">
                            Image verification: {status === 'verified' ? 'Verified' : status === 'failed' ? 'Failed' : 'Missing'} · {eligible ? 'Eligible for redesign' : 'Not eligible for redesign'}
                          </p>
                          {verification?.errors?.length ? (
                            <ul className="mt-1 list-disc pl-4">
                              {verification.errors.map((error, index) => <li key={`${error}-${index}`}>{error}</li>)}
                            </ul>
                          ) : null}
                        </div>
                      );
                    })()}
                    <a
                      href={item.shopUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline pt-1"
                    >
                      View product <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
            );
          })()}
        </div>
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null);
        }}
      >
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete product?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete{' '}
              <strong className="text-foreground">{pendingDelete?.name}</strong>? This product will be removed
              from future redesigns.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                confirmDelete();
              }}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Delete product
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
