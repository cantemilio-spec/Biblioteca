// Dados PESSOAIS da biblioteca (não mexem no acervo): estante, favoritos de livros ainda não baixados e categorias do leitor.
// Ficam na tabela de ajustes já existente (chave 'userlib'), chaveados por "<fonte>:<id>" ou "local:<id>".
import { getSetting, setSetting } from './settings.js';

const KEY = 'userlib';
const read = () => {
  const v = getSetting(KEY);
  return v && typeof v === 'object' && v.items && typeof v.items === 'object' ? v : { v: 1, items: {}, customCats: [] };
};
const subs = new Set();
const emit = () => subs.forEach((f) => { try { f(); } catch { /* ouvinte com erro não derruba o app */ } });

export const getUL = (key) => read().items[key] || null;
export const allUL = () => read().items;
export const customCats = () => (Array.isArray(read().customCats) ? read().customCats : []);
export const onUL = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** Altera campos de um livro (valor undefined apaga o campo). Guarda um resumo (snap) para o livro continuar aparecendo se o catálogo estiver fora do ar. */
export async function patchUL(key, patch, snap) {
  const st = read();
  const next = { ...(st.items[key] || {}), ...patch };
  for (const k of Object.keys(next)) if (next[k] === undefined || (Array.isArray(next[k]) && !next[k].length)) delete next[k];
  const keep = next.fav || next.shelf || next.cats;
  const items = { ...st.items };
  if (keep) { if (snap && !next.snap) next.snap = snap; items[key] = next; } else delete items[key];
  await setSetting(KEY, { ...st, items });
  emit();
}

export async function addCustomCat(name) {
  name = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!name) return null;
  const st = read(), list = Array.isArray(st.customCats) ? st.customCats : [];
  if (list.some((c) => c.toLowerCase() === name.toLowerCase())) return list.find((c) => c.toLowerCase() === name.toLowerCase());
  await setSetting(KEY, { ...st, customCats: [...list, name] });
  emit();
  return name;
}

export async function removeCustomCat(name) {
  const st = read(), items = {};
  for (const [k, v] of Object.entries(st.items)) {
    const cats = (v.cats || []).filter((c) => c !== name);
    const n = { ...v, cats: cats.length ? cats : undefined };
    if (!n.cats) delete n.cats;
    if (n.fav || n.shelf || n.cats) items[k] = n;
  }
  await setSetting(KEY, { ...st, items, customCats: (st.customCats || []).filter((c) => c !== name) });
  emit();
}
