import React, { useEffect, useState, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster, toast } from 'sonner';
import { Upload, Loader2, Download, Image as ImageIcon, Check, ShoppingBag, ArrowLeft, ExternalLink, X, Images } from 'lucide-react';
import { getRestyleJobStatus, useRestyleRoom, useShopTheLook, type CatalogReferenceWarning, type ImageRestyleInput } from '@workspace/api-client-react';
import { cn, Button } from './components/ui';
import { CatalogPage } from './CatalogPage';
import { getRestyleErrorState } from './restyleError';
import { DraftReview } from './DraftReview';
import { DraftStudio } from './DraftStudio';
import { CustomerProjects } from './CustomerProjects';
import { RoomBudgetPreview } from './RoomBudgetPreview';
import { DesignFirstPreview } from './design-first/DesignFirstPreview';

const queryClient = new QueryClient();

// --- Types ---
/** Legacy IDs may appear in saved browser history; new designs are Earthy Modern. */
type StyleId = 'earthy-modern' | 'classic' | 'coastal' | 'modern' | 'transitional' | 'warm-minimal' | 'organic';
type RoomTypeId = 'living-room' | 'kitchen' | 'dining-room' | 'bedroom' | 'bathroom' | 'play-room' | 'home-office';
type SourceImage = { storageKey: string; previewUrl: string; token: string; generateToken: string };
type RoomDimensionsForm = { widthFt: string; lengthFt: string; ceilingHeightFt: string };
type RoomDimensions = { widthFt: number; lengthFt: number; ceilingHeightFt: number };
type FailedRestyle = {
  sourceJobId?: string;
  input: ImageRestyleInput;
  sourceImage: SourceImage;
  message: string;
  isRateLimited: boolean;
  catalogWarnings?: CatalogWarning[];
};
type GenerationCooldown = { availableAt: number; message: string };
type ReviewStatus = 'pending' | 'approved' | 'rejected';
type CatalogWarning = CatalogReferenceWarning;
type RestyleResult = {
  outputUrl: string;
  outputStorageKey: string;
  styleId?: StyleId;
  /** Authorizes Shop This Look for this generated render. */
  shopToken?: string;
  reviewStatus?: ReviewStatus;
  /** Capability for polling review status; issued for new (pending) renders. */
  statusToken?: string;
  catalogWarnings?: CatalogWarning[];
};
type HistoryEntry = { id: string; sourceStorageKey: string; sourceToken: string; sourcePreviewUrl: string; result: RestyleResult; styleLabel: string };
// Minimal fields persisted to localStorage — URLs and tokens are short-lived,
// so they're re-issued via /rehydrate on load rather than trusted from storage.
type PersistedEntry = {
  id: string;
  styleLabel: string;
  styleId?: StyleId;
  sourceStorageKey: string;
  sourceToken: string;
  outputStorageKey: string;
  shopToken?: string;
  reviewStatus?: ReviewStatus;
  statusToken?: string;
  catalogWarnings?: CatalogWarning[];
};

const HISTORY_STORAGE_KEY = 'atelier-history-v1';
const ACTIVE_RESTYLE_JOB_STORAGE_KEY = 'atelier-active-restyle-job-v1';
const PENDING_RESTYLE_SUBMISSION_STORAGE_KEY = 'atelier-pending-restyle-submission-v1';
type ActiveRestyleJob = {
  jobId: string;
  jobToken: string;
  status: 'queued' | 'running';
  progress: string;
  input: ImageRestyleInput;
  sourceStorageKey: string;
  sourceToken: string;
  sourcePreviewUrl?: string;
  styleLabel: string;
  regenerated?: boolean;
  catalogWarnings?: CatalogWarning[];
};
type PersistedRestyleJob = Omit<ActiveRestyleJob, 'sourcePreviewUrl'>;
type PendingRestyleSubmission = {
  input: ImageRestyleInput;
  sourceImage: SourceImage;
};
type ShopItem = { name: string; category: string; description: string; price?: number | null; shopUrl: string; imageUrl?: string | null };
type SavedDesignProduct = {
  id: string | null;
  name: string;
  link: string | null;
  widthIn: number | null;
  depthIn: number | null;
  heightIn: number | null;
};
type SavedDesign = {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: string;
  error: string | null;
  roomType: string;
  styleId?: StyleId | null;
  roomDimensions: RoomDimensions | null;
  createdAt: string;
  sourceUrl: string | null;
  sourceStorageKey: string;
  outputUrl: string | null;
  thumbnailUrl: string | null;
  outputStorageKey: string | null;
  products: SavedDesignProduct[];
  catalogWarnings?: CatalogWarning[];
};

const SAVED_DESIGNS_TOKEN_KEY = 'atelier-saved-designs-token-v1';

function catalogWarningsFrom(value: unknown): CatalogWarning[] {
  if (!Array.isArray(value)) return [];
  return value.filter((warning): warning is CatalogWarning =>
    !!warning &&
    typeof warning === 'object' &&
    typeof (warning as CatalogWarning).productId === 'string' &&
    typeof (warning as CatalogWarning).productName === 'string' &&
    typeof (warning as CatalogWarning).reason === 'string' &&
    ((warning as CatalogWarning).stage === 'planning' || (warning as CatalogWarning).stage === 'rendering')
  );
}

function catalogWarningsFromError(error: unknown): CatalogWarning[] {
  if (!error || typeof error !== 'object') return [];
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return [];
  return catalogWarningsFrom((data as { catalogWarnings?: unknown }).catalogWarnings);
}

function CatalogWarningList({ warnings, className = '' }: { warnings?: CatalogWarning[]; className?: string }) {
  const visibleWarnings = catalogWarningsFrom(warnings);
  if (!visibleWarnings.length) return null;
  return (
    <section aria-label="Excluded catalog products" className={cn('rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950', className)}>
      <h3 className="text-sm font-semibold">Catalog items excluded from this design</h3>
      <ul className="mt-2 space-y-2">
        {visibleWarnings.map((warning, index) => (
          <li key={`${warning.productId}-${warning.stage}-${index}`} className="text-sm">
            <span className="font-semibold">{warning.productName}</span>
            <span>: {warning.reason}</span>
            <span className="ml-1 text-xs font-medium uppercase tracking-wide text-amber-800">({warning.stage})</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FitConceptNotice({ className = '' }: { className?: string }) {
  return (
    <section
      aria-label="Estimated fit—concept only"
      className={cn('rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950', className)}
      data-testid="fit-concept-notice"
    >
      <h3 className="text-sm font-semibold" data-testid="text-fit-concept-heading">
        Estimated fit—concept only
      </h3>
      <p className="mt-1.5 text-xs leading-relaxed">
        Room and product clearances have not been physically verified by this concept. Measure your room and each product, and confirm all needed clearances before purchase or installation.
      </p>
    </section>
  );
}

function getSavedDesignsToken(): string {
  try {
    const existing = localStorage.getItem(SAVED_DESIGNS_TOKEN_KEY);
    if (existing) return existing;
    const created = crypto.randomUUID();
    localStorage.setItem(SAVED_DESIGNS_TOKEN_KEY, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

async function fetchSavedDesigns(libraryToken: string): Promise<SavedDesign[]> {
  const response = await fetch('/api/image-gen/saved-designs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ libraryToken }),
  });
  if (!response.ok) throw new Error('Could not load saved designs');
  const body = await response.json() as { designs: SavedDesign[] };
  return body.designs;
}

async function regenerateSavedDesign(
  designId: string,
  libraryToken: string,
): Promise<{ jobId: string; jobToken: string; status: 'queued' | 'running'; progress: string; requestId: string }> {
  const requestId = crypto.randomUUID();
  const response = await fetch(`/api/image-gen/saved-designs/${designId}/regenerate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ libraryToken, requestId, pipelineVersion: 'v2-fresh' }),
  });
  const body = await response.json().catch(() => null) as {
    jobId?: string;
    jobToken?: string;
    status?: 'queued' | 'running';
    progress?: string;
    error?: string;
  } | null;
  if (!response.ok || !body?.jobId || !body.jobToken || !body.status || !body.progress) {
    throw new Error(body?.error ?? 'Could not regenerate this design');
  }
  return { jobId: body.jobId, jobToken: body.jobToken, status: body.status, progress: body.progress, requestId };
}

const ROOM_TYPES = [
  { id: "living-room", label: "Living Room" },
  { id: "kitchen", label: "Kitchen" },
  { id: "dining-room", label: "Dining Room" },
  { id: "bedroom", label: "Bedroom" },
  { id: "bathroom", label: "Bathroom" },
  { id: "play-room", label: "Play Room" },
  { id: "home-office", label: "Home Office" }
] as const;

const EMPTY_ROOM_DIMENSIONS: RoomDimensionsForm = {
  widthFt: '',
  lengthFt: '',
  ceilingHeightFt: '',
};

const ROOM_DIMENSION_FIELDS: {
  key: keyof RoomDimensionsForm;
  label: string;
  min: number;
  max: number;
}[] = [
  { key: 'widthFt', label: 'Width', min: 1, max: 200 },
  { key: 'lengthFt', label: 'Length', min: 1, max: 200 },
  { key: 'ceilingHeightFt', label: 'Ceiling height', min: 4, max: 50 },
];

function formatRetryWait(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes === 0) return `${remainingSeconds}s`;
  return remainingSeconds === 0 ? `${minutes}m` : `${minutes}m ${remainingSeconds}s`;
}

/**
 * Dimensions stay completely optional, but once a user supplies one value we
 * require the full set so the model gets unambiguous scale guidance.
 */
export function parseRoomDimensionsForm(
  values: RoomDimensionsForm,
): { dimensions?: RoomDimensions; error?: string } {
  const populatedFields = ROOM_DIMENSION_FIELDS.filter(({ key }) => values[key].trim() !== '');
  if (populatedFields.length === 0) return {};
  if (populatedFields.length !== ROOM_DIMENSION_FIELDS.length) {
    return { error: 'Enter width, length, and ceiling height, or leave all measurements blank.' };
  }

  const dimensions = {} as RoomDimensions;
  for (const { key, label, min, max } of ROOM_DIMENSION_FIELDS) {
    const value = Number(values[key]);
    if (!Number.isFinite(value) || value < min || value > max) {
      return { error: `${label} must be between ${min} and ${max} feet.` };
    }
    dimensions[key] = value;
  }
  return { dimensions };
}

// --- API Function ---
async function uploadImage(file: File): Promise<SourceImage> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await fetch(`/api/image-gen/upload`, { method: 'POST', body: formData });
  if (!res.ok) {
    // Surface the server's message (e.g. rate-limit errors) when available.
    const body = await res.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error || 'Upload failed');
  }
  return res.json();
}

// Re-issue fresh signed URLs + shop tokens for persisted storage keys.
async function rehydrateAssets(
  entries: { storageKey: string; token: string }[],
): Promise<Record<string, { url: string; token: string }>> {
  const res = await fetch(`/api/image-gen/rehydrate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries }),
  });
  if (!res.ok) throw new Error('Rehydrate failed');
  const data = (await res.json()) as { results: Record<string, { url: string; token: string }> };
  return data.results;
}

async function downloadJpeg(url: string, filename: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

// Check the human-review status of a render awaiting approval. Returns a fresh
// output URL and shop token; review continues to control download only.
async function fetchRenderStatus(
  storageKey: string,
  statusToken: string,
): Promise<{ reviewStatus: ReviewStatus; outputUrl?: string; shopToken?: string } | null> {
  const res = await fetch(`/api/image-gen/render-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storageKey, statusToken }),
  });
  if (!res.ok) return null;
  return res.json();
}

function loadPersistedHistory(): PersistedEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is PersistedEntry =>
      e && typeof e.id === 'string' &&
      typeof e.sourceStorageKey === 'string' && typeof e.sourceToken === 'string' &&
      typeof e.outputStorageKey === 'string' &&
      (typeof e.shopToken === 'string' || typeof e.statusToken === 'string')
    ).map(e => ({ ...e, catalogWarnings: catalogWarningsFrom(e.catalogWarnings) }));
  } catch {
    return [];
  }
}

function loadActiveRestyleJob(): ActiveRestyleJob | null {
  try {
    const raw = localStorage.getItem(ACTIVE_RESTYLE_JOB_STORAGE_KEY);
    if (!raw) return null;
    const job = JSON.parse(raw) as PersistedRestyleJob;
    if (
      !job ||
      typeof job.jobId !== 'string' ||
      typeof job.jobToken !== 'string' ||
      (job.status !== 'queued' && job.status !== 'running') ||
      typeof job.progress !== 'string' ||
      !job.input ||
      typeof job.sourceStorageKey !== 'string' ||
      typeof job.sourceToken !== 'string' ||
      typeof job.styleLabel !== 'string'
    ) return null;
    return { ...job, catalogWarnings: catalogWarningsFrom(job.catalogWarnings) };
  } catch {
    return null;
  }
}

function loadPendingRestyleSubmission(): PendingRestyleSubmission | null {
  try {
    const raw = localStorage.getItem(PENDING_RESTYLE_SUBMISSION_STORAGE_KEY);
    if (!raw) return null;
    const pending = JSON.parse(raw) as PendingRestyleSubmission;
    if (
      !pending ||
      !pending.input ||
      typeof pending.input.requestId !== 'string' ||
      !pending.sourceImage ||
      typeof pending.sourceImage.storageKey !== 'string' ||
      typeof pending.sourceImage.token !== 'string' ||
      typeof pending.sourceImage.generateToken !== 'string'
    ) return null;
    return pending;
  } catch {
    return null;
  }
}

function persistPendingRestyleSubmission(pending: PendingRestyleSubmission | null): void {
  try {
    if (pending) {
      localStorage.setItem(PENDING_RESTYLE_SUBMISSION_STORAGE_KEY, JSON.stringify(pending));
    } else {
      localStorage.removeItem(PENDING_RESTYLE_SUBMISSION_STORAGE_KEY);
    }
  } catch {
    // The current tab can still recover a returned job when storage is blocked.
  }
}

function persistActiveRestyleJob(job: ActiveRestyleJob | null): void {
  try {
    if (!job) {
      localStorage.removeItem(ACTIVE_RESTYLE_JOB_STORAGE_KEY);
      return;
    }
    const { sourcePreviewUrl: _sourcePreviewUrl, ...persisted } = job;
    localStorage.setItem(ACTIVE_RESTYLE_JOB_STORAGE_KEY, JSON.stringify(persisted satisfies PersistedRestyleJob));
  } catch {
    // The pending request stays recoverable until this job record is stored.
  }
}

// --- Components ---
function CompareSlider({ before, after }: { before: string, after: string }) {
  const [position, setPosition] = useState(50);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);

  useEffect(() => {
    setAspectRatio(null);
  }, [after]);

  const handleMove = (clientX: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    setPosition((x / rect.width) * 100);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    isDragging.current = true;
    handleMove(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!isDragging.current) return;
    handleMove(e.clientX);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    isDragging.current = false;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden select-none touch-none cursor-ew-resize rounded-xl border border-border shadow-2xl bg-muted/50 group"
      style={{ aspectRatio: aspectRatio ?? 4 / 3 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* After image (full width, sits at back) */}
      <img
        src={after}
        alt="After"
        className="absolute inset-0 h-full w-full object-contain pointer-events-none"
        draggable={false}
        onLoad={(event) => {
          const image = event.currentTarget;
          if (image.naturalWidth > 0 && image.naturalHeight > 0) {
            setAspectRatio(image.naturalWidth / image.naturalHeight);
          }
        }}
      />

      {/* Before image (clipped, sits on top) */}
      <div
        className="absolute inset-0 overflow-hidden pointer-events-none"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        <img src={before} alt="Before" className="absolute inset-0 h-full w-full object-contain pointer-events-none bg-background" draggable={false} />
      </div>

      {/* Slider line & handle */}
      <div
        className="absolute top-0 bottom-0 w-[1.5px] bg-white pointer-events-none drop-shadow-[0_0_2px_rgba(0,0,0,0.5)] transition-all duration-75"
        style={{ left: `calc(${position}% - 0.75px)` }}
      >
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-11 h-11 bg-white/95 backdrop-blur-sm rounded-full flex items-center justify-center shadow-[0_4px_16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 transition-transform active:scale-95 group-hover:scale-105">
          <div className="flex gap-[3px]">
            <div className="w-[1.5px] h-3.5 bg-gray-400 rounded-full" />
            <div className="w-[1.5px] h-3.5 bg-gray-400 rounded-full" />
          </div>
        </div>
      </div>

      {/* Labels */}
      <div className="absolute top-4 left-4 pointer-events-none bg-black/40 backdrop-blur-md text-white text-[10px] uppercase tracking-widest px-3 py-1.5 rounded-full font-medium shadow-sm transition-opacity" style={{ opacity: position < 15 ? 0 : 1 }}>
        Original
      </div>
      <div className="absolute top-4 right-4 pointer-events-none bg-primary/90 backdrop-blur-md text-primary-foreground text-[10px] uppercase tracking-widest px-3 py-1.5 rounded-full font-medium shadow-sm transition-opacity" style={{ opacity: position > 85 ? 0 : 1 }}>
        Redesign
      </div>
    </div>
  );
}

function ShopTheLookPage({ entry, onBack }: { entry: HistoryEntry; onBack: () => void }) {
  const shopMutation = useShopTheLook();
  const [items, setItems] = useState<ShopItem[] | null>(null);
  const analyzedEntryRef = useRef<string | null>(null);

  const analyze = () => {
    shopMutation.mutate(
      { data: { storageKey: entry.result.outputStorageKey, token: entry.result.shopToken ?? '' } },
      {
        onSuccess: (res) => setItems((res as { items: ShopItem[] }).items),
        onError: (err: any) => toast.error(err.error?.error || 'Could not load the product list. Please try again.'),
      }
    );
  };

  React.useEffect(() => {
    // Guard against StrictMode double-mount so we don't run two paid analyses.
    if (analyzedEntryRef.current === entry.id) return;
    analyzedEntryRef.current = entry.id;
    analyze();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id]);

  return (
    <div className="min-h-[100dvh] w-full bg-background text-foreground font-sans">
      <header className="sticky top-0 z-30 bg-card/90 backdrop-blur border-b border-border px-6 lg:px-12 py-5 flex items-center gap-4">
        <Button variant="outline" size="sm" className="uppercase tracking-widest text-[10px] font-bold h-9 px-4" onClick={onBack}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Studio
        </Button>
        <div>
          <h1 className="font-serif text-2xl tracking-tight">Shop This Look</h1>
          <p className="text-[10px] text-muted-foreground tracking-widest uppercase font-semibold">{entry.styleLabel} design</p>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-6 lg:p-12 grid lg:grid-cols-[1fr_1.2fr] gap-8 lg:gap-12 items-start">
        {/* Generated image */}
        <div className="lg:sticky lg:top-28 rounded-2xl overflow-hidden border border-border shadow-2xl bg-card">
          <img src={entry.result.outputUrl} alt="Generated design" className="w-full h-auto" />
        </div>
        <FitConceptNotice />

        {/* Items */}
        <div className="space-y-4">
          {shopMutation.isPending ? (
            <div className="flex flex-col items-center justify-center py-24 space-y-5 text-center">
              <Loader2 className="w-6 h-6 text-primary animate-spin" />
              <div>
                <p className="text-sm font-semibold text-foreground">Loading the products in this design</p>
                <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-semibold mt-1.5">Just a moment</p>
              </div>
            </div>
          ) : shopMutation.isError ? (
            <div className="flex flex-col items-center justify-center py-24 space-y-5 text-center">
              <p className="text-sm text-muted-foreground">We couldn't load the product list for this design.</p>
              <Button variant="outline" size="sm" className="uppercase tracking-widest text-[10px] font-bold" onClick={analyze}>
                Try Again
              </Button>
            </div>
          ) : items && (
            <>
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold">{items.length} {items.length === 1 ? 'product' : 'products'} from this design — links go to the actual items</p>
              {items.map((item, i) => (
                <div key={i} className="rounded-xl border border-border bg-card p-5 shadow-sm space-y-3">
                  <div className="flex items-start gap-4">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="w-16 h-16 shrink-0 rounded-lg object-cover border border-border bg-muted" />
                    ) : (
                      <div className="w-16 h-16 shrink-0 rounded-lg bg-muted flex items-center justify-center">
                        <ShoppingBag className="w-5 h-5 text-foreground/60" strokeWidth={1.5} />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="font-serif text-lg text-foreground leading-tight">{item.name}</h3>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-semibold mt-1">
                        {item.category}{typeof item.price === 'number' ? ` — $${item.price.toLocaleString()}` : ''}
                      </p>
                      {item.description && <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">{item.description}</p>}
                    </div>
                  </div>
                  <div className="pt-1">
                    <a
                      href={item.shopUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-background text-[10px] font-bold uppercase tracking-widest text-foreground/80 hover:border-primary/50 hover:text-primary transition-colors"
                    >
                      Shop This Item <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SavedDesignsPage({
  designs,
  isLoading,
  onBack,
  onRefresh,
  onRegenerate,
  regeneratingId,
}: {
  designs: SavedDesign[];
  isLoading: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onRegenerate: (design: SavedDesign) => void;
  regeneratingId: string | null;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? designs.find((design) => design.id === selectedId) : null;

  if (selected) {
    return (
      <div className="min-h-screen bg-background text-foreground p-5 sm:p-8">
        <div className="mx-auto max-w-6xl">
          <Button variant="ghost" onClick={() => setSelectedId(null)} className="mb-6">
            <ArrowLeft className="mr-2 h-4 w-4" /> Saved Designs
          </Button>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                {selected.styleId === 'earthy-modern' || !selected.styleId ? 'Earthy Modern' : selected.styleId.replace(/-/g, ' ')} · {ROOM_TYPES.find((room) => room.id === selected.roomType)?.label ?? selected.roomType}
              </p>
              <h1 className="font-serif text-4xl">Saved Redesign</h1>
              <p className="mt-2 text-xs text-muted-foreground">{new Date(selected.createdAt).toLocaleString()}</p>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                A new version starts from the uploaded room photo: architecture and camera view stay, existing movable furniture and decor are cleared rather than preserved or matched, and new furnishings come only from catalog items with usable references.
              </p>
            </div>
            <div className="flex items-center gap-3">
              {(selected.status === 'completed' || selected.status === 'failed') && (
                <Button onClick={() => onRegenerate(selected)} disabled={regeneratingId !== null}>
                  {regeneratingId === selected.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Regenerate Design
                </Button>
              )}
              <span className={cn(
                'w-fit rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-widest',
                selected.status === 'failed' ? 'border-red-300 bg-red-50 text-red-700' :
                  selected.status === 'completed' ? 'border-emerald-300 bg-emerald-50 text-emerald-700' :
                    'border-amber-300 bg-amber-50 text-amber-700',
              )}>
                {selected.status}
              </span>
            </div>
          </div>

          {selected.status === 'completed' && selected.sourceUrl && selected.outputUrl ? (
            <>
              <FitConceptNotice className="mt-8" />
              <div className="mt-4 w-full overflow-hidden rounded-xl bg-card shadow-xl">
                <CompareSlider before={selected.sourceUrl} after={selected.outputUrl} />
              </div>
            </>
          ) : selected.status === 'failed' ? (
            <div className="mt-8 rounded-xl border border-red-200 bg-red-50 p-6 text-red-800">
              <h2 className="font-semibold">This redesign failed</h2>
              <p role="alert" className="mt-2 text-sm">{selected.error ?? 'The generation could not be completed.'}</p>
              {selected.sourceUrl && <img src={selected.sourceUrl} alt="Uploaded photo" className="mt-5 h-auto w-full rounded-lg object-contain" />}
            </div>
          ) : (
            <div className="mt-8 rounded-xl border bg-card p-10 text-center">
              <Loader2 className="mx-auto h-6 w-6 animate-spin" />
              <p className="mt-3 text-sm">{selected.progress}</p>
            </div>
          )}

          <CatalogWarningList warnings={selected.catalogWarnings} className="mt-6" />

          {selected.roomDimensions && (
            <div className="mt-8 rounded-xl border bg-card p-5">
              <h2 className="text-xs font-bold uppercase tracking-widest">Placement dimensions</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {selected.roomDimensions.widthFt} ft wide × {selected.roomDimensions.lengthFt} ft long × {selected.roomDimensions.ceilingHeightFt} ft ceiling
              </p>
            </div>
          )}

          <section className="mt-8">
            <h2 className="font-serif text-2xl">Products Used</h2>
            {selected.products.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No linked catalog products were recorded.</p>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {selected.products.map((product, index) => (
                  <div key={product.id ?? `${product.name}-${index}`} className="rounded-lg border bg-card p-4">
                    <p className="font-semibold">{product.name}</p>
                    {(product.widthIn || product.depthIn || product.heightIn) && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {[product.widthIn && `${product.widthIn}" W`, product.depthIn && `${product.depthIn}" D`, product.heightIn && `${product.heightIn}" H`].filter(Boolean).join(' × ')}
                      </p>
                    )}
                    {product.link && (
                      <a href={product.link} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center text-xs font-bold uppercase tracking-widest text-primary hover:underline">
                        View Product <ExternalLink className="ml-1 h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background p-5 text-foreground sm:p-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Button variant="ghost" onClick={onBack} className="mb-3 -ml-3">
              <ArrowLeft className="mr-2 h-4 w-4" /> Atelier
            </Button>
            <h1 className="font-serif text-4xl">Saved Designs</h1>
            <p className="mt-2 text-sm text-muted-foreground">Completed, in-progress, and failed redesigns saved to this browser’s private library.</p>
          </div>
          <Button variant="outline" onClick={onRefresh}>Refresh</Button>
        </div>
        {isLoading ? (
          <div className="py-24 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin" /></div>
        ) : designs.length === 0 ? (
          <div className="mt-10 rounded-xl border border-dashed p-16 text-center text-sm text-muted-foreground">No saved designs yet.</div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {designs.map((design) => (
              <button key={design.id} type="button" onClick={() => setSelectedId(design.id)} className="overflow-hidden rounded-xl border bg-card text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                <div className="aspect-[4/3] bg-muted">
                  {design.thumbnailUrl || design.sourceUrl ? (
                    <img src={design.thumbnailUrl ?? design.sourceUrl ?? ''} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center"><ImageIcon className="h-8 w-8 text-muted-foreground" /></div>
                  )}
                </div>
                <div className="p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold">{ROOM_TYPES.find((room) => room.id === design.roomType)?.label ?? design.roomType}</p>
                    <span className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">{design.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{new Date(design.createdAt).toLocaleString()}</p>
                  {design.status === 'failed' && <p className="mt-2 line-clamp-2 text-xs text-red-700">{design.error ?? 'Generation failed'}</p>}
                  <CatalogWarningList warnings={design.catalogWarnings} className="mt-3 p-3" />
                  {(design.status === 'completed' || design.status === 'failed') && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3 w-full"
                      disabled={regeneratingId !== null}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRegenerate(design);
                      }}
                    >
                      {regeneratingId === design.id && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                      Regenerate Design
                    </Button>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MainStudio() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceImage, setSourceImage] = useState<SourceImage | null>(null);
  const [selectedRoomType, setSelectedRoomType] = useState<RoomTypeId | null>(null);
  const [roomDimensions, setRoomDimensions] = useState<RoomDimensionsForm>(EMPTY_ROOM_DIMENSIONS);
  const [roomDimensionsError, setRoomDimensionsError] = useState<string | null>(null);
  const [failedRestyle, setFailedRestyle] = useState<FailedRestyle | null>(null);
  const [generationCooldown, setGenerationCooldown] = useState<GenerationCooldown | null>(null);
  const [retryClockMs, setRetryClockMs] = useState(() => Date.now());
  const [isUploading, setIsUploading] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [currentEntryId, setCurrentEntryId] = useState<string | null>(null);
  const [shopEntryId, setShopEntryId] = useState<string | null>(null);
  const [showCatalog, setShowCatalog] = useState(false);
  const [showSavedDesigns, setShowSavedDesigns] = useState(false);
  const [savedDesigns, setSavedDesigns] = useState<SavedDesign[]>([]);
  const [savedDesignsLoading, setSavedDesignsLoading] = useState(false);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const regenerationInFlightRef = useRef(false);
  const [libraryToken] = useState(getSavedDesignsToken);
  const [activeRestyleJob, setActiveRestyleJob] = useState<ActiveRestyleJob | null>(() => loadActiveRestyleJob());
  const [pendingRestyleSubmission, setPendingRestyleSubmission] = useState<PendingRestyleSubmission | null>(
    () => loadPendingRestyleSubmission(),
  );

  const restyleMutation = useRestyleRoom();
  const mainViewerRef = useRef<HTMLDivElement>(null);

  const refreshSavedDesigns = React.useCallback(async () => {
    setSavedDesignsLoading(true);
    try {
      setSavedDesigns(await fetchSavedDesigns(libraryToken));
    } catch {
      if (showSavedDesigns) toast.error('Could not load Saved Designs');
    } finally {
      setSavedDesignsLoading(false);
    }
  }, [libraryToken, showSavedDesigns]);

  const handleRegenerateDesign = React.useCallback(async (design: SavedDesign) => {
    if (regenerationInFlightRef.current || regeneratingId || activeRestyleJob ||
      pendingRestyleSubmission || restyleMutation.isPending) return;
    regenerationInFlightRef.current = true;
    setRegeneratingId(design.id);
    try {
      const regenerated = await regenerateSavedDesign(design.id, libraryToken);
      const input: ImageRestyleInput = {
        storageKey: design.sourceStorageKey,
        roomType: design.roomType as RoomTypeId,
        sourceToken: '',
        requestId: regenerated.requestId,
        libraryToken,
        pipelineVersion: 'v2-fresh',
        ...(design.roomDimensions ? { dimensions: design.roomDimensions } : {}),
      };
      const active: ActiveRestyleJob = {
        jobId: regenerated.jobId,
        jobToken: regenerated.jobToken,
        status: regenerated.status,
        progress: regenerated.progress,
        input,
        sourceStorageKey: design.sourceStorageKey,
        sourceToken: '',
        sourcePreviewUrl: design.sourceUrl ?? undefined,
        styleLabel: 'Earthy Modern',
        regenerated: true,
      };
      persistActiveRestyleJob(active);
      setActiveRestyleJob(active);
      setFailedRestyle(null);
      setSourceImage({
        storageKey: design.sourceStorageKey,
        previewUrl: design.sourceUrl ?? '',
        token: '',
        generateToken: '',
      });
      setShowSavedDesigns(false);
      setCurrentEntryId(null);
      toast.success('Starting a separate catalog-only redesign. The previous job remains unchanged.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not regenerate this design');
    } finally {
      regenerationInFlightRef.current = false;
      setRegeneratingId(null);
    }
  }, [activeRestyleJob, libraryToken, regeneratingId, pendingRestyleSubmission, restyleMutation.isPending]);

  React.useEffect(() => {
    void refreshSavedDesigns();
    const interval = window.setInterval(() => void refreshSavedDesigns(), 10_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refreshSavedDesigns();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshSavedDesigns]);

  React.useEffect(() => {
    if (!activeRestyleJob || activeRestyleJob.sourcePreviewUrl) return;
    const design = savedDesigns.find(item => item.id === activeRestyleJob.jobId);
    if (design?.sourceUrl) {
      setActiveRestyleJob(current => current?.jobId === design.id
        ? { ...current, sourcePreviewUrl: design.sourceUrl! } : current);
    }
  }, [savedDesigns, activeRestyleJob]);

  // --- History persistence ---
  // Restore persisted history on mount: re-request fresh signed URLs and shop
  // tokens (both are short-lived) for every stored storage key.
  const hydrationStartedRef = useRef(false);
  const [isHydrated, setIsHydrated] = useState(false);
  // Whether persisted entries exist at mount — drives the "Restoring…" state
  // in the history strip while the rehydrate request is in flight.
  const [hasPersistedHistory] = useState(() => loadPersistedHistory().length > 0);
  const libraryRestoredRef = useRef(false);
  // 'restoring' while the rehydrate request is in flight, 'error' when it
  // failed (shows the Retry state in the history strip), 'done' on success.
  const [restoreStatus, setRestoreStatus] = useState<'restoring' | 'error' | 'done'>(
    () => (loadPersistedHistory().length > 0 || loadActiveRestyleJob() || loadPendingRestyleSubmission() ? 'restoring' : 'done'),
  );
  const restoreInFlightRef = useRef(false);

  // Server jobs are canonical across tabs. Recover only the newest job for
  // this exact upload, never a successful render of a different photograph.
  React.useEffect(() => {
    if (!isHydrated || activeRestyleJob || pendingRestyleSubmission || !savedDesigns.length) return;
    const sourceKey = failedRestyle?.sourceImage.storageKey;
    let design = sourceKey
      ? savedDesigns.find(item => item.sourceStorageKey === sourceKey &&
        (!failedRestyle?.sourceJobId || item.id === failedRestyle.sourceJobId))
      : undefined;
    if (!sourceKey) {
      if (libraryRestoredRef.current || sourceImage || currentEntryId) return;
      libraryRestoredRef.current = true;
      design = savedDesigns[0];
    }
    if (!design?.sourceUrl) return;
    if (design.status === 'completed' && design.outputUrl && design.outputStorageKey) {
      setFailedRestyle(null);
      setCurrentEntryId(current => current ?? `saved-${design!.id}`);
    } else if (design.status === 'failed') {
      const message = design.error ?? 'This redesign failed. No generated result is available.';
      setFailedRestyle(current =>
        current?.sourceJobId === design!.id && current.message === message &&
          current.sourceImage.previewUrl === design!.sourceUrl
          ? current
          : {
              sourceJobId: design!.id,
              input: current?.input ?? {
                storageKey: design!.sourceStorageKey,
                roomType: design!.roomType as RoomTypeId,
                sourceToken: '',
                libraryToken,
                requestId: design!.id,
              },
              sourceImage: {
                storageKey: design!.sourceStorageKey,
                previewUrl: design!.sourceUrl!,
                token: current?.sourceImage.token ?? '',
                generateToken: current?.sourceImage.generateToken ?? '',
              },
              message,
              isRateLimited: false,
              catalogWarnings: catalogWarningsFrom(design.catalogWarnings),
            });
    }
    setSourceImage(current => current?.storageKey === design!.sourceStorageKey &&
      current.previewUrl === design!.sourceUrl ? current : {
        storageKey: design!.sourceStorageKey,
        previewUrl: design!.sourceUrl!,
        token: current?.storageKey === design!.sourceStorageKey ? current.token : '',
        generateToken: current?.storageKey === design!.sourceStorageKey ? current.generateToken : '',
      });
  }, [savedDesigns, failedRestyle, activeRestyleJob, pendingRestyleSubmission,
    sourceImage, currentEntryId, isHydrated, libraryToken]);

  const runRestore = React.useCallback(async () => {
    if (restoreInFlightRef.current) return;
    restoreInFlightRef.current = true;

    const persisted = loadPersistedHistory();
    const activeJob = loadActiveRestyleJob();
    const pendingSubmission = loadPendingRestyleSubmission();
    if (persisted.length === 0 && !activeJob && !pendingSubmission) {
      setRestoreStatus('done');
      setIsHydrated(true);
      restoreInFlightRef.current = false;
      return;
    }

    setRestoreStatus('restoring');
    try {
      const seen = new Set<string>();
      const keys: { storageKey: string; token: string }[] = [];
      for (const e of persisted) {
        const pairs: (readonly [string, string])[] = [[e.sourceStorageKey, e.sourceToken]];
        // Approved renders re-issue via /rehydrate (needs a shop token
        // signature). Pending renders never got one — they refresh via
        // /render-status below using their statusToken instead.
        if (e.shopToken) pairs.push([e.outputStorageKey, e.shopToken]);
        for (const [storageKey, token] of pairs) {
          if (!seen.has(storageKey)) {
            seen.add(storageKey);
            keys.push({ storageKey, token });
          }
        }
      }
      if (activeJob && !seen.has(activeJob.sourceStorageKey)) {
        seen.add(activeJob.sourceStorageKey);
        keys.push({ storageKey: activeJob.sourceStorageKey, token: activeJob.sourceToken });
      }
      if (pendingSubmission && !seen.has(pendingSubmission.sourceImage.storageKey)) {
        seen.add(pendingSubmission.sourceImage.storageKey);
        keys.push({
          storageKey: pendingSubmission.sourceImage.storageKey,
          token: pendingSubmission.sourceImage.token,
        });
      }
      const results = await rehydrateAssets(keys);
      if (activeJob) {
        const source = results[activeJob.sourceStorageKey];
        if (source) {
          setActiveRestyleJob(current => current?.jobId === activeJob.jobId
            ? { ...current, sourcePreviewUrl: source.url, sourceToken: source.token }
            : current);
          setSourceImage({
            storageKey: activeJob.sourceStorageKey,
            previewUrl: source.url,
            token: source.token,
            generateToken: activeJob.input.sourceToken,
          });
        }
      }
      if (pendingSubmission) {
        const source = results[pendingSubmission.sourceImage.storageKey];
        if (source) {
          setPendingRestyleSubmission(current => current?.input.requestId === pendingSubmission.input.requestId
            ? {
                ...current,
                sourceImage: { ...current.sourceImage, previewUrl: source.url, token: source.token },
              }
            : current);
          setSourceImage({
            ...pendingSubmission.sourceImage,
            previewUrl: source.url,
            token: source.token,
          });
        }
      }
      const restored: HistoryEntry[] = [];
      const expired: PersistedEntry[] = [];
      for (const e of persisted) {
        const src = results[e.sourceStorageKey];
        if (!src) {
          // Dropped by the server — guest images are deleted from storage
          // 48h after upload unless attached to an account.
          expired.push(e);
          continue;
        }
        let result: RestyleResult | null = null;
        if (e.shopToken) {
          const out = results[e.outputStorageKey];
          if (out) {
             result = {
               outputUrl: out.url,
               outputStorageKey: e.outputStorageKey,
               styleId: e.styleId,
               shopToken: out.token,
               reviewStatus: 'approved',
               catalogWarnings: catalogWarningsFrom(e.catalogWarnings),
             };
          }
        } else if (e.statusToken) {
          // Pending render: refresh its URL, shopping capability, and review status.
          const status = await fetchRenderStatus(e.outputStorageKey, e.statusToken);
          if (status?.outputUrl) {
            result = {
              outputUrl: status.outputUrl,
              outputStorageKey: e.outputStorageKey,
              styleId: e.styleId,
              reviewStatus: status.reviewStatus,
              statusToken: e.statusToken,
              ...(status.shopToken ? { shopToken: status.shopToken } : {}),
              catalogWarnings: catalogWarningsFrom(e.catalogWarnings),
            };
          }
        }
        if (!result) {
          expired.push(e);
          continue;
        }
        restored.push({
          id: e.id,
          sourceStorageKey: e.sourceStorageKey,
          sourceToken: src.token,
          sourcePreviewUrl: src.url,
          styleLabel: e.styleLabel,
          result,
        });
      }
      if (restored.length > 0) {
        // Newer designs generated while rehydrating (unlikely but possible) stay first.
        setHistory(prev => [...prev, ...restored.filter(r => !prev.some(p => p.id === r.id))]);
      }
      if (expired.length > 0) {
        // Remove the expired entries from localStorage right away — the
        // persistence effect won't fire when nothing was restored, so a
        // rewrite here keeps them from reappearing as broken on next load.
        try {
          const expiredIds = new Set(expired.map(e => e.id));
          const remaining = loadPersistedHistory().filter(e => !expiredIds.has(e.id));
          localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(remaining));
        } catch {
          // localStorage unavailable — nothing to clean up.
        }
        toast.info(
          expired.length === 1
            ? '1 past design expired and was removed'
            : `${expired.length} past designs expired and were removed`,
          {
            description:
              'Guest designs are kept for 48 hours. Create an account in the North + Neighbor app to keep your designs permanently.',
            duration: 8000,
          },
        );
      }
      setRestoreStatus('done');
      // Only mark hydrated on success — a failed restore must never allow the
      // persistence effect to overwrite the stored entries.
      setIsHydrated(true);
    } catch {
      setRestoreStatus('error');
      toast.error('Could not restore your previous designs');
    } finally {
      restoreInFlightRef.current = false;
    }
  }, []);

  React.useEffect(() => {
    if (hydrationStartedRef.current) return; // StrictMode double-mount guard
    hydrationStartedRef.current = true;
    runRestore();
  }, [runRestore]);

  // Save minimal history fields whenever history changes (skip until the
  // initial restore has finished so we never wipe stored entries).
  React.useEffect(() => {
    if (!isHydrated) return;
    try {
      const persisted: PersistedEntry[] = history.map(e => ({
        id: e.id,
        styleLabel: e.styleLabel,
        styleId: e.result.styleId,
        sourceStorageKey: e.sourceStorageKey,
        sourceToken: e.sourceToken,
        outputStorageKey: e.result.outputStorageKey,
        shopToken: e.result.shopToken,
        reviewStatus: e.result.reviewStatus,
        statusToken: e.result.statusToken,
        catalogWarnings: catalogWarningsFrom(e.result.catalogWarnings),
      }));
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(persisted));
    } catch {
      // localStorage unavailable/full — history still works for this session.
    }
  }, [history]);

  // Keep an accepted generation separate from completed history. A reload only
  // needs the job capability and source reference to resume polling; it must
  // never submit another paid redesign.
  React.useEffect(() => {
    persistActiveRestyleJob(activeRestyleJob);
  }, [activeRestyleJob]);

  React.useEffect(() => {
    persistPendingRestyleSubmission(pendingRestyleSubmission);
  }, [pendingRestyleSubmission]);

  React.useEffect(() => {
    if (!activeRestyleJob) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const status = await getRestyleJobStatus({
          jobId: activeRestyleJob.jobId,
          jobToken: activeRestyleJob.jobToken,
        });
        if (cancelled) return;
        const statusWarnings = catalogWarningsFrom(status.catalogWarnings);
        const responseWarnings = statusWarnings.length
          ? statusWarnings
          : catalogWarningsFrom(status.result?.catalogWarnings);
        if (responseWarnings.length) {
          setActiveRestyleJob(current => current?.jobId === activeRestyleJob.jobId
            ? { ...current, catalogWarnings: responseWarnings }
            : current);
        }

        if (status.status === 'completed' && status.result) {
          let sourcePreviewUrl = activeRestyleJob.sourcePreviewUrl;
          if (!sourcePreviewUrl) {
            // Rehydration can fail during a short connection loss. Keep the
            // job and retry the source lookup on the next poll instead of
            // discarding a completed paid redesign.
            const sources = await rehydrateAssets([{
              storageKey: activeRestyleJob.sourceStorageKey,
              token: activeRestyleJob.sourceToken,
            }]);
            sourcePreviewUrl = sources[activeRestyleJob.sourceStorageKey]?.url;
            if (!sourcePreviewUrl || cancelled) return;
            setSourceImage({
              storageKey: activeRestyleJob.sourceStorageKey,
              previewUrl: sourcePreviewUrl,
              token: sources[activeRestyleJob.sourceStorageKey].token,
              generateToken: activeRestyleJob.input.sourceToken,
            });
          }
          const entry: HistoryEntry = {
            id: `job-${activeRestyleJob.jobId}`,
            sourceStorageKey: activeRestyleJob.sourceStorageKey,
            sourceToken: activeRestyleJob.sourceToken,
            sourcePreviewUrl,
            result: {
              ...status.result,
              catalogWarnings: catalogWarningsFrom(status.result.catalogWarnings).length
                ? catalogWarningsFrom(status.result.catalogWarnings)
                : statusWarnings,
            } as RestyleResult,
            styleLabel: activeRestyleJob.styleLabel,
          };
          setHistory(prev => prev.some(item => item.id === entry.id) ? prev : [entry, ...prev]);
          setCurrentEntryId(entry.id);
          setGenerationCooldown(null);
          setFailedRestyle(null);
          setActiveRestyleJob(null);
          void refreshSavedDesigns();
          toast.success('Space transformed successfully');
          return;
        }

        if (status.status === 'failed') {
          const source: SourceImage = {
            storageKey: activeRestyleJob.sourceStorageKey,
            previewUrl: activeRestyleJob.sourcePreviewUrl ?? '',
            token: activeRestyleJob.sourceToken,
            generateToken: activeRestyleJob.input.sourceToken,
          };
          setFailedRestyle({
            sourceJobId: activeRestyleJob.jobId,
            input: activeRestyleJob.input,
            sourceImage: source,
            message: status.error ?? 'Restyle failed — please try again.',
            isRateLimited: false,
            catalogWarnings: statusWarnings.length ? statusWarnings : catalogWarningsFrom(activeRestyleJob.catalogWarnings),
          });
          setActiveRestyleJob(null);
          void refreshSavedDesigns();
          toast.error(status.error ?? 'Restyle failed — please try again.');
          return;
        }

        if (status.status === 'queued' || status.status === 'running') {
          setActiveRestyleJob(current => current?.jobId === activeRestyleJob.jobId
            ? {
                ...current,
                status: status.status as 'queued' | 'running',
                progress: status.progress,
                catalogWarnings: statusWarnings.length ? statusWarnings : current.catalogWarnings,
              }
            : current);
        }
      } catch (error) {
        const warnings = catalogWarningsFromError(error);
        if (warnings.length) {
          setActiveRestyleJob(current => current?.jobId === activeRestyleJob.jobId
            ? { ...current, catalogWarnings: warnings }
            : current);
        }
        // Temporary network loss is expected here. Leave the durable job
        // untouched and retry on the next interval (or after a page reload).
      }
    };

    void poll();
    const intervalId = window.setInterval(() => void poll(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeRestyleJob?.jobId, activeRestyleJob?.jobToken, activeRestyleJob?.sourcePreviewUrl]);

  // A lost 202 is the one moment when the browser does not yet know a jobId.
  // Reuse the pre-persisted requestId until the API returns that original job.
  React.useEffect(() => {
    if (!pendingRestyleSubmission || activeRestyleJob || restyleMutation.isPending) return;
    const retryId = window.setTimeout(() => {
      runRestyle(pendingRestyleSubmission.input, pendingRestyleSubmission.sourceImage, true);
    }, 1200);
    return () => window.clearTimeout(retryId);
    // runRestyle intentionally reads the current mutation and state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRestyleSubmission?.input.requestId, activeRestyleJob, restyleMutation.isPending]);

  // When a pending render is opened, refresh its review status and shopping
  // capability without requiring a page reload.
  React.useEffect(() => {
    if (!currentEntryId) return;
    const entry = history.find(e => e.id === currentEntryId);
    if (!entry || entry.result.shopToken || !entry.result.statusToken) return;
    let cancelled = false;
    fetchRenderStatus(entry.result.outputStorageKey, entry.result.statusToken).then(status => {
      if (cancelled || !status) return;
      if (status.reviewStatus !== entry.result.reviewStatus || status.shopToken) {
        setHistory(prev => prev.map(e => e.id === entry.id
          ? { ...e, result: { ...e.result, reviewStatus: status.reviewStatus, ...(status.shopToken ? { shopToken: status.shopToken } : {}) } }
          : e));
        if (status.reviewStatus === 'approved' && entry.result.reviewStatus !== 'approved') {
          toast.success('Your design was approved — full-quality download is now available');
        }
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentEntryId]);

  const handleFileUpload = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) {
      toast.error('File size exceeds 20MB limit');
      return;
    }
    setIsUploading(true);
    try {
      const result = await uploadImage(file);
      setSourceImage(result);
      setRoomDimensions(EMPTY_ROOM_DIMENSIONS);
      setRoomDimensionsError(null);
      setFailedRestyle(null);
      setCurrentEntryId(null);
    } catch (err) {
      toast.error('Failed to upload image');
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    handleFileUpload(file);
    if (e.target) e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    handleFileUpload(file);
  };

  const runRestyle = (input: ImageRestyleInput, source: SourceImage, isRecovery = false) => {
    if (
      restyleMutation.isPending ||
      activeRestyleJob ||
      (generationCooldown !== null && generationCooldown.availableAt > Date.now())
    ) return;
    if (!isRecovery) {
      const pending = { input, sourceImage: source };
      // State updates are asynchronous. Write before sending so a closed tab
      // with a lost 202 can retry this exact idempotency key after reload.
      persistPendingRestyleSubmission(pending);
      setPendingRestyleSubmission(pending);
    }
    setFailedRestyle(null);
    restyleMutation.mutate(
      { data: input },
      {
        onSuccess: (res) => {
          const activeJob: ActiveRestyleJob = {
            jobId: res.jobId,
            jobToken: res.jobToken,
            status: res.status as 'queued' | 'running',
            progress: res.progress,
            input,
            sourceStorageKey: source.storageKey,
            sourceToken: source.token,
            sourcePreviewUrl: source.previewUrl,
            styleLabel: 'Earthy Modern',
          };
          // Preserve the returned capability before removing the request key.
          // A reload during this handoff can then recover either record, never
          // lose both, and never start a second paid redesign.
          persistActiveRestyleJob(activeJob);
          persistPendingRestyleSubmission(null);
          setPendingRestyleSubmission(null);
          setActiveRestyleJob(activeJob);
          setGenerationCooldown(null);
          toast.success('Your redesign is underway');
        },
        onError: (error: unknown) => {
          const status = (error as { status?: unknown } | null)?.status;
          if (typeof status !== 'number') {
            // Leave the request record alone. The retry effect sends the
            // same requestId and the API returns the already-created job if
            // the first response was merely lost.
            toast.info('Connection interrupted — safely reconnecting to your redesign');
            return;
          }
          persistPendingRestyleSubmission(null);
          setPendingRestyleSubmission(null);
          const errorState = getRestyleErrorState(error);
          const failedAt = Date.now();
          setRetryClockMs(failedAt);
          if (errorState.retryAfterSec) {
            setGenerationCooldown({
              message: errorState.message,
              availableAt: failedAt + errorState.retryAfterSec * 1000,
            });
          }
          setFailedRestyle({
            input,
            sourceImage: source,
            ...errorState,
            catalogWarnings: catalogWarningsFromError(error),
          });
          toast.error(errorState.message);
        }
      }
    );
  };

  const failedSavedDesign = failedRestyle
    ? savedDesigns.find(design => design.status === 'failed' &&
      (failedRestyle.sourceJobId
        ? design.id === failedRestyle.sourceJobId
        : design.sourceStorageKey === failedRestyle.sourceImage.storageKey))
    : undefined;

  const handleStartFreshRedesign = () => {
    if (!failedSavedDesign) return;
    if (window.innerWidth < 1024) {
      mainViewerRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    void handleRegenerateDesign(failedSavedDesign);
  };

  const handleGenerate = () => {
    if (failedSavedDesign) {
      handleStartFreshRedesign();
      return;
    }
    if (!sourceImage || !selectedRoomType || restyleMutation.isPending || activeRestyleJob) return;
    const parsedDimensions = parseRoomDimensionsForm(roomDimensions);
    if (parsedDimensions.error) {
      setRoomDimensionsError(parsedDimensions.error);
      toast.error(parsedDimensions.error);
      return;
    }

    if (window.innerWidth < 1024) {
      mainViewerRef.current?.scrollIntoView({ behavior: 'smooth' });
    }

    const input: ImageRestyleInput = {
      storageKey: sourceImage.storageKey,
      roomType: selectedRoomType,
      sourceToken: sourceImage.generateToken,
      requestId: crypto.randomUUID(),
      libraryToken,
      pipelineVersion: 'v2-fresh',
      ...(parsedDimensions.dimensions ? { dimensions: parsedDimensions.dimensions } : {}),
    };
    runRestyle(input, sourceImage);
  };

  const handleRetryRestyle = () => {
    if (
      !failedRestyle ||
      restyleMutation.isPending ||
      activeRestyleJob ||
      (generationCooldown !== null && generationCooldown.availableAt > Date.now())
    ) return;
    const savedFailure = savedDesigns.find(design =>
      design.sourceStorageKey === failedRestyle.sourceImage.storageKey);
    if (savedFailure?.status === 'failed') {
      void handleRegenerateDesign(savedFailure);
      return;
    }
    runRestyle(
      { ...failedRestyle.input, requestId: crypto.randomUUID() },
      failedRestyle.sourceImage,
    );
  };

  const handleDeleteEntry = (id: string) => {
    setHistory(prev => prev.filter(e => e.id !== id));
    // Fall back gracefully if the deleted design was open anywhere.
    if (currentEntryId === id) setCurrentEntryId(null);
    if (shopEntryId === id) setShopEntryId(null);
  };

  const isGenerating = restyleMutation.isPending || Boolean(activeRestyleJob) || Boolean(pendingRestyleSubmission);
  const retrySecondsRemaining = generationCooldown
    ? Math.max(0, Math.ceil((generationCooldown.availableAt - retryClockMs) / 1000))
    : 0;

  React.useEffect(() => {
    if (!generationCooldown) return;

    const tick = () => {
      const now = Date.now();
      setRetryClockMs(now);
      if (now >= generationCooldown.availableAt) {
        setGenerationCooldown(null);
      }
    };
    tick();
    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [generationCooldown?.availableAt]);

  const shopEntry = shopEntryId ? history.find(e => e.id === shopEntryId) : null;
  if (shopEntry) {
    return <ShopTheLookPage entry={shopEntry} onBack={() => setShopEntryId(null)} />;
  }

  if (showCatalog) {
    return <CatalogPage onBack={() => setShowCatalog(false)} />;
  }

  if (showSavedDesigns) {
    return (
      <SavedDesignsPage
        designs={savedDesigns}
        isLoading={savedDesignsLoading}
        onBack={() => setShowSavedDesigns(false)}
        onRefresh={() => void refreshSavedDesigns()}
        onRegenerate={(design) => void handleRegenerateDesign(design)}
        regeneratingId={regeneratingId}
      />
    );
  }

  return (
    <div className="min-h-[100dvh] w-full flex flex-col lg:flex-row bg-background text-foreground font-sans relative selection:bg-primary/30">
      
      {/* Noise overlay */}
      <div className="fixed inset-0 pointer-events-none opacity-[0.03] mix-blend-overlay z-50" style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")` }}></div>

      {/* SIDEBAR (Config) */}
      <aside className="w-full lg:w-[420px] xl:w-[460px] shrink-0 lg:border-r border-border bg-card flex flex-col z-20 shadow-2xl lg:shadow-xl lg:h-[100dvh] relative">
        {/* Header */}
        <div className="px-8 py-8 border-b border-border bg-card/80 backdrop-blur sticky top-0 z-20">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="font-serif text-3xl lg:text-4xl text-foreground tracking-tight">Atelier</h1>
              <p className="text-[10px] text-muted-foreground mt-2 tracking-widest uppercase font-semibold">AI Interior Architect</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                onClick={() => { setShowSavedDesigns(true); void refreshSavedDesigns(); }}
                className="flex items-center justify-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground border border-border rounded-md px-3 py-2 transition-colors"
                title="Open Saved Designs"
              >
                <Images className="w-3.5 h-3.5" /> My Designs
              </button>
              <button
                onClick={() => setShowCatalog(true)}
                className="flex items-center justify-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground border border-border rounded-md px-3 py-2 transition-colors"
                title="Manage the product catalog"
              >
                <ShoppingBag className="w-3.5 h-3.5" /> Catalog
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 lg:overflow-y-auto p-6 lg:p-8 space-y-10 custom-scrollbar pb-32 lg:pb-8">
          {/* Step 1: Upload */}
          <section className="space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold shadow-sm">1</div>
              <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/80">Source Space</h2>
            </div>
            
            {sourceImage ? (
              <div className="relative group rounded-xl overflow-hidden border border-border bg-muted/30 flex items-center justify-center shadow-inner">
                <img src={sourceImage.previewUrl} alt="Source" className="block h-auto w-full object-contain" />
                <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Button variant="secondary" className="shadow-lg uppercase tracking-widest text-[10px] font-bold h-9 px-6" onClick={() => { setSourceImage(null); setRoomDimensions(EMPTY_ROOM_DIMENSIONS); setRoomDimensionsError(null); setFailedRestyle(null); setCurrentEntryId(null); }}>
                    Replace Photo
                  </Button>
                </div>
              </div>
            ) : (
              <div
                className={cn(
                  "flex flex-col items-center justify-center w-full aspect-[4/3] border-2 border-dashed rounded-xl transition-all duration-300 group bg-card",
                  isDragActive ? "border-primary bg-primary/5 scale-[1.02]" : "border-border hover:border-primary/40 hover:bg-muted/30",
                  isUploading ? "pointer-events-none opacity-80 cursor-default" : "cursor-pointer"
                )}
                onClick={() => !isUploading && fileInputRef.current?.click()}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                {isUploading ? (
                  <div className="flex flex-col items-center gap-4">
                    <Loader2 className="w-6 h-6 text-primary animate-spin" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Uploading...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3 group-hover:scale-105 transition-transform duration-500 pointer-events-none">
                    <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center shadow-sm mb-2 group-hover:shadow-md transition-shadow">
                      <Upload className="w-5 h-5 text-foreground/70" strokeWidth={1.5} />
                    </div>
                    <span className="text-sm font-semibold text-foreground">Drop or click to upload</span>
                    <span className="text-[10px] uppercase tracking-widest text-muted-foreground font-medium">JPEG, PNG, WEBP (Max 20MB)</span>
                  </div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept="image/*"
                  onChange={handleFileSelect}
                />
              </div>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Start with a photo of your room. We preserve its architecture and camera view, clear existing movable furniture and decor rather than preserving or matching them, and furnish only with catalog products that have usable references.
            </p>
            {sourceImage && !failedSavedDesign && <FitConceptNotice />}
          </section>

          <section className="rounded-xl border border-border bg-muted/20 p-4 sm:p-5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">North + Neighbor house style</p>
            <h2 className="mt-1 font-serif text-xl text-foreground">Earthy Modern</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">Grounded modern structure, tactile natural materials, tailored comfort, and restrained earthy contrast.</p>
          </section>

          {sourceImage && (
            <section className="space-y-4 rounded-xl border border-border bg-muted/20 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/80">Room measurements</h2>
                  <p id="room-dimensions-help" className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Optional — add all three measurements in feet for more realistic furniture scale.
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-border bg-card px-2.5 py-1 text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
                  Optional
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {ROOM_DIMENSION_FIELDS.map(({ key, label, min, max }) => (
                  <label key={key} className="grid gap-1.5 text-xs font-semibold text-foreground">
                    {label}
                    <div className="relative">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={min}
                        max={max}
                        step="0.1"
                        value={roomDimensions[key]}
                        onChange={(event) => {
                          setRoomDimensions(current => ({ ...current, [key]: event.target.value }));
                          setRoomDimensionsError(null);
                          setFailedRestyle(null);
                        }}
                        aria-describedby="room-dimensions-help"
                        aria-invalid={roomDimensionsError ? true : undefined}
                        className={cn(
                          "h-10 w-full rounded-lg border bg-card px-3 pr-8 text-sm font-normal text-foreground outline-none transition-colors placeholder:text-muted-foreground",
                          roomDimensionsError ? "border-destructive focus:ring-2 focus:ring-destructive/20" : "border-border focus:border-primary focus:ring-2 focus:ring-primary/20",
                        )}
                        placeholder="—"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        ft
                      </span>
                    </div>
                  </label>
                ))}
              </div>
              {roomDimensionsError && (
                <p role="alert" className="text-xs font-medium text-destructive">{roomDimensionsError}</p>
              )}
            </section>
          )}

          {/* Step 2: Room Type */}
          <section className="space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold shadow-sm">2</div>
              <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/80">Room Type</h2>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {ROOM_TYPES.map(roomType => (
                <button
                  key={roomType.id}
                  onClick={() => { setSelectedRoomType(roomType.id); setFailedRestyle(null); }}
                  className={cn(
                    "group relative flex flex-col text-left transition-all duration-300 ease-out outline-none overflow-hidden rounded-xl border bg-card p-4",
                    selectedRoomType === roomType.id
                      ? "ring-2 ring-primary shadow-lg scale-[1.02] border-transparent bg-primary/5"
                      : "border-border shadow-sm hover:shadow-md hover:border-muted-foreground/30"
                  )}
                >
                  <div className="font-serif text-sm text-foreground leading-tight">{roomType.label}</div>
                  {selectedRoomType === roomType.id && (
                    <div className="absolute top-3 right-3 text-primary">
                      <Check className="w-3 h-3" strokeWidth={3} />
                    </div>
                  )}
                </button>
              ))}
            </div>
          </section>

        </div>

        {/* Action Bottom Bar */}
        <div className="fixed lg:sticky bottom-0 inset-x-0 lg:inset-auto p-6 border-t border-border bg-card/90 backdrop-blur-md z-30">
          {generationCooldown && retrySecondsRemaining > 0 && !failedRestyle && (
            <p role="status" className="mb-3 text-center text-[10px] font-bold uppercase tracking-widest text-amber-700">
              {generationCooldown.message} Retry available in {formatRetryWait(retrySecondsRemaining)}.
            </p>
          )}
          <Button
            className="w-full h-14 text-sm font-bold tracking-widest uppercase shadow-[0_8px_20px_-8px_rgba(var(--primary),0.6)] hover:shadow-[0_8px_24px_-4px_rgba(var(--primary),0.8)] transition-all"
            size="lg"
            onClick={handleGenerate}
            disabled={isGenerating || regeneratingId !== null || retrySecondsRemaining > 0 ||
              (!failedSavedDesign && (!sourceImage || !selectedRoomType))}
          >
            {isGenerating ? (
              <span className="flex items-center gap-3">
                <Loader2 className="w-4 h-4 animate-spin" /> {activeRestyleJob?.progress ?? (pendingRestyleSubmission ? 'Reconnecting to redesign...' : 'Starting redesign...')}
              </span>
            ) : retrySecondsRemaining > 0 ? (
              `Retry in ${formatRetryWait(retrySecondsRemaining)}`
            ) : (
              failedSavedDesign ? "Start New Catalog Redesign" : "Redesign My Room"
            )}
          </Button>
        </div>
      </aside>

      {/* MAIN VIEWER */}
      <main ref={mainViewerRef} className="flex-1 flex flex-col min-h-[800px] lg:min-h-0 lg:h-[100dvh] bg-muted/30 relative z-10 overflow-hidden">
        
        {/* Drafting Grid Background */}
        <div className="absolute inset-0 pointer-events-none opacity-20">
          <svg width="100%" height="100%">
            <defs>
              <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 0 10 L 40 10 M 10 0 L 10 40" fill="none" stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.5" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" />
          </svg>
        </div>

        <div className="flex-1 min-h-0 p-4 sm:p-6 lg:p-10 flex flex-col relative overflow-x-hidden overflow-y-auto items-center justify-center">
           
           {isGenerating ? (
             <div className="flex-1 flex flex-col items-center justify-center text-center space-y-8 relative z-10 animate-in fade-in zoom-in-95 duration-700 p-4">
               <div className="relative">
                  <div className="w-24 h-24 rounded-full border border-primary/20 flex items-center justify-center relative shadow-inner bg-card">
                     <div className="absolute inset-0 rounded-full border-t-2 border-primary animate-spin" style={{ animationDuration: '2s' }} />
                     <div className="absolute inset-3 rounded-full border-r-2 border-primary/40 animate-spin" style={{ animationDuration: '3s', animationDirection: 'reverse' }} />
                     <Loader2 className="w-5 h-5 text-primary animate-spin" />
                  </div>
               </div>
               <div className="space-y-3 max-w-sm mx-auto">
                 <h3 className="text-3xl font-serif tracking-tight text-foreground">Synthesizing Design</h3>
                 <p className="text-[11px] text-muted-foreground leading-relaxed uppercase tracking-widest font-semibold">
                    {activeRestyleJob?.progress ?? (pendingRestyleSubmission ? 'Reconnecting to your saved redesign request.' : 'Applying the North + Neighbor design rules.')}<br />
                   You can safely close this page — your redesign will resume here when you return.
                 </p>
                  <CatalogWarningList warnings={activeRestyleJob?.catalogWarnings} className="text-left" />
               </div>
             </div>
            ) : failedRestyle ? (
              <div className="relative z-10 w-full max-w-lg rounded-2xl border border-amber-200 bg-card p-7 text-center shadow-2xl animate-in fade-in zoom-in-95 duration-300">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                  <ImageIcon className="h-6 w-6" strokeWidth={1.5} />
                </div>
                <h3 className="mt-5 font-serif text-3xl text-foreground">Transformation Paused</h3>
                <p role="alert" className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
                  {failedRestyle.message}
                </p>
                <CatalogWarningList warnings={failedRestyle.catalogWarnings} className="mt-4 text-left" />
                {failedRestyle.sourceImage.previewUrl && (
                  <img src={failedRestyle.sourceImage.previewUrl} alt="Uploaded photo" className="mt-5 h-auto w-full rounded-lg object-contain" />
                )}
                {failedSavedDesign && (
                  <>
                    <FitConceptNotice className="mt-5 text-left" />
                    <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                      Start a separate redesign using this uploaded photo for architecture and camera angle only.
                      Existing movable furniture and decor will be cleared, and only catalog products with
                      verified image references will be used. This failed job will remain unchanged.
                    </p>
                  </>
                )}
                {failedRestyle.isRateLimited && (
                  <p className="mt-3 text-[10px] font-bold uppercase tracking-widest text-amber-700">
                    {retrySecondsRemaining > 0
                      ? `Your room details are saved. Retry available in ${formatRetryWait(retrySecondsRemaining)}.`
                      : 'Your room details are saved and ready to retry.'}
                  </p>
                )}
                <Button
                  className="mt-6 h-11 min-w-48 uppercase tracking-widest text-[10px] font-bold"
                  onClick={failedSavedDesign ? handleStartFreshRedesign : handleRetryRestyle}
                  disabled={isGenerating || regeneratingId !== null || retrySecondsRemaining > 0 ||
                    Boolean(failedRestyle.sourceJobId && !failedSavedDesign)}
                >
                  {isGenerating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {retrySecondsRemaining > 0
                    ? `Retry in ${formatRetryWait(retrySecondsRemaining)}`
                    : failedSavedDesign ? 'Start New Catalog Redesign'
                    : failedRestyle.sourceJobId ? 'Loading saved photo…' : 'Retry Transformation'}
                </Button>
              </div>
            ) : currentEntryId ? (() => {
             const libraryDesign = savedDesigns.find(design => `saved-${design.id}` === currentEntryId);
             const entry: HistoryEntry | undefined = history.find(e => e.id === currentEntryId) ??
               (libraryDesign?.status === 'completed' && libraryDesign.sourceUrl &&
                 libraryDesign.outputUrl && libraryDesign.outputStorageKey ? {
                   id: currentEntryId,
                   sourceStorageKey: libraryDesign.sourceStorageKey,
                   sourceToken: '',
                   sourcePreviewUrl: libraryDesign.sourceUrl,
                   styleLabel: 'Earthy Modern',
                   result: {
                     outputUrl: libraryDesign.outputUrl,
                     outputStorageKey: libraryDesign.outputStorageKey,
                     reviewStatus: 'approved',
                   },
                 } : undefined);
             if (!entry) return null;
              const savedDesign = libraryDesign ?? savedDesigns.find((design) => `job-${design.id}` === entry.id);
             return (
                <div className="w-full min-h-full flex flex-col relative z-10 animate-in fade-in zoom-in-[0.98] duration-700">
                 <div className="absolute top-0 right-0 z-20 flex gap-3">
                   {savedDesign && (
                     <Button
                       variant="outline"
                       size="sm"
                       className="uppercase tracking-widest text-[10px] font-bold bg-background/80 backdrop-blur border-border/50 shadow-sm hover:bg-background h-9 px-4"
                       disabled={regeneratingId !== null || Boolean(activeRestyleJob)}
                       onClick={() => void handleRegenerateDesign(savedDesign)}
                     >
                       {regeneratingId === savedDesign.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                       Regenerate Design
                     </Button>
                   )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="uppercase tracking-widest text-[10px] font-bold bg-background/80 backdrop-blur border-border/50 shadow-sm hover:bg-background h-9 px-4"
                      onClick={() => {
                        void downloadJpeg(entry.result.outputUrl, `north-neighbor-redesign-${entry.id}.png`)
                          .catch(() => toast.error('Could not download the redesign. Please try again.'));
                      }}
                    >
                      <Download className="w-4 h-4 mr-2" /> Download Full Quality
                    </Button>
                    {entry.result.shopToken && (
                       <Button size="sm" className="uppercase tracking-widest text-[10px] font-bold shadow-sm h-9 px-4" onClick={() => setShopEntryId(entry.id)}>
                         <ShoppingBag className="w-4 h-4 mr-2" /> Shop This Look
                       </Button>
                   )}
                 </div>
                  <FitConceptNotice className="mx-auto w-full max-w-[1400px]" />
                  <div className="flex-1 flex items-center justify-center w-full mt-14 lg:mt-12 py-4">
                    <div className="w-full max-w-[1400px] mx-auto rounded-xl ring-1 ring-border/50 bg-card">
                     <CompareSlider before={entry.sourcePreviewUrl} after={entry.result.outputUrl} />
                   </div>
                 </div>
                  <CatalogWarningList
                    warnings={entry.result.catalogWarnings?.length
                      ? entry.result.catalogWarnings
                      : savedDesign?.catalogWarnings}
                    className="mx-auto mb-5 w-full max-w-[1400px]"
                  />
               </div>
             );
           })() : sourceImage ? (
             <div className="flex-1 flex flex-col items-center justify-center relative z-10 animate-in fade-in duration-500 w-full max-w-5xl mx-auto p-4">
               <div className="relative w-full rounded-2xl overflow-hidden border border-border/50 shadow-2xl bg-card ring-1 ring-black/5">
                 <img src={sourceImage.previewUrl} alt="Ready" className="block h-auto w-full object-contain opacity-90" />
                 <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex flex-col justify-end p-6 lg:p-10">
                    <div className="bg-background/95 backdrop-blur-md px-5 py-3 lg:px-6 lg:py-4 rounded-xl border border-white/10 shadow-xl flex items-center gap-4 self-start">
                      <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.8)] animate-pulse" />
                      <p className="text-xs lg:text-sm font-bold uppercase tracking-widest text-foreground">Source Image Locked</p>
                    </div>
                 </div>
               </div>
             </div>
           ) : (
             <div className="flex-1 flex items-center justify-center relative z-10 animate-in fade-in duration-700">
               <div className="text-center space-y-6 max-w-sm px-4">
                 <div className="w-24 h-24 rounded-full bg-card mx-auto flex items-center justify-center border border-border shadow-sm ring-1 ring-black/5">
                   <ImageIcon className="w-8 h-8 text-muted-foreground/40" strokeWidth={1.5} />
                 </div>
                 <div className="space-y-3">
                    <h3 className="font-serif text-3xl lg:text-4xl text-foreground">Awaiting Canvas</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Begin by uploading a photo of your space and choosing the room type. North + Neighbor&apos;s design rules direct the redesign automatically.
                    </p>
                 </div>
               </div>
             </div>
           )}

        </div>

        {/* HISTORY STRIP */}
        <div className="h-36 lg:h-44 border-t border-border bg-card/90 backdrop-blur shrink-0 flex flex-col relative z-20 shadow-[0_-4px_24px_rgba(0,0,0,0.02)]">
          <div className="px-6 py-3 border-b border-border flex justify-between items-center bg-muted/30">
             <h3 className="text-[10px] font-bold uppercase tracking-widest text-foreground/80 flex items-center gap-2">
               Project History
             </h3>
             <span className="text-[10px] font-bold text-muted-foreground bg-background px-2 py-1 rounded shadow-sm border border-border">{history.length} {history.length === 1 ? 'Design' : 'Designs'}</span>
          </div>
          <div className="flex-1 overflow-x-auto p-4 lg:p-5 flex gap-4 items-center custom-scrollbar">
             {history.length === 0 && restoreStatus === 'restoring' && hasPersistedHistory ? (
                <div className="h-full w-full flex items-center justify-center gap-3">
                  <Loader2 className="w-4 h-4 text-primary animate-spin" />
                  <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-widest">Restoring your designs…</p>
                </div>
             ) : history.length === 0 && restoreStatus === 'error' ? (
                <div className="h-full w-full flex items-center justify-center gap-4">
                  <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-widest">Couldn't restore designs</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="uppercase tracking-widest text-[10px] font-bold h-8 px-4"
                    onClick={() => runRestore()}
                  >
                    Retry
                  </Button>
                </div>
             ) : history.length === 0 ? (
                <div className="h-full w-full flex items-center justify-center">
                  <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-widest opacity-50">No designs generated yet</p>
                </div>
             ) : (
                history.map(entry => (
                   <div
                      key={entry.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`View ${entry.styleLabel} design`}
                      className={cn(
                         "relative h-full aspect-[4/3] rounded-lg overflow-hidden border-2 transition-all shrink-0 group shadow-sm bg-card cursor-pointer",
                         currentEntryId === entry.id ? "border-primary shadow-[0_4px_16px_rgba(var(--primary),0.2)] scale-[1.02]" : "border-border hover:border-foreground/30 hover:shadow-md"
                      )}
                      onClick={() => setCurrentEntryId(entry.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCurrentEntryId(entry.id); } }}
                   >
                      <img src={entry.result.outputUrl} alt="Generated" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent pt-10 pb-2 px-3 text-left">
                         <p className="text-[10px] font-bold text-white/95 uppercase tracking-widest truncate">{entry.styleLabel}</p>
                      </div>
                      {currentEntryId === entry.id && (
                        <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-primary shadow-[0_0_8px_rgba(var(--primary),1)] ring-2 ring-white/50" />
                      )}
                      <button
                        type="button"
                        aria-label={`Delete ${entry.styleLabel} design`}
                        title="Delete design"
                        className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-black/60 backdrop-blur-sm text-white/90 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-black/80 hover:text-white shadow-sm"
                        onClick={(e) => { e.stopPropagation(); handleDeleteEntry(entry.id); }}
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={2.5} />
                      </button>
                   </div>
                ))
             )}
          </div>
        </div>
      </main>
    </div>
  );
}

function App() {
  const [showDraft, setShowDraft] = useState(
    () => !window.location.search.includes('atelier=1') && window.location.hash !== '#catalog',
  );
  const customerPath = window.location.pathname.replace(/\/+$/, '');
  const customerRoot = `${import.meta.env.BASE_URL}customer`.replace(/\/+$/, '');
  const imageGenBase = import.meta.env.BASE_URL.replace(/\/+$/, '');
  const adminCatalogPath = `${imageGenBase}/admin/catalog` || '/admin/catalog';
  const adminCatalogRoute = window.location.pathname.replace(/\/+$/, '') === adminCatalogPath;
  const customerRoute = customerPath === customerRoot || customerPath === `${customerRoot}/start`;
  const budgetPreviewRoute = customerPath === `${customerRoot}/budget-preview`;
  const designPreviewRoute = customerPath === `${customerRoot}/design-preview` ||
    customerPath === `${customerRoot}/design-preview/intake` || customerPath === `${customerRoot}/design-preview/plan`;
  useEffect(() => {
    if (adminCatalogRoute) document.title = 'North + Neighbor | Internal Product Catalog';
    if (customerRoute) document.title = 'North + Neighbor | Image Studio';
    if (budgetPreviewRoute) document.title = 'North + Neighbor | Room Budget Preview';
    if (designPreviewRoute) document.title = 'North + Neighbor | Design My Room Preview';
  }, [customerRoute, budgetPreviewRoute, designPreviewRoute]);
  if (adminCatalogRoute) {
    return (
      <QueryClientProvider client={queryClient}>
        <CatalogPage onBack={() => { window.location.href = `${imageGenBase}/?atelier=1`; }} />
        <Toaster position="top-center" theme="light" className="font-sans uppercase tracking-widest text-[10px] font-bold" />
      </QueryClientProvider>
    );
  }
  if (designPreviewRoute) return <DesignFirstPreview />;
  if (budgetPreviewRoute) return <RoomBudgetPreview />;
  if (customerRoute) return <CustomerProjects freshStart={customerPath.endsWith('/start')} />;
  if (window.location.search.includes('draft=1') || window.location.search.includes('studio=1')) return <DraftStudio />;
  if (showDraft) return <DraftReview onOpenStudio={() => setShowDraft(false)} />;
  return (
    <QueryClientProvider client={queryClient}>
      <a href={`${import.meta.env.BASE_URL}?draft=1`} data-testid="link-generate-draft"
        style={{ position: 'fixed', right: 12, bottom: 12, zIndex: 50, padding: '8px 12px', background: '#292923', color: '#f6f1e4', borderRadius: 8, fontSize: 13 }}>Generate draft</a>
      <MainStudio />
      <Toaster position="top-center" theme="light" className="font-sans uppercase tracking-widest text-[10px] font-bold" />
    </QueryClientProvider>
  );
}

export default App;
