import { useState } from "react";
import "./SpaceStart.css";

type SpaceStartProps = {
  onDesignSpace: () => void;
};

/**
 * Faithful local copy of the North + Neighbor welcome concept.
 * Every secondary action stays within this review and is explicitly local-only.
 */
export function SpaceStart({ onDesignSpace }: SpaceStartProps) {
  const [announcement, setAnnouncement] = useState("");

  return (
    <main className="nn-space-start">
      <span className="nn-local-review-badge">Partner review · Test data</span>
      <div className="nn-space-start__frame">
        <header className="nn-space-start__header">
          <div className="nn-space-start__monogram" aria-label="N and N">N<span>|</span>N</div>
          <div className="nn-space-start__wordmark">
            <span className="nn-space-start__north">NORTH</span>
            <span className="nn-space-start__plus"> + </span>
            <span className="nn-space-start__neighbor">neighbor</span>
          </div>
          <div className="nn-space-start__eyebrow">A MORE PERSONAL HOME</div>
        </header>

        <section className="nn-space-start__welcome" aria-labelledby="nn-space-start-title">
          <div className="nn-space-start__index" aria-hidden="true">
            <span>01</span><i />
            <span>YOUR SPACE</span>
          </div>
          <h1 id="nn-space-start-title">Design a space that feels like you.</h1>
          <p className="nn-space-start__supporting">
            Upload a photo. We’ll help with layout, scale, style, budget and shoppable pieces.
          </p>

          <div className="nn-space-start__actions">
            <button className="nn-space-start__primary" type="button" onClick={onDesignSpace}>
              <span>Design my space</span><span className="nn-space-start__arrow" aria-hidden="true">↗</span>
            </button>
            <button
              className="nn-space-start__secondary"
              type="button"
              onClick={() => setAnnouncement("I already have pieces in mind is a local-only notice. The product-first flow is not part of this review.")}
            >
              I already have pieces in mind
            </button>
            <p className="nn-space-start__catalog">
              Start with products from our catalog or add your own finds.
            </p>
          </div>
        </section>

        <footer className="nn-space-start__footer">
          <span className="nn-space-start__footer-note">Thoughtful design, for every corner of home.</span>
          <nav aria-label="Account and projects">
            <button type="button" onClick={() => setAnnouncement("Log in is unavailable in this local-only partner review.")}>Log in</button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => setAnnouncement("Saved projects are unavailable in this local-only partner review.")}>Saved projects</button>
          </nav>
        </footer>
        <p className="nn-space-start__status" role="status" aria-live="polite">{announcement}</p>
      </div>
    </main>
  );
}