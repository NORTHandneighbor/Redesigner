import { useMemo, useState } from 'react';
import { productPriceLabel, type MockProduct } from './catalog';

/** Customer browsing only. Product management lives in the protected admin app. */
export function ProductLibrary({ catalog, onDetail }: { catalog: MockProduct[]; onDetail: (product: MockProduct) => void }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const categories = useMemo(() => [...new Set(catalog.map(p => p.category))].sort(), [catalog]);
  const visible = catalog.filter(p => (!category || p.category === category) &&
    [p.name, p.retailer, p.material, p.color, p.category].filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  return <section className="nn-card" aria-labelledby="library-heading" data-testid="customer-product-library">
    <div className="nn-card-head"><h2 id="library-heading">Browse the product library</h2><span className="nn-badge">{catalog.length} saved products</span></div>
    <p className="nn-note">Real catalog records, not sample products. Prices and availability are as recorded; confirm current details with the retailer.</p>
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
      <label style={{ flex: '1 1 200px' }}>Search products<input className="nn-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, retailer, material…" /></label>
      <label>Category<select className="nn-input" value={category} onChange={e => setCategory(e.target.value)}><option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
    </div>
    {!visible.length && <p role="status">No saved products match these filters.</p>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,230px),1fr))', gap: 16 }}>
      {visible.map(p => <article key={p.id} className="nn-product" data-testid={`library-product-${p.id}`}>
        {p.imageUrl ? <img src={p.imageUrl} alt={p.name} style={{ width: '100%', height: 180, objectFit: 'contain', background: '#eeeae2' }} />
          : <div style={{ height: 120, background: '#eeeae2', display: 'grid', placeItems: 'center' }}>Image unavailable</div>}
        <span className="nn-product-slot">{p.category}</span><h3 className="nn-product-name">{p.name}</h3>
        <p>{p.retailer ?? 'Retailer not recorded'}</p><p className="nn-price">{productPriceLabel(p)}</p>
        {(p.size || p.configurationVariant) && <p className="nn-note">{[p.size, p.configurationVariant].filter(Boolean).join(' · ')}</p>}
        <button className="nn-btn nn-btn-secondary" onClick={() => onDetail(p)}>View product</button>
      </article>)}
    </div>
  </section>;
}