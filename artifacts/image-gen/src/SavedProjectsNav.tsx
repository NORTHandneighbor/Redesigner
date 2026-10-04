import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import './savedProjectsNav.css';

/** Presentation only: the existing picker owns all saved-project operations. */
export function SavedProjectsNav({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!open) { if (panel.open) panel.close(); return; }
    if (!panel.open) panel.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; };
  }, [open]);

  return (
    <nav className="spn-nav" aria-label="Customer navigation">
      <button type="button" className="spn-trigger" aria-haspopup="dialog"
        aria-expanded={open} aria-controls={id} onClick={() => setOpen(true)}
        data-testid="button-saved-projects">Saved projects</button>
      <dialog ref={dialog} id={id} className="spn-panel" aria-labelledby="spp-h"
        onClose={() => setOpen(false)} data-testid="saved-projects-panel">
        <div className="spn-actions">
          <button type="button" className="spn-close" aria-label="Close saved projects"
            onClick={() => dialog.current?.close()} data-testid="button-close-saved-projects">Close</button>
        </div>
        {children}
      </dialog>
    </nav>
  );
}