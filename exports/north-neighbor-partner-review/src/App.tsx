import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RoomBudgetSelector, RoomBudgetEstimate } from './RoomBudgetSelector';
import { EMPTY_BUDGET, budgetTarget, estimateRoomBudget, money, type RoomBudgetSettings } from './roomBudget';
import {
  DEMO_PHOTO, EMPTY_INTAKE, HELP, KEEP, MOCK_LABEL, OTHER_PRODUCTS,
  REASONS, ROOM_TYPES, SOFA_OPTIONS, type Intake,
} from './design-first/fixtures';
import { RoomPlanDirectionSection } from './design-first/RoomPlanDirectionSection';
import { StyleDirectionSection } from './design-first/StyleDirectionSection';
import { DesignerRecommendationCard } from './design-first/DesignerRecommendationCard';
import { SpaceStart } from './start/SpaceStart';
import './design-first/design-first.css';

type Screen = 'start' | 'intake' | 'plan';
const asset = (path: string) => `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}${path}`;
const screenFromHash = (): Screen => {
  const route = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  return route === 'intake' ? 'intake' : route === 'plan' ? 'plan' : 'start';
};

function Toggle({ label, on, onClick, id, role }: {
  label: string; on: boolean; onClick: () => void; id: string; role?: 'radio';
}) {
  return role === 'radio'
    ? <button type="button" role="radio" aria-checked={on} className="df-chip" onClick={onClick} data-testid={id}>{label}</button>
    : <button type="button" aria-pressed={on} className="df-chip" onClick={onClick} data-testid={id}>{label}</button>;
}
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');

export default function App() {
  const [screen, setScreen] = useState<Screen>(() => screenFromHash());
  const [intake, setIntake] = useState<Intake>(() => ({
    ...EMPTY_INTAKE, photoUrl: asset(DEMO_PHOTO), photoName: 'Demo photo (sample room)',
  }));
  const [feel, setFeel] = useState<string | null>(null);
  const [budget, setBudget] = useState<RoomBudgetSettings>({ ...EMPTY_BUDGET, range: '3000-5000' });
  const [sofaIdx, setSofaIdx] = useState(0);
  const [imageNotice, setImageNotice] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/start`);
    const onRoute = () => setScreen(screenFromHash());
    window.addEventListener('popstate', onRoute);
    window.addEventListener('hashchange', onRoute);
    return () => {
      window.removeEventListener('popstate', onRoute);
      window.removeEventListener('hashchange', onRoute);
    };
  }, []);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [screen]);

  const go = useCallback((next: Screen) => {
    window.history.pushState(null, '', `${window.location.pathname}${window.location.search}#/${next}`);
    setScreen(next);
  }, []);
  const patch = (update: Partial<Intake>) => setIntake((current) => ({ ...current, ...update }));
  const picked = useMemo(() => [SOFA_OPTIONS[sofaIdx], ...OTHER_PRODUCTS], [sofaIdx]);
  const estimate = useMemo(
    () => estimateRoomBudget(picked, picked.map((product) => product.id), intake.roomType, budget),
    [picked, intake.roomType, budget],
  );

  if (screen === 'start') return <SpaceStart onDesignSpace={() => go('intake')} />;

  return (
    <main className="df-root" data-testid={`screen-design-${screen}`}>
      <span className="df-brand">North + Neighbor</span>
      <aside className="partner-review-label" aria-label="Partner review, test data only">
        <strong>Partner review</strong><span>Test data only</span>
      </aside>
      <p className="df-banner" data-testid="text-mock-banner">
        <strong>Partner review · Test data only.</strong> {MOCK_LABEL} Nothing is sent, saved or rendered.
      </p>

      {screen === 'intake' ? (
        <IntakeScreen
          intake={intake} patch={patch} feel={feel} setFeel={setFeel}
          budget={budget} setBudget={setBudget} urlRef={urlRef} go={go}
        />
      ) : (
        <Plan
          intake={intake} budget={budget} picked={picked} estimate={estimate}
          sofaIdx={sofaIdx} swap={() => setSofaIdx((value) => (value + 1) % SOFA_OPTIONS.length)}
          imageNotice={imageNotice} setImageNotice={setImageNotice} go={go}
        />
      )}
    </main>
  );
}

function IntakeScreen({ intake, patch, feel, setFeel, budget, setBudget, urlRef, go }: {
  intake: Intake; patch: (update: Partial<Intake>) => void; budget: RoomBudgetSettings;
  feel: string | null; setFeel: (value: string) => void;
  setBudget: (settings: RoomBudgetSettings) => void; urlRef: React.MutableRefObject<string | null>;
  go: (screen: Screen) => void;
}) {
  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const objectUrl = URL.createObjectURL(file);
    urlRef.current = objectUrl;
    patch({ photoUrl: objectUrl, photoName: file.name });
  };
  const useDemo = () => {
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
    patch({ photoUrl: asset(DEMO_PHOTO), photoName: 'Demo photo (sample room)' });
  };
  const toggleHelp = (item: string) => patch({
    help: intake.help.includes(item) ? intake.help.filter((value) => value !== item) : [...intake.help, item],
  });

  return (
    <form onSubmit={(event) => { event.preventDefault(); go('plan'); }} aria-labelledby="df-intake-h">
      <h1 className="df-h1" id="df-intake-h">Design my room</h1>
      <p className="df-lede">Six quick steps. Nothing is uploaded; your photo stays on this device.</p>
      <section className="df-card" aria-labelledby="df-s1">
        <span className="df-eyebrow">1</span><h2 className="df-h2" id="df-s1">Your room photo</h2>
        {intake.photoUrl && <img className="df-photo" src={intake.photoUrl} alt="Your chosen room photo preview" data-testid="img-intake-photo" />}
        {intake.photoName && <p className="df-note" data-testid="text-photo-name">{intake.photoName}</p>}
        <label className="df-field">Choose a photo from this device
          <input type="file" accept="image/*" onChange={(event) => onFile(event.target.files?.[0])} data-testid="input-room-photo" />
        </label>
        <button type="button" className="df-btn ghost" onClick={useDemo} data-testid="button-use-demo-photo">Use demo photo instead</button>
      </section>

      <section className="df-card" aria-labelledby="df-s2">
        <span className="df-eyebrow">2</span><h2 className="df-h2" id="df-s2">Tell us about your space</h2>
        <label className="df-field">Room type
          <select value={intake.roomType} onChange={(event) => patch({ roomType: event.target.value })} data-testid="select-room-type">
            {ROOM_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <div className="df-dims">
          {([['width', 'Width (ft)'], ['length', 'Length (ft)'], ['height', 'Ceiling (ft)']] as const).map(([key, label]) => (
            <label className="df-field" key={key}>{label}
              <input type="text" inputMode="decimal" value={intake[key]} onChange={(event) => patch({ [key]: event.target.value })} placeholder="Optional" data-testid={`input-room-${key}`} />
            </label>
          ))}
        </div>
        <p className="df-note">Measurements are optional, but they help us recommend pieces that fit better.</p>
      </section>

      <div className="df-card" style={{ padding: 0, border: 0, background: 'none' }}>
        <span className="df-eyebrow" style={{ marginTop: 16 }}>3 · Room budget</span>
        <RoomBudgetSelector value={budget} onChange={setBudget} copy={{
          heading: 'What would you like to spend?',
          flexibility: 'How closely should we stick to it?',
          helper: 'This is your budget for the whole space. We’ll balance your selections across the room.',
        }} />
      </div>

      <fieldset className="df-card" aria-labelledby="df-s4">
        <span className="df-eyebrow">4</span><h2 className="df-h2" id="df-s4">What would you like help with?</h2>
        <p className="df-note" id="df-help-hint">Choose as many as you’d like.</p>
        <div className="df-chips" role="group" aria-labelledby="df-s4" aria-describedby="df-help-hint" data-testid="group-help">
          {HELP.map((item) => <Toggle key={item} label={item} on={intake.help.includes(item)} onClick={() => toggleHelp(item)} id={`help-${slug(item)}`} />)}
        </div>
      </fieldset>

      <section className="df-card" aria-labelledby="df-s5">
        <span className="df-eyebrow">5</span><h2 className="df-h2" id="df-s5">What would you like to keep?</h2>
        <p className="df-note" id="df-keep-hint">We’ll design around the pieces you want to keep.</p>
        <div className="df-chips" role="radiogroup" aria-labelledby="df-s5" aria-describedby="df-keep-hint" data-testid="group-keep">
          {KEEP.map((item) => <Toggle role="radio" key={item} label={item === 'Keep most of the room' ? 'Keep most of the space' : item}
            on={intake.keep === item} onClick={() => patch({ keep: item })} id={`keep-${slug(item)}`} />)}
        </div>
        <label className="df-field">Tell us what you want to keep (optional)
          <textarea rows={2} value={intake.keepNote} onChange={(event) => patch({ keepNote: event.target.value })} placeholder="Keep the sofa, TV cabinet and rug." data-testid="input-keep-note" />
        </label>
      </section>

      <StyleDirectionSection style={intake.style} feel={feel}
        onStyleChange={(style) => patch({ style })} onFeelChange={setFeel} />
      <div className="df-actions">
        <button type="submit" className="df-btn" data-testid="button-see-plan">See a sample room plan</button>
        <button type="button" className="df-btn ghost" onClick={() => go('start')} data-testid="button-back-start">Back</button>
      </div>
      <p className="df-note">Review mode: this shows a mocked plan. No analysis runs.</p>
    </form>
  );
}

function Plan({ intake, budget, picked, estimate, sofaIdx, swap, imageNotice, setImageNotice, go }: {
  intake: Intake; budget: RoomBudgetSettings; picked: typeof OTHER_PRODUCTS; estimate: ReturnType<typeof estimateRoomBudget>;
  sofaIdx: number; swap: () => void; imageNotice: boolean; setImageNotice: (value: boolean) => void; go: (screen: Screen) => void;
}) {
  const piecesRef = useRef<HTMLElement>(null);
  const target = budgetTarget(budget);
  return (
    <div>
      <RoomPlanDirectionSection intake={intake} asset={asset} />
      <section className="df-card" aria-labelledby="df-pieces-h" ref={piecesRef} tabIndex={-1} data-testid="section-pieces">
        <h2 className="df-h2" id="df-pieces-h">The pieces we chose</h2>
        <ul className="df-list" data-testid="section-recommendations">
          {picked.map((product) => (
            product.slot === 'Sofa' || product.slot === 'Rug' || product.slot === 'Lighting'
              ? <DesignerRecommendationCard key={product.id} product={product} intakeStyle={intake.style} />
              : <li className="df-prod" key={product.id} data-testid={`card-product-${product.id}`}>
                  <img src={product.imageUrl} alt={`Illustration of ${product.name}`} />
                  <div>
                    <span className="df-tag">{product.slot} · mocked</span>
                    <h3>{product.name}</h3>
                    <span className="df-price" data-testid={`text-price-${product.id}`}>{typeof product.price === 'number' ? `${money(product.price)} sample price` : 'Price pending'}</span>
                    <p>{product.why}</p>
                    <p className="df-note">Shop link: unavailable in review mode.</p>
                  </div>
                </li>
          ))}
        </ul>
      </section>
      <section className="df-card" aria-labelledby="df-budget">
        <h2 className="df-h2" id="df-budget">Your room budget</h2>
        {target === null && <p className="df-note" data-testid="text-no-budget">No budget set. Adjust the plan to add one.</p>}
        <RoomBudgetEstimate total={estimate.total} target={estimate.target} unknownCount={estimate.unknownCount} missingCount={estimate.missingCount} />
        <div className="df-stat"><span>Estimated total</span><strong data-testid="text-budget-total">{money(estimate.total)}</strong></div>
        {target !== null && (
          estimate.total > target
            ? <div className="df-stat df-over"><span>Over target</span><strong data-testid="text-budget-over">{money(estimate.total - target)}</strong></div>
            : <div className="df-stat"><span>Remaining</span><strong data-testid="text-budget-remaining">{money(estimate.remaining)}</strong></div>
        )}
        <p className="df-note">Mocked prices; excludes tax and shipping.</p>
      </section>
      <section className="df-card" aria-labelledby="df-why">
        <h2 className="df-h2" id="df-why">Why this works</h2>
        <ul className="df-ul">{REASONS.map(([title, detail]) => <li key={title}><strong>{title}.</strong> {detail}</li>)}</ul>
      </section>
      <div className="df-actions">
        <button type="button" className="df-btn" onClick={() => setImageNotice(true)} data-testid="button-create-room-image">Create room image</button>
        {imageNotice && (
          <div className="df-msg" role="status" data-testid="text-image-not-connected">
            Local-only acknowledgement: room-image creation is simulated for this review. No rendering or image analysis runs, and no redesign result was created.
          </div>
        )}
        <button type="button" className="df-btn ghost" onClick={swap} data-testid="button-swap-product">Swap a product</button>
        <p className="df-note" style={{ margin: 0 }} data-testid="text-swap-status">Sofa is currently option {sofaIdx + 1} of {SOFA_OPTIONS.length} (fixture choice).</p>
        <button type="button" className="df-btn ghost" onClick={() => go('intake')} data-testid="button-adjust-plan">Adjust the plan</button>
        <button type="button" className="df-btn ghost" data-testid="button-shop-room"
          onClick={() => { piecesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); piecesRef.current?.focus({ preventScroll: true }); }}>
          Shop the room
        </button>
      </div>
    </div>
  );
}