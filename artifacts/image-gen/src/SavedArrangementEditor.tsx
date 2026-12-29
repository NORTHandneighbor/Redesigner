import { useEffect, useMemo, useRef, useState } from 'react';
import type { SavedArrangementUpdate } from '@workspace/api-client-react';
import { btn, danger, field, ghost, line, notice, type Status } from './draftUi';
import { RevisionNoteField } from './RevisionNoteField';

type Cls = 'permanent' | 'removable' | 'unknown';
type Option = { observationId: string; description: string | null; wallId?: string | null; position?: string | null; confidence: string; provenance: string };
type Correction = { observationId: string; classification: Cls };
type Ext = Status & { objectCorrections?: Correction[]; correctionOptions?: Option[] };

const MAX = 500;
const LABELS: Array<[Cls, string]> = [
  ['permanent', 'Keep as permanent / built-in'],
  ['removable', 'This item is removable and may be replaced'],
  ['unknown', 'I\u2019m not sure'],
];

type Props = { status: Status; onSave: (input: SavedArrangementUpdate) => Promise<void>; onBusyChange?: (busy: boolean) => void; customer?: boolean; disabled?: boolean };

export function SavedArrangementEditor({ status, onSave, onBusyChange, customer = false, disabled = false }: Props) {
  const s = status as Ext;
  const products = useMemo(() => {
    const out: Array<{ id: string; name: string; note: string }> = [];
    for (const p of s.products) {
      if (!p.productId) continue;
      const it = s.proposal?.items.find((i) => i.productId === p.productId);
      out.push({ id: p.productId, name: p.name, note: p.preference ?? it?.preference ?? '' });
    }
    return out;
  }, [s.products, s.proposal]);
  const options = s.correctionOptions ?? [];
  const saved = s.objectCorrections;

  const baseNotes = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p.note])) as Record<string, string>, [products]);
  const baseCls = useMemo(() => {
    const m: Record<string, Cls> = {};
    for (const o of options) m[o.observationId] = saved?.find((c) => c.observationId === o.observationId)?.classification ?? 'permanent';
    return m;
  }, [options, saved]);

  const [notes, setNotes] = useState(baseNotes);
  const [cls, setCls] = useState(baseCls);
  const prevNotes = useRef(baseNotes);
  const prevCls = useRef(baseCls);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const busyCb = useRef(onBusyChange);
  busyCb.current = onBusyChange;
  const live = useRef({ notes, cls });
  live.current = { notes, cls };

  // Re-baseline on status change; keep fields the user has edited.
  useEffect(() => {
    const pn = prevNotes.current;
    const nextN: Record<string, string> = {};
    for (const id of Object.keys(baseNotes)) {
      const cur = live.current.notes[id];
      nextN[id] = cur === undefined || cur === pn[id] ? baseNotes[id] : cur;
    }
    prevNotes.current = baseNotes;
    setNotes(nextN);
  }, [baseNotes]);
  useEffect(() => {
    const pc = prevCls.current;
    const next: Record<string, Cls> = {};
    for (const id of Object.keys(baseCls)) {
      const cur = live.current.cls[id];
      next[id] = cur === undefined || cur === pc[id] ? baseCls[id] : cur;
    }
    prevCls.current = baseCls;
    setCls(next);
  }, [baseCls]);

  const changedNotes = products.filter((p) => (notes[p.id] ?? '') !== (baseNotes[p.id] ?? ''));
  const changedCls = options.filter((o) => (cls[o.observationId] ?? 'permanent') !== baseCls[o.observationId]);
  const tooLong = products.filter((p) => (notes[p.id] ?? '').length > MAX);
  const dirty = changedNotes.length + changedCls.length > 0;
  useEffect(() => { busyCb.current?.(busy || dirty); }, [busy, dirty]);
  useEffect(() => () => { busyCb.current?.(false); }, []);
  const canSave = dirty && tooLong.length === 0 && !busy && !disabled;

  if (products.length === 0 && options.length === 0) return null;

  const save = async () => {
    if (!canSave) return;
    const input: SavedArrangementUpdate = { expectedRevision: status.arrangementRevision ?? 0 };
    if (changedNotes.length) input.placements = changedNotes.map((p) => ({ productId: p.id, placementIntent: notes[p.id] ?? '' }));
    if (changedCls.length) input.objectCorrections = changedCls.map((o) => ({ observationId: o.observationId, classification: cls[o.observationId] }));
    const sentN = { ...notes }, sentC = { ...cls };
    setBusy(true); setErr(null); setOk(false);
    try {
      await onSave(input);
      // Accept submitted values as the new baseline; text typed meanwhile stays.
      prevNotes.current = { ...prevNotes.current, ...Object.fromEntries(changedNotes.map((p) => [p.id, sentN[p.id] ?? ''])) };
      prevCls.current = { ...prevCls.current, ...Object.fromEntries(changedCls.map((o) => [o.observationId, sentC[o.observationId]])) };
      setOk(true);
    } catch (e) {
      setErr(customer ? 'Could not save. Your text is kept; please check your changes and try again.' : e instanceof Error ? e.message : 'Could not save. Your text is kept; try again.');
    } finally {
      setBusy(false);
    }
  };

  const edited = (a: string, b: string) => a !== b;
  return (
    <div style={{ margin: '12px 0', border: `1px solid ${line}`, borderRadius: 8, padding: 12 }} data-testid="panel-arrangement-editor">
      <button type="button" style={ghost} disabled={disabled || busy} aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="button-toggle-arrangement-editor">
        {open ? 'Hide notes and cabinet choices' : 'Edit placement notes and cabinet choices'}{dirty ? ' (unsaved changes)' : ''}
      </button>
      {open && (
        <div style={{ marginTop: 12, display: 'grid', gap: 14 }}>
          {products.map((p) => {
            const v = notes[p.id] ?? '';
            const over = v.length > MAX;
            return (
              <div key={p.id}>
                <label htmlFor={`note-${p.id}`} style={{ fontSize: 14 }}><strong>{p.name}</strong> placement note</label>
                <RevisionNoteField id={`note-${p.id}`} style={{ ...field, borderColor: over ? danger : line, marginTop: 4 }} value={v} disabled={busy || disabled}
                  aria-invalid={over} aria-describedby={`note-count-${p.id}`}
                  onChange={(value) => { setNotes((n) => ({ ...n, [p.id]: value })); setOk(false); }}
                  onSubmit={() => void save()}
                  data-testid={`placement-note-${p.id}`} />
                <div id={`note-count-${p.id}`} style={{ fontSize: 12, color: over ? danger : undefined }} role={over ? 'alert' : undefined}>
                  {v.length}/{MAX} characters{over ? `. Shorten by ${v.length - MAX} to save; nothing is trimmed for you.` : ''}{edited(v, baseNotes[p.id] ?? '') ? ' (unsaved)' : ''}
                </div>
              </div>
            );
          })}
          {options.length > 0 && (
            <div>
              <strong style={{ fontSize: 14 }}>Observed cabinetry</strong>
              <p style={{ fontSize: 13, margin: '4px 0 8px' }}>
                Unless you say otherwise, each item below stays classified as permanent, as in the original photo.
              </p>
              <div style={{ display: 'grid', gap: 10 }}>
                {options.map((o) => {
                  const cur = cls[o.observationId] ?? 'permanent';
                  return (
                    <fieldset key={o.observationId} disabled={busy || disabled} style={{ border: `1px solid ${line}`, borderRadius: 8, padding: 10, margin: 0 }} data-testid={`correction-${o.observationId}`}>
                      <legend style={{ fontSize: 14, padding: '0 4px' }}><strong>{o.description ?? 'Cabinetry item'}</strong></legend>
                      <div style={{ fontSize: 13, marginBottom: 6 }}>
                        {customer ? `Location: ${o.position ?? 'not specified'}` : <>Wall: {o.wallId ?? 'not reported'} &middot; Location: {o.position ?? 'not reported'} &middot; Confidence: {o.confidence}</>}
                        <br />Original photo classification: permanent (built-in)
                      </div>
                      {LABELS.map(([val, label]) => (
                        <label key={val} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, marginBottom: 4 }}>
                          <input type="radio" name={`cls-${o.observationId}`} checked={cur === val}
                            onChange={() => { setCls((c) => ({ ...c, [o.observationId]: val })); setOk(false); }}
                            data-testid={`correction-${o.observationId}-${val}`} />
                          <span>{label}</span>
                        </label>
                      ))}
                    </fieldset>
                  );
                })}
              </div>
              <p style={{ ...notice, fontSize: 13, marginTop: 10 }}>
                Only the cabinet items you name here can change. Walls, openings, the TV, the camera position and the room structure are preserved. {customer ? 'Saving updates your arrangement without creating an image.' : 'Saving only replans the arrangement; no vision analysis or render request is made.'}
              </p>
            </div>
          )}
          {err && <p role="alert" style={{ color: danger, margin: 0 }} data-testid="text-arrangement-error">Could not save: {err} Your text is still here.</p>}
          {busy && <p role="status" style={{ margin: 0, fontSize: 14 }}>Saving and replanning...</p>}
          {ok && !busy && !err && <p role="status" style={{ margin: 0, fontSize: 14 }} data-testid="text-arrangement-saved">Saved. The arrangement was replanned.</p>}
          <div>
            <button type="button" style={{ ...btn, opacity: canSave ? 1 : 0.5 }} disabled={!canSave} onClick={save} data-testid="button-save-arrangement-notes">
              {busy ? 'Saving...' : 'Save notes and replan'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
