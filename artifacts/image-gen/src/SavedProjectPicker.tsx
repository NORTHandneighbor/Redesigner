import { useState } from 'react';
import type { FormEvent } from 'react';
import { btn, ghost, field, line, danger, notice } from './draftUi';

export type SavedProjectPickerProps = {
  projects: Array<{ id: string; name: string; createdAt: string }>;
  currentId: string | null;
  busy: boolean;
  error: string | null;
  onOpen: (id: string) => void;
  onImport: (link: string) => void;
  onCopy: () => void;
};

function fmt(s: string): string {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function SavedProjectPicker({ projects, currentId, busy, error, onOpen, onImport, onCopy }: SavedProjectPickerProps) {
  const [link, setLink] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = link.trim();
    if (v && !busy) onImport(v);
  };
  return (
    <section className="cs-card" data-testid="saved-project-picker" aria-labelledby="spp-h">
      <span className="cs-step">Resume</span>
      <h2 id="spp-h">Saved projects</h2>
      <p style={{ margin: '0 0 12px' }}>
        Your saved photos, chosen furnishings and arrangements stay together in each project. This list is specific to this browser.
        Opening a project only reloads it and does not generate anything.
      </p>
      {error && <p role="alert" style={{ ...notice, color: danger, margin: '0 0 12px' }}>{error}</p>}
      {projects.length === 0 ? (
        <p style={{ margin: '0 0 12px' }}>No saved projects in this browser yet. Paste a private link below to open one.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 14px', display: 'grid', gap: 8 }}>
          {projects.map((p) => {
            const current = p.id === currentId;
            return (
              <li key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between', border: `1px solid ${current ? '#4a5030' : line}`, borderRadius: 8, padding: '8px 12px', background: '#fffdf6' }}>
                <span style={{ minWidth: 0 }}>
                  <strong style={{ overflowWrap: 'anywhere' }}>{p.name}</strong>
                  <br />
                  <small>{fmt(p.createdAt)}{current ? ' · Currently open' : ''}</small>
                </span>
                <button
                  type="button"
                  style={ghost}
                  disabled={busy || current}
                  aria-current={current ? 'true' : undefined}
                  aria-label={`Open project ${p.name}`}
                  data-testid={`project-open-${p.id}`}
                  onClick={() => onOpen(p.id)}
                >
                  {current ? 'Open now' : 'Open project'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form onSubmit={submit}>
        <label htmlFor="spp-link" style={{ display: 'block', marginBottom: 4 }}>Private saved-project link</label>
        <input
          id="spp-link"
          type="url"
          style={field}
          value={link}
          placeholder="Paste a link"
          autoComplete="off"
          disabled={busy}
          data-testid="project-link-input"
          onChange={(e) => setLink(e.target.value)}
        />
        <p style={{ fontSize: 13, margin: '6px 0 10px' }}>
          Anyone with a private link can open and change that project, so share it only with people you trust.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="submit" className="cs-primary" style={btn} disabled={busy || !link.trim()} data-testid="project-link-open">
            Open from link
          </button>
          {currentId && (
            <button type="button" style={ghost} disabled={busy} data-testid="project-link-copy" onClick={onCopy}>
              Copy private resume link
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

export default SavedProjectPicker;
