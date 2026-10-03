import { useEffect, useRef, type ReactNode } from 'react';

type Props = { open: boolean; onClose: () => void; children: ReactNode };
const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function CatalogFilterSheet({ open, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      d.showModal();
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const vv = window.visualViewport;
      const sync = () => {
        d.style.setProperty('--cc-vvh', `${vv ? vv.height : window.innerHeight}px`);
        d.style.setProperty('--cc-vv-bottom', `${vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0}px`);
      };
      sync();
      vv?.addEventListener('resize', sync);
      vv?.addEventListener('scroll', sync);
      return () => {
        vv?.removeEventListener('resize', sync);
        vv?.removeEventListener('scroll', sync);
        document.body.style.overflow = prev;
        if (d.open) d.close();
        returnTo.current?.focus();
      };
    }
    return undefined;
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <dialog
      ref={ref}
      className="cc-sheet"
      aria-modal="true"
      aria-labelledby="cc-sheet-title"
      data-testid="catalog-filter-dialog"
      onKeyDown={onKeyDown}
      onCancel={(e) => { e.preventDefault(); closeRef.current(); }}
      onClose={() => { if (open) closeRef.current(); }}
      onClick={(e) => { if (e.target === ref.current) closeRef.current(); }}
    >
      <div className="cc-sheet-panel">
        <header className="cc-sheet-head">
          <h2 id="cc-sheet-title">Filters</h2>
          <button type="button" className="cc-btn" onClick={onClose} data-testid="button-close-filters">Close</button>
        </header>
        <div className="cc-sheet-body">{children}</div>
        <footer className="cc-sheet-foot">
          <button type="button" className="cc-btn cc-solid" onClick={onClose} data-testid="button-show-results">Show results</button>
        </footer>
      </div>
    </dialog>
  );
}
