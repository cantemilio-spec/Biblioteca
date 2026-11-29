// Capas das obras do catálogo (inclusive as que nunca foram baixadas): referências locais e remotas, compartilhadas
// entre as telas. Local: IndexedDB (db.js, registros "cat:<chave>"). Remota: capas guardadas no R2 pelo Worker (/api/covers).
import { API_BASE } from './classics.js';
import * as db from './db.js';

const IDX = 'bd-covidx', TTL = 5 * 60e3;
let local = new Set(), remote = new Set(), at = 0, pending = null, remoteOk = null;
export const remoteInfo = () => ({ n: remote.size, ok: remoteOk });

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'x';
/** Chave da capa no R2: o próprio id para a nuvem (Estante); "<fonte>-<id>" para as demais coleções. */
export const rkey = (it) => (it.source === 'estante' ? String(it.catalog.id) : `${it.source}-${slug(it.catalog.id)}`);
export const remoteUrl = (it) => `${API_BASE}/api/cover/${encodeURIComponent(rkey(it))}`;
export const hasLocalCover = (it) => !!it.catalog && local.has(it.key);
export const hasRemoteCover = (it) => !!it.catalog && remote.has(rkey(it));
export const hasExtraCover = (it) => hasLocalCover(it) || hasRemoteCover(it);

export async function loadLocalCovers() { try { local = new Set(await db.catCoverKeys()); } catch { /* sem IndexedDB */ } return local; }

/** Índice de capas do R2. Cache de 5 min; sem Worker atualizado (404) ou sem rede, segue sem erro. Devolve true se mudou. */
export async function loadRemoteCovers({ force = false } = {}) {
  if (!force && Date.now() - at < TTL) return false;
  if (pending) return pending;
  const before = [...remote].sort().join('|');
  pending = (async () => {
    try {
      if (!force && !at) { try { const s = JSON.parse(localStorage.getItem(IDX) || 'null'); if (s && Date.now() - s.t < TTL && Array.isArray(s.keys)) { remote = new Set(s.keys); at = s.t; return [...remote].sort().join('|') !== before; } } catch { /* cache ilegível */ } }
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
      try {
        const r = await fetch(`${API_BASE}/api/covers`, { credentials: 'omit', signal: ctl.signal });
        at = Date.now();
        remoteOk = r.ok;
        if (!r.ok) { remote = new Set(); return false; }
        const j = await r.json();
        remote = new Set((Array.isArray(j?.covers) ? j.covers : []).filter((k) => typeof k === 'string' && /^[a-z0-9_-]{1,80}$/i.test(k)));
        try { localStorage.setItem(IDX, JSON.stringify({ t: at, keys: [...remote] })); } catch { /* sem cota */ }
      } finally { clearTimeout(t); }
    } catch { /* offline: mantém o que já sabia */ }
    return [...remote].sort().join('|') !== before;
  })().finally(() => { pending = null; });
  return pending;
}
export const markRemote = (k) => { remote.add(k); };
