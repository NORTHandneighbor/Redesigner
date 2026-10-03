import { useState } from 'react';
import { btn, card, danger, field, line, parsePos, type Located, type Measurements, type Obs, type Status } from './draftUi';

type Props = { status: Status; onSave: (m: Measurements) => Promise<void>; customer?: boolean };

const desc = (o: Obs, customer = false) => customer ? o.description ?? 'Not determined' : `${o.description ?? 'Not determined'} (${o.provenance.replace('-', ' ')}, ${o.confidence} confidence)`;

function Group({ title, items, customer = false }: { title: string; items: Array<Located & { kind?: string }>; customer?: boolean }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <strong>{title}</strong>
      {items.length === 0 ? <div style={{ fontSize: 14 }}>None reported.</div> : (
        <ul style={{ margin: '4px 0', paddingLeft: 20, fontSize: 14 }}>{items.map((o) => <li key={o.id}>{o.kind ? `${o.kind}: ` : ''}{desc(o, customer)}{o.position ? `, ${o.position}` : ''}</li>)}</ul>
      )}
    </div>
  );
}

function Num({ id, label, unit, value, onChange, max }: { id: string; label: string; unit: string; value: string; onChange: (v: string) => void; max: number }) {
  const e = parsePos(value, max).err;
  return (
    <label style={{ display: 'block', fontSize: 14 }}>{label} ({unit})
      <input style={field} inputMode="decimal" value={value} onChange={(x) => onChange(x.target.value)} data-testid={id} aria-invalid={!!e} />
      {e && <span role="alert" style={{ color: danger }}>{e}</span>}
    </label>
  );
}

export function RoomAnalysisReview({ status, onSave, customer = false }: Props) {
  const a = status.roomAnalysis;
  const m = status.measurements ?? {};
  const [v, setV] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {};
    const put = (k: string, n?: number) => { if (n !== undefined) o[k] = String(n); };
    put('rw', m.roomWidthFt); put('rl', m.roomLengthFt); put('ch', m.ceilingHeightFt);
    Object.entries(m.wallWidthsIn ?? {}).forEach(([k, n]) => put(`w:${k}`, n));
    Object.entries(m.doorWidthsIn ?? {}).forEach(([k, n]) => put(`d:${k}`, n));
    Object.entries(m.windowWidthsIn ?? {}).forEach(([k, n]) => put(`n:${k}`, n));
    Object.entries(m.zoneDimensionsIn ?? {}).forEach(([k, z]) => { put(`zw:${k}`, z.widthIn); put(`zd:${k}`, z.depthIn); });
    return o;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (!a) return null;
  const ob = a.observations;
  const replacementZones = (status.proposal?.replacementCandidates ?? []).filter(c =>
    !['ceiling', 'window-treatment'].includes(c.role) &&
    !ob.usableFurnitureZones.some(z => z.id === c.zoneId));
  const zonesToMeasure = [...ob.usableFurnitureZones.map(z => ({ id: z.id, description: z.description })),
    ...replacementZones.map(c => ({ id: c.zoneId, description: `Replacement area: ${c.description}` }))]
    .filter((z, i, all) => all.findIndex(other => other.id === z.id) === i);
  const g = (k: string) => v[k] ?? '';
  const set = (k: string) => (x: string) => { setV((p) => ({ ...p, [k]: x })); setDone(false); };

  let bad = false;
  const num = (k: string, max: number) => { const r = parsePos(g(k), max); if (r.err) bad = true; return r.v; };
  const out: Measurements = {};
  const rw = num('rw', 10000), rl = num('rl', 10000), ch = num('ch', 10000);
  if (rw !== undefined) out.roomWidthFt = rw;
  if (rl !== undefined) out.roomLengthFt = rl;
  if (ch !== undefined) out.ceilingHeightFt = ch;
  const map = (pre: string, ids: string[]) => {
    const r: Record<string, number> = {};
    ids.forEach((id) => { const n = num(`${pre}:${id}`, 100000); if (n !== undefined) r[id] = n; });
    return Object.keys(r).length ? r : undefined;
  };
  const wl = map('w', ob.visibleWalls.map((x) => x.id)); if (wl) out.wallWidthsIn = wl;
  const dr = map('d', ob.doorsAndOpenings.map((x) => x.id)); if (dr) out.doorWidthsIn = dr;
  const wn = map('n', ob.windows.map((x) => x.id)); if (wn) out.windowWidthsIn = wn;
  const zones: Record<string, { widthIn: number; depthIn: number }> = {};
  const zoneErr: Record<string, string> = {};
  zonesToMeasure.forEach((z) => {
    const w = num(`zw:${z.id}`, 100000), d = num(`zd:${z.id}`, 100000);
    if (w !== undefined && d !== undefined) zones[z.id] = { widthIn: w, depthIn: d };
    else if ((w === undefined) !== (d === undefined)) { zoneErr[z.id] = 'Enter both width and depth, or leave both blank.'; bad = true; }
  });
  if (Object.keys(zones).length) out.zoneDimensionsIn = zones;
  if (m.productDimensionsIn && Object.keys(m.productDimensionsIn).length) out.productDimensionsIn = m.productDimensionsIn;

  const eff = status.effectiveMeasurements;
  const supplied = !!eff && [eff.roomWidthFt, eff.roomLengthFt, eff.ceilingHeightFt, ...Object.values(eff.wallWidthsIn), ...Object.values(eff.doorWidthsIn), ...Object.values(eff.windowWidthsIn), ...Object.values(eff.zoneDimensionsIn).flatMap((z) => [z.widthIn, z.depthIn])].some((x) => x.provenance === 'user-measured' && x.value !== null);

  const save = async () => {
    if (bad || busy) return;
    setBusy(true); setErr(null); setDone(false);
    try { await onSave(out); setDone(true); } catch (e) { setErr(customer ? 'Please try again in a moment.' : String((e as Error).message || e)); }
    setBusy(false);
  };

  return (
    <section style={card} className={customer ? 'cs-card' : undefined} aria-labelledby="ra" data-testid="panel-room-analysis">
      <h2 id="ra" style={{ fontSize: 22, marginTop: 0 }}>{customer ? 'What we see in your room' : 'Room analyzed'}</h2>
      <p data-testid="text-measurements-state" style={{ margin: '4px 0' }}>
        Measurements: <strong>{supplied ? 'customer supplied' : 'not supplied'}</strong>. Sizes below come only from numbers you enter; nothing is measured from the photo.
      </p>
      <div style={{ margin: '12px 0' }}>
        <div style={{ marginBottom: 10 }}><strong>Focal wall (separate from seating)</strong><div style={{ fontSize: 14 }}>{status.proposal?.focalWall?.description ?? desc(ob.focalArea, customer)}</div></div>
        <div style={{ marginBottom: 10 }}><strong>Ceiling geometry</strong><div style={{ fontSize: 14 }}>
          {ob.ceilingGeometry?.shape ?? 'unknown'} — uncertain geometry is not treated as a sloped ceiling.
        </div></div>
        <Group customer={customer} title="Existing functional furnishings" items={ob.existingFurniture} />
        <Group customer={customer} title="Windows and openings" items={[...ob.windows, ...ob.doorsAndOpenings]} />
        <Group customer={customer} title="Circulation" items={ob.circulationPaths} />
        <Group customer={customer} title="Permanent features" items={ob.permanentFeatures} />
        <Group customer={customer} title="Ceiling fixtures" items={ob.ceilingFixtures} />
        <div><strong>Unknowns</strong>
          {ob.unknowns.length === 0 ? <div style={{ fontSize: 14 }}>None reported.</div> : <ul style={{ margin: '4px 0', paddingLeft: 20, fontSize: 14 }}>{ob.unknowns.map((u, i) => <li key={i}>{u}</li>)}</ul>}
        </div>
      </div>

      <div style={{ borderTop: `1px solid ${line}`, paddingTop: 12 }}>
        <h3 style={{ fontSize: 17, margin: '0 0 4px' }}>Your measurements (optional)</h3>
        <p style={{ fontSize: 14, marginTop: 0 }}>Room sizes are in feet; walls, openings and zones are in inches. Blank fields are left out. Saving replaces everything you entered before, and clearing all fields clears it. Saving replans without another photo analysis.</p>
        {status.status !== 'layout-review' && <p style={{ fontSize: 14 }}>Changing measurements creates a new editable selection. Your original prepared request and any completed picture remain unchanged.</p>}
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          <Num id="input-room-width" label="Room width" unit="ft" value={g('rw')} onChange={set('rw')} max={10000} />
          <Num id="input-room-length" label="Room length" unit="ft" value={g('rl')} onChange={set('rl')} max={10000} />
          <Num id="input-ceiling-height" label="Ceiling height" unit="ft" value={g('ch')} onChange={set('ch')} max={10000} />
        </div>
        {ob.visibleWalls.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>Walls</h4>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {ob.visibleWalls.map((w) => <Num key={w.id} id={`input-wall-width-${w.id}`} label={`${w.label} width`} unit="in" value={g(`w:${w.id}`)} onChange={set(`w:${w.id}`)} max={100000} />)}
          </div></>}
        {ob.doorsAndOpenings.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>Doors and openings</h4>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {ob.doorsAndOpenings.map((d) => <Num key={d.id} id={`input-door-width-${d.id}`} label={`${d.kind} ${d.description ?? (customer ? 'opening' : d.id)} width`} unit="in" value={g(`d:${d.id}`)} onChange={set(`d:${d.id}`)} max={100000} />)}
          </div></>}
        {ob.windows.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>Windows</h4>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {ob.windows.map((d) => <Num key={d.id} id={`input-window-width-${d.id}`} label={`${d.description ?? (customer ? 'Window' : d.id)} width`} unit="in" value={g(`n:${d.id}`)} onChange={set(`n:${d.id}`)} max={100000} />)}
          </div></>}
        {zonesToMeasure.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>Furniture and replacement areas (footprint checks need width and depth)</h4>
          {zonesToMeasure.map((z) => (
            <div key={z.id} style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 14 }}>{z.description ?? (customer ? 'Area' : z.id)}</div>
              <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
                <Num id={`input-zone-width-${z.id}`} label="Width" unit="in" value={g(`zw:${z.id}`)} onChange={set(`zw:${z.id}`)} max={100000} />
                <Num id={`input-zone-depth-${z.id}`} label="Depth" unit="in" value={g(`zd:${z.id}`)} onChange={set(`zd:${z.id}`)} max={100000} />
              </div>
              {zoneErr[z.id] && <span role="alert" style={{ color: danger }}>{zoneErr[z.id]}</span>}
            </div>
          ))}</>}
        {err && <p role="alert" style={{ color: danger }}>{customer ? "We couldn't save these measurements. Your inputs are kept; please check them and try again." : `Could not save measurements: ${err}`}</p>}
        {done && <p role="status">Measurements saved and arrangement updated.</p>}
        <button style={{ ...btn, marginTop: 8, opacity: bad || busy ? 0.5 : 1 }} disabled={bad || busy} onClick={() => void save()} data-testid="button-save-measurements">
          {busy ? 'Saving...' : 'Save measurements'}
        </button>
        {bad && <span style={{ fontSize: 13, marginLeft: 8 }}>Fix the highlighted fields to save.</span>}
      </div>
    </section>
  );
}
