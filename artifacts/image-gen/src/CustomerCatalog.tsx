import { useEffect, useMemo, useState } from 'react';
import {
  CATALOG_TAXONOMY, categoriesForRoom, catalogFacets, classifyProduct, filterCatalog,
  type BrowseProduct, type CatalogFilters,
} from '@workspace/catalog-browser';
import { btn, ghost, img } from './draftUi';
import { CatalogFilterSheet } from './CatalogFilterSheet';
import './customerCatalog.css';
import { RoomBudgetSelector, RoomBudgetEstimate } from './RoomBudgetSelector';
import { recommendRoomBudget, money, type RoomBudgetSettings } from './roomBudget';
import { productAllowedForCustomerChanges } from '@workspace/catalog-browser';

const PAGE = 24;
const COMPACT_PAGE = 6;
const isCompact = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;
const ROOMS = ['living-room', 'bedroom', 'dining-room', 'kitchen', 'bathroom', 'home-office', 'entryway', 'outdoor'];
const label = (s: string) => s.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const NUMS = [
  ['minPrice', 'Min price'], ['maxPrice', 'Max price'],
  ['minWidthIn', 'Min width (in)'], ['maxWidthIn', 'Max width (in)'],
  ['minDepthIn', 'Min depth (in)'], ['maxDepthIn', 'Max depth (in)'],
  ['minHeightIn', 'Min height (in)'], ['maxHeightIn', 'Max height (in)'],
] as const;
type NumKey = (typeof NUMS)[number][0];
const EMPTY_NUMS = Object.fromEntries(NUMS.map(([k]) => [k, ''])) as Record<NumKey, string>;

type Props = {
  products: readonly BrowseProduct[]; pickedIds: readonly string[]; maxPick: number;
  onToggle: (id: string) => void; roomType: string; onRoomTypeChange: (value: string) => void;
  changeCategories?: readonly string[]; showRoomTypeSelector?: boolean;
  budget?: RoomBudgetSettings; onBudgetChange?: (value: RoomBudgetSettings) => void;
  budgetProducts?: readonly BrowseProduct[]; compactMobile?: boolean;
  onContinueToDetails?: () => void; canContinueToDetails?: boolean;
};

export function CustomerCatalog({ products, pickedIds, maxPick, onToggle, roomType, onRoomTypeChange, changeCategories = [], showRoomTypeSelector = true, budget, onBudgetChange, budgetProducts, compactMobile = false, onContinueToDetails, canContinueToDetails = true }: Props) {
  const [compact, setCompact] = useState(() => compactMobile && isCompact());
  useEffect(() => {
    if (!compactMobile) { setCompact(false); return; }
    const mq = window.matchMedia('(max-width: 639px)');
    const f = () => setCompact(mq.matches); f();
    mq.addEventListener('change', f); return () => mq.removeEventListener('change', f);
  }, [compactMobile]);
  const PAGE_SIZE = compact ? COMPACT_PAGE : PAGE;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [subcategory, setSubcategory] = useState('all');
  const [facet, setFacet] = useState({ color: 'all', style: 'all', brand: 'all', material: 'all' });
  const [nums, setNums] = useState(EMPTY_NUMS);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [compareId, setCompareId] = useState<string | null>(null);

  const errors = useMemo(() => {
    const e: Partial<Record<NumKey, string>> = {};
    const val: Partial<Record<NumKey, number>> = {};
    for (const [k] of NUMS) {
      const raw = nums[k].trim();
      if (!raw) continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) e[k] = 'Enter a number of 0 or more.';
      else val[k] = n;
    }
    for (const base of ['Price', 'WidthIn', 'DepthIn', 'HeightIn']) {
      const lo = `min${base}` as NumKey, hi = `max${base}` as NumKey;
      if (val[lo] !== undefined && val[hi] !== undefined && val[lo]! > val[hi]!) {
        e[hi] = 'Maximum must be at least the minimum.'; delete val[lo]; delete val[hi];
      }
    }
    for (const k of Object.keys(e) as NumKey[]) delete val[k];
    return { e, val };
  }, [nums]);

  const filters: CatalogFilters = useMemo(() => ({
    query, category: category as CatalogFilters['category'], subcategory,
    ...Object.fromEntries(Object.entries(facet).filter(([, v]) => v !== 'all')), ...errors.val,
  }), [query, category, subcategory, facet, errors.val]);

  const facets = useMemo(() => catalogFacets(products), [products]);
  const filtered = useMemo(() => filterCatalog(products, filters, roomType), [products, filters, roomType]);
  const budgetResult = useMemo(() => budget ? recommendRoomBudget(filtered, budgetProducts ?? products, pickedIds, roomType, budget) : null, [filtered, products, budgetProducts, pickedIds, roomType, budget]);
  const matches = [...(budgetResult?.products ?? filtered)].sort((a, b) =>
    Number(productAllowedForCustomerChanges(b, changeCategories)) -
    Number(productAllowedForCustomerChanges(a, changeCategories)));
  const cats = useMemo(() => categoriesForRoom(roomType), [roomType]);
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of products) { const c = classifyProduct(p).browseCategory; m[c] = (m[c] ?? 0) + 1; }
    return m;
  }, [products]);
  const subs = CATALOG_TAXONOMY.find((c) => c.id === category)?.subcategories ?? [];
  const filterKey = JSON.stringify(filters);
  useEffect(() => { setShown(PAGE_SIZE); }, [filterKey, roomType, PAGE_SIZE]);
  useEffect(() => { if (compareId) document.getElementById(`budget-option-${compareId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [compareId, shown]);

  const active = query || category !== 'all' || Object.values(facet).some((v) => v !== 'all') || Object.values(nums).some((v) => v.trim());
  const filterCount = Object.values(facet).filter((v) => v !== 'all').length + Object.values(nums).filter((v) => v.trim()).length;
  const reset = () => { setQuery(''); setCategory('all'); setSubcategory('all'); setFacet({ color: 'all', style: 'all', brand: 'all', material: 'all' }); setNums(EMPTY_NUMS); };
  const pickedProducts = pickedIds.map((id) => products.find((p) => p.id === id)).filter((p): p is BrowseProduct => !!p);
  const visible = matches.slice(0, shown);

  return (
    <div className="cc-root" data-testid="customer-catalog">
      {showRoomTypeSelector && <div className="cc-row cc-top">
        <label className="cc-room">Room you are furnishing
          <select value={roomType} onChange={(e) => onRoomTypeChange(e.target.value)} data-testid="select-browse-room-type">
            {ROOMS.includes(roomType) ? null : <option value={roomType}>{label(roomType)}</option>}
            {ROOMS.map((r) => <option key={r} value={r}>{label(r)}</option>)}
          </select>
        </label>
      </div>}

      {budget && onBudgetChange && <RoomBudgetSelector value={budget} onChange={onBudgetChange} />}

      <div className="cc-row">
        <label className="cc-search">Search products
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, brand, color" data-testid="input-catalog-search" />
        </label>
      </div>

      <div role="group" aria-label="Product categories" className="cc-chips" data-testid="catalog-categories">
        <button type="button" className="cc-chip" aria-pressed={category === 'all'} onClick={() => { setCategory('all'); setSubcategory('all'); }} data-testid="chip-category-all">All<span className="cc-long"> products ({products.length})</span></button>
        {cats.map((c) => (
          <button key={c.id} type="button" className="cc-chip" aria-pressed={category === c.id} onClick={() => { setCategory(c.id); setSubcategory('all'); }} data-testid={`chip-category-${c.id}`}>{c.label} ({counts[c.id] ?? 0})</button>
        ))}
      </div>

      {subs.length > 0 && (
        <div role="group" aria-label="Subcategories" className="cc-chips" data-testid="catalog-subcategories">
          <button type="button" className="cc-chip cc-sub" aria-pressed={subcategory === 'all'} onClick={() => setSubcategory('all')} data-testid="chip-subcategory-all">All</button>
          {subs.map((s) => (
            <button key={s.id} type="button" className="cc-chip cc-sub" aria-pressed={subcategory === s.id} onClick={() => setSubcategory(s.id)} data-testid={`chip-subcategory-${s.id}`}>{s.label}</button>
          ))}
        </div>
      )}

      <CatalogFilterSheet open={sheetOpen} onClose={() => setSheetOpen(false)}>
        <div className="cc-grid3">
          {(['color', 'style', 'brand', 'material'] as const).map((k) => (
            <label key={k} className="cc-row" style={{ display: 'grid', gap: 4, fontSize: 13 }}>{label(k)}
              <select value={facet[k]} onChange={(e) => setFacet((f) => ({ ...f, [k]: e.target.value }))} data-testid={`select-filter-${k}`}>
                <option value="all">Any {k}</option>
                {facets[k].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
              {facets[k].length === 0 && <span className="cc-card-meta">No {k} data recorded yet.</span>}
            </label>
          ))}
        </div>
        <div className="cc-grid3">
          {NUMS.map(([k, text]) => (
            <label key={k} style={{ display: 'grid', gap: 4, fontSize: 13 }}>{text}
              <input type="number" inputMode="decimal" min={0} value={nums[k]} onChange={(e) => setNums((n) => ({ ...n, [k]: e.target.value }))} aria-invalid={!!errors.e[k]} aria-describedby={errors.e[k] ? `cc-err-${k}` : undefined} data-testid={`input-filter-${k}`} />
              {errors.e[k] && <span id={`cc-err-${k}`} role="alert" className="cc-err" data-testid={`error-filter-${k}`}>{errors.e[k]}</span>}
            </label>
          ))}
        </div>
        <p className="cc-card-meta">Size and price filters only match products with that value recorded.</p>
      </CatalogFilterSheet>

      <div className="cc-bar">
        <button type="button" className="cc-btn" aria-haspopup="dialog" onClick={() => setSheetOpen(true)} data-testid="button-catalog-filters">Filters{filterCount > 0 ? ` (${filterCount})` : ''}</button>
        <p className="cc-count" role="status" aria-live="polite" data-testid="text-catalog-count">Showing {visible.length} of {matches.length} matching ({products.length} total)</p>
        <button type="button" className="cc-reset" onClick={reset} disabled={!active} data-testid="button-reset-filters">Reset all filters</button>
      </div>

      <section className={`cc-selection-summary${pickedProducts.length === 0 ? ' cc-no-selection' : ''}`} aria-label="Selected products" data-testid="catalog-selected-summary">
        <p className="cc-count">Selected: {pickedIds.length} of {maxPick}</p>
        {pickedProducts.length > 0 && (
          <ul className="cc-picked">
            {pickedProducts.map((p) => (
              <li key={p.id} data-testid={`selected-product-${p.id}`}>{p.name}
                <button type="button" onClick={() => onToggle(p.id)} aria-label={`Remove ${p.name} from selection`} data-testid={`button-remove-selected-${p.id}`}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="cc-browse">
      <div className={`cc-sticky${budgetResult ? ' rb-sticky' : ''}`}><span className="cc-counter" role="status" data-testid="catalog-selection-counter">{pickedIds.length} of {maxPick} selected</span>
        {budgetResult && <RoomBudgetEstimate total={budgetResult.total} target={budgetResult.target} unknownCount={budgetResult.unknownCount} missingCount={budgetResult.missingCount} />}
      </div>
      {onContinueToDetails && (
        <button type="button" className="cc-btn cc-continue-short" onClick={onContinueToDetails} disabled={!canContinueToDetails} data-testid="button-continue-room-details-shortcut">Continue to room details</button>
      )}
      {budgetResult?.target !== null && budgetResult && <details className="rb-guides" data-testid="room-budget-guides">
        <summary>How your room budget is shared</summary>
        <p>Suggested guides, not price limits. Spending more on one piece leaves less for the others. Existing selections stay yours.</p>
        <ul>{budgetResult.allocations.filter(a => a.share > 0 || a.spent > 0).map(a => <li key={a.group}>{a.label}: {money(Math.round(a.original))} starting guide · {money(Math.round(a.remaining))} remaining guide</li>)}</ul>
      </details>}
      {!!budgetResult?.alternatives.length && <details className="rb-guides" data-testid="room-budget-alternatives">
        <summary>Lower-priced options to consider</summary>
        <p>These suggestions respect your current filters. Nothing is switched or removed for you.</p>
        <ul>{budgetResult.alternatives.map(({ selected, alternative, saving }) => <li key={selected.id}>
          Instead of {selected.name}, consider {alternative.name} at {money(alternative.price!)} — a potential saving of {money(saving)}.
          <button type="button" className="cc-btn" onClick={() => { setShown(s => Math.max(s, matches.findIndex(p => p.id === alternative.id) + 1)); setCompareId(alternative.id); }} data-testid={`budget-compare-${selected.id}`}>Compare option</button>
        </li>)}</ul>
      </details>}
      {matches.length === 0 ? (
        <div className="cc-empty" data-testid="catalog-empty">
          <p style={{ margin: '0 0 8px' }}>{products.length === 0 ? 'No products are available right now.' : 'No products match these filters. Size and price filters skip items without recorded values, so try loosening them.'}</p>
          {active && <button type="button" className="cc-btn" onClick={reset} data-testid="button-empty-reset">Reset all filters</button>}
        </div>
      ) : (
        <ul className="cs-grid">
          {visible.map((c) => {
            const on = pickedIds.includes(c.id);
            const eligible = c.imageVerification?.eligibleForRedesign === true;
            const matchesSelectedCategory = changeCategories.length === 0 ||
              productAllowedForCustomerChanges(c, changeCategories);
            const disabled = !eligible || !matchesSelectedCategory || (!on && pickedIds.length >= maxPick);
            const pair = classifyProduct(c);
            const sub = CATALOG_TAXONOMY.find((x) => x.id === pair.browseCategory)?.subcategories.find((s) => s.id === pair.browseSubcategory);
            return (
              <li id={`budget-option-${c.id}`} key={c.id} className={`cs-prod${on ? ' on' : ''}${compareId === c.id ? ' rb-compare' : ''}`} style={{ opacity: eligible ? 1 : 0.55 }} data-testid={`card-product-${c.id}`}>
                <img src={c.imageUrl} alt={c.name} loading="lazy" style={{ ...img, aspectRatio: '1', objectFit: 'contain' }} />
                <div className="cc-name" style={{ fontSize: 14, margin: '6px 0' }}>{c.name}<br />
                  <small className="cc-card-meta">{sub?.label ?? c.category}{c.brand ? ` - ${c.brand}` : ''}{typeof c.price === 'number' ? ` - $${c.price}` : ''}{eligible ? '' : ' - unavailable'}</small>
                </div>
                {!matchesSelectedCategory && <small className="cc-card-meta" role="note">To select this product, add its category under “What would you like to change?”</small>}
                {budgetResult?.meta.get(c.id)?.label && <p className={`rb-badge${budgetResult.meta.get(c.id)?.splurge ? ' rb-splurge' : ''}`} data-testid={`budget-badge-${c.id}`}>
                  {budgetResult.meta.get(c.id)!.label}
                  <small>Suggested category guide: {money(Math.round(budgetResult.meta.get(c.id)!.guide))}. Not a price cap.</small>
                </p>}
                <button style={{ ...(on ? btn : ghost), width: '100%', opacity: disabled ? 0.5 : 1 }} disabled={disabled} aria-pressed={on} onClick={() => onToggle(c.id)} data-testid={`button-product-${c.id}`}>{on ? 'Selected ✓' : 'Select'}</button>
              </li>
            );
          })}
        </ul>
      )}

      {matches.length > shown && (
        <button type="button" className="cc-btn" onClick={() => setShown((s) => s + PAGE_SIZE)} data-testid="button-load-more">Load more products ({Math.min(PAGE_SIZE, matches.length - shown)})</button>
      )}
      </div>
    </div>
  );
}
