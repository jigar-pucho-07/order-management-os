// recentSearch — the header search's "recent" picks (SA-26). Kept per signed-in user id (`<slug>_recent_<id>`), never under one shared
// key, and wiped by clearRecentSearches() on sign-out and when the login page mounts (that also covers a session the server ended).
// Every storage call is guarded: private mode or blocked storage simply means no recent list.
import { OS } from '../config/os.config';

const PREFIX = `${OS.slug}_recent`;
export const recentKey = (user) => (user?.id ? `${PREFIX}_${encodeURIComponent(String(user.id))}` : '');
export function loadRecent(user) {
  const k = recentKey(user); if (!k) return [];
  try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveRecent(user, list) {
  const k = recentKey(user); if (!k) return;
  try { localStorage.setItem(k, JSON.stringify(list ?? [])); } catch { /* private mode */ }
}
/** Remove every user's recent list and the pre-SA-26 shared one. Nothing else in storage is touched. */
export function clearRecentSearches() {
  try {
    const keys = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k === PREFIX || k?.startsWith(`${PREFIX}_`)) keys.push(k); }
    for (const k of keys) localStorage.removeItem(k);
  } catch { /* storage blocked */ }
}
