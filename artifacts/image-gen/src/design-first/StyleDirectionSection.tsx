import { FEELS, STYLES } from './fixtures';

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

export function StyleDirectionSection({ style, feel, onStyleChange, onFeelChange }: {
  style: string;
  feel: string | null;
  onStyleChange: (value: string) => void;
  onFeelChange: (value: string) => void;
}) {
  return (
    <section className="df-card" aria-labelledby="df-s6">
      <span className="df-eyebrow">6</span><h2 className="df-h2" id="df-s6">Style direction</h2>
      <DirectionQuestion id="style" question="Which style feels most like you?"
        options={STYLES} value={style} onChange={onStyleChange} />
      <DirectionQuestion id="feel" question="How do you want your space to feel?"
        options={FEELS} value={feel} onChange={onFeelChange} />
    </section>
  );
}