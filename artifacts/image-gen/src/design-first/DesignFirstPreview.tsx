import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RoomBudgetSelector, RoomBudgetEstimate } from '../RoomBudgetSelector';
import { EMPTY_BUDGET, budgetTarget, estimateRoomBudget, money, type RoomBudgetSettings } from '../roomBudget';
import {
  CONCEPT_PHOTO, DEMO_PHOTO, EMPTY_INTAKE, HELP, KEEP, MOCK_CATALOG, MOCK_LABEL, OTHER_PRODUCTS,
  REASONS, ROOM_TYPES, SOFA_OPTIONS, STYLES, type Intake,
} from './fixtures';
import './design-first.css';

export type DesignFirstScreen = 'start' | 'intake' | 'plan';
export type DesignFirstPreviewProps = { screen?: DesignFirstScreen };

const BASE = import.meta.env.BASE_URL.replace(/\/?$/, '/');
const ROOT = `${BASE}customer/design-preview`;
const PATHS: Record<DesignFirstScreen, string> = { start: ROOT, intake: `${ROOT}/intake`, plan: `${ROOT}/plan` };
const fromPath = (): DesignFirstScreen => {
  const p = window.location.pathname.replace(/\/+$/, '');
  return p.endsWith('/intake') ? 'intake' : p.endsWith('/plan') ? 'plan' : 'start';
};
const asset = (p: string) => `${BASE}${p}`;

function Banner() {
  return <p className="df-banner" data-testid="text-mock-banner"><strong>Review preview.</strong> {MOCK_LABEL} Nothing is sent, saved or rendered.</p>;
}

export function DesignFirstPreview({ screen }: DesignFirstPreviewProps) {
  const [path, setPath] = useState<DesignFirstScreen>(() => fromPath());
  const current = screen ?? path;
  const [intake, setIntake] = useState<Intake>(EMPTY_INTAKE);
  const [budget, setBudget] = useState<RoomBudgetSettings>({ ...EMPTY_BUDGET, range: '3000-5000' });
  const [sofaIdx, setSofaIdx] = useState(0);
  const [msg, setMsg] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    const on = () => setPath(fromPath());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [current]);

  const go = useCallback((s: DesignFirstScreen) => {
    window.history.pushState(null, '', PATHS[s]);
    setPath(s);
  }, []);
  const patch = (p: Partial<Intake>) => setIntake((i) => ({ ...i, ...p }));

  const picked = useMemo(() => [SOFA_OPTIONS[sofaIdx], ...OTHER_PRODUCTS], [sofaIdx]);
  const est = useMemo(() => estimateRoomBudget(MOCK_CATALOG, picked.map((p) => p.id), intake.roomType, budget), [picked, intake.roomType, budget]);

  return (
    <main className="df-root" data-testid={`screen-design-${current}`}>
      <span className="df-brand">North + Neighbor</span>
      <Banner />
      {current === 'start' && <Start go={go} />}
      {current === 'intake' && <IntakeScreen intake={intake} patch={patch} budget={budget} setBudget={setBudget} urlRef={urlRef} go={go} />}
      {current === 'plan' && (
        <Plan intake={intake} budget={budget} picked={picked} est={est} sofaIdx={sofaIdx}
          swap={() => setSofaIdx((i) => (i + 1) % SOFA_OPTIONS.length)} msg={msg} setMsg={setMsg} go={go} />
      )}
    </main>
  );
}

function Start({ go }: { go: (s: DesignFirstScreen) => void }) {
  return (
    <section aria-labelledby="df-start-h">
      <h1 className="df-h1" id="df-start-h">Know the room before you shop.</h1>
      <img className="df-hero" src={asset(DEMO_PHOTO)} alt="Sample living room used as a demo illustration" data-testid="img-start-hero" />
      <div className="df-card">
        <button type="button" className="df-btn" onClick={() => go('intake')} data-testid="button-design-my-room">Design my room</button>
        <p className="df-lede" style={{ marginTop: 12, marginBottom: 0 }}>Share a photo of your space and we’ll create a shoppable design plan around your room, style and budget.</p>
      </div>
      <div style={{ marginTop: 20 }}>
        <a className="df-link" href={`${BASE}customer/start`} data-testid="link-have-pieces">I already have pieces in mind</a>
        <p className="df-note" style={{ marginTop: 0 }}>Start with products from our catalog or add your own finds.</p>
      </div>
    </section>
  );
}

function Toggle({ label, on, onClick, id, role }: { label: string; on: boolean; onClick: () => void; id: string; role?: 'radio' }) {
  return role === 'radio'
    ? <button type="button" role="radio" aria-checked={on} className="df-chip" onClick={onClick} data-testid={id}>{label}</button>
    : <button type="button" aria-pressed={on} className="df-chip" onClick={onClick} data-testid={id}>{label}</button>;
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');

function IntakeScreen({ intake, patch, budget, setBudget, urlRef, go }: {
  intake: Intake; patch: (p: Partial<Intake>) => void; budget: RoomBudgetSettings;
  setBudget: (b: RoomBudgetSettings) => void; urlRef: React.MutableRefObject<string | null>; go: (s: DesignFirstScreen) => void;
}) {
  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const u = URL.createObjectURL(f);
    urlRef.current = u;
    patch({ photoUrl: u, photoName: f.name });
  };
  const useDemo = () => {
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
    patch({ photoUrl: asset(DEMO_PHOTO), photoName: 'Demo photo (sample room)' });
  };
  const toggleHelp = (h: string) => patch({ help: intake.help.includes(h) ? intake.help.filter((x) => x !== h) : [...intake.help, h] });
  return (
    <form onSubmit={(e) => { e.preventDefault(); go('plan'); }} aria-labelledby="df-intake-h">
      <h1 className="df-h1" id="df-intake-h">Design my room</h1>
      <p className="df-lede">Six quick steps. Nothing is uploaded; your photo stays on this device.</p>

      <section className="df-card" aria-labelledby="df-s1">
        <span className="df-eyebrow">1</span><h2 className="df-h2" id="df-s1">Your room photo</h2>
        {intake.photoUrl && <img className="df-photo" src={intake.photoUrl} alt="Your chosen room photo preview" data-testid="img-intake-photo" />}
        {intake.photoName && <p className="df-note" data-testid="text-photo-name">{intake.photoName}</p>}
        <label className="df-field">Choose a photo from this device
          <input type="file" accept="image/*" onChange={(e) => onFile(e.target.files?.[0])} data-testid="input-room-photo" />
        </label>
        <button type="button" className="df-btn ghost" onClick={useDemo} data-testid="button-use-demo-photo">Use demo photo instead</button>
      </section>

      <section className="df-card" aria-labelledby="df-s2">
        <span className="df-eyebrow">2</span><h2 className="df-h2" id="df-s2">Tell us about your space</h2>
        <label className="df-field">Room type
          <select value={intake.roomType} onChange={(e) => patch({ roomType: e.target.value })} data-testid="select-room-type">
            {ROOM_TYPES.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
          </select>
        </label>
        <div className="df-dims">
          {([['width', 'Width (ft)'], ['length', 'Length (ft)'], ['height', 'Ceiling (ft)']] as const).map(([k, l]) => (
            <label className="df-field" key={k}>{l}
              <input type="text" inputMode="decimal" value={intake[k]} onChange={(e) => patch({ [k]: e.target.value })} placeholder="Optional" data-testid={`input-room-${k}`} />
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
          {HELP.map((h) => <Toggle key={h} label={h} on={intake.help.includes(h)} onClick={() => toggleHelp(h)} id={`help-${slug(h)}`} />)}
        </div>
      </fieldset>

      <section className="df-card" aria-labelledby="df-s5">
        <span className="df-eyebrow">5</span><h2 className="df-h2" id="df-s5">What would you like to keep?</h2>
        <p className="df-note" id="df-keep-hint">We’ll design around the pieces you want to keep.</p>
        <div className="df-chips" role="radiogroup" aria-labelledby="df-s5" aria-describedby="df-keep-hint" data-testid="group-keep">
          {KEEP.map((k) => <Toggle role="radio" key={k} label={k === 'Keep most of the room' ? 'Keep most of the space' : k} on={intake.keep === k} onClick={() => patch({ keep: k })} id={`keep-${slug(k)}`} />)}
        </div>
        <label className="df-field">Tell us what you want to keep (optional)
          <textarea rows={2} value={intake.keepNote} onChange={(e) => patch({ keepNote: e.target.value })} placeholder="Keep the sofa, TV cabinet and rug." data-testid="input-keep-note" />
        </label>
      </section>

      <section className="df-card" aria-labelledby="df-s6">
        <span className="df-eyebrow">6</span><h2 className="df-h2" id="df-s6">Style direction</h2>
        <div className="df-chips" role="radiogroup" aria-labelledby="df-s6" data-testid="group-style">
          {STYLES.map((s) => <Toggle role="radio" key={s} label={s} on={intake.style === s} onClick={() => patch({ style: s })} id={`style-${slug(s)}`} />)}
        </div>
      </section>

      <div className="df-actions">
        <button type="submit" className="df-btn" data-testid="button-see-plan">See a sample room plan</button>
        <button type="button" className="df-btn ghost" onClick={() => go('start')} data-testid="button-back-start">Back</button>
      </div>
      <p className="df-note">Review mode: this shows a mocked plan. No analysis runs.</p>
    </form>
  );
}

function Plan({ intake, budget, picked, est, sofaIdx, swap, msg, setMsg, go }: {
  intake: Intake; budget: RoomBudgetSettings; picked: typeof OTHER_PRODUCTS; est: ReturnType<typeof estimateRoomBudget>;
  sofaIdx: number; swap: () => void; msg: boolean; setMsg: (b: boolean) => void; go: (s: DesignFirstScreen) => void;
}) {
  const piecesRef = useRef<HTMLElement>(null);
  const room = ROOM_TYPES.find(([id]) => id === intake.roomType)?.[1] ?? 'room';
  const target = budgetTarget(budget);
  const dims = [intake.width, intake.length, intake.height].some(Boolean);
  return (
    <div>
      <h1 className="df-h1">Your North + Neighbor room plan</h1>
      <p className="df-lede">Here’s the direction we’d take for your space.</p>
      <p className="df-note" data-testid="text-plan-choices">
        Based on: {room.toLowerCase()}, {intake.style}, {intake.keep.toLowerCase()}, help with {intake.help.length ? intake.help.join(', ').toLowerCase() : 'nothing selected'}.
        {intake.keepNote && <> Keep: {intake.keepNote}.</>}
      </p>
      <img className="df-photo" src={intake.photoUrl ?? asset(DEMO_PHOTO)} alt="Room photo used for this sample plan" data-testid="img-plan-room" />

      <section className="df-card" aria-labelledby="df-layout">
        <h2 className="df-h2" id="df-layout">The layout</h2>
        <p style={{ margin: 0 }} data-testid="text-layout">
          In this sample direction, place seating along the longest suitable wall, anchor it with a rug, and balance it with storage opposite. Leave the main walkway open.
          {dims ? ' Your measurements are noted for fit checks, which are not run in this preview.' : ' Add measurements for more accurate fit checks.'}
        </p>
        <p className="df-note" data-testid="text-fit-verification">Fit not verified. This mock does not check sizes, placement or clearances.</p>
      </section>

      <section className="df-card" aria-labelledby="df-pieces-h" ref={piecesRef} tabIndex={-1} data-testid="section-pieces">
        <h2 className="df-h2" id="df-pieces-h">The pieces we chose</h2>
        <p className="df-note">{MOCK_LABEL}</p>
        <ul className="df-list">
          {picked.map((p) => (
            <li className="df-prod" key={p.id} data-testid={`card-product-${p.id}`}>
              <img src={p.imageUrl} alt={`Illustration of ${p.name}`} />
              <div>
                <span className="df-tag">{p.slot} · mocked</span>
                <h3>{p.name}</h3>
                <span className="df-price" data-testid={`text-price-${p.id}`}>{typeof p.price === 'number' ? `${money(p.price)} sample price` : 'Price pending'}</span>
                <p>{p.why}</p>
                <p className="df-note">Shop link: unavailable in review mode.</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="df-card" aria-labelledby="df-budget">
        <h2 className="df-h2" id="df-budget">Your room budget</h2>
        {target === null && <p className="df-note" data-testid="text-no-budget">No budget set. Adjust the plan to add one.</p>}
        <RoomBudgetEstimate total={est.total} target={est.target} unknownCount={est.unknownCount} missingCount={est.missingCount} />
        <div className="df-stat"><span>Estimated total</span><strong data-testid="text-budget-total">{money(est.total)}</strong></div>
        {target !== null && (
          est.total > target
            ? <div className="df-stat df-over"><span>Over target</span><strong data-testid="text-budget-over">{money(est.total - target)}</strong></div>
            : <div className="df-stat"><span>Remaining</span><strong data-testid="text-budget-remaining">{money(est.remaining)}</strong></div>
        )}
        <p className="df-note">Mocked prices; excludes tax and shipping.</p>
      </section>

      <section className="df-card" aria-labelledby="df-why">
        <h2 className="df-h2" id="df-why">Why this works</h2>
        <ul className="df-ul">
          {REASONS.map(([t, d]) => <li key={t}><strong>{t}.</strong> {d}</li>)}
        </ul>
      </section>

      <div className="df-actions">
        <button type="button" className="df-btn" onClick={() => setMsg(true)} data-testid="button-create-room-image">Create room image</button>
        {msg && (
          <div className="df-msg" role="status" data-testid="text-image-not-connected">
            Room image creation is not connected in this preview. No image is generated or sent anywhere.
            <img className="df-photo" style={{ marginTop: 8, marginBottom: 0 }} src={asset(CONCEPT_PHOTO)} alt="Existing sample lifestyle photo, not a generated result" />
            <span className="df-note">Sample lifestyle photo for reference only. It is not a result for your room.</span>
          </div>
        )}
        <button type="button" className="df-btn ghost" onClick={swap} data-testid="button-swap-product">Swap a product</button>
        <p className="df-note" style={{ margin: 0 }} data-testid="text-swap-status">Sofa is currently option {sofaIdx + 1} of {SOFA_OPTIONS.length} (fixture choice).</p>
        <button type="button" className="df-btn ghost" onClick={() => go('intake')} data-testid="button-adjust-plan">Adjust the plan</button>
        <button type="button" className="df-btn ghost" data-testid="button-shop-room"
          onClick={() => { piecesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); piecesRef.current?.focus({ preventScroll: true }); }}>Shop the room</button>
      </div>
      <p className="df-note">The existing guided revision workflow is unchanged and not part of this preview.</p>
    </div>
  );
}

export default DesignFirstPreview;
