import { useCallback, useEffect, useRef, useState } from 'react';
import { DraftStudio } from './DraftStudio';
import { SavedProjectPicker } from './SavedProjectPicker';
import { SavedProjectsNav } from './SavedProjectsNav';
import { readDraftRef, persistDraftRef, type DraftRef } from './draftSession';
import { lastProject, openProject, parseResumeLink, readProjects, rememberProject, resumeLink } from './savedProjects';
import type { Status } from './draftUi';

export function CustomerProjects({ freshStart = false }: { freshStart?: boolean }) {
  const [projects, setProjects] = useState(readProjects);
  const [current, setCurrent] = useState<DraftRef | null>(null);
  const [busy, setBusy] = useState(!freshStart);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [manualLink, setManualLink] = useState('');
  const request = useRef(0);
  const opening = useCallback(async (ref: DraftRef) => {
    const attempt = ++request.current;
    setBusy(true); setError(null); setMessage(''); setManualLink(''); setCurrent(null);
    try {
      const opened = await openProject(ref);
      if (attempt !== request.current) return;
      setProjects(rememberProject(opened.ref, opened.state));
      persistDraftRef(true, opened.ref);
      window.history.replaceState(null, '', `${import.meta.env.BASE_URL}customer?project=${encodeURIComponent(ref.id)}`);
      setCurrent(opened.ref);
    } catch (e) {
      if (attempt === request.current) setError(String((e as Error).message));
    } finally { if (attempt === request.current) setBusy(false); }
  }, []);
  useEffect(() => {
    if (freshStart) { setBusy(false); return; }
    try {
      if (window.location.hash.startsWith('#project=')) { void opening(parseResumeLink(window.location.href)); return; }
      const requestedId = new URLSearchParams(window.location.search).get('project');
      const tab = readDraftRef(true);
      const ref = requestedId ? readProjects().find(p => p.id === requestedId) ?? (tab?.id === requestedId ? tab : null) :
        tab ?? lastProject();
      if (requestedId && !ref) throw new Error('This project is not saved in this browser. Open its private resume link.');
      if (ref) void opening(ref); else setBusy(false);
    } catch (e) { setError(String((e as Error).message)); setBusy(false); }
  }, [freshStart, opening]);
  const saved = useCallback((ref: DraftRef, state: Status) => {
    try {
      setProjects(rememberProject(ref, state));
      setCurrent(old => old?.id === ref.id ? old : ref);
    } catch { setError('Browser storage is unavailable. Keep your private resume link to reopen this project.'); }
  }, []);
  const copy = async () => {
    if (!current) return;
    let link = '';
    try {
      if (current.resumeToken) link = resumeLink(current);
      else {
        const opened = await openProject(current);
        setProjects(rememberProject(opened.ref, opened.state));
        persistDraftRef(true, opened.ref); setCurrent(opened.ref);
        link = resumeLink(opened.ref);
      }
      await navigator.clipboard.writeText(link);
      setError(null); setManualLink('');
      setMessage('Private resume link copied. Keep it safe to open this exact project on another device.');
    }
    catch {
      if (link) { setManualLink(link); setMessage('Automatic copying is unavailable. Select and copy your private link below.'); }
      else setError('Could not create the private link. Reopen this project and try again.');
    }
  };
  const developer = import.meta.env.DEV ? readDraftRef(false) : null;
  const picker = <div style={{ maxWidth: 1000, margin: '0 auto' }}>
    <SavedProjectPicker projects={projects} currentId={current?.id ?? null} busy={busy} error={error}
      onOpen={id => { const ref = readProjects().find(p => p.id === id); if (ref) void opening(ref); }}
      onImport={link => { try { void opening(parseResumeLink(link)); } catch { setError('Use a complete private saved-project link.'); } }}
      onCopy={() => void copy()} />
    {message && <p role="status">{message}</p>}
    {manualLink && <label style={{ display: 'block', margin: 16 }}>Private resume link
      <input aria-label="Private resume link" readOnly value={manualLink} onFocus={e => e.target.select()}
        style={{ display: 'block', width: '100%', boxSizing: 'border-box' }} data-testid="project-link-manual" />
    </label>}
    {developer && <details style={{ margin: 16 }}><summary>Development preview</summary>
      <p>Explicitly open the developer selection already authorized in this browser. No room data is changed.</p>
      <button disabled={busy} onClick={() => void opening(developer)} data-testid="open-developer-project">Open authorized developer selection</button>
    </details>}
  </div>;
  if (busy || (error && !current)) return <main className="cs-root"><h1 className="cs-title">Open saved project</h1>{picker}{busy && <p role="status">Opening the saved project…</p>}</main>;
  return <DraftStudio key={current?.id ?? 'new'} customer freshStart={freshStart} initialRef={current}
    projectPicker={<SavedProjectsNav>{picker}</SavedProjectsNav>} onSavedStatus={saved} />;
}