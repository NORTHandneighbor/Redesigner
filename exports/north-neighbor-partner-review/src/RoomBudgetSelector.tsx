import {
  BUDGET_RANGES, budgetTarget, money,
  type RoomBudgetSettings,
} from './roomBudget';
import './roomBudget.css';

const PREFS = [
  ['under', 'Stay within my budget'],
  ['around', 'Aim around my budget'],
  ['splurge', 'Show me a few splurges'],
] as const;

type SelectorProps = {
  value: RoomBudgetSettings;
  onChange: (value: RoomBudgetSettings) => void;
  copy?: { heading: string; flexibility: string; helper: string };
};

export function RoomBudgetSelector({ value, onChange, copy }: SelectorProps) {
  const heading = copy?.heading ?? 'What’s your room budget?';
  const raw = value.customAmount.trim();
  const custom = value.range === 'custom';
  const invalid = custom && raw !== '' && budgetTarget(value) === null;
  const chosen = value.range !== 'none';
  const pick = (range: string) => onChange({ ...value, range });
  return (
    <section className="rb-root" aria-label="Room budget" data-testid="room-budget-selector">
      <div className="rb-head">
        <h3 className="rb-title" id="rb-range-title">{heading}</h3>
        {chosen && (
          <button type="button" className="rb-clear" onClick={() => pick('none')} data-testid="button-clear-budget">Clear budget</button>
        )}
      </div>
      <div className="rb-pills" role="group" aria-labelledby="rb-range-title" aria-label={heading} data-testid="select-room-budget">
        {BUDGET_RANGES.map((r) => (
          <button key={r.id} type="button" className="rb-pill" aria-pressed={value.range === r.id} onClick={() => pick(r.id)} data-testid={`budget-range-${r.id}`}>{r.label}</button>
        ))}
        <button type="button" className="rb-pill" aria-pressed={custom} onClick={() => pick('custom')} data-testid="budget-range-custom">Custom</button>
      </div>
      {custom && (
        <label className="rb-field">Your total (USD)
          <input type="text" inputMode="decimal" value={value.customAmount} placeholder="e.g. 4,200"
            onChange={(e) => onChange({ ...value, customAmount: e.target.value })}
            aria-invalid={invalid} aria-describedby={invalid ? 'rb-err' : undefined} data-testid="input-custom-budget" />
          {invalid && <span id="rb-err" role="alert" className="rb-err">Enter a positive dollar amount, up to two decimals.</span>}
        </label>
      )}
      <label className="rb-field">{copy?.flexibility ?? 'How flexible should we be?'}
        <select value={value.preference} onChange={(e) => onChange({ ...value, preference: e.target.value as RoomBudgetSettings['preference'] })} data-testid="select-budget-preference">
          {PREFS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      <p className="rb-lead">{copy?.helper ?? 'This is your budget for the whole room. We’ll balance your selections across the space.'}</p>
      <details className="rb-fine">
        <summary>About these numbers</summary>
        <p>Ranges use their upper end as your target ($12,000+ starts at $12,000), and a custom amount lets you set your own. Totals leave out tax and shipping, and pieces without a price are never counted as zero.</p>
      </details>
    </section>
  );
}

type EstimateProps = { total: number; target: number | null; unknownCount: number; missingCount: number };

export function RoomBudgetEstimate({ total, target, unknownCount, missingCount }: EstimateProps) {
  const pending = unknownCount + missingCount;
  const partial = pending > 0;
  const over = target !== null && total > target;
  const left = target === null ? 0 : Math.max(0, target - total);
  return (
    <div className="rb-estimate" role="status" aria-live="polite" data-testid="room-budget-estimate">
      <p className="rb-total">
        Room total: {' '}
        <strong>{money(total)}</strong>{target !== null ? ` of ${money(target)}` : ''}
      </p>
      {target !== null && !over && <p className="rb-left" data-testid="room-budget-remaining">{money(left)} left to work with</p>}
      {over && (
        <p className="rb-over" data-testid="room-budget-over-target">{money(total - (target as number))} over your target — want us to rebalance a few pieces?</p>
      )}
      {partial && (
        <p className="rb-pending">Price pending for {pending} {pending === 1 ? 'piece' : 'pieces'}. These amounts reflect known prices only, so they’re still estimates and can’t confirm you’re within budget.</p>
      )}
    </div>
  );
}
