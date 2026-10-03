import { btn, card, danger, line, notice, type Status } from './draftUi';
import { useState } from 'react';
import type { SavedArrangementUpdate } from '@workspace/api-client-react';
import { SavedArrangementEditor } from './SavedArrangementEditor';

type Props = {
  status: Status; thumbs: Record<string, string>;
  preparing: boolean; error: string | null; onPrepare: () => void;
  onSaveArrangement: (input: SavedArrangementUpdate) => Promise<void>;
};

export function ProposedLayout({ status, thumbs, preparing, error, onPrepare, onSaveArrangement }: Props) {
  const [editing, setEditing] = useState(false);
  const p = status.proposal, cap = status.referenceCapacity;
  const blocking = (p?.conflicts ?? []).filter((c) => c.blocking);
  const capOk = cap?.withinCapacity === true;
  const can = status.status === 'layout-review' && !!status.roomAnalysis && !!p && !!cap && capOk && blocking.length === 0 && !preparing && !editing;
  return (
    <section style={card} aria-labelledby="pl" data-testid="panel-proposed-layout">
      <h2 id="pl" style={{ fontSize: 22, marginTop: 0 }}>Proposed arrangement</h2>
      <p style={{ margin: '4px 0' }}>Room: <strong>{status.roomType ?? 'not reported'}</strong>{status.direction ? <> &middot; Direction: {status.direction}</> : null}</p>
      {!p && <p role="alert" style={{ color: danger }}>This saved selection has no proposed layout to review.</p>}
      {p && (
        <>
          <p style={{ ...notice, margin: '12px 0' }}><strong>{p.label}</strong></p>
          <ul style={{ fontSize: 14, paddingLeft: 20 }} data-testid="list-proposal-notes">
            {p.notes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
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
                  <strong>{it.productName}</strong>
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
        </>
      )}
      {cap && (
        <p role={capOk ? 'status' : 'alert'} style={{ color: capOk ? undefined : danger }} data-testid="text-reference-capacity">
          This arrangement needs {cap.required} product photos; the current image limit is {cap.supported}. {cap.message}
        </p>
      )}
      {error && <p role="alert" style={{ color: danger }}>Could not prepare image: {error}</p>}
      <SavedArrangementEditor status={status} onSave={onSaveArrangement} onBusyChange={setEditing} />
      <button style={{ ...btn, opacity: can ? 1 : 0.5 }} disabled={!can} onClick={onPrepare} data-testid="button-prepare-selection">
        {preparing ? 'Preparing image...' : 'Prepare image from this arrangement'}
      </button>
      <p style={{ fontSize: 13 }}>Preparing makes no provider call and no render starts. Your saved selection is never trimmed.</p>
    </section>
  );
}
