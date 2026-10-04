import { useState } from "react";
import "./SpaceStart.css";

/**
 * A text-first, local-only welcome concept for the North + Neighbor canvas.
 * Actions intentionally preview feedback here and never leave the mockup.
 */
export function SpaceStart() {
  const [announcement, setAnnouncement] = useState("");
  const [screen, setScreen] = useState<"start" | "space">("start");

  return (
    <main className="nn-space-start">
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

        {screen === "start" ? (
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
            <button
              className="nn-space-start__primary"
              type="button"
              onClick={() => { setAnnouncement(""); setScreen("space"); }}
            >
              <span>Design my space</span><span className="nn-space-start__arrow" aria-hidden="true">↗</span>
            </button>
            <nav className="nn-space-start__accounts" aria-label="Account and projects">
              <button type="button" onClick={() => setAnnouncement("Log in selected. This preview stays right here.")}>Log in</button>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={() => setAnnouncement("Saved projects selected. This preview stays right here.")}>Saved projects</button>
            </nav>
          </div>
        </section>
        ) : (
          <section className="nn-space-start__welcome" aria-labelledby="nn-space-start-next-title">
            <div className="nn-space-start__index" aria-hidden="true">
              <span>01</span><i />
              <span>FIRST, YOUR SPACE</span>
            </div>
            <h1 id="nn-space-start-next-title">Show us where to begin.</h1>
            <p className="nn-space-start__supporting">
              A room, nook, wall or entry: begin with the part of home you want to feel more like you.
            </p>
            <div className="nn-space-start__actions">
              <label className="nn-space-start__primary nn-space-start__upload">
                <span>Choose a photo</span>
                <input type="file" accept="image/*" aria-label="Choose a photo of your space" onChange={() => setAnnouncement("Your photo is selected for this local preview.")} />
              </label>
              <button
                className="nn-space-start__next-secondary"
                type="button"
                onClick={() => setAnnouncement("The product-first path stays separate in this preview.")}
              >
                I already have pieces in mind
              </button>
              <p className="nn-space-start__note">Optional measurements can come later.</p>
              <button className="nn-space-start__back" type="button" onClick={() => { setAnnouncement(""); setScreen("start"); }}>
                Back
              </button>
            </div>
          </section>
        )}

        <footer className="nn-space-start__footer">
          <span className="nn-space-start__footer-note">Thoughtful design, for every corner of home.</span>
        </footer>
        <p className="nn-space-start__status" role="status" aria-live="polite">{announcement}</p>
      </div>
    </main>
  );
}