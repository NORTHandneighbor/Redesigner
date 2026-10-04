import { useEffect, useMemo, useRef, useState } from 'react';
import { BUDGET_RANGES, budgetTarget, money, type RoomBudgetSettings } from './baseline/roomBudget';
import { DEMO_PHOTO, EMPTY_INTAKE, FEELS, HELP, KEEP, STYLES, type Intake } from './baseline/design-first/fixtures';
import { getNextAlternative, reconcileRecommendations, productPriceLabel, type MockProduct } from './catalog';
import { useLiveCatalog } from './useLiveCatalog';
import { ProductLibrary } from './ProductLibrary';
import { MOCK_STYLE_DIRECTIONS, resolveMockedStyleInterpretation } from './baseline/design-first/style-direction-quiz';
import { Account, EmptyProjects, Loading, SavedProjects, type MockSavedSample } from './SupportScreens';
import { Welcome } from './Welcome';
import './flow.css';

export type StudioStage = 'start' | 'space' | 'help' | 'budget' | 'style' | 'plan' | 'pieces' | 'account' | 'saved' | 'empty' | 'loading';
const STAGES: StudioStage[] = ['start', 'space', 'help', 'budget', 'style', 'plan', 'pieces'];
const STAGE_COPY: Record<Exclude<StudioStage, 'account' | 'saved' | 'empty' | 'loading'>, { kicker: string; title: string; sub: string }> = {
  start: { kicker: '', title: 'Design a space that feels like you.', sub: 'Upload a photo. We’ll help with layout, scale, style, budget and shoppable pieces.' },
  space: { kicker: 'First, your space', title: 'Show us where to begin.', sub: 'A photo helps us understand the light, layout and character already there.' },
  help: { kicker: 'A few thoughtful details', title: 'What would feel better?', sub: 'Choose everything you’d like a hand with. We’ll keep the plan focused on what matters to you.' },
  budget: { kicker: 'Comfortable and considered', title: 'What feels right to spend?', sub: 'This is for the whole space. We’ll balance the plan around your number, not one piece at a time.' },
  style: { kicker: 'Find your feeling', title: 'Which spaces draw you in?', sub: 'Pick 3–5 images. No style vocabulary needed — we’ll read the common thread and blend it into one direction.' },
  plan: { kicker: 'Made for your home', title: 'Your North + Neighbor plan', sub: 'A considered first pass, built around your space and the things you told us matter.' },
  pieces: { kicker: 'Only after the plan', title: 'Pieces that make it real.', sub: 'Browse saved products. Each choice is optional; fit and current retailer details need confirmation.' },
};
const HOME_SPACES = [
  ['living-area', 'Living area'], ['bedroom', 'Bedroom'], ['dining-area', 'Dining area'], ['home-office', 'Home office'],
  ['entry', 'Entry'], ['nook', 'Nook'], ['wall', 'A wall'], ['patio', 'Patio'], ['built-ins', 'Built-ins'],
  ['bathroom', 'Bathroom'], ['kids-room', 'Kids’ room'], ['whole-home', 'A few connected spaces'], ['other', 'Somewhere else'],
];
const DEMO_URL = `/__mockup/images/north-neighbor-studio/${DEMO_PHOTO.replace(/^customer\/design-preview\//, '')}`;
const HELP_ALL = [...HELP];
const directIntake = (): Intake => ({
  ...EMPTY_INTAKE, photoUrl: DEMO_URL, photoName: 'Example living space', roomType: 'living-area',
  help: ['Better layout', 'Lighting', 'Storage'], keep: 'Keep a few pieces', keepNote: 'Keep the framed art.',
  width: '14', length: '18', height: '9',
});
const STYLE_SEED = ['warm-organic', 'modern-farmhouse', 'transitional'];
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
const productPrice = (product: MockProduct) => typeof product.price === 'number' && product.currency === 'USD' ? product.price : 0;
const localAlternate = getNextAlternative;

export function DesignSpaceFlow({ initialStage }: { initialStage: StudioStage }) {
  const { catalog, loading: catalogLoading, error: catalogError, reload: reloadCatalog } = useLiveCatalog();
  const [stage, setStage] = useState<StudioStage>(initialStage);
  const [intake, setIntake] = useState<Intake>(() => initialStage === 'start' ? { ...EMPTY_INTAKE, roomType: 'living-area', help: [], keep: '' } : directIntake());
  const [budget, setBudget] = useState<RoomBudgetSettings>(() => ({ range: initialStage === 'start' ? '3000-5000' : '3000-5000', customAmount: '', preference: 'around' }));
  const [selectedStyles, setSelectedStyles] = useState<string[]>(() => initialStage === 'start' || initialStage === 'space' || initialStage === 'help' || initialStage === 'budget' ? [] : STYLE_SEED);
  const [variation, setVariation] = useState(0);
  const [directionConfirmed, setDirectionConfirmed] = useState(initialStage === 'plan' || initialStage === 'pieces');
  const [products, setProducts] = useState<MockProduct[]>([]);
  const productsRef = useRef(products);
  productsRef.current = products;
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [sheet, setSheet] = useState<{ type: 'notice' | 'detail' | 'swap' | 'sample'; product?: MockProduct; copy?: string; sample?: { title: string; spaceType: string; direction: string; reasoning: string } } | null>(null);
  const [imageNotice, setImageNotice] = useState(false);
  const [wordFeel, setWordFeel] = useState('');
  const [showWordChoices, setShowWordChoices] = useState(false);
  const [directionMethod, setDirectionMethod] = useState<'images' | 'words'>('images');
  const imageUrl = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const returnStage = useRef<StudioStage>(['account', 'saved', 'empty', 'loading'].includes(initialStage) ? 'start' : initialStage);

  useEffect(() => () => { if (imageUrl.current) URL.revokeObjectURL(imageUrl.current); }, []);
  useEffect(() => {
    const previousProducts = productsRef.current;
    setProducts((previous) => reconcileRecommendations(previous, catalog));
    setChosen((previous) => Object.fromEntries(Object.entries(previous).filter(([category]) =>
      catalog.some(product => product.id === previousProducts.find(p => p.category === category)?.id))));
    setSheet(null);
  }, [catalog]);
  useEffect(() => { contentRef.current?.scrollTo?.({ top: 0 }); window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }); }, [stage]);
  useEffect(() => {
    if (!sheet) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSheet(null); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [sheet]);

  const patchIntake = (patch: Partial<Intake>) => setIntake((current) => ({ ...current, ...patch }));
  const cards = useMemo(() => MOCK_STYLE_DIRECTIONS.filter((card) => selectedStyles.includes(card.id)), [selectedStyles]);
  const wordStyleCard = MOCK_STYLE_DIRECTIONS.find((card) => card.label === intake.style)
    ?? MOCK_STYLE_DIRECTIONS.find((card) => card.id === 'warm-organic');
  const wordInterpretation = intake.style && wordFeel && wordStyleCard
    ? { ...resolveMockedStyleInterpretation([wordStyleCard], variation), influences: [intake.style, wordFeel] }
    : null;
  const imageInterpretation = cards.length >= 3 && cards.length <= 5 ? resolveMockedStyleInterpretation(cards, variation) : null;
  const interpretation = directionMethod === 'words' ? wordInterpretation : imageInterpretation;
  const estimateTotal = products.reduce((sum, product) => sum + productPrice(product), 0);
  const chosenTotal = products.reduce((sum, product) => sum + (chosen[product.slot] ? productPrice(product) : 0), 0);
  const target = budgetTarget(budget);
  const isSupport = ['account', 'saved', 'empty', 'loading'].includes(stage);
  const step = Math.max(1, STAGES.indexOf(stage));

  const go = (next: StudioStage) => setStage(next);
  const openSupport = (next: StudioStage) => { if (!['account', 'saved', 'empty', 'loading'].includes(stage)) returnStage.current = stage; go(next); };
  const returnToFlow = () => go(returnStage.current);
  const back = () => go(stage === 'space' ? 'start' : stage === 'help' ? 'space' : stage === 'budget' ? 'help' : stage === 'style' ? 'budget' : stage === 'plan' ? 'style' : stage === 'pieces' ? 'plan' : 'start');
  const setPhotoFile = (file?: File) => {
    if (!file) return;
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    const localUrl = URL.createObjectURL(file);
    imageUrl.current = localUrl;
    patchIntake({ photoUrl: localUrl, photoName: file.name });
  };
  const useExample = () => {
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = null;
    patchIntake({ photoUrl: DEMO_URL, photoName: 'Example living space' });
  };
  const toggleHelp = (choice: string) => patchIntake({
    help: intake.help.includes(choice) ? intake.help.filter((item) => item !== choice) : [...intake.help, choice],
  });
  const toggleStyle = (id: string) => {
    setDirectionMethod('images');
    setDirectionConfirmed(false);
    setSelectedStyles((items) => items.includes(id) ? items.filter((item) => item !== id) : items.length < 5 ? [...items, id] : items);
  };
  const chooseWordStyle = (value: string) => { patchIntake({ style: value }); setDirectionMethod('words'); setDirectionConfirmed(false); };
  const chooseWordFeel = (value: string) => { setWordFeel(value); setDirectionMethod('words'); setDirectionConfirmed(false); };
  const swapProduct = (product: MockProduct) => {
    const alternate = localAlternate(product, catalog);
    if (!alternate) return;
    setProducts((current) => current.map((item) => item.slot === product.slot ? alternate : item));
    setSheet(null);
  };
  const toggleChosen = (slot: string) => setChosen((state) => ({ ...state, [slot]: !state[slot] }));

  return (
    <div className="nn-space" data-testid={`stage-${stage}`}>
      {stage === 'start' ? <Welcome onStart={() => go('space')} onAccount={() => openSupport('account')} onSaved={() => openSupport('saved')} /> : <>
      <div className="nn-frame">
        <header className="nn-topbar">
          <div className="nn-brand-lockup"><span className="nn-monogram" aria-hidden="true">N<span>+</span>N</span><span className="nn-wordmark">North <b>+</b> Neighbor</span></div>
          <span className="nn-preview">Local preview</span>
        </header>
        <nav className="nn-utility-nav" aria-label="Preview pages">
          <button type="button" onClick={() => openSupport('account')} data-testid="nav-account">Account</button>
          <button type="button" onClick={() => openSupport('saved')} data-testid="nav-saved">Saved projects</button>
        </nav>
        <main className="nn-content" ref={contentRef} data-testid="flow-content">
          {stage !== 'plan' && stage !== 'pieces' && !isSupport && (
            <div className="nn-progress" aria-label={`Step ${step} of 4`}>
              <span>0{step} / 04</span><div className="nn-progress-track"><div className="nn-progress-fill" style={{ width: `${Math.min(step * 25, 100)}%` }} /></div>
            </div>
          )}
          {stage === 'account' && <Account onBack={returnToFlow} onSaved={() => openSupport('saved')} onStart={() => go('space')} />}
          {stage === 'saved' && <SavedProjects onBack={returnToFlow} onStart={() => go('space')} onOpen={(sample) => setSheet({ type: 'sample', sample })} onEmpty={() => openSupport('empty')} />}
          {stage === 'empty' && <EmptyProjects onBack={returnToFlow} onStart={() => go('space')} />}
          {stage === 'loading' && <Loading onBack={() => go('plan')} onContinue={() => go('plan')} />}
          {stage === 'space' && (
            <section aria-labelledby="space-title">
              <Heading stage={stage} />
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">A photo of your space</h2><span className="nn-badge">On this device</span></div>
                <div className="nn-photo-well" data-testid="photo-preview">
                  {intake.photoUrl ? <img className="nn-photo" src={intake.photoUrl} alt="Selected space, shown uncropped" data-testid="img-space-photo" /> : (
                    <div className="nn-photo-empty"><div className="nn-photo-empty-mark" aria-hidden="true" /><strong>Start with the space as it is.</strong><div className="nn-note">No photo selected yet</div></div>
                  )}
                </div>
                {intake.photoName && <p className="nn-note" data-testid="text-photo-name">{intake.photoName}</p>}
                <div className="nn-upload-row">
                  <label className="nn-btn nn-btn-secondary nn-file-label">
                    Choose a photo
                    <input ref={fileRef} type="file" accept="image/*" aria-label="Choose a space photo from this device" data-testid="input-space-photo" onChange={(event) => { setPhotoFile(event.target.files?.[0]); event.currentTarget.value = ''; }} />
                  </label>
                  <button className="nn-btn nn-btn-secondary" type="button" onClick={useExample} data-testid="button-use-example">Use example</button>
                </div>
                <p className="nn-note">Your photo stays in this preview. Nothing is uploaded or analyzed.</p>
                <button className="nn-btn-text nn-space-pieces-link" type="button" onClick={() => setSheet({ type: 'notice', copy: 'Tell us which pieces you already have in the next step. We’ll keep the focus on understanding your space first; recommendations only appear after the plan.' })} data-testid="button-pieces-in-mind-space">Already have pieces in mind?</button>
              </div>
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">What kind of space?</h2></div>
                <label className="nn-field">Space type
                  <select className="nn-select" value={intake.roomType} onChange={(event) => patchIntake({ roomType: event.target.value })} data-testid="select-space-type">
                    {HOME_SPACES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                  </select>
                </label>
                <div className="nn-card-head" style={{ marginTop: 17, marginBottom: 0 }}><h3 className="nn-card-title">Measurements <span className="nn-note">(optional)</span></h3></div>
                <div className="nn-measurements">
                  {([['width', 'Width'], ['length', 'Length'], ['height', 'Ceiling']] as const).map(([key, label]) => (
                    <label className="nn-field" key={key}>{label} · ft
                      <input className="nn-input" type="number" inputMode="decimal" min="0" step="0.5" placeholder="—" value={intake[key]} onChange={(event) => patchIntake({ [key]: event.target.value })} data-testid={`input-space-${key}`} />
                    </label>
                  ))}
                </div>
              </div>
              <Navigation back={back} next={() => go('help')} backLabel="Back" nextLabel="Continue" testId="space" />
            </section>
          )}
          {stage === 'help' && (
            <section aria-labelledby="help-title">
              <Heading stage={stage} />
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">I’d love help with…</h2><span className="nn-help-count" data-testid="text-help-count">{intake.help.length} selected</span></div>
                <p className="nn-card-note">Choose as many as you like.</p>
                <div className="nn-chip-grid" role="group" aria-label="Design help topics" data-testid="group-help-choices">
                  {HELP_ALL.map((choice) => <button className="nn-chip" key={choice} type="button" aria-pressed={intake.help.includes(choice)} onClick={() => toggleHelp(choice)} data-testid={`help-${slug(choice)}`}>{choice}</button>)}
                </div>
              </div>
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">What would you like to keep?</h2></div>
                <p className="nn-card-note">We’ll design around the parts that already feel like home.</p>
                <div className="nn-choice-list" role="radiogroup" aria-label="How much to keep" data-testid="group-keep-choices">
                  {KEEP.map((choice) => <button className="nn-choice" type="button" role="radio" aria-checked={intake.keep === choice} aria-pressed={intake.keep === choice} key={choice} onClick={() => patchIntake({ keep: choice })} data-testid={`keep-${slug(choice.replace('the room', 'the space'))}`}>{choice.replace('the room', 'the space')}<span className="nn-radio-dot" /></button>)}
                </div>
                <label className="nn-field">Anything specific in mind?
                  <textarea className="nn-textarea" value={intake.keepNote} onChange={(event) => patchIntake({ keepNote: event.target.value })} placeholder="The sofa, a favorite chair, art…" data-testid="input-keep-details" />
                </label>
              </div>
              <Navigation back={back} next={() => go('budget')} backLabel="Back" nextLabel="Continue" testId="help" />
            </section>
          )}
          {stage === 'budget' && (
            <section aria-labelledby="budget-title">
              <Heading stage={stage} />
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">Your whole-space budget</h2></div>
                <label className="nn-field">A comfortable range
                  <select className="nn-select" value={budget.range} onChange={(event) => setBudget((current) => ({ ...current, range: event.target.value }))} data-testid="select-whole-space-budget">
                    <option value="none">I’m still figuring it out</option>
                    {BUDGET_RANGES.map((range) => <option key={range.id} value={range.id}>{range.label}</option>)}
                    <option value="custom">Set a custom amount</option>
                  </select>
                </label>
                {budget.range === 'custom' && <label className="nn-field">Your amount
                  <input className="nn-input" type="number" min="1" inputMode="decimal" placeholder="e.g. 4,200" value={budget.customAmount} onChange={(event) => setBudget((current) => ({ ...current, customAmount: event.target.value }))} data-testid="input-custom-budget" />
                </label>}
                <p className="nn-card-note">The full space, including the things we’ll work around — not just the shopping list.</p>
              </div>
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">How flexible should we be?</h2></div>
                <div className="nn-choice-list" role="radiogroup" aria-label="Budget flexibility" data-testid="group-budget-flexibility">
                  {([
                    ['under', 'Keep me comfortably under'], ['around', 'Aim around this amount'], ['splurge', 'I can stretch for the right piece'],
                  ] as const).map(([value, label]) => <button className="nn-choice" type="button" role="radio" aria-checked={budget.preference === value} aria-pressed={budget.preference === value} key={value} onClick={() => setBudget((current) => ({ ...current, preference: value }))} data-testid={`budget-flex-${value}`}>{label}<span className="nn-radio-dot" /></button>)}
                </div>
              </div>
              <Navigation back={back} next={() => go('style')} backLabel="Back" nextLabel="Continue" testId="budget" />
            </section>
          )}
          {stage === 'style' && (
            <section aria-labelledby="style-title">
              <Heading stage={stage} />
              <div className="nn-card">
                <div className="nn-card-head"><h2 className="nn-card-title">Choose 3–5 that feel like you</h2><span className="nn-style-count" data-testid="text-style-count">{selectedStyles.length} / 5</span></div>
                <div className="nn-style-grid" role="group" aria-label="Image inspiration quiz" data-testid="group-style-quiz">
                  {MOCK_STYLE_DIRECTIONS.map((card) => (
                    <button key={card.id} className="nn-style-card" type="button" aria-pressed={selectedStyles.includes(card.id)} onClick={() => toggleStyle(card.id)} data-testid={`style-choice-${card.id}`}>
                      <img src={card.image} alt="" loading="lazy" /><span className="nn-style-label">{card.label}</span>
                    </button>
                  ))}
                </div>
                <p className="nn-note" role="status" data-testid="text-style-guidance">{directionMethod === 'words'
                  ? wordFeel ? 'Review and confirm your word direction below. Your image picks remain selected.' : 'Choose a feeling to complete your word direction. Your image picks remain selected.'
                  : selectedStyles.length < 3 ? `Choose ${3 - selectedStyles.length} more to see your direction.` : selectedStyles.length === 5 ? 'Five selected. Unpick one to make room for another.' : 'A lovely start — you can change any of these.'}</p>
              </div>
              <button className="nn-btn-text nn-word-toggle" type="button" aria-expanded={showWordChoices} aria-controls="style-word-fallback" onClick={() => setShowWordChoices((visible) => !visible)} data-testid="button-prefer-style-words">
                {showWordChoices ? 'Hide word choices' : 'Prefer to choose by words instead?'}
              </button>
              {showWordChoices && <div className="nn-card nn-word-fallback" id="style-word-fallback" data-testid="style-word-fallback">
                <p className="nn-card-note">An optional alternative to the image quiz. Your image picks stay selected if you switch between approaches.</p>
                <WordChoices label="Which style feels most like you?" group="style" options={STYLES} value={intake.style} onChange={chooseWordStyle} />
                <WordChoices label="How would you like the space to feel?" group="feel" options={FEELS} value={wordFeel} onChange={chooseWordFeel} />
              </div>}
              {interpretation && <div className="nn-card nn-direction" data-testid="style-direction-result">
                <p className="nn-kicker">A first impression</p>
                <h2 className="nn-direction-name" data-testid="text-style-direction">{interpretation.name}</h2>
                <div className="nn-influences">{interpretation.influences.map((influence) => <span className="nn-influence" key={influence}>{influence}</span>)}</div>
                <p className="nn-card-note">{directionMethod === 'words' ? 'A local direction from the style and feeling you chose.' : 'A blended direction, interpreted locally from your image choices.'}</p>
                <button className="nn-btn nn-btn-secondary" type="button" onClick={() => { setVariation((current) => current + 1); setDirectionConfirmed(false); }} data-testid="button-refresh-direction">Try another interpretation</button>
                <button className="nn-btn" type="button" onClick={() => { setDirectionConfirmed(true); }} data-testid="button-confirm-direction">{directionConfirmed ? 'Direction confirmed' : 'Yes, that feels like me'}</button>
                {directionConfirmed && <p className="nn-note" role="status" data-testid="text-direction-confirmed">This blended direction will guide your plan.</p>}
              </div>}
              <Navigation back={back} next={() => directionConfirmed && interpretation ? go('plan') : undefined} backLabel="Back" nextLabel={directionConfirmed ? 'See my plan' : 'Confirm a direction first'} testId="style" nextDisabled={!directionConfirmed || !interpretation} />
            </section>
          )}
          {stage === 'plan' && <Plan intake={intake} direction={interpretation} directionMethod={directionMethod} budgetTarget={target} budgetPreference={budget.preference} onEdit={(targetStage) => go(targetStage)} onCreateImage={() => setImageNotice(true)} imageNotice={imageNotice} onShop={() => go('pieces')} onPreviewLoading={() => { openSupport('loading'); }} onBack={back} />}
          {stage === 'pieces' && (catalogLoading ? <p role="status" className="nn-notice">Loading saved products…</p>
            : catalogError ? <div role="alert" className="nn-notice">{catalogError} <button className="nn-btn nn-btn-secondary" onClick={() => void reloadCatalog()}>Retry catalog</button></div>
            : <Pieces catalog={catalog} products={products} chosen={chosen} chosenTotal={chosenTotal} estimateTotal={estimateTotal} target={target} intake={intake} directionName={interpretation?.name ?? 'A natural welcome'} onToggle={toggleChosen} onDetail={(product) => setSheet({ type: 'detail', product })} onSwap={(product) => setSheet({ type: 'swap', product })} onBack={back} />)}
          <p className="nn-footer-note">A local design review · nothing is sent, saved or purchased.</p>
        </main>
      </div>
      </>}
      {sheet && <Sheet catalog={catalog} sheet={sheet} intake={intake} directionName={interpretation?.name ?? 'A natural welcome'} onClose={() => setSheet(null)} onSwap={swapProduct} />}
    </div>
  );
}

function Heading({ stage }: { stage: Exclude<StudioStage, 'account' | 'saved' | 'empty' | 'loading'> }) {
  const item = STAGE_COPY[stage];
  const id = `${stage}-title`;
  return <header><p className="nn-kicker">{item.kicker}</p><h1 className="nn-title" id={id}>{item.title}</h1><p className="nn-subtitle">{item.sub}</p></header>;
}

function WordChoices({ label, group, options, value, onChange }: {
  label: string;
  group: 'style' | 'feel';
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return <fieldset className="nn-word-question" role="radiogroup" aria-label={label} data-testid={`group-${group}-words`}>
    <legend>{label}</legend>
    <div className="nn-chip-grid">
      {options.map((option) => <button
        className="nn-chip"
        key={option}
        type="button"
        role="radio"
        aria-checked={value === option}
        aria-pressed={value === option}
        onClick={() => onChange(option)}
        data-testid={`word-${group}-${slug(option)}`}
      >{option}</button>)}
    </div>
  </fieldset>;
}


function Navigation({ back, next, backLabel, nextLabel, testId, nextDisabled = false }: { back: () => void; next?: () => void; backLabel: string; nextLabel: string; testId: string; nextDisabled?: boolean }) {
  return <nav className="nn-actions" aria-label="Design steps navigation" data-testid={`navigation-${testId}`}>
    <button className="nn-btn nn-btn-secondary" type="button" onClick={back} data-testid={`button-back-${testId}`}>{backLabel}</button>
    <button className="nn-btn" type="button" disabled={nextDisabled} onClick={next} data-testid={`button-continue-${testId}`}>{nextLabel}</button>
  </nav>;
}

function Plan({ intake, direction, directionMethod, budgetTarget: target, budgetPreference, onEdit, onCreateImage, imageNotice, onShop, onPreviewLoading, onBack }: {
  intake: Intake; direction: ReturnType<typeof resolveMockedStyleInterpretation> | null; directionMethod: 'images' | 'words'; budgetTarget: number | null; budgetPreference: string; onEdit: (stage: StudioStage) => void; onCreateImage: () => void; imageNotice: boolean; onShop: () => void; onPreviewLoading: () => void; onBack: () => void;
}) {
  const help = intake.help.length ? intake.help.join(', ').toLowerCase() : 'a thoughtful refresh across the space';
  const type = HOME_SPACES.find(([value]) => value === intake.roomType)?.[1]?.toLowerCase() ?? 'space';
  const keepLabel = intake.keep || 'Keep a few pieces';
  const keepNarrative = keepLabel.includes('most')
    ? `We’ll preserve the character and the pieces that already work, then make ${help} feel more intentional.`
    : keepLabel.includes('fresh')
      ? `A fresh foundation gives us room to rethink ${help}, while still respecting the light and architecture that make this ${type} yours.`
      : `We’ll build around the pieces you want to keep${intake.keepNote ? ` — especially ${intake.keepNote}` : ''} — and focus the changes on ${help}.`;
  const directionName = direction?.name ?? 'A natural welcome';
  return <section className="nn-plan-screen" aria-labelledby="plan-title">
    <p className="nn-kicker">Your North + Neighbor plan</p>
    <h1 className="nn-title" id="plan-title">A home that feels <em>more like you.</em></h1>
    <p className="nn-subtitle">A first design point of view for your {type}. The plan comes first; shopping is entirely optional.</p>
    <figure className="nn-photo-plan" data-testid="plan-photo">
      {intake.photoUrl ? <img src={intake.photoUrl} alt="Your submitted space, shown uncropped" data-testid="img-plan-space" /> : <div className="nn-photo-empty">No photo selected for this local preview.</div>}
      <figcaption className="nn-note">{intake.photoName || 'Your space'} · reference photo, not analyzed</figcaption>
    </figure>
    <div className="nn-card nn-direction" data-testid="plan-direction">
      <p className="nn-kicker">Your blended direction</p>
      <h2 className="nn-direction-name" data-testid="plan-direction-name">{directionName}</h2>
      <div className="nn-influences">{(direction?.influences ?? ['Warm + organic', 'Modern farmhouse', 'Transitional']).map((influence) => <span className="nn-influence" key={influence}>{influence}</span>)}</div>
      <p className="nn-card-note">{directionMethod === 'words' ? `A local mock direction from your chosen words — ${direction?.influences.join(' with ') ?? 'a natural, considered feeling'}.` : `A local mock interpretation of the images you chose — ${direction?.influences.slice(0, 2).join(' with ') ?? 'natural texture with easy, considered lines'}.`}</p>
    </div>
    <div className="nn-card" data-testid="plan-story">
      <div className="nn-story-block"><h3>What we’d change</h3><p>Start by clarifying the main {type} layout, giving the most-used path room to breathe, and layering in the {help}. Keep larger pieces low and grounded so sightlines stay open.</p></div>
      <div className="nn-story-block"><h3>What we’d keep</h3><p>{keepNarrative}</p></div>
      <div className="nn-story-block"><h3>Why this layout works</h3><p>Place the main seating where it can share light and conversation, then let a rug define the gathering area. Concentrate storage along a quieter wall, and add layered light rather than relying on one overhead source.</p></div>
    </div>
    <div className="nn-card" data-testid="plan-budget-summary">
      <div className="nn-card-head"><h2 className="nn-card-title">Your whole-space budget</h2><button className="nn-btn-text" type="button" onClick={() => onEdit('budget')} data-testid="button-edit-plan-budget">Edit</button></div>
      <div className="nn-budget-total"><span>{target === null ? 'Still figuring it out' : `${money(target)} plan target`}</span><strong>{budgetPreference === 'under' ? 'Stay under' : budgetPreference === 'splurge' ? 'Room to stretch' : 'Around this'}</strong></div>
      <p className="nn-note">This plan estimate is not a chosen or purchased total.</p>
    </div>
    <div className="nn-inline-actions">
      <button className="nn-btn-text" type="button" onClick={() => onEdit('help')} data-testid="button-edit-plan-priorities">Edit what matters</button>
      <button className="nn-btn-text" type="button" onClick={() => onEdit('style')} data-testid="button-edit-plan-direction">Edit direction</button>
    </div>
    <div className="nn-card">
      <div className="nn-card-head"><h2 className="nn-card-title">A next step, when you’re ready</h2></div>
      <button className="nn-btn" type="button" onClick={onCreateImage} data-testid="button-create-room-image">Create room image</button>
      {imageNotice && <p className="nn-notice" role="status" data-testid="notice-room-image">Room image creation is not connected in this preview. No image was generated or sent. This sample photo is not a result for your space.</p>}
      <button className="nn-btn nn-btn-secondary" type="button" style={{ marginTop: 9 }} onClick={() => onEdit('space')} data-testid="button-adjust-plan">Adjust the plan</button>
      <button className="nn-btn-text" type="button" onClick={onPreviewLoading} data-testid="button-preview-loading">Preview the local transition</button>
      <button className="nn-btn nn-btn-secondary" type="button" style={{ marginTop: 9 }} onClick={onShop} data-testid="button-shop-the-room">Shop the room</button>
    </div>
    <div className="nn-inline-actions"><button className="nn-btn-text" type="button" onClick={onBack} data-testid="button-back-plan">Back to direction</button></div>
  </section>;
}

function Pieces({ catalog, products, chosen, chosenTotal, estimateTotal, target, intake, directionName, onToggle, onDetail, onSwap, onBack }: {
  catalog: MockProduct[];
  products: MockProduct[]; chosen: Record<string, boolean>; chosenTotal: number; estimateTotal: number; target: number | null; intake: Intake; directionName: string; onToggle: (slot: string) => void; onDetail: (product: MockProduct) => void; onSwap: (product: MockProduct) => void; onBack: () => void;
}) {
  const chosenCount = products.filter((product) => chosen[product.slot]).length;
  return <section aria-labelledby="pieces-title">
    <p className="nn-kicker">A considered edit for your space</p>
    <h1 className="nn-title" id="pieces-title">The pieces <em>we’d start with.</em></h1>
    <p className="nn-subtitle">An initial category-based edit from saved products—not an AI fit assessment. Browse the full library below, or keep and swap these choices.</p>
    <div className="nn-card nn-tracker" data-testid="budget-tracker">
      <div className="nn-card-head"><h2 className="nn-card-title">Your piece tracker</h2><span className="nn-badge" data-testid="text-chosen-count">{chosenCount} of {products.length} chosen</span></div>
      <div className="nn-budget-total" data-testid="text-plan-estimate-total"><span>Recorded USD-price subtotal</span><strong>{money(estimateTotal)}</strong></div>
      <div className="nn-budget-total" data-testid="text-chosen-total"><span>Chosen so far</span><strong>{money(chosenTotal)}</strong></div>
      {target !== null && <div className="nn-budget-total" data-testid="text-budget-target"><span>Whole-space target</span><strong>{money(target)}</strong></div>}
      <p className="nn-note">Unknown and non-USD prices are excluded from subtotals. Tax and shipping are not included. No items are chosen until you tap “Keep this.”</p>
    </div>
    <div className="nn-notice" style={{ marginTop: 15 }} data-testid="notice-local-products">Products come from the saved catalog. Room plans remain demonstrations; fit, live price and delivery availability have not been verified.</div>
    {products.length === 0 && <p className="nn-notice" role="status" data-testid="empty-catalog">No active products have been saved yet.</p>}
    {products.map((product) => (
      <article className="nn-card nn-product" key={product.slot} data-testid={`card-product-${slug(product.slot)}`}>
        <div className="nn-product-top">
          {product.imageUrl ? <img className="nn-product-image" src={product.imageUrl} alt={product.name} /> : <span className="nn-note">Image unavailable</span>}
          <div>
            <span className="nn-product-slot">{product.slot} · saved product</span>
            <h2 className="nn-product-name">{product.name.replace(/^Sample /, '')}</h2>
            <span className="nn-price" data-testid={`text-piece-price-${slug(product.slot)}`}>{productPriceLabel(product)}</span>
            <p className="nn-reason">{recommendationReason(product.slot, product.why, intake, directionName)}</p>
          </div>
        </div>
        <div className="nn-product-actions">
          <button type="button" aria-pressed={Boolean(chosen[product.slot])} onClick={() => onToggle(product.slot)} data-testid={`button-keep-${slug(product.slot)}`}>{chosen[product.slot] ? 'Kept' : 'Keep this'}</button>
          <button type="button" onClick={() => onSwap(product)} data-testid={`button-swap-${slug(product.slot)}`}>Swap</button>
          <button type="button" onClick={() => onDetail(product)} data-testid={`button-view-${slug(product.slot)}`}>View product</button>
        </div>
      </article>
    ))}
    <ProductLibrary catalog={catalog} onDetail={onDetail} />
    <div className="nn-actions">
      <button className="nn-btn nn-btn-secondary" type="button" onClick={onBack} data-testid="button-back-pieces">Back to plan</button>
      <button className="nn-btn" type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} data-testid="button-return-to-tracker">Back to tracker</button>
    </div>
  </section>;
}

function recommendationReason(_slot: string, fallback: string, _intake: Intake, _directionName: string) {
  return fallback;
}

function recommendationContext(slot: string, intake: Intake, directionName: string) {
  const helpMatch: Record<string, string> = {
    Sofa: 'Better layout', Rug: 'Rug', Lighting: 'Lighting', Storage: 'Storage', 'Window treatments': 'Window treatments',
  };
  const priority = helpMatch[slot];
  const space = HOME_SPACES.find(([value]) => value === intake.roomType)?.[1]?.toLowerCase() ?? 'space';
  const direction = `It carries your ${directionName.toLowerCase()} direction into this ${space}.`;
  if (slot === 'Sofa') return `Keeps the main path in your ${space} open while creating a soft, generous anchor. ${direction}`;
  if (slot === 'Rug') return `Defines a gathering zone and brings natural texture into the ${space}. ${direction}`;
  if (slot === 'Lighting') return `Adds a gentle second pool of light${intake.help.includes('Lighting') ? ', one of your priorities' : ''}, without crowding the ${space}. ${direction}`;
  if (slot === 'Storage') return `Tucks everyday things away${intake.help.includes('Storage') ? ', addressing your storage priority' : ''} and supports a clearer layout. ${direction}`;
  if (slot === 'Window treatments') return `Softens daylight and adds texture${intake.help.includes('Window treatments') ? ', a detail you called out' : ''} without changing the bones of the ${space}. ${direction}`;
  return direction;
}

function Sheet({ catalog, sheet, intake, directionName, onClose, onSwap }: { catalog: MockProduct[]; sheet: { type: 'notice' | 'detail' | 'swap' | 'sample'; product?: MockProduct; copy?: string; sample?: MockSavedSample }; intake: Intake; directionName: string; onClose: () => void; onSwap: (product: MockProduct) => void }) {
  const product = sheet.product;
  const alternative = product ? localAlternate(product, catalog) : undefined;
  const sheetRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const first = sheetRef.current?.querySelector<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    first?.focus();
    const keepFocusInside = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !sheetRef.current) return;
      const focusable = Array.from(sheetRef.current.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((item) => !item.hasAttribute('disabled'));
      if (!focusable.length) return;
      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) { event.preventDefault(); lastElement.focus(); }
      else if (!event.shiftKey && document.activeElement === lastElement) { event.preventDefault(); firstElement.focus(); }
    };
    window.addEventListener('keydown', keepFocusInside);
    return () => { window.removeEventListener('keydown', keepFocusInside); previousFocus?.focus(); };
  }, []);
  return <div className="nn-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} data-testid="dialog-backdrop">
    <section ref={sheetRef} className="nn-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-testid={`dialog-${sheet.type}`}>
      <div className="nn-card-head"><span className="nn-kicker">{sheet.type === 'swap' ? 'Local alternatives' : sheet.type === 'detail' ? 'A little more detail' : sheet.type === 'sample' ? 'Mock sample · not customer work' : 'A note for this preview'}</span><button type="button" className="nn-btn-text" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog">Close</button></div>
      {sheet.type === 'sample' && sheet.sample ? <>
        <h2 id="sheet-title">{sheet.sample.title}</h2>
        <p className="nn-badge">Local sample · not customer work</p>
        <div className="nn-sample-detail" data-testid="saved-sample-details">
          <div><span className="nn-product-slot">Space type</span><p>{sheet.sample.spaceType}</p></div>
          <div><span className="nn-product-slot">Style direction</span><p>{sheet.sample.direction}</p></div>
          <div><span className="nn-product-slot">Layout reasoning</span><p>{sheet.sample.reasoning}</p></div>
        </div>
        <p className="nn-note">This sample is separate from your current intake. Nothing was loaded, changed, or saved.</p>
      </> : null}
      {sheet.type === 'notice' ? <>
        <h2 id="sheet-title">Your existing path stays put.</h2><p className="nn-subtitle">{sheet.copy}</p>
      </> : product ? <>
        <h2 id="sheet-title">{sheet.type === 'swap' ? `Another ${product.slot.toLowerCase()} option` : product.name.replace(/^Sample /, '')}</h2>
        {sheet.type === 'detail' ? <>
          {product.imageUrl && <img className="nn-photo" style={{ maxHeight: 205, objectFit: 'contain', background: '#efede6' }} src={product.imageUrl} alt={product.name} />}
          <p className="nn-price" style={{ marginTop: 12 }}>{productPriceLabel(product)}</p>
          <p className="nn-card-note">{recommendationReason(product.slot, product.why, intake, directionName)}</p>
          <dl className="nn-note">
            {([['Retailer', product.retailer], ['Size', product.size], ['Configuration', product.configurationVariant],
              ['Material', product.material], ['Color', product.color], ['SKU', product.sku], ['Recorded availability', product.availability]] as const)
              .map(([key, value]) => <div key={key}><dt style={{ fontWeight: 600 }}>{key}</dt><dd>{value ?? 'Not recorded'}</dd></div>)}
            <dt style={{ fontWeight: 600 }}>Dimensions (W × D × H)</dt><dd>{[product.dimensions.width, product.dimensions.depth, product.dimensions.height].map(n => n === null ? 'Unknown' : `${n}″`).join(' × ')}</dd>
          </dl>
          {(product.affiliateUrl || product.productUrl) && <a className="nn-btn" href={product.affiliateUrl ?? product.productUrl!} target="_blank" rel="noopener noreferrer sponsored">View at retailer</a>}
          <p className="nn-note">These are saved retailer details, not a live stock or fit guarantee.</p>
        </> : alternative ? <>
          <article className="nn-card nn-product" data-testid="card-local-alternate">
            <div className="nn-product-top">
              {alternative.imageUrl && <img className="nn-product-image" src={alternative.imageUrl} alt={alternative.name} />}
              <div><span className="nn-product-slot">{alternative.slot} · local alternate</span><h3 className="nn-product-name">{alternative.name.replace(/^Sample /, '')}</h3><span className="nn-price">{typeof alternative.price === 'number' ? money(alternative.price) : 'Price pending'}</span><p className="nn-reason">{alternative.why}</p></div>
            </div>
          </article>
          <div className="nn-sheet-actions"><button className="nn-btn" type="button" onClick={() => onSwap(product)} data-testid="button-select-local-alternate">Choose this option</button><button className="nn-btn nn-btn-secondary" type="button" onClick={onClose} data-testid="button-cancel-alternate">Keep current</button></div>
          <p className="nn-note">This local swap updates the sample estimate. If you marked the piece as chosen, the chosen total updates too.</p>
        </> : <p className="nn-note">No alternate sample is available.</p>}
      </> : null}
    </section>
  </div>;
}