import type { CatalogProductImportMetadata } from '@workspace/api-client-react';

export function CatalogImportDetails({ metadata, onChange }: {
  metadata: CatalogProductImportMetadata;
  onChange?: (metadata: CatalogProductImportMetadata) => void;
}) {
  const fields = [
    ['size', 'Size'], ['configurationVariant', 'Cover / configuration'],
    ['material', 'Material'], ['color', 'Color'],
    ['fabricCollection', 'Fabric collection'], ['fabricComposition', 'Fabric composition'],
    ['availability', 'Retailer availability'], ['currency', 'Retailer currency'],
  ] as const;
  return (
    <section className="rounded-md border border-border p-3 space-y-3" data-testid="catalog-import-identity">
      <h3 className="text-xs font-semibold">Imported variant and source</h3>
      <p className="text-xs text-muted-foreground">
        {metadata.variantStatus === 'verified' ? 'Exact URL variant matched to retailer data.'
          : metadata.variantStatus === 'unverified' ? 'Variant not verified — missing details remain unknown.'
            : 'No variant specified in the URL.'}
        {metadata.sku ? ` SKU: ${metadata.sku}.` : ''}
      </p>
      <p className="text-[11px] text-muted-foreground">Recorded source links are preserved as provenance. This catalog does not verify shopping or affiliate links.</p>
      {Object.keys(metadata.selectedOptions).length > 0 && (
        <p className="text-xs break-words">Requested: {Object.entries(metadata.selectedOptions).map(([k, v]) => `${k}=${v}`).join(' · ')}</p>
      )}
      {metadata.productType && <p className="text-xs">Product type: {metadata.productType}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {fields.map(([key, label]) => (
          <label key={key} className="text-xs">
            {label}
            <input className="mt-1 w-full rounded border border-input bg-background px-2 py-1.5 text-xs"
              value={metadata[key] ?? ''} placeholder="Unknown" readOnly={!onChange || key === 'currency'}
              maxLength={key === 'configurationVariant' || key === 'fabricComposition' ? 500 : 200}
              data-testid={`catalog-import-${key}`}
              onChange={e => onChange?.({ ...metadata, [key]: e.target.value.trim() || null,
                variantStatus: ['size', 'configurationVariant', 'material', 'color'].includes(key) ? 'unverified' : metadata.variantStatus })} />
          </label>
        ))}
      </div>
      {([
        ['originalUrl', 'Original source URL (immutable)'],
        ['productUrl', 'Product URL (variant selections retained)'],
        ['canonicalUrl', 'Retailer canonical URL'],
      ] as const).map(([key, label]) => (
        <label key={key} className="block text-xs">
          {label}
          <input className="mt-1 w-full rounded border border-input bg-muted/30 px-2 py-1.5 text-xs"
            value={metadata[key] ?? ''} placeholder="Unknown" readOnly data-testid={`catalog-import-${key}`} />
        </label>
      ))}
      <p className="text-xs text-muted-foreground">
        {metadata.dimensionSource ? `Dimension source: ${metadata.dimensionSource}.` : 'Dimension source: unknown.'}
        {' '}Stock and delivery depend on location; recheck with the retailer before purchase.
      </p>
    </section>
  );
}