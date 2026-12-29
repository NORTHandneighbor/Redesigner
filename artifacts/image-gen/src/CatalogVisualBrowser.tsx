import { useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogItem } from '@workspace/api-client-react';
import { Archive, ArrowUpRight, Box, Image as ImageIcon, Pencil, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { ROOM_TYPE_OPTIONS } from './catalogOptions';
import { cn, Button } from './components/ui';

type StatusFilter = 'active' | 'archived' | 'all';

function dimensions(item: CatalogItem): string | null {
  const values = [
    item.widthIn != null ? `${item.widthIn}″ W` : '',
    item.depthIn != null ? `${item.depthIn}″ D` : '',
    item.heightIn != null ? `${item.heightIn}″ H` : '',
    item.diameterIn != null ? `${item.diameterIn}″ diameter` : '',
  ].filter(Boolean);
  return values.length ? values.join(' · ') : item.dimensionsNote || null;
}

function money(item: CatalogItem): string | null {
  if (item.price == null) return null;
  const currency = item.importMetadata?.currency?.toUpperCase() || 'USD';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(item.price);
  } catch {
    return `${currency} ${item.price}`;
  }
}

function productImages(item: CatalogItem): string[] {
  return [...new Set([
    item.imageUrl,
    item.externalImageUrl,
    ...(item.externalImageUrls ?? []),
    ...(item.extraImageUrls ?? []),
  ].filter((value): value is string => Boolean(value)))];
}

export function CatalogVisualBrowser({
  items,
  onEdit,
  onDelete,
  onArchive,
  archivePending = false,
  actionsDisabled = false,
}: {
  items: CatalogItem[];
  onEdit: (item: CatalogItem) => void;
  onDelete: (item: CatalogItem) => void;
  onArchive: (item: CatalogItem, archived: boolean) => void;
  archivePending?: boolean;
  actionsDisabled?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [retailer, setRetailer] = useState('all');
  const [room, setRoom] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [selected, setSelected] = useState<CatalogItem | null>(null);
  const [imageIndex, setImageIndex] = useState(0);
  const detailRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const categories = useMemo(() => [...new Set(items.map((item) => item.category).filter(Boolean))].sort(), [items]);
  const retailers = useMemo(() => [...new Set(items.map((item) => item.retailer).filter((value): value is string => Boolean(value)))].sort(), [items]);
  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return items.filter((item) => {
      const isArchived = Boolean(item.archivedAt);
      if (status === 'active' && isArchived) return false;
      if (status === 'archived' && !isArchived) return false;
      if (category !== 'all' && item.category !== category) return false;
      if (retailer !== 'all' && item.retailer !== retailer) return false;
      if (room !== 'all' && !(item.roomTypes ?? []).includes(room)) return false;
      if (!needle) return true;
      return [
        item.name, item.retailer, item.brand, item.id, item.importMetadata?.sku,
      ].some((value) => value?.toLocaleLowerCase().includes(needle));
    });
  }, [items, search, category, retailer, room, status]);

  useEffect(() => {
    if (!selected) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    detailRef.current?.querySelector<HTMLElement>('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null);
      if (event.key === 'Tab' && detailRef.current) {
        const focusable = Array.from(detailRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
    };
  }, [selected]);

  const selectItem = (item: CatalogItem) => {
    setSelected(item);
    setImageIndex(0);
  };

  const selectedImages = selected ? productImages(selected) : [];
  const selectedMeta = selected?.importMetadata;
  const currentIsArchived = Boolean(selected?.archivedAt);

  return (
    <section className="nn-catalog-browser mt-10" aria-label="Saved product records">
      <div className="nn-catalog-toolbar">
        <div className="nn-catalog-search">
          <Search aria-hidden="true" size={17} />
          <input
            aria-label="Search products"
            data-testid="input-catalog-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, retailer, brand or SKU"
          />
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch('')}><X size={15} /></button>}
        </div>
        <select aria-label="Filter by category" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="all">Every category</option>
          {categories.map((value) => <option key={value} value={value}>{value.replace(/-/g, ' ')}</option>)}
        </select>
        <select aria-label="Filter by retailer" value={retailer} onChange={(event) => setRetailer(event.target.value)}>
          <option value="all">Every retailer</option>
          {retailers.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <select aria-label="Filter by room" value={room} onChange={(event) => setRoom(event.target.value)}>
          <option value="all">Every room</option>
          {ROOM_TYPE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </div>

      <div className="nn-catalog-results-bar">
        <div className="nn-catalog-status-tabs" role="group" aria-label="Record status">
          {(['active', 'archived', 'all'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>
              {value === 'all' ? 'All records' : value}
            </button>
          ))}
        </div>
        <span data-testid="text-catalog-result-count">{visible.length} {visible.length === 1 ? 'record' : 'records'}</span>
      </div>

      {visible.length ? (
        <div className="nn-catalog-grid">
          {visible.map((item, index) => {
            const image = productImages(item)[0];
            const archived = Boolean(item.archivedAt);
            return (
              <article className="nn-catalog-card group" key={item.id} data-testid={`card-catalog-item-${item.id}`} style={{ animationDelay: `${Math.min(index * 35, 280)}ms` }}>
                <button type="button" className="nn-catalog-card-image" onClick={() => selectItem(item)} aria-label={`View details for ${item.name}`}>
                  {image ? <img src={image} alt="" loading="lazy" /> : <span className="nn-catalog-no-image"><ImageIcon size={23} /> No image recorded</span>}
                  <span className={cn('nn-record-state', archived ? 'is-archived' : '')}>{archived ? 'Archived' : 'Active'}</span>
                </button>
                <div className="nn-catalog-card-copy">
                  <div className="nn-card-kicker">{item.retailer || 'Retailer not recorded'}{item.brand ? ` · ${item.brand}` : ''}</div>
                  <h3 className="m-0"><button type="button" className="nn-card-title" onClick={() => selectItem(item)}>{item.name}</button></h3>
                  <div className="nn-card-bottom">
                    <span>{item.productSubcategory || item.category}</span>
                    <strong>{money(item) || 'Price not recorded'}</strong>
                  </div>
                  <div className={cn('nn-card-verification', item.imageVerification?.eligibleForRedesign ? 'is-ready' : '')}>
                    <span>Image record: {(item.imageVerification?.status ?? 'missing').replace(/^./, (letter) => letter.toUpperCase())}</span>
                    <span>{item.imageVerification?.eligibleForRedesign ? 'Reference ready' : 'Not eligible for redesign'}</span>
                    {item.imageVerification?.errors?.length ? <small>{item.imageVerification.errors.join(' ')}</small> : null}
                  </div>
                  <div className="nn-card-actions">
                    <Button size="sm" variant="outline" disabled={actionsDisabled} onClick={() => selectItem(item)}>Details</Button>
                    <Button size="sm" variant="ghost" disabled={actionsDisabled} onClick={() => onEdit(item)} aria-label={`Edit ${item.name}`}><Pencil size={15} /></Button>
                    <Button size="sm" variant="ghost" disabled={actionsDisabled || archivePending} onClick={() => onArchive(item, !archived)} aria-label={`${archived ? 'Restore' : 'Archive'} ${item.name}`}>
                      {archived ? <RotateCcw size={15} /> : <Archive size={15} />}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={actionsDisabled} onClick={() => onDelete(item)} aria-label={`Delete ${item.name}`} title="Delete"><Trash2 size={15} /></Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="nn-catalog-empty" data-testid="empty-catalog-results">
          <span className="nn-empty-mark"><Box size={22} /></span>
          <h2>{items.length ? 'No records match this view' : 'Your product archive starts here'}</h2>
          <p>{items.length ? 'Try widening a filter or searching another name.' : 'Saved products will appear here, with their source details and image record.'}</p>
          {items.length > 0 && <Button variant="outline" onClick={() => { setSearch(''); setCategory('all'); setRetailer('all'); setRoom('all'); setStatus('all'); }}>Clear filters</Button>}
        </div>
      )}

      {selected && (
        <div className="nn-detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
          <section ref={detailRef} className="nn-detail-panel" role="dialog" aria-modal="true" aria-labelledby="catalog-detail-title" data-testid="catalog-item-detail">
            <header className="nn-detail-header">
              <div><span className="nn-detail-eyebrow">North + Neighbor · Internal record</span><h2 id="catalog-detail-title">{selected.name}</h2></div>
              <button type="button" className="nn-detail-close" aria-label="Close product details" onClick={() => setSelected(null)}><X size={20} /></button>
            </header>
            <div className="nn-detail-content">
              <div className="nn-detail-gallery">
                <div className="nn-detail-main-image">
                  {selectedImages[imageIndex] ? <img src={selectedImages[imageIndex]} alt={`${selected.name} image ${imageIndex + 1}`} /> : <span className="nn-catalog-no-image"><ImageIcon size={26} /> No image recorded</span>}
                </div>
                {selectedImages.length > 1 && <div className="nn-detail-thumbs" aria-label="Product image gallery">
                  {selectedImages.map((src, index) => <button key={`${src}-${index}`} type="button" aria-label={`Show image ${index + 1}`} aria-pressed={imageIndex === index} onClick={() => setImageIndex(index)}><img src={src} alt="" /></button>)}
                </div>}
              </div>
              <div className="nn-detail-facts">
                <div className="nn-detail-price">{money(selected) || 'Price not recorded'} <small>{selectedMeta?.currency ? `Recorded ${selectedMeta.currency.toUpperCase()}` : 'USD unless noted'}</small></div>
                <dl className="nn-fact-list">
                  <Fact label="Retailer / brand" value={[selected.retailer, selected.brand].filter(Boolean).join(' · ')} />
                  <Fact label="Category" value={[selected.category, selected.productSubcategory].filter(Boolean).join(' · ')} />
                  <Fact label="Dimensions" value={dimensions(selected)} />
                  <Fact label="Dimension provenance" value={selected.measurementSource || selectedMeta?.dimensionSource || selectedMeta?.dimensionDetails} />
                  <Fact label="Rooms" value={selected.roomTypes?.map((value) => ROOM_TYPE_OPTIONS.find((option) => option.id === value)?.label ?? value).join(', ')} />
                  <Fact label="Material" value={selectedMeta?.material} />
                  <Fact label="Color" value={selectedMeta?.color} />
                  <Fact label="Selected size" value={selectedMeta?.size} />
                  <Fact label="Selected configuration" value={selectedMeta?.configurationVariant} />
                  <Fact label="SKU" value={selectedMeta?.sku} />
                  <Fact label="Recorded availability" value={selectedMeta?.availability} />
                  <Fact label="Variant record status" value={selectedMeta ? selectedMeta.variantStatus === 'verified' ? 'Imported variant marked verified' : selectedMeta.variantStatus === 'unverified' ? 'Unverified variant facts' : 'No URL variant specified' : 'No import provenance recorded — legacy catalog row'} />
                  <Fact label="Available sizes / configurations" value={selected.availableVariants?.join(' · ')} />
                  <Fact label="Style tags" value={selected.styleTags?.join(' · ')} />
                  <Fact label="Notes" value={selected.notes} />
                  <Fact label="Record ID" value={selected.id} />
                  <Fact label="Created" value={selected.createdAt ? new Date(selected.createdAt).toLocaleString() : null} />
                </dl>
                <div className="nn-source-block">
                  <h3>Source identity & URLs</h3>
                  <UrlFact label={selectedMeta ? 'Original URL (immutable)' : 'Source URL (legacy row)'} value={selectedMeta?.originalUrl || selected.shopUrl} />
                  <UrlFact label="Cleaned variant URL" value={selectedMeta?.productUrl} />
                  <UrlFact label="Canonical URL" value={selectedMeta?.canonicalUrl} />
                  <p>Links are recorded source data; no shopping or affiliate link has been verified here.</p>
                  {selectedMeta?.selectedOptions && Object.keys(selectedMeta.selectedOptions).length > 0 && (
                    <Fact label="URL selections recorded" value={Object.entries(selectedMeta.selectedOptions).map(([key, value]) => `${key}: ${value}`).join(' · ')} />
                  )}
                </div>
                <div className="nn-detail-footer">
                  <Button variant="outline" onClick={() => { setSelected(null); onEdit(selected); }}><Pencil size={15} /> Edit record</Button>
                  <Button variant="outline" disabled={archivePending} onClick={() => { onArchive(selected, !currentIsArchived); setSelected(null); }}>
                    {currentIsArchived ? <RotateCcw size={15} /> : <Archive size={15} />}{currentIsArchived ? 'Restore' : 'Archive'}
                  </Button>
                  <Button variant="ghost" className="text-destructive" onClick={() => { setSelected(null); onDelete(selected); }}><Trash2 size={15} /> Delete</Button>
                  <a href={selectedMeta?.productUrl || selected.shopUrl} target="_blank" rel="noreferrer" className="nn-source-open">Open recorded URL <ArrowUpRight size={14} /></a>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function Fact({ label, value }: { label: string; value?: string | null }) {
  return <div className="nn-fact"><dt>{label}</dt><dd>{value || <span className="nn-unknown">Not recorded</span>}</dd></div>;
}

function UrlFact({ label, value }: { label: string; value?: string | null }) {
  return <div className="nn-url-fact"><span>{label}</span>{value ? <a href={value} target="_blank" rel="noreferrer">{value}<ArrowUpRight size={12} /></a> : <em>Not recorded</em>}</div>;
}