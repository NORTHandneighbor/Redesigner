import draftUrl from '@assets/saved-plan-render-5ef32973-0018-482e-8be7-65bd5055afd9.png';

/** Evidence-only view: never mounts generation, polling, or approval controls. */
export function DraftReview({ onOpenStudio }: { onOpenStudio: () => void }) {
  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: '24px', color: '#292923' }}>
      <h1 style={{ fontSize: 'clamp(24px, 4vw, 36px)', marginBottom: 8 }}>
        Draft—quality review pending.
      </h1>
      <p>This is the existing saved output. Final quality checks rejected it; it is not approved.</p>
      <p style={{ padding: 14, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 }}>
        <strong>Estimated fit—concept only.</strong> Room dimensions, product fit, and circulation
        clearances have not been physically verified.
      </p>
      <nav style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap', margin: '18px 0' }}>
        <a href={draftUrl} download="room-draft-quality-review-pending.png"
          style={{ padding: '10px 16px', background: '#292923', color: 'white', borderRadius: 6 }}>
          Download existing PNG
        </a>
        <a href={draftUrl} target="_blank" rel="noreferrer">Open full-resolution image</a>
        <button type="button" onClick={onOpenStudio} style={{ textDecoration: 'underline' }}>
          Return to Studio
        </button>
      </nav>
      <img src={draftUrl} alt="Draft—quality review pending. Existing saved room render."
        width={1536} height={1152}
        style={{ display: 'block', width: '100%', height: 'auto', objectFit: 'contain' }} />
      <p style={{ fontSize: 13 }}>Existing execution: 5ef32973-0018-482e-8be7-65bd5055afd9.
        One render; no new generation or approval from this view.</p>
    </main>
  );
}