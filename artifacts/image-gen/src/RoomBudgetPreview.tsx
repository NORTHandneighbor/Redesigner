import { useEffect, useState } from 'react';
import type { BrowseProduct } from '@workspace/catalog-browser';
import { CustomerCatalog } from './CustomerCatalog';
import { EMPTY_BUDGET, type RoomBudgetSettings } from './roomBudget';
import './customerStudio.css';
import './roomBudgetPreview.css';

const KEY = 'north-neighbor.room-budget.preview-only';
type State = { roomType: string; pickedIds: string[]; budget: RoomBudgetSettings };
function initial(): State {
  const empty = { roomType: 'living-room', pickedIds: [], budget: { ...EMPTY_BUDGET } };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && typeof v.roomType === 'string' && Array.isArray(v.pickedIds) && v.pickedIds.every((id: unknown) => typeof id === 'string') &&
      v.budget && typeof v.budget.range === 'string' && typeof v.budget.customAmount === 'string' && ['under', 'around', 'splurge'].includes(v.budget.preference)) return v;
  } catch { /* Corrupt or inaccessible preview storage never touches a project. */ }
  return empty;
}
export function RoomBudgetPreview() {
  const [state, setState] = useState<State>(initial);
  const [products, setProducts] = useState<BrowseProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    fetch('/api/catalog', { signal: controller.signal })
      .then(async r => { if (!r.ok) throw new Error('Could not load the catalog.'); const data = await r.json();
        if (!Array.isArray(data) || !data.every(p => p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.category === 'string' && typeof p.imageUrl === 'string')) throw new Error('The catalog response could not be read.');
        setProducts(data);
      }).catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); setStorageError(false); } catch { setStorageError(true); } }, [state]);
  return <main className="rbp-page">
    <header className="rbp-header"><p className="rbp-brand">North + Neighbor</p><h1>Furnish your room, at your pace</h1>
      <p>Choose pieces you love, with a budget for the whole room.</p>
      <aside className="rbp-preview" data-testid="room-budget-preview-notice">Room Budget preview — selections are saved only in this browser’s separate preview. No customer project is changed, and this preview cannot analyze, plan, or render a room.</aside>
    </header>
    {storageError && <p role="alert">Your browser could not save this preview. Your current selections remain here, but may not survive a reload.</p>}
    {loading && <p role="status">Loading products…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => setReload(n => n + 1)}>Try again</button></p>}
    {!loading && !error && <CustomerCatalog products={products} pickedIds={state.pickedIds} maxPick={12}
      roomType={state.roomType} onRoomTypeChange={roomType => setState(s => ({ ...s, roomType }))}
      budget={state.budget} onBudgetChange={budget => setState(s => ({ ...s, budget }))}
      onToggle={id => setState(s => ({ ...s, pickedIds: s.pickedIds.includes(id) ? s.pickedIds.filter(p => p !== id) : s.pickedIds.length < 12 ? [...s.pickedIds, id] : s.pickedIds }))} />}
  </main>;
}