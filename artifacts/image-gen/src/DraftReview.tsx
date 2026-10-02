import { draftReviewEvidence } from './draftReviewEvidence';

/** Evidence-only view: never mounts generation, polling, or approval controls. */
// onOpenStudio is retained only for prop-signature compatibility.
export function DraftReview(_props: { onOpenStudio: () => void }) {
  const { title, description, sourceUrl, draftUrl, exactRequestUrl, receiptUrl, products } =
    draftReviewEvidence;
  const linkStyle = { color: '#292923', textDecoration: 'underline' } as const;
  const figStyle = { margin: 0, flex: '1 1 320px', minWidth: 0 } as const;
  const imgStyle = {
    display: 'block', width: '100%', height: 'auto', objectFit: 'contain',
    background: '#f3efe4', border: '1px solid #d9d2bf', borderRadius: 8,
  } as const;

  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: 24, color: '#292923' }}>
      <h1 style={{ fontSize: 'clamp(24px, 4vw, 36px)', marginBottom: 8 }}>{title}</h1>
      <p>{description}</p>
      <p role="note" style={{ padding: 14, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 }}>
        <strong>Estimated fit—concept only.</strong> Room dimensions, product fit, and circulation
        clearances have not been physically verified.
      </p>

      <section aria-labelledby="compare-h" style={{ marginTop: 20 }}>
        <h2 id="compare-h" style={{ fontSize: 22 }}>Original room and draft</h2>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
          <figure style={figStyle}>
            <img src={sourceUrl} alt="Original room photo, shown uncropped" style={imgStyle} />
            <figcaption style={{ fontSize: 14, marginTop: 6 }}>Original room</figcaption>
          </figure>
          <figure style={figStyle}>
            <img src={draftUrl} alt="Unapproved draft render of the room, shown uncropped" style={imgStyle} />
            <figcaption style={{ fontSize: 14, marginTop: 6 }}>Draft (evidence only, not approved)</figcaption>
          </figure>
        </div>
      </section>

      <section aria-labelledby="products-h" style={{ marginTop: 24 }}>
        <h2 id="products-h" style={{ fontSize: 22 }}>Selected products</h2>
        {products.length === 0 ? (
          <p>No product references recorded.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {products.map((p) => (
              <li key={p.name} style={{ flex: '1 1 200px', maxWidth: 280 }}>
                <img src={p.url} alt={p.name} style={imgStyle} />
                <div style={{ fontSize: 14, marginTop: 6 }}>{p.name}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav aria-label="Evidence files" style={{ display: 'flex', gap: 24, flexWrap: 'wrap', margin: '24px 0 8px' }}>
        <a href={draftUrl} download="unapproved-draft-evidence.png" style={linkStyle}>Download draft image (evidence copy)</a>
        <a href={`${import.meta.env.BASE_URL}?draft=1`} style={linkStyle} data-testid="link-generate-draft">Generate draft</a>
        <a href={draftUrl} target="_blank" rel="noreferrer" style={linkStyle}>Open draft image in new tab</a>
        {exactRequestUrl && <a href={exactRequestUrl} download style={linkStyle}>Download exact request</a>}
        {receiptUrl && <a href={receiptUrl} download style={linkStyle}>Download receipt</a>}
      </nav>
      <p style={{ fontSize: 13 }}>Read-only evidence. These links do not approve the draft.</p>
    </main>
  );
}
