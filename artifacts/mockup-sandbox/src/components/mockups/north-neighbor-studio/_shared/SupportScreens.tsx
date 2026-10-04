type ReturnProps = { onBack: () => void; onStart: () => void };
export type MockSavedSample = {
  title: string;
  spaceType: string;
  direction: string;
  reasoning: string;
};

export function Account({ onBack, onSaved, onStart }: ReturnProps & { onSaved: () => void }) {
  return <section className="nn-support" aria-labelledby="account-title" data-testid="screen-account">
    <p className="nn-kicker">A local account preview</p><h1 className="nn-title" id="account-title">Your home, at your pace.</h1>
    <p className="nn-subtitle">A quiet place to review your design journey. This is a mock preview—there are no credentials, sign-in, or account data here.</p>
    <div className="nn-card nn-account-mark"><span className="nn-watermark-mark" aria-hidden="true">N+N</span><h2 className="nn-card-title">Welcome, neighbor.</h2><p className="nn-card-note">Your current design stays right here while you look around.</p></div>
    <div className="nn-choice-list">
      <button className="nn-choice" type="button" onClick={onSaved} data-testid="account-open-saved">Review sample projects <span aria-hidden="true">→</span></button>
      <button className="nn-choice" type="button" onClick={onStart} data-testid="account-start-design">Begin a space plan <span aria-hidden="true">→</span></button>
    </div>
    <button className="nn-btn nn-btn-secondary nn-full-button" type="button" onClick={onBack} data-testid="account-return">Return to where I was</button>
  </section>;
}

export function SavedProjects({ onBack, onStart, onOpen, onEmpty }: ReturnProps & { onOpen: (sample: MockSavedSample) => void; onEmpty: () => void }) {
  const samples: MockSavedSample[] = [
    { title: 'A softer living room', spaceType: 'Living area', direction: 'Warm + organic', reasoning: 'A low, conversation-first seating arrangement opens the path to the window. Layered light and a softly defined rug make the gathering area feel settled.' },
    { title: 'A considered entry', spaceType: 'Entry', direction: 'Light + airy', reasoning: 'A slim bench and shallow wall storage keep the arrival path clear. A small landing surface gives everyday essentials a natural home.' },
  ];
  return <section className="nn-support" aria-labelledby="saved-title" data-testid="screen-saved">
    <p className="nn-kicker">A small local collection</p><h1 className="nn-title" id="saved-title">Saved projects</h1>
    <p className="nn-subtitle">A few sample spaces to show how a thoughtful plan can take shape. These are examples, not saved customer work.</p>
    {samples.map((sample, index) => <article className="nn-card nn-saved-card" key={sample.title} data-testid={`saved-sample-${index + 1}`}>
      <span className="nn-saved-rule" aria-hidden="true" /><p className="nn-kicker">Mock sample · not customer work</p><h2 className="nn-saved-title">{sample.title}</h2><p className="nn-card-note">{sample.spaceType} · {sample.direction}</p>
      <button className="nn-btn-text" type="button" onClick={() => onOpen(sample)} data-testid={`saved-open-${index + 1}`}>Review this sample</button>
    </article>)}
    <div className="nn-card nn-empty-note"><h2 className="nn-card-title">Your own projects</h2><p className="nn-card-note">Nothing has been saved from this preview. Your choices stay in this open session only.</p></div>
    <button className="nn-btn-text" type="button" onClick={onEmpty} data-testid="saved-preview-empty">Preview the empty state</button>
    <button className="nn-btn nn-start-cta" type="button" onClick={onStart} data-testid="saved-start-design">Start a space plan</button>
    <button className="nn-btn-text" type="button" onClick={onBack} data-testid="saved-return">Back</button>
  </section>;
}

export function EmptyProjects({ onBack, onStart }: ReturnProps) {
  return <section className="nn-support nn-empty-screen" aria-labelledby="empty-title" data-testid="screen-empty">
    <span className="nn-watermark-mark" aria-hidden="true">N+N</span><p className="nn-kicker">A fresh page</p>
    <h1 className="nn-title" id="empty-title">A little room for what’s next.</h1>
    <p className="nn-subtitle">There are no saved projects in this preview yet. Nothing has been saved or stored.</p>
    <button className="nn-btn nn-start-cta" type="button" onClick={onStart} data-testid="empty-start-design">Start with a space</button>
    <button className="nn-btn-text" type="button" onClick={onBack} data-testid="empty-return">Return to welcome</button>
  </section>;
}

export function Loading({ onBack, onContinue }: { onBack: () => void; onContinue: () => void }) {
  return <section className="nn-support nn-loading-screen" aria-labelledby="loading-title" data-testid="screen-loading">
    <p className="nn-kicker">A local transition preview</p><div className="nn-loading-mark" aria-hidden="true"><span>N</span><i>+</i><span>N</span></div>
    <h1 className="nn-title" id="loading-title">Making room for a thoughtful plan.</h1>
    <p className="nn-subtitle">Preview only. No photo has been analyzed, and no AI work is running. Continue when you’re ready.</p>
    <div className="nn-loading-lines" aria-hidden="true"><i /><i /><i /></div>
    <button className="nn-btn nn-start-cta" type="button" onClick={onContinue} data-testid="loading-continue">Continue to your local plan</button>
    <button className="nn-btn-text" type="button" onClick={onBack} data-testid="loading-return">Back to plan</button>
  </section>;
}