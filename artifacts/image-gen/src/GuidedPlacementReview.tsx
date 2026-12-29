import { useEffect, useMemo, useRef, useState } from 'react';
import type { CustomerReplacementCandidate, SavedArrangementUpdate } from '@workspace/api-client-react';
import type { ProposalItem, Status } from './draftUi';
import './guidedPlacementReview.css';
import { RevisionNoteField } from './RevisionNoteField';

const MAX = 500;
type Item = ProposalItem & { replacementOptions?: CustomerReplacementCandidate[] };
type StatusX = Status & { omittedProductIds?: string[] };
type Update = SavedArrangementUpdate & { omittedProductIds?: string[] };
type Kind = 'replace' | 'other' | 'omit';
type Choice = { kind: Kind; candidateId?: string };

type Props = {
  status: Status;
  onSave: (input: SavedArrangementUpdate) => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
};

const isLight = (it: Item) => it.role === 'ceiling' || it.role === 'supporting' && /\b(lamp|light|lighting|sconce)\b/i.test(it.productName);

function replaceLabel(role: string | undefined, candidate: CustomerReplacementCandidate): string {
  if (role === 'seating') return /\bsectional\b/i.test(candidate.description) ? 'Replace the existing sectional'
    : /\b(chair|armchair)\b/i.test(candidate.description) ? 'Replace the existing chair' : 'Replace the existing sofa';
  if (role === 'ceiling') return 'Replace the existing ceiling fixture';
  if (role === 'media-storage' || role === 'storage') return /\b(TV|media|television|entertainment)\b/i.test(candidate.description)
    ? 'Replace the existing TV/media storage' : 'Replace the existing cabinet';
  return 'Replace the existing item';
}

export function GuidedPlacementReview({ status, onSave, onBusyChange, disabled = false }: Props) {
  const s = status as StatusX;
  const omitted = useMemo(() => s.omittedProductIds ?? [], [s.omittedProductIds]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const unresolved = useMemo(() => {
    const p = s.proposal;
    if (!p) return [] as Item[];
    const blocked = new Set(p.conflicts.filter((c) => c.blocking).flatMap((c) => c.productIds));
    return (p.items as Item[]).filter((i) => i.action === 'review' || i.fit?.status === 'conflict' || blocked.has(i.productId) || !!choices[i.productId]);
  }, [s.proposal, choices]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const [again, setAgain] = useState(false);
  const busyCb = useRef(onBusyChange);
  const saveAcknowledged = useRef(false);
  busyCb.current = onBusyChange;

  const unresolvedKey = (s.proposal?.items ?? []).filter(i => i.action === 'review' || i.fit?.status === 'conflict' ||
    s.proposal!.conflicts.some(c => c.blocking && c.productIds.includes(i.productId))).map(i => i.productId).join('|');
  // Other edits can resolve a conflict, but must not discard unsaved guided notes.
  // Only acknowledge these choices after this form's own successful save.
  useEffect(() => {
    if (!saveAcknowledged.current || busy) return;
    const live = new Set(unresolvedKey ? unresolvedKey.split('|') : []);
    const prune = <T,>(m: Record<string, T>) => {
      const ids = Object.keys(m);
      if (ids.every((id) => live.has(id))) return m;
      return Object.fromEntries(ids.filter((id) => live.has(id)).map((id) => [id, m[id]])) as Record<string, T>;
    };
    setChoices(prune);
    setTexts(prune);
    saveAcknowledged.current = false;
  }, [unresolvedKey, busy]);

  const dirty = Object.keys(choices).length > 0 || Object.values(texts).some((t) => t.length > 0);
  useEffect(() => { busyCb.current?.(busy || dirty); }, [busy, dirty]);
  useEffect(() => () => { busyCb.current?.(false); }, []);

  const nameOf = (id: string) => s.products.find((p) => p.productId === id)?.name
    ?? (s.proposal?.items.find((i) => i.productId === id)?.productName) ?? 'This item';

  const locked = busy || disabled;
  const validFor = (it: Item) => {
    const c = choices[it.productId];
    if (!c) return false;
    if (c.kind === 'omit') return true;
    if (c.kind === 'replace') return !!it.replacementOptions?.some((o) => o.id === c.candidateId);
    const t = texts[it.productId] ?? '';
    return t.trim().length > 0 && t.length <= MAX;
  };
   const tooLong = unresolved.some(it => choices[it.productId]?.kind === 'other' && (texts[it.productId] ?? '').length > MAX);
  const excluded = new Set([...omitted, ...Object.entries(choices).filter(([, c]) => c.kind === 'omit').map(([id]) => id)]);
  const allExcluded = s.products.length > 0 && s.products.every(p => excluded.has(p.productId ?? ''));
  const canSave = unresolved.length > 0 && unresolved.every(validFor) && !tooLong && !locked && !allExcluded;

  if (unresolved.length === 0 && omitted.length === 0) return null;

  const setKind = (id: string, c: Choice) => { setChoices((m) => ({ ...m, [id]: c })); setAgain(false); setErr(false); };

  const save = async () => {
    if (!canSave) return;
    const placements: NonNullable<Update['placements']> = [];
    const newOmits: string[] = [];
    for (const it of unresolved) {
      const c = choices[it.productId];
      if (c.kind === 'omit') newOmits.push(it.productId);
      else if (c.kind === 'other') placements.push({ productId: it.productId, placementIntent: texts[it.productId] ?? '' });
      else {
        const o = it.replacementOptions!.find((x) => x.id === c.candidateId)!;
        placements.push({
          productId: it.productId,
          placementIntent: `Replace the existing furnishing ${o.existingObjectIds.join(', ')} in ${o.zoneId}. Use its existing footprint and connection.`,
        });
      }
    }
    const input: Update = { expectedRevision: status.arrangementRevision ?? 0 };
    if (placements.length) input.placements = placements;
    if (newOmits.length) input.omittedProductIds = Array.from(new Set([...omitted, ...newOmits]));
    setBusy(true); setErr(false); setAgain(false);
    try {
      await onSave(input);
      saveAcknowledged.current = true;
      setAgain(true);
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (id: string) => {
    if (locked) return;
    const input: Update = { expectedRevision: status.arrangementRevision ?? 0, omittedProductIds: omitted.filter((x) => x !== id) };
    setBusy(true); setErr(false); setAgain(false);
    try { await onSave(input); } catch { setErr(true); } finally { setBusy(false); }
  };

  return (
    <section className="gpr" aria-labelledby="gpr-title" data-testid="panel-guided-placement">
      {unresolved.length > 0 && (
        <>
          <h2 id="gpr-title" className="gpr-title">We need your help placing a few items.</h2>
          <p className="gpr-sub">We found more than one possible spot for these pieces. Tell us where you’d like them before we create your room.</p>
          <div className="gpr-cards">
            {unresolved.map((it) => {
              const id = it.productId;
              const c = choices[id];
              const opts = it.replacementOptions ?? [];
              const text = texts[id] ?? '';
              const over = text.length > MAX;
              const q = isLight(it) ? 'Where should this light go?' : 'Where should this go?';
              return (
                <fieldset key={id} className="gpr-card" disabled={locked} data-testid={`card-placement-${id}`}>
                  <legend className="gpr-legend">{it.productName}</legend>
                  <p className="gpr-q">{q}</p>
                  {opts.map((o) => {
                    const detail = [o.description, o.position].filter((v, i, a) => !!v && a.indexOf(v) === i).join(' — ');
                    return (
                      <label key={o.id} className={`gpr-opt${c?.kind === 'replace' && c.candidateId === o.id ? ' is-on' : ''}`}>
                        <input type="radio" name={`gpr-${id}`} checked={c?.kind === 'replace' && c.candidateId === o.id}
                          onChange={() => setKind(id, { kind: 'replace', candidateId: o.id })} data-testid={`choice-replace-${id}-${o.id}`} />
                        <span><strong>{replaceLabel(it.role ?? o.role, o)}</strong>{detail && <span className="gpr-detail">{detail}</span>}</span>
                      </label>
                    );
                  })}
                  <label className={`gpr-opt${c?.kind === 'other' ? ' is-on' : ''}`}>
                    <input type="radio" name={`gpr-${id}`} checked={c?.kind === 'other'}
                      onChange={() => setKind(id, { kind: 'other' })} data-testid={`choice-other-${id}`} />
                    <span><strong>{isLight(it) ? 'Choose another location' : ['storage', 'media-storage'].includes(it.role ?? '') ? 'Choose another wall' : 'Choose another area'}</strong></span>
                  </label>
                  {c?.kind === 'other' && (
                    <div className="gpr-note">
                      <label htmlFor={`gpr-note-${id}`} className="gpr-hint">Describe where it should go</label>
                      <RevisionNoteField id={`gpr-note-${id}`} value={text} aria-invalid={over}
                        onChange={(value) => { setTexts((m) => ({ ...m, [id]: value })); setAgain(false); }}
                        data-testid={`input-placement-${id}`} />
                      <div className={`gpr-count${over ? ' is-over' : ''}`} role={over ? 'alert' : undefined}>
                        {text.length}/{MAX}{over ? ` — please shorten by ${text.length - MAX}.` : ''}
                      </div>
                    </div>
                  )}
                  <label className={`gpr-opt${c?.kind === 'omit' ? ' is-on' : ''}`}>
                    <input type="radio" name={`gpr-${id}`} checked={c?.kind === 'omit'}
                      onChange={() => setKind(id, { kind: 'omit' })} data-testid={`choice-omit-${id}`} />
                    <span><strong>Don’t use this item</strong><span className="gpr-detail">You can add it back any time.</span></span>
                  </label>
                </fieldset>
              );
            })}
          </div>
        </>
      )}

      {omitted.length > 0 && (
        <div className="gpr-excluded" data-testid="list-excluded-items">
          <h3 className="gpr-excl-title">Left out for now</h3>
          <ul>
            {omitted.map((id) => (
              <li key={id}>
                <span>{nameOf(id)}</span>
                <button type="button" className="gpr-link" disabled={locked} onClick={() => restore(id)} data-testid={`button-use-again-${id}`}>
                  Use this item again
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {again && !busy && !err && unresolved.length > 0 && (
        <p className="gpr-gentle" role="status" data-testid="text-still-needs-input">Still needs your input. Your choices are kept below; adjust them and check again.</p>
      )}
      {err && <p className="gpr-error" role="alert" data-testid="text-placement-error">We couldn’t save your choices. Nothing was lost; please try again.</p>}
      {busy && <p className="gpr-gentle" role="status">Checking your arrangement...</p>}

      {allExcluded && <p role="alert">Keep at least one item in this arrangement before continuing.</p>}
      {unresolved.length > 0 && (
        <button type="button" className="gpr-save" disabled={!canSave} onClick={save} data-testid="button-save-placement-choices">
          {busy ? 'Checking...' : 'Save choices and check arrangement'}
        </button>
      )}
    </section>
  );
}
