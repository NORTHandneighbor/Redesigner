import "./welcome.css";

type WelcomeProps = {
  onStart: () => void;
  onAccount: () => void;
  onSaved: () => void;
};

/** Adapted from the approved SpaceStart screen; actions stay in the shared local flow. */
export function Welcome({ onStart, onAccount, onSaved }: WelcomeProps) {
  return (
    <main className="nn-space-start" data-testid="screen-welcome">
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
          <div className="nn-space-start__index-spacer" aria-hidden="true" />
          <h1 id="nn-space-start-title">Design a space that feels like you.</h1>
          <p className="nn-space-start__supporting">
            Upload a photo. We’ll help with layout, scale, style, budget and shoppable pieces.
          </p>
          <div className="nn-space-start__actions">
            <button className="nn-space-start__primary" type="button" onClick={onStart} data-testid="button-design-my-space">
              <span>Design my space</span><span className="nn-space-start__arrow" aria-hidden="true">↗</span>
            </button>
            <nav className="nn-space-start__accounts" aria-label="Account and projects">
              <button type="button" onClick={onAccount} data-testid="button-login">Log in</button>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={onSaved} data-testid="button-saved-projects">Saved projects</button>
            </nav>
          </div>
        </section>
        <footer className="nn-space-start__footer">
          <span className="nn-space-start__footer-note">Thoughtful design, for every corner of home.</span>
        </footer>
      </div>
    </main>
  );
}