import { useEffect, useRef, useState } from 'react';
import { productPriceLabel } from '../../catalog';
import type { MockProduct } from './fixtures';

type RecommendationCardProps = {
  product: MockProduct;
  intakeStyle: string;
};

const recommendationReasons: Record<string, string> = {
  Sofa: 'Keeps the room open and supports the warm, relaxed style direction you chose.',
  Rug: 'Large enough to ground the seating area and visually connect the furniture.',
  Lighting: 'Adds height and warmth without blocking the window or crowding the seating area.',
};

export function DesignerRecommendationCard({ product, intakeStyle }: RecommendationCardProps) {
  const [kept, setKept] = useState(false);
  const [dialogView, setDialogView] = useState<'details' | 'swap' | null>(null);
  const [preferenceSent, setPreferenceSent] = useState(false);
  const [swapPreferences, setSwapPreferences] = useState<string[]>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const displayName = product.name.replace(/^Sample\s+/i, '');
  const price = productPriceLabel(product);
  const contextualReason = product.slot === 'Sofa'
    ? intakeStyle === 'Warm + organic' || !intakeStyle || intakeStyle === 'Not sure — help me decide'
      ? 'Keeps the room open and supports the warm, relaxed style direction you chose.'
      : `Keeps the room open and supports the ${intakeStyle} style direction you chose.`
    : recommendationReasons[product.slot] ?? '';
  const reason = product.why;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialogView && !dialog.open) dialog.showModal();
    if (!dialogView && dialog.open) dialog.close();
  }, [dialogView]);

  const closeDialog = () => {
    setDialogView(null);
    setPreferenceSent(false);
  };

  return (
    <li className="df-recommendation" data-testid={`card-product-${product.id}`}>
      {product.imageUrl ? <img className="df-recommendation-image" src={product.imageUrl} alt={displayName} /> : <span>Image unavailable</span>}
      <div className="df-recommendation-copy">
        <span className="df-recommendation-slot">{product.slot}</span>
        <h3 className="df-recommendation-name">{displayName}</h3>
        <span className="df-recommendation-price" data-testid={`text-price-${product.id}`}>{price}</span>
        <div className="df-recommendation-reason">
          <strong>Why we chose it</strong>
          <p>{reason}</p>
        </div>
        <div className="df-recommendation-actions" aria-label={`${displayName} actions`}>
          <button
            type="button"
            className={`df-recommendation-action df-recommendation-keep${kept ? ' is-kept' : ''}`}
            aria-pressed={kept}
            data-testid={`button-keep-${product.id}`}
            onClick={() => setKept((value) => !value)}
          >
            {kept ? 'Kept' : 'Keep this'}
          </button>
          <button
            type="button"
            className="df-recommendation-action"
            data-testid={`button-swap-${product.id}`}
            onClick={() => { setPreferenceSent(false); setDialogView('swap'); }}
          >
            Swap
          </button>
          <button
            type="button"
            className="df-recommendation-action"
            data-testid={`button-view-product-${product.id}`}
            onClick={() => setDialogView('details')}
          >
            View product
          </button>
        </div>
        {kept && <p className="df-recommendation-kept" role="status">You’re keeping this piece.</p>}
      </div>

      <dialog
        className="df-recommendation-dialog"
        ref={dialogRef}
        aria-labelledby={`recommendation-dialog-title-${product.id}`}
        onClose={closeDialog}
        onCancel={closeDialog}
        data-testid={`dialog-product-${product.id}`}
      >
        {dialogView === 'details' ? (
          <div className="df-recommendation-dialog-content">
            <p className="df-recommendation-slot">{product.slot} · your recommendation</p>
            <h2 id={`recommendation-dialog-title-${product.id}`}>{displayName}</h2>
            {product.imageUrl && <img className="df-recommendation-detail-image" src={product.imageUrl} alt={displayName} />}
            <p className="df-recommendation-detail-price">{price}</p>
            <p><strong>Why we chose it</strong><br />{reason}</p>
            <button type="button" className="df-recommendation-dialog-close" onClick={closeDialog} data-testid={`button-close-details-${product.id}`}>Close</button>
          </div>
        ) : dialogView === 'swap' ? (
          <div className="df-recommendation-dialog-content">
            <p className="df-recommendation-slot">A better fit for your room</p>
            <h2 id={`recommendation-dialog-title-${product.id}`}>What would you change?</h2>
            {!preferenceSent ? (
              <form onSubmit={(event) => {
                event.preventDefault();
                const choices = new FormData(event.currentTarget);
                setSwapPreferences(['size', 'style', 'budget'].map((key) => String(choices.get(key) ?? '')).filter(Boolean));
                setPreferenceSent(true);
              }}>
                <label className="df-recommendation-field">Size
                  <select name="size" defaultValue="" data-testid={`select-swap-size-${product.id}`}>
                    <option value="">No size preference</option>
                    <option>Smaller</option>
                    <option>Roomier</option>
                  </select>
                </label>
                <label className="df-recommendation-field">Style
                  <select name="style" defaultValue="" data-testid={`select-swap-style-${product.id}`}>
                    <option value="">No style preference</option>
                    <option>Warmer and softer</option>
                    <option>Cleaner and more tailored</option>
                    <option>More natural texture</option>
                  </select>
                </label>
                <label className="df-recommendation-field">Budget
                  <select name="budget" defaultValue="" data-testid={`select-swap-budget-${product.id}`}>
                    <option value="">No budget preference</option>
                    <option>Lower cost</option>
                    <option>About the same</option>
                    <option>Open to spending more</option>
                  </select>
                </label>
                <div className="df-recommendation-dialog-actions">
                  <button type="submit" className="df-recommendation-dialog-close" data-testid={`button-note-preference-${product.id}`}>Note preference</button>
                  <button type="button" className="df-recommendation-cancel" onClick={closeDialog} data-testid={`button-cancel-swap-${product.id}`}>Cancel</button>
                </div>
              </form>
            ) : (
              <div role="status">
                <p>Your preference is noted. Your current recommendation stays in place.</p>
                {swapPreferences.length > 0 && <p>{swapPreferences.join(' · ')}</p>}
                <button type="button" className="df-recommendation-dialog-close" onClick={closeDialog} data-testid={`button-close-swap-${product.id}`}>Done</button>
              </div>
            )}
          </div>
        ) : null}
      </dialog>
    </li>
  );
}