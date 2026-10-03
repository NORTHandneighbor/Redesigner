import type { DraftRef } from './draftSession';
import type { Status } from './draftUi';

const KEY = 'north-neighbor.customer.saved-projects';
const LAST = 'north-neighbor.customer.last-project';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type SavedProject = DraftRef & { name: string; createdAt: string };
export function readProjects(): SavedProject[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(p => UUID.test(p.id) && typeof p.token === 'string' &&
      typeof p.name === 'string' && typeof p.createdAt === 'string') : [];
  } catch { return []; }
}
export function lastProject(): SavedProject | null {
  try { return readProjects().find(p => p.id === localStorage.getItem(LAST)) ?? null; } catch { return null; }
}
export function rememberProject(ref: DraftRef, state: Status): SavedProject[] {
  if (ref.id !== state.id) throw new Error('Project identity mismatch');
  const projects = readProjects();
  const old = projects.find(p => p.id === ref.id);
  const entry = { ...old, ...ref, createdAt: state.createdAt ?? old?.createdAt ?? new Date().toISOString(),
    name: old?.name ?? `${(state.roomType || 'Room').replace(/-/g, ' ')} project` };
  const next = [...projects.filter(p => p.id !== ref.id), entry];
  localStorage.setItem(KEY, JSON.stringify(next));
  localStorage.setItem(LAST, ref.id);
  return next;
}
export function resumeLink(ref: DraftRef): string {
  if (!ref.resumeToken) throw new Error('Open the saved project before copying its link.');
  const url = new URL(`${import.meta.env.BASE_URL}customer`, window.location.origin);
  url.hash = `project=${encodeURIComponent(JSON.stringify({ id: ref.id, resumeToken: ref.resumeToken }))}`;
  return url.href;
}
export function parseResumeLink(link: string): DraftRef {
  const url = new URL(link);
  if (!/\/customer\/?$/.test(url.pathname)) throw new Error('Use a saved-project link from Image Studio.');
  const value = JSON.parse(new URLSearchParams(url.hash.slice(1)).get('project') ?? 'null');
  if (!value || !UUID.test(value.id) || typeof value.resumeToken !== 'string' ||
    !/^\d{1,12}\.[0-9a-f]{64}$/.test(value.resumeToken)) throw new Error('The saved-project link is incomplete.');
  return { id: value.id, token: '', resumeToken: value.resumeToken };
}
export async function openProject(ref: DraftRef): Promise<{ ref: DraftRef; state: Status }> {
  const response = await fetch(`/api/image-gen/drafts/${encodeURIComponent(ref.id)}/resume`, {
    cache: 'no-store', headers: ref.resumeToken ? { 'X-Draft-Resume-Token': ref.resumeToken } : { 'X-Draft-Token': ref.token },
  });
  if (!response.ok) throw new Error('Could not open that saved project. Use its valid private link; no other project was substituted.');
  const data = await response.json();
  if (data.state?.id !== ref.id || !Array.isArray(data.state.products) || typeof data.token !== 'string' ||
    typeof data.resumeToken !== 'string') throw new Error('The saved-project response did not match the requested project.');
  return { state: data.state, ref: { id: ref.id, token: data.token, resumeToken: data.resumeToken } };
}