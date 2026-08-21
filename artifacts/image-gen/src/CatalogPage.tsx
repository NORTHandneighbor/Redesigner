import React, { useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, ExternalLink, Loader2, LogIn, LogOut, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  useListCatalogItems,
  useCreateCatalogItem,
  useUpdateCatalogItem,
  useDeleteCatalogItem,
  useLogIn,
  type CatalogItem,
} from '@workspace/api-client-react';
import { cn, Button } from './components/ui';
import { getAdminEmail, setAdminSession, clearAdminSession } from './adminAuth';

const DIRECTIONS = [
  { id: 'light-timeless', label: 'Light + Timeless', swatch: 'bg-[#EDE7DC]' },
  { id: 'warm-collected', label: 'Warm + Collected', swatch: 'bg-[#B98E63]' },
  { id: 'moody-cozy', label: 'Moody + Cozy', swatch: 'bg-[#3E4A3D]' },
] as const;

const CATEGORIES = ['sofa', 'chair', 'table', 'rug', 'lamp', 'art', 'plant', 'decor', 'storage', 'bed'] as const;

/** UI-side copy of the catalog admin allowlist (server enforces the real one). */
const ADMIN_EMAILS = ['jaioee11@gmail.com', 'snludwig@gmail.com', 'northandneighbor@gmail.com'];

/** App styles homeowners pick when uploading a room, grouped by the design direction they belong to (mirrors the server's STYLE_DESIGN_DIRECTIONS). */
const STYLE_OPTIONS = [
  { id: 'classic', label: 'Classic Traditional', direction: 'moody-cozy' },
  { id: 'coastal', label: 'Coastal Beach House', direction: 'light-timeless' },
  { id: 'modern', label: 'Contemporary Modern', direction: 'light-timeless' },
  { id: 'transitional', label: 'Transitional', direction: 'warm-collected' },
  { id: 'warm-minimal', label: 'Warm Minimalist Japandi', direction: 'warm-collected' },
  { id: 'organic', label: 'Organic Natural', direction: 'warm-collected' },
] as const;

const ROOM_TYPE_OPTIONS = [
  { id: 'living-room', label: 'Living Room' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'dining-room', label: 'Dining Room' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'bathroom', label: 'Bathroom' },
  { id: 'play-room', label: 'Play Room' },
  { id: 'home-office', label: 'Home Office' },
] as const;

function directionLabel(id: string | undefined): string {
  return DIRECTIONS.find((d) => d.id === id)?.label ?? id ?? '';
}

function formatDims(item: CatalogItem): string {
  const parts: string[] = [];
  if (item.widthIn) parts.push(`${item.widthIn}"W`);
  if (item.depthIn) parts.push(`${item.depthIn}"D`);
  if (item.heightIn) parts.push(`${item.heightIn}"H`);
  return parts.join(' × ');
}

async function uploadProductImage(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/image-gen/upload', { method: 'POST', body: form });
  if (!res.ok) throw new Error('Upload failed');
  const data = (await res.json()) as { storageKey: string; previewUrl: string };
  return data.storageKey;
}

export function CatalogPage({ onBack }: { onBack: () => void }) {
  const { data: items, isLoading, refetch } = useListCatalogItems();
  const createMutation = useCreateCatalogItem();
  const updateMutation = useUpdateCatalogItem();
  const deleteMutation = useDeleteCatalogItem();
  const loginMutation = useLogIn();

  // Admin session — catalog changes require an allowlisted account.
  const [adminEmail, setAdminEmail] = useState<string | null>(() => getAdminEmail());
  const [showLogin, setShowLogin] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [shopUrl, setShopUrl] = useState('');
  const [category, setCategory] = useState<string>('sofa');
  const [directions, setDirections] = useState<string[]>([]);
  const [roomTypes, setRoomTypes] = useState<string[]>([]);
  const [styles, setStyles] = useState<string[]>([]);
  const [price, setPrice] = useState('');
  const [widthIn, setWidthIn] = useState('');
  const [depthIn, setDepthIn] = useState('');
  const [heightIn, setHeightIn] = useState('');
  const [notes, setNotes] = useState('');
  const [imageStorageKey, setImageStorageKey] = useState<string | null>(null);
  const [extraImages, setExtraImages] = useState<{ key: string; url: string }[]>([]);
  const [isUploadingExtras, setIsUploadingExtras] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  const resetForm = () => {
    setName(''); setShopUrl(''); setCategory('sofa'); setDirections([]);
    setRoomTypes([]); setStyles([]); setPrice(''); setWidthIn(''); setDepthIn(''); setHeightIn('');
    setNotes(''); setImageStorageKey(null); setImagePreview(null); setEditingId(null);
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
    resetForm();
    setShowLogin(true);
    toast.error('Your session expired — please sign in again.');
  };

  const handleLogout = () => {
    clearAdminSession();
    setAdminEmail(null);
    setShowForm(false);
    resetForm();
  };

  const startEdit = (item: CatalogItem) => {
    setEditingId(item.id);
    setName(item.name);
    setShopUrl(item.shopUrl);
    setCategory(item.category);
    setDirections(item.designDirections ?? []);
    setRoomTypes(item.roomTypes ?? []);
    setStyles(item.styles ?? []);
    setPrice(item.price != null ? String(item.price) : '');
    setWidthIn(item.widthIn != null ? String(item.widthIn) : '');
    setDepthIn(item.depthIn != null ? String(item.depthIn) : '');
    setHeightIn(item.heightIn != null ? String(item.heightIn) : '');
    setNotes(item.notes ?? '');
    setImageStorageKey(item.imageStorageKey ?? null);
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
    if (!file) return;
    setIsUploadingImage(true);
    try {
      const key = await uploadProductImage(file);
      setImageStorageKey(key);
      setImagePreview(URL.createObjectURL(file));
    } catch {
      toast.error('Image upload failed. Please try again.');
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleExtraImagesChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = 6 - extraImages.length;
    const selected = Array.from(files).slice(0, remaining);
    if (selected.length === 0) return;
    setIsUploadingExtras(true);
    try {
      for (const file of selected) {
        const key = await uploadProductImage(file);
        setExtraImages((prev) => [...prev, { key, url: URL.createObjectURL(file) }]);
      }
    } catch {
      toast.error('Image upload failed. Please try again.');
    } finally {
      setIsUploadingExtras(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { toast.error('Please enter a product name.'); return; }
    if (!/^https?:\/\//i.test(shopUrl)) { toast.error('Please enter a valid product link (starting with http).'); return; }
    const sharedData = {
      name: name.trim(),
      shopUrl,
      category,
      roomTypes,
      imageStorageKey: imageStorageKey ?? undefined,
      extraImageStorageKeys: extraImages.map((i) => i.key),
      price: parseNum(price),
      widthIn: parseNum(widthIn),
      depthIn: parseNum(depthIn),
      heightIn: parseNum(heightIn),
      notes: notes.trim() || undefined,
    };
    const data = editingId
      ? {
          ...sharedData,
          designDirections: directions as ('light-timeless' | 'warm-collected' | 'moody-cozy')[],
          styles: styles as ('classic' | 'coastal' | 'modern' | 'transitional' | 'warm-minimal' | 'organic')[],
        }
      : sharedData;
    const callbacks = {
      onSuccess: () => {
        toast.success(editingId ? 'Product updated' : 'Product added to catalog');
        resetForm();
        setShowForm(false);
        refetch();
      },
      onError: (err: any) => {
        const status = err?.status ?? err?.response?.status;
        if (status === 401) handleSessionExpired();
        else if (status === 403) toast.error("This account doesn't have permission to manage the catalog.");
        else toast.error(err?.error?.error || 'Could not save the product.');
      },
    };
    if (editingId) {
      updateMutation.mutate({ id: editingId, data }, callbacks);
    } else {
      createMutation.mutate({ data }, callbacks);
    }
  };

  const handleDelete = (item: CatalogItem) => {
    deleteMutation.mutate(
      { id: item.id },
      {
        onSuccess: () => { toast.success(`Removed "${item.name}"`); refetch(); },
        onError: (err: any) => {
          const status = err?.status ?? err?.response?.status;
          if (status === 401) handleSessionExpired();
          else if (status === 403) toast.error("This account doesn't have permission to manage the catalog.");
          else toast.error('Could not delete the item.');
        },
      },
    );
  };

  // Filter state — null means "show all"
  const [filterStyle, setFilterStyle] = useState<string | null>(null);

  const inputCls =
    'w-full bg-background border border-border rounded-md px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary';
  const labelCls = 'block text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5';

  return (
    <div className="min-h-[100dvh] w-full bg-background text-foreground font-sans">
      <div className="max-w-5xl mx-auto px-6 py-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={onBack}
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
                >
                  <LogOut className="w-3.5 h-3.5 mr-1.5" /> Sign Out
                </Button>
                <Button size="sm" className="uppercase tracking-widest text-[10px] font-bold" onClick={() => { if (showForm) { resetForm(); } setShowForm((v) => !v); }}>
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
          Real, purchasable furniture and decor. When you redesign a room, products matching the room type and design
          direction are automatically rendered into the result at their true dimensions.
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

        {/* Add / edit form */}
        {adminEmail && showForm && (
          <form onSubmit={handleSubmit} className="mt-8 border border-border rounded-lg bg-card p-6 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className={labelCls}>Product Name *</label>
                <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Boucle Accent Sofa" />
              </div>
              <div>
                <label className={labelCls}>Product Link *</label>
                <input className={inputCls} value={shopUrl} onChange={(e) => setShopUrl(e.target.value)} placeholder="https://..." />
              </div>
              <div>
                <label className={labelCls}>Category *</label>
                <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                  ))}
                </select>
              </div>
              {editingId && (
                <div>
                  <label className={labelCls}>Design Direction *</label>
                  <div className="flex gap-2">
                    {DIRECTIONS.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          const active = directions.includes(d.id);
                          // Keep at least one direction selected.
                          const next = active ? directions.filter((x) => x !== d.id) : [...directions, d.id];
                          if (next.length === 0) return;
                          setDirections(next);
                          // Styles belong to a direction — drop any that no longer align.
                          setStyles((prev) => prev.filter((s) => {
                            const dir = STYLE_OPTIONS.find((o) => o.id === s)?.direction;
                            return dir !== undefined && next.includes(dir);
                          }));
                        }}
                        className={cn(
                          'flex-1 border rounded-md px-2 py-2 text-[11px] font-semibold transition-all',
                          directions.includes(d.id) ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-foreground/30',
                        )}
                      >
                        <span className={cn('inline-block w-2.5 h-2.5 rounded-full mr-1.5 align-middle', d.swatch)} />
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {editingId && (
              <div>
                <label className={labelCls}>Styles (leave empty for any style in the selected directions)</label>
                <div className="flex flex-wrap gap-2">
                  {STYLE_OPTIONS.filter((s) => directions.includes(s.direction)).map((s) => {
                    const active = styles.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setStyles((prev) => (active ? prev.filter((x) => x !== s.id) : [...prev, s.id]))}
                        className={cn(
                          'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                          active ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:border-foreground/30',
                        )}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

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

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <label className={labelCls}>Width (in)</label>
                <input className={inputCls} type="number" min="0" step="0.5" value={widthIn} onChange={(e) => setWidthIn(e.target.value)} placeholder="84" />
              </div>
              <div>
                <label className={labelCls}>Depth (in)</label>
                <input className={inputCls} type="number" min="0" step="0.5" value={depthIn} onChange={(e) => setDepthIn(e.target.value)} placeholder="36" />
              </div>
              <div>
                <label className={labelCls}>Height (in)</label>
                <input className={inputCls} type="number" min="0" step="0.5" value={heightIn} onChange={(e) => setHeightIn(e.target.value)} placeholder="32" />
              </div>
              <div>
                <label className={labelCls}>Price (USD)</label>
                <input className={inputCls} type="number" min="0" step="1" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="1299" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className={labelCls}>Product Photo</label>
                <label
                  className={cn(
                    'flex items-center gap-3 border border-dashed border-border rounded-md px-4 py-3 cursor-pointer hover:border-foreground/40 transition-colors',
                    isUploadingImage && 'opacity-60 pointer-events-none',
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
                    {imagePreview ? 'Replace photo' : isUploadingImage ? 'Uploading…' : 'Upload a product photo'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImageChange(e.target.files?.[0])}
                  />
                </label>
              </div>
              <div>
                <label className={labelCls}>Additional Photos (other angles / details for the AI, up to 6)</label>
                <div className="flex flex-wrap items-center gap-2">
                  {extraImages.map((img, idx) => (
                    <div key={img.key + idx} className="relative">
                      <img src={img.url} alt="" className="w-12 h-12 rounded object-cover border border-border" />
                      <button
                        type="button"
                        onClick={() => setExtraImages((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-foreground text-background text-[10px] leading-none flex items-center justify-center"
                        title="Remove"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {extraImages.length < 6 && (
                    <label
                      className={cn(
                        'w-12 h-12 border border-dashed border-border rounded flex items-center justify-center cursor-pointer hover:border-foreground/40 transition-colors',
                        isUploadingExtras && 'opacity-60 pointer-events-none',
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
                        onChange={(e) => handleExtraImagesChange(e.target.files)}
                      />
                    </label>
                  )}
                </div>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Notes for the AI (color, material, style)</label>
                <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="cream boucle fabric, low profile, rounded arms" />
              </div>
            </div>

            <div className="flex justify-end items-center gap-3">
              {editingId && (
                <button
                  type="button"
                  onClick={() => { resetForm(); setShowForm(false); }}
                  className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              )}
              <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending} className="uppercase tracking-widest text-[10px] font-bold">
                {(createMutation.isPending || updateMutation.isPending) && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                {editingId ? 'Save Changes' : 'Save Product'}
              </Button>
            </div>
          </form>
        )}

        {/* Style filter bar */}
        {!isLoading && items && items.length > 0 && (
          <div className="mt-8 flex flex-wrap gap-2">
            <button
              onClick={() => setFilterStyle(null)}
              className={cn(
                'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                filterStyle === null
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border text-muted-foreground hover:border-foreground/30',
              )}
            >
              All styles
            </button>
            {STYLE_OPTIONS.map((s) => (
              <button
                key={s.id}
                onClick={() => setFilterStyle((prev) => (prev === s.id ? null : s.id))}
                className={cn(
                  'border rounded-full px-3 py-1 text-[11px] font-semibold transition-all',
                  filterStyle === s.id
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border text-muted-foreground hover:border-foreground/30',
                )}
              >
                {s.label}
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
            const filtered = filterStyle
              ? items.filter((item) =>
                  !item.styles || item.styles.length === 0 || item.styles.includes(filterStyle as any),
                )
              : items;
            return filtered.length === 0 ? (
              <div className="text-center py-20 text-muted-foreground text-sm">
                No products tagged with this style yet.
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
                      <div className="absolute top-2 right-2 flex gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => startEdit(item)}
                          className="p-1.5 rounded-md bg-background/80 backdrop-blur text-muted-foreground hover:text-foreground"
                          title="Edit"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(item)}
                          className="p-1.5 rounded-md bg-background/80 backdrop-blur text-muted-foreground hover:text-destructive"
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
                      {item.category} · {(item.designDirections ?? []).map((d) => directionLabel(d)).join(', ')}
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
    </div>
  );
}
