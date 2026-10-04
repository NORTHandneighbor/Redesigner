import { useState } from 'react';
import { FEELS, STYLES } from './fixtures';
import {
  MOCK_STYLE_DIRECTIONS,
  resolveMockedStyleInterpretation,
  type StyleDirectionCard,
  type StyleDirectionResolver,
} from './style-direction-quiz';

type QuestionProps = {
  id: string;
  question: string;
  options: readonly string[];
  value: string | null;
  onChange: (value: string) => void;
  thumbnails?: Partial<Record<string, string>>;
};

function DirectionQuestion({ id, question, options, value, onChange, thumbnails }: QuestionProps) {
  return (
    <div className="df-direction-question">
      <h3 className="df-h2" id={`df-${id}-question`}>{question}</h3>
      <div className="df-chips" role="radiogroup" aria-labelledby={`df-${id}-question`} data-testid={`group-${id}`}>
        {options.map((label) => (
          <button type="button" role="radio" aria-checked={value === label}
            className="df-chip df-direction-choice" key={label} onClick={() => onChange(label)}
            data-testid={`${id}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`}>
            {thumbnails?.[label] && <img className="df-direction-thumbnail" src={thumbnails[label]} alt="" />}
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function StyleDirectionSection({ style, feel, onStyleChange, onFeelChange, interpretationResolver }: {
  style: string;
  feel: string | null;
  onStyleChange: (value: string) => void;
  onFeelChange: (value: string) => void;
  interpretationResolver?: StyleDirectionResolver;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showWords, setShowWords] = useState(false);
  const [variation, setVariation] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const selectedCards = MOCK_STYLE_DIRECTIONS.filter((card) => selectedIds.includes(card.id));
  const canInterpret = selectedIds.length >= 3 && selectedIds.length <= 5;
  const interpretation = canInterpret
    ? (interpretationResolver ?? resolveMockedStyleInterpretation)(selectedCards, variation)
    : null;

  function toggleCard(card: StyleDirectionCard) {
    if (selectedIds.length === 5 && !selectedIds.includes(card.id)) return;
    setConfirmed(false);
    setSelectedIds((current) => current.includes(card.id)
      ? current.filter((id) => id !== card.id)
      : current.length < 5 ? [...current, card.id] : current);
  }

  function showAnotherDirection() {
    setVariation((current) => current + 1);
    setConfirmed(false);
  }

  return (
    <section className="df-card df-style-quiz" aria-labelledby="df-s6">
      <span className="df-eyebrow">6</span>
      <h2 className="df-h2 df-style-quiz-title" id="df-s6">Style direction</h2>

      <div className="df-style-quiz-intro">
        <h3 className="df-style-quiz-question">Which spaces are you drawn to?</h3>
        <p className="df-style-quiz-helper">Choose 3–5. Don’t overthink it — we’ll use what you pick to create your style direction.</p>
        <p className="df-style-quiz-count" aria-live="polite" data-testid="style-selection-count">
          {selectedIds.length} of 5 picked
        </p>
      </div>

      <div className="df-style-grid" role="group" aria-label="Choose three to five room styles" data-testid="style-direction-options">
        {MOCK_STYLE_DIRECTIONS.map((card) => {
          const selected = selectedIds.includes(card.id);
          const atLimit = selectedIds.length === 5 && !selected;
          return (
            <button
              className={`df-style-tile${selected ? ' is-selected' : ''}`}
              key={card.id}
              type="button"
              aria-pressed={selected}
              aria-disabled={atLimit}
              aria-label={`${card.label}${selected ? ', selected' : ''}`}
              data-testid={`style-card-${card.id}`}
              onClick={() => toggleCard(card)}
            >
              <span className="df-style-image-wrap">
                <img className="df-style-image" src={card.image} alt="" />
                <span className="df-style-check" aria-hidden="true">{selected ? '✓' : ''}</span>
                {atLimit && <span className="df-style-limit-cover" aria-hidden="true" />}
              </span>
              <span className="df-style-label">{card.label}</span>
            </button>
          );
        })}
      </div>

      <p className={`df-style-validation${selectedIds.length === 0 ? ' is-quiet' : ''}`}
        role="status" aria-live="polite" data-testid="style-selection-guidance">
        {selectedIds.length < 3
          ? `${3 - selectedIds.length} more ${3 - selectedIds.length === 1 ? 'pick' : 'picks'} to see your direction.`
          : selectedIds.length === 5
            ? 'You’ve got five. Unpick one any time to explore another.'
            : 'Lovely. Keep going, or unpick any card to change your mix.'}
      </p>

      {interpretation && (
        <div className="df-style-result" aria-live="polite" data-testid="style-direction-result">
          <div className="df-style-result-topline">
            <span className="df-eyebrow">A first impression</span>
            <span className="df-style-mock-tag">Preview</span>
          </div>
          <h3 className="df-style-result-heading">Your style direction</h3>
          <p className="df-style-result-name" data-testid="style-interpretation-name">{interpretation.name}</p>
          <div className="df-style-influences" aria-label="Selected influences">
            {interpretation.influences.map((influence) => (
              <span className="df-style-influence" key={influence}>{influence}</span>
            ))}
          </div>
          <p className="df-style-result-support">We’ll blend these influences into one cohesive direction for your space.</p>
          {confirmed && (
            <p className="df-style-confirmation" role="status" data-testid="style-direction-confirmation">
              Wonderful — we’ll start with this direction.
            </p>
          )}
          <div className="df-style-result-actions">
            <button className="df-style-confirm" type="button" onClick={() => setConfirmed(true)}
              data-testid="button-confirm-style-direction">
              Yes, that feels like me
            </button>
            <button className="df-style-again" type="button" onClick={showAnotherDirection}
              data-testid="button-different-style-direction">
              Show me a different direction
            </button>
          </div>
        </div>
      )}

      <button className="df-style-words-toggle" type="button" aria-expanded={showWords}
        aria-controls="df-style-word-questions" onClick={() => setShowWords((visible) => !visible)}
        data-testid="button-prefer-style-words">
        {showWords ? 'Hide the word choices' : 'Prefer to choose by words instead?'}
      </button>

      {showWords && (
        <div className="df-style-word-questions" id="df-style-word-questions">
          <DirectionQuestion id="style" question="Which style feels most like you?"
            options={STYLES} value={style} onChange={onStyleChange} />
          <DirectionQuestion id="feel" question="How do you want your space to feel?"
            options={FEELS} value={feel} onChange={onFeelChange} />
        </div>
      )}
    </section>
  );
}