import { btn, card, danger, line, notice, type Status } from './draftUi';
import { useRef, useState } from 'react';
import type { SavedArrangementUpdate } from '@workspace/api-client-react';
import { SavedArrangementEditor } from './SavedArrangementEditor';
import { GuidedPlacementReview } from './GuidedPlacementReview';

type Props = {
  status: Status; thumbs: Record<string, string>;
  preparing: boolean; error: string | null; onPrepare: () => void;
  onSaveArrangement: (input: SavedArrangementUpdate) => Promise<void>;
  customer?: boolean;
  readOnly?: boolean;
};

export function ProposedLayout({ status, thumbs, preparing, error, onPrepare, onSaveArrangement, customer = false, readOnly = false }: Props) {
  const [editing, setEditing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [savingChoices, setSavingChoices] = useState(false);
  const saveLock = useRef(false);
  const saveChoices = async (input: SavedArrangementUpdate) => {
    if (saveLock.current) throw new Error('A placement update is already being saved.');
    saveLock.current = true; setSavingChoices(true);
    try { await onSaveArrangement(input); }
    finally { saveLock.current = false; setSavingChoices(false); }
  };
  const p = status.proposal, cap = status.referenceCapacity;
  const blocking = (p?.conflicts ?? []).filter((c) => c.blocking);
  const capOk = cap?.withinCapacity === true;
  const can = status.status === 'layout-review' && !!status.roomAnalysis && !!p && !!cap && capOk && blocking.length === 0 &&
    p.items.every(it => it.action !== 'review' && it.fit?.status !== 'conflict') && !preparing && !editing && !resolving;
  return (
    <section style={card} className={customer ? 'cs-card' : undefined} aria-labelledby="pl" data-testid="panel-proposed-layout">
      <h2 id="pl" style={{ fontSize: 22, marginTop: 0 }}>{customer ? 'Suggested arrangement' : readOnly ? 'Saved arrangement' : 'Proposed arrangement'}</h2>
      {customer && <>
        <p>We used your room photo, measurements, and selected pieces to plan the space. Review anything that needs your input below.</p>
        {![status.measurements?.roomWidthFt, status.measurements?.roomLengthFt, status.measurements?.ceilingHeightFt].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0) &&
          <p style={{ fontSize: 14 }}>Some fit details may still need confirmation.</p>}
      </>}
      {readOnly && <p role="note">This is the arrangement saved with this project. Opening it does not change or regenerate it.</p>}
      {!!status.objectCorrections?.length && <div data-testid="saved-object-corrections">
        <strong>Your saved object confirmations</strong>
        <ul>{status.objectCorrections.map(c => <li key={c.observationId}>
          {c.originalObservation.description ?? 'Observed item'} — {c.classification === 'removable'
            ? 'You confirmed this item is removable and may be replaced.' : c.classification === 'permanent'
              ? 'Keep as permanent / built-in.' : 'Not confirmed as removable.'}
        </li>)}</ul>
      </div>}
      <p style={{ margin: '4px 0' }}>Room: <strong>{status.roomType ?? 'not reported'}</strong>{status.direction ? <> &middot; Direction: {status.direction}</> : null}</p>
      {!p && <p role="alert" style={{ color: danger }}>This saved selection has no proposed layout to review.</p>}
      {p && (
        <>
          {!customer && <>
          <p style={{ ...notice, margin: '12px 0' }}><strong>{p.label}</strong></p>
          <ul style={{ fontSize: 14, paddingLeft: 20 }} data-testid="list-proposal-notes">
            {p.notes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
          </>}
          {customer && !readOnly && <GuidedPlacementReview status={status} onSave={saveChoices}
            onBusyChange={setResolving} disabled={savingChoices || preparing} />}
          {customer && <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
            {p.items.filter(it => !blocking.some(c => c.productIds.includes(it.productId)) && it.action !== 'review' && it.fit?.status !== 'conflict').map(it => (
              <li key={it.productId} data-testid={`item-proposal-${it.productId}`} style={{ display: 'flex', gap: 12, border: `1px solid ${line}`, borderRadius: 8, padding: 12 }}>
                {thumbs[it.productId] && <img src={thumbs[it.productId]} alt="" style={{ width: 64, height: 64, objectFit: 'contain', flex: 'none' }} />}
                <div style={{ minWidth: 0 }}>
                  <strong>{it.productName}</strong>
                  <p style={{ margin: '4px 0', fontSize: 14 }}>{it.preference.startsWith('Replace the existing furnishing ')
                    ? 'Replacing the existing item in its current location.' : it.preference || 'Included in your suggested arrangement.'}</p>
                  {it.fit?.status === 'unverified' && <small>Fit still needs confirmation.</small>}
                </div>
              </li>
            ))}
          </ul>}
          {!customer && <>
          {p.conflicts.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0 }} data-testid="list-proposal-conflicts">
              {p.conflicts.map((c, i) => (
                <li key={i} role={c.blocking ? 'alert' : 'note'} style={{ padding: 10, marginBottom: 8, borderRadius: 8, border: `1px solid ${c.blocking ? danger : '#d6aa4a'}`, color: c.blocking ? danger : undefined }}>
                  <strong>{c.blocking ? 'Needs a change: ' : 'Heads up: '}</strong>{c.message}
                </li>
              ))}
            </ul>
          )}
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
            {p.items.map((it) => (
              <li key={it.productId} data-testid={`item-proposal-${it.productId}`} style={{ display: 'flex', gap: 12, border: `1px solid ${line}`, borderRadius: 8, padding: 10 }}>
                {thumbs[it.productId] && <img src={thumbs[it.productId]} alt="" style={{ width: 72, height: 72, objectFit: 'contain', flex: 'none' }} />}
                <div style={{ minWidth: 0, fontSize: 14 }}>
                  <strong>{it.productName}</strong>{status.products.some((x) => x.productId === it.productId && x.productSource === 'customer_find') && <> <span className="mf-badge">Customer Find</span></>}
                  {it.action && <div data-testid={`text-action-${it.productId}`}>
                    Intent: <strong>{it.action === 'replace' ? 'Replace existing same-role item' : it.action === 'add' ? 'Add in the observed area' : 'Customer review required'}</strong>
                    {it.replacementCandidateId && p.replacementCandidates?.find(c => c.id === it.replacementCandidateId) && <>
                      {' — '}{p.replacementCandidates.find(c => c.id === it.replacementCandidateId)!.description}
                    </>}
                  </div>}
                  <div>Placement ({it.source === 'suggested' ? 'suggested by us' : 'your preference'}): {it.placementIntent}</div>
                  {it.zoneId && status.roomAnalysis?.observations.usableFurnitureZones.find(z => z.id === it.zoneId) && <div>
                    Photo location: {status.roomAnalysis.observations.usableFurnitureZones.find(z => z.id === it.zoneId)!.description}
                  </div>}
                  {it.orientation && <div>Orientation: {it.orientation}</div>}
                  {it.fit && <div data-testid={`text-fit-${it.productId}`} style={{ color: it.fit.status === 'conflict' ? danger : undefined }}>
                    Fit: <strong>{it.fit.status === 'footprint-verified' ? 'Footprint verified (measured zone only, not overall circulation)' : it.fit.status === 'conflict' ? 'Conflict' : 'Unverified'}</strong> - {it.fit.explanation}
                  </div>}
                  {it.preference && <div>Your note: {it.preference}</div>}
                  {it.guidance.map((g, i) => <div key={i}>{g}</div>)}
                  {it.warnings.map((w, i) => <div key={i} style={{ color: danger }}>{w}</div>)}
                </div>
              </li>
            ))}
          </ul>
          </>}
        </>
      )}
      {cap && (
        <p role={capOk ? 'status' : 'alert'} style={{ color: capOk ? undefined : danger }} data-testid="text-reference-capacity">
          {customer
            ? (capOk ? 'Your products fit within what one image can show.' : `This arrangement uses ${cap.required} products, more than one image can reliably show (${cap.supported}). Remove a product to continue.`)
            : <>This arrangement needs {cap.required} product photos; the current image limit is {cap.supported}. {cap.message}</>}
        </p>
      )}
      {error && <p role="alert" style={{ color: danger }}>{customer ? "We couldn't prepare your final review. Please try again in a moment." : `Could not prepare image: ${error}`}</p>}
      {!readOnly && <SavedArrangementEditor customer={customer} status={status} onSave={saveChoices} onBusyChange={setEditing} disabled={savingChoices || preparing} />}
      {!readOnly && <>
      <button className={customer ? 'cs-primary' : undefined} style={{ ...btn, opacity: can ? 1 : 0.5 }} disabled={!can} onClick={onPrepare} data-testid="button-prepare-selection">
        {customer ? (preparing ? 'Preparing...' : 'Review arrangement') : (preparing ? 'Preparing image...' : 'Prepare image from this arrangement')}
      </button>
      <p style={{ fontSize: 13 }}>{customer ? 'Nothing is created yet. You approve the final image on the next step.' : 'Preparing makes no provider call and no render starts. Your saved selection is never trimmed.'}</p>
      </>}
    </section>
  );
}
