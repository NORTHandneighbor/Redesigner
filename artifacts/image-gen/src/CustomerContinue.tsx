import './CustomerContinue.css';

export function CustomerContinue({ disabled, onContinue }: { disabled?: boolean; onContinue: () => void }) {
  return (
    <div className="ccn-wrap">
      <button type="button" className="ccn-btn" disabled={disabled} onClick={onContinue} data-testid="button-continue-room-details">Continue to room details</button>
    </div>
  );
}
