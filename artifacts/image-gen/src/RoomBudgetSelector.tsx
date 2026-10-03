import {
  BUDGET_RANGES, budgetTarget, money,
  type RoomBudgetSettings,
} from './roomBudget';
import './roomBudget.css';

const PREFS = [
  ['under', 'Stay under my budget'],
  ['around', 'Aim around my budget'],
  ['splurge', 'Show me a few splurge options'],
] as const;

type SelectorProps = { value: RoomBudgetSettings; onChange: (value: RoomBudgetSettings) => void };

export function RoomBudgetSelector({ value, onChange }: SelectorProps) {
  const raw = value.customAmount.trim();
  const custom = value.range === 'custom';
  const invalid = custom && raw !== '' && budgetTarget(value) === null;
  return (
    <section className="rb-root" aria-label="Room budget" data-testid="room-budget-selector">
      <label className="rb-field">Room budget
        <select value={value.range} onChange={(e) => onChange({ ...value, range: e.target.value })} data-testid="select-room-budget">
          <option value="none">Not set</option>
          {BUDGET_RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          <option value="custom">Custom amount</option>
        </select>
      </label>
      {custom && (
        <label className="rb-field">Custom total (USD)
          <input type="text" inputMode="decimal" value={value.customAmount} placeholder="e.g. 4,200"
            onChange={(e) => onChange({ ...value, customAmount: e.target.value })}
            aria-invalid={invalid} aria-describedby={invalid ? 'rb-err' : undefined} data-testid="input-custom-budget" />
          {invalid && <span id="rb-err" role="alert" className="rb-err">Enter a positive dollar amount, up to two decimals.</span>}
        </label>
      )}
      <label className="rb-field">How should we treat it?
        <select value={value.preference} onChange={(e) => onChange({ ...value, preference: e.target.value as RoomBudgetSettings['preference'] })} data-testid="select-budget-preference">
          {PREFS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      <p className="rb-note">This is a total for furnishing the whole room, not a cap on each item. Ranges aim at the upper end ($12,000+ starts at $12,000); a custom amount lets you adjust. Estimates exclude tax and shipping, and unpriced items are not counted as zero.</p>
    </section>
  );
}

type EstimateProps = { total: number; target: number | null; unknownCount: number; missingCount: number };

export function RoomBudgetEstimate({ total, target, unknownCount, missingCount }: EstimateProps) {
  const pending = unknownCount + missingCount;
  const over = target !== null && total > target;
  const partial = pending > 0;
  return (
    <div className="rb-estimate" role="status" aria-live="polite" data-testid="room-budget-estimate">
      <p className="rb-total">
        {partial ? 'Known subtotal so far: ' : 'Estimated room total: '}
        <strong>{money(total)}</strong>{target !== null ? ` of ${money(target)}` : ''}
      </p>
      {partial && (
        <p className="rb-pending">Price pending for {pending} {pending === 1 ? 'item' : 'items'}, so this total is partial and can't confirm you're within budget.</p>
      )}
      {over && (
        <p className="rb-over" data-testid="room-budget-over-target">You’re about {money(total - (target as number))} over your target. We can help you rebalance a few pieces.</p>
      )}
    </div>
  );
}
