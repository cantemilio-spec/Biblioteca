// Biblioteca: Todos os livros · Estante (pessoal) · Categorias · Favoritos · Recentes.
// Tudo parte da MESMA lista de registros (catálogos + livros no aparelho + arquivos importados): nada é duplicado.
// Os dados pessoais (estante, categorias do leitor) ficam em userlib.js e nunca alteram o acervo.
import { h, icon, toast, menu, modal, confirmDialog, bimg } from './ui.js';
import * as db from './db.js';
import { norm } from './books.js';
import { libTabs, isCatalogBook } from './lib-tabs.js';
import { getSetting, setSetting } from './settings.js';
import { CFG, getCatalog, fetchClassic, tint } from './classics.js';
import { importFiles } from './importer.js';
import { getUL, allUL, patchUL, customCats, addCustomCat, removeCustomCat, onUL } from './userlib.js';
import { BUILTIN, SEM_CAT, categoriesOf } from './categorias.js';
import { loadLocalCovers, loadRemoteCovers, hasLocalCover, hasRemoteCover, remoteUrl } from './capas-store.js';

const SOURCES = ['adamastor', 'acervo', 'literatura', 'estante'];
const SORTS = [['nome', 'Nome'], ['autor', 'Autor'], ['categoria', 'Categoria'], ['recentes', 'Adição recente']];
const SHELF_LABEL = { quero: 'Quero ler', lendo: 'Lendo', lido: 'Lido' };
const HINTS = {
  todos: 'Todo o acervo disponível. Toque para abrir; o livro é baixado só na primeira vez.',
  estante: 'Sua estante pessoal: o que você quer ler, está lendo e já leu.',
  categorias: 'Os livros separados por gênero e assunto.',
  favoritos: 'Os livros que você marcou com a estrela.',
  recentes: 'O que você abriu por último.',
};

/* ---------- dados (compartilhados entre as abas: trocar de aba não busca nada de novo) ---------- */
const parts = new Map();           // fonte -> registros do catálogo
const failed = new Set();          // fontes que não carregaram
const listeners = new Set();

async function loadParts() {
  await Promise.allSettled(SOURCES.map(async (s) => {
    try {
      const cat = await getCatalog(CFG[s], { onFresh: (c) => { parts.set(s, c.books); failed.delete(s); listeners.forEach((f) => f()); } });
      parts.set(s, cat.books); failed.delete(s);
    } catch { failed.add(s); if (!parts.has(s)) parts.set(s, []); }
  }));
}

/** Todas as obras (catálogos + livros do aparelho + guardadas offline), sem duplicar. Usado também pelo Gerenciador de Capas. */
export async function loadAllItems() { await loadParts(); return buildItems(await db.getAll('books')); }

const when = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0; };

function buildItems(rows) {
  const items = [], byKey = new Map();
  let order = 0;
  for (const s of SOURCES) {
    for (const c of parts.get(s) || []) {
      const key = `${s}:${c.id}`;
      if (byKey.has(key)) continue;
      const it = {
        key, source: s, cfg: CFG[s], catalog: c, book: null, title: c.titulo || '', author: c.autor || '', categoria: c.categoria || '', genre: c.genero || '',
        cover: c.baixado && c.capa && c.capa_ok !== false ? c.capa : null, format: c.formato || 'epub', pending: !c.baixado, order: order++, added: when(c.importado_em),
      };
      byKey.set(key, it); items.push(it);
    }
  }
  for (const b of rows) {
    const ck = isCatalogBook(b) && b.classicId ? `${b.source}:${b.classicId}` : null;
    const hit = ck && byKey.get(ck);
    if (hit) { hit.book = b; hit.added = Math.max(hit.added, b.addedAt || 0); continue; }
    const key = ck || `local:${b.id}`;
    if (byKey.has(key)) continue;
    const it = { key, source: b.source || 'local', cfg: null, catalog: null, book: b, title: b.title || '', author: b.author || '', categoria: '', genre: b.genre || '', cover: null, format: b.format || 'epub', pending: false, order: order++, added: b.addedAt || 0 };
    byKey.set(key, it); items.push(it);
  }
  // Livros que o leitor favoritou/guardou na estante e que o catálogo não devolveu agora (ex.: sem internet): continuam visíveis.
  for (const [key, ul] of Object.entries(allUL())) {
    if (byKey.has(key) || !ul.snap) continue;
    const sn = ul.snap;
    items.push({ key, source: sn.source || 'local', cfg: CFG[sn.source] || null, catalog: null, book: null, ghost: true, title: sn.title || '', author: sn.author || '', categoria: sn.categoria || '', genre: sn.genre || '', cover: sn.cover || null, format: sn.format || 'epub', pending: true, order: order++, added: ul.shelfAt || 0 });
  }
  return dedupeAcrossSources(items);
}

/* ---------- mesma obra em fontes diferentes ---------- */
// O mesmo livro pode estar no catálogo do GitHub (acervo/clássicos/literatura) e também na nuvem (estante, vinda da API). Aqui os dois viram um só.
// Regras conservadoras: só junta obras de FONTES DIFERENTES, com o mesmo título-base e autor compatível. Nunca esconde um livro que o leitor já baixou,
// favoritou ou colocou na estante pessoal. Dentro da mesma fonte nada é tocado (ex.: volumes de uma série com o mesmo título).
const AUTHOR_STOP = new Set(['de', 'da', 'do', 'dos', 'das', 'e', 'autor', 'desconhecido', 'anonimo', 'unknown', 'varios']);
const SRC_RANK = { adamastor: 0, acervo: 1, literatura: 2, estante: 3 };
function baseTitle(title) {
  let t = String(title || '').trim();
  if (!/\s/.test(t) && t.includes('-')) { // título em forma de nome de arquivo ("a-viuvinha-xyz-gb-abc123")
    const k = t.split('-'), g = k.indexOf('gb');
    t = (g > 1 ? k.slice(0, g - 1) : k).join(' ');
  }
  t = t.split(/\s[–—-]\s|:\s/)[0]; // tira subtítulo e " – Autor"
  return norm(t).replace(/[^a-z0-9]+/g, ' ').trim();
}
const authorTokens = (a) => norm(a).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !AUTHOR_STOP.has(w));
function sameWork(x, y) {
  if (x.source === y.source || !x.bt || x.bt !== y.bt || x.bt.length < 4) return false;
  if (!x.at.length || !y.at.length) return true; // autor desconhecido de um dos lados
  return x.at.some((w) => y.at.includes(w));
}
function dedupeAcrossSources(items) {
  const engaged = (it) => !!it.book || !!getUL(it.key);
  const info = items.filter((it) => !it.ghost).map((it) => ({ it, source: it.source, bt: baseTitle(it.title), at: authorTokens(it.author) }));
  const byTitle = new Map();
  for (const r of info) { if (!r.bt) continue; (byTitle.get(r.bt) || byTitle.set(r.bt, []).get(r.bt)).push(r); }
  const drop = new Set();
  for (const grp of byTitle.values()) {
    if (grp.length < 2) continue;
    grp.sort((p, q) => (engaged(q.it) - engaged(p.it)) || ((SRC_RANK[p.source] ?? 9) - (SRC_RANK[q.source] ?? 9)) || (p.it.order - q.it.order));
    for (let i = 0; i < grp.length; i++) {
      if (drop.has(grp[i].it)) continue;
      for (let j = i + 1; j < grp.length; j++) {
        const keep = grp[i], dup = grp[j];
        if (drop.has(dup.it) || engaged(dup.it) || !sameWork(keep, dup)) continue;
        if (!keep.it.cover && dup.it.cover) keep.it.cover = dup.it.cover; // não perde a capa da cópia descartada
        drop.add(dup.it);
      }
    }
  }
  return drop.size ? items.filter((it) => !drop.has(it)) : items;
}

/* ---------- estado pessoal ---------- */
const progressOf = (it) => it.book?.progress || 0;
let favPop = null; // livro recém-favoritado: a estrela da capa aparece com um pequeno "pop"
const isFav = (it) => (it.book ? !!it.book.favorite : !!getUL(it.key)?.fav);
function shelfOf(it) {
  const s = getUL(it.key)?.shelf;
  if (!s) return null;
  const p = progressOf(it);
  if (s === 'quero' && p > 0) return 'lendo';  // começou a ler: passa a "Lendo" sozinho
  if (s === 'lendo' && p >= 0.98) return 'lido'; // terminou: passa a "Lido"
  return s;
}
const catsOf = (it) => it._c || (it._c = categoriesOf(it, getUL(it.key)));
const hayOf = (it) => it._h || (it._h = norm(`${it.title} ${it.author} ${it.categoria} ${it.genre} ${catsOf(it).join(' ')}`));
const snapOf = (it) => ({ title: it.title, author: it.author, categoria: it.categoria, genre: it.genre, cover: it.cover, format: it.format, source: it.source });
const lastRead = (it) => it.book?.lastReadAt || 0;

function fmtWhen(ts) {
  if (!ts) return '';
  const d = new Date(ts), t = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(t) - day(d)) / 864e5);
  return diff <= 0 ? 'Hoje' : diff === 1 ? 'Ontem' : d.toLocaleDateString('pt-BR');
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const SORT_FN = {
  nome: (a, b) => collator.compare(a.title, b.title),
  autor: (a, b) => collator.compare(a.author || '￿', b.author || '￿') || collator.compare(a.title, b.title),
  categoria: (a, b) => collator.compare(catsOf(a)[0], catsOf(b)[0]) || collator.compare(a.title, b.title),
  recentes: (a, b) => (b.added - a.added) || (b.order - a.order),
};

/* ---------- telas ---------- */
export const mountTodos = (root) => mountHub(root, 'todos');
export const mountShelf = (root) => mountHub(root, 'estante');
export const mountCategorias = (root) => mountHub(root, 'categorias');
export const mountFavoritos = (root) => mountHub(root, 'favoritos');
export const mountRecentes = (root) => mountHub(root, 'recentes');

async function mountHub(root, tab) {
  try { sessionStorage.setItem('bd-hub', tab === 'todos' ? '#todos' : `#${tab}`); } catch { /* sem sessionStorage */ }
  const st = { query: '', sort: SORTS.some(([k]) => k === getSetting('hubSort')) ? getSetting('hubSort') : 'nome', chip: tab === 'estante' ? 'todos' : 'tudo', cat: '' };
  let items = [], rows = [], alive = true, drawId = 0;
  const busy = new Set(), cards = new Map(), blobUrls = new Map();

  const grid = h('div', { class: 'books grid hub-grid' });
  const sections = h('div', { class: 'hub-sections', hidden: true });
  const count = h('p', { class: 'hint cl-count', 'aria-live': 'polite' }, 'Carregando…');
  const note = h('p', { class: 'hint hub-note', hidden: true });
  const chipsBox = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtros' });
  const bar = h('div', { class: 'lib-bar' });

  const search = h('input', { type: 'search', class: 'search', placeholder: 'Buscar título, autor, categoria ou gênero', 'aria-label': 'Buscar na biblioteca', enterkeyhint: 'search', autocomplete: 'off' });
  const clear = h('button', { class: 'icon-btn clear', type: 'button', 'aria-label': 'Limpar busca', hidden: true, onclick: () => { search.value = ''; st.query = ''; clear.hidden = true; render(); search.focus(); } }, icon('close', 20));
  search.addEventListener('input', () => { st.query = search.value; clear.hidden = !st.query; render(); });
  const sortSel = h('select', { class: 'hub-sort', 'aria-label': 'Ordenar por' }, SORTS.map(([k, l]) => h('option', { value: k, selected: k === st.sort }, `Ordenar: ${l}`)));
  sortSel.addEventListener('change', () => { st.sort = sortSel.value; setSetting('hubSort', st.sort).catch(() => {}); render(); });
  bar.append(h('div', { class: 'toolbar' }, h('div', { class: 'search-wrap' }, icon('search', 22), search, clear)), h('div', { class: 'hub-tools' }, sortSel), chipsBox);

  const fileInput = h('input', { type: 'file', id: 'import-input', accept: '.epub,.pdf', multiple: true, hidden: true });
  fileInput.addEventListener('change', () => { const f = [...fileInput.files]; fileInput.value = ''; doImport(f); });

  root.replaceChildren(
    h('div', { class: 'view-head head-brand' }, bimg(), h('div', {}, h('h1', {}, 'Biblioteca'), h('p', { class: 'hint' }, HINTS[tab]))),
    h('div', { class: 'lib-sticky' }, libTabs(tab), bar),
    note, count, sections, grid, fileInput,
  );

  /* --- dados --- */
  async function reload() {
    rows = await db.getAll('books');
    items = buildItems(rows);
    cards.clear();
    note.hidden = !failed.size;
    note.textContent = failed.size ? 'Parte do catálogo está indisponível agora (sem conexão ou servidor fora do ar). Os livros já baixados continuam disponíveis.' : '';
  }

  async function doImport(files) {
    if (!files.length) return;
    toast(`Importando ${files.length} arquivo(s)…`);
    const sum = await importFiles(files, (r) => {
      if (r.status === 'added') toast(`Importado: ${r.book.title}`);
      else if (r.status === 'duplicate') toast(`Já está na biblioteca: ${r.book.title}`);
      else toast(`${r.file.name}: ${r.message}`, 'error');
    });
    if (sum.added) db.requestPersistence?.();
    await reload(); render();
  }

  /* --- ações --- */
  const touch = (it) => { cards.delete(it.key); it._c = it._h = null; };

  async function toggleFav(it) {
    const v = !isFav(it);
    if (it.book) {
      const cur = await db.get('books', it.book.id);
      if (cur) { await db.put('books', { ...cur, favorite: v, updatedAt: Date.now() }); it.book = { ...it.book, favorite: v }; }
    } else await patchUL(it.key, { fav: v || undefined }, snapOf(it));
    favPop = v ? it.key : null; touch(it); render(); setTimeout(() => { favPop = null; }, 400);
    toast(v ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
  }

  async function setShelf(it, status) {
    const cur = getUL(it.key);
    await patchUL(it.key, status
      ? { shelf: status, shelfAt: cur?.shelfAt || Date.now(), doneAt: status === 'lido' ? Date.now() : undefined }
      : { shelf: undefined, shelfAt: undefined, doneAt: undefined }, snapOf(it));
    touch(it); render();
    toast(status ? `Na estante: ${SHELF_LABEL[status]}.` : 'Removido da estante.');
  }

  async function open(it) {
    if (it.book) { location.hash = `#ler-${it.book.id}`; return; }
    if (it.ghost || !it.catalog) { toast('Este livro não está disponível agora. Verifique a conexão.'); return; }
    if (!it.catalog.baixado) { toast('Este livro ainda não está disponível para baixar.'); return; }
    if (busy.has(it.key)) return;
    busy.add(it.key); touch(it); render();
    try {
      const id = await fetchClassic(it.catalog, it.cfg);
      if (getUL(it.key)?.fav) await db.updateBook(id, (b) => ({ ...b, favorite: true })); // favorito feito antes do download passa para o livro
      if (hasLocalCover(it)) { const c = await db.getCatCover(it.key); if (c?.blob) await db.setCoverIfMissing(id, c.blob, c.source || 'catalogo'); } // a capa achada antes passa para o livro baixado
      location.hash = `#ler-${id}`;
    } catch (e) {
      busy.delete(it.key); touch(it); render();
      toast(e?.name === 'TypeError' ? 'Sem conexão para baixar este livro agora.' : (e?.message || 'Não foi possível abrir este livro.'), 'error');
    }
  }

  async function removeFromDevice(it) {
    if (!it.book) return;
    if (isFav(it)) await patchUL(it.key, { fav: true }, snapOf(it)); // não perde o favorito ao liberar espaço
    await db.deleteBook(it.book.id);
    it.book = null; touch(it); await reload(); render();
    toast('Removido do aparelho. Você pode baixar de novo quando quiser.');
  }

  function pickCats(it) {
    const manual = new Set(getUL(it.key)?.cats || []);
    const auto = new Set(catsOf(it).filter((c) => !manual.has(c) && c !== SEM_CAT));
    const list = h('div', { class: 'cat-pick' });
    const draw = () => {
      const all = [...new Set([...BUILTIN, ...customCats()])];
      list.replaceChildren(...all.map((c) => {
        const isAuto = auto.has(c);
        const cb = h('input', { type: 'checkbox', checked: isAuto || manual.has(c), disabled: isAuto });
        cb.addEventListener('change', () => { cb.checked ? manual.add(c) : manual.delete(c); });
        return h('label', { class: 'cat-opt' }, cb, h('span', {}, c), isAuto ? h('small', {}, 'automática') : null);
      }));
    };
    draw();
    const nameIn = h('input', { type: 'text', placeholder: 'Nova categoria', maxlength: 40, 'aria-label': 'Nome da nova categoria' });
    const add = async () => { const n = await addCustomCat(nameIn.value); if (n) { manual.add(n); nameIn.value = ''; draw(); } };
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    modal({
      title: 'Categorias', wide: true,
      body: h('div', {}, h('p', { class: 'hint' }, it.title), list, h('div', { class: 'cat-new' }, nameIn, h('button', { class: 'btn', type: 'button', onclick: add }, 'Criar'))),
      actions: [{ label: 'Cancelar' }, { label: 'Salvar', kind: 'primary', onClick: async () => { await patchUL(it.key, { cats: [...manual] }, snapOf(it)); touch(it); render(); } }],
    });
  }

  function openMenu(it, anchor) {
    const sh = shelfOf(it);
    menu(anchor, [
      { label: 'Abrir', icon: 'book', onClick: () => open(it) },
      { label: isFav(it) ? 'Remover dos favoritos' : 'Favoritar', icon: 'star', onClick: () => toggleFav(it) },
      { divider: true }, { heading: 'Minha estante' },
      ...Object.entries(SHELF_LABEL).map(([k, l]) => ({ label: l, checked: sh === k, onClick: () => setShelf(it, k) })),
      ...(sh ? [{ label: 'Remover da estante', icon: 'trash', onClick: () => setShelf(it, null) }] : []),
      { divider: true },
      { label: 'Categorias…', icon: 'tag', onClick: () => pickCats(it) },
      ...(it.book && it.catalog ? [{ label: 'Remover do aparelho', icon: 'trash', danger: true, onClick: () => removeFromDevice(it) }] : []),
    ], { title: it.title });
  }

  /* --- cartão --- */
  const putImg = (coverEl, url) => { if (!alive) return; const img = h('img', { src: url, alt: '', decoding: 'async', draggable: 'false' }); coverEl.classList.remove('placeholder'); coverEl.replaceChildren(img); };
  function blobCover(it, coverEl) {
    if (!it.book?.coverSource) return false;
    const id = it.book.id;
    if (blobUrls.has(id)) { putImg(coverEl, blobUrls.get(id)); return true; }
    db.get('covers', id).then((c) => { if (c?.blob && alive) { const u = URL.createObjectURL(c.blob); blobUrls.set(id, u); putImg(coverEl, u); } }).catch(() => {});
    return true;
  }
  /** Capa encontrada pelo Gerenciador de Capas para obras do catálogo: primeiro a guardada no aparelho, depois a do R2. */
  function catCover(it, coverEl) {
    if (!it.catalog) return;
    if (hasLocalCover(it)) {
      const k = `cat:${it.key}`;
      if (blobUrls.has(k)) { putImg(coverEl, blobUrls.get(k)); return; }
      db.getCatCover(it.key).then((c) => { if (c?.blob && alive) { const u = URL.createObjectURL(c.blob); blobUrls.set(k, u); putImg(coverEl, u); } }).catch(() => {});
    } else if (hasRemoteCover(it)) putImg(coverEl, remoteUrl(it));
  }
  const fallbackCover = (it, el) => { if (!blobCover(it, el)) catCover(it, el); };

  function card(it, { date = false } = {}) {
    const sh = shelfOf(it), pct = Math.round(progressOf(it) * 100), isBusy = busy.has(it.key);
    const ph = () => {
      const p = h('div', { class: 'cover placeholder' }, h('span', { class: 'ph-title' }, it.title), it.author ? h('span', { class: 'ph-author' }, it.author) : null);
      p.style.setProperty('--tint', tint(it.key));
      return p;
    };
    let cover;
    if (it.cover) {
      const img = h('img', { src: it.cover, alt: '', loading: 'lazy', decoding: 'async', fetchpriority: 'low', draggable: 'false' });
      cover = h('div', { class: 'cover' }, img);
      cover.style.background = tint(it.key);
      img.addEventListener('error', () => { const p = ph(); cover.replaceWith(p); cover = p; fallbackCover(it, p); }, { once: true });
    } else { cover = ph(); fallbackCover(it, cover); }
    const tag = date && lastRead(it) ? `${fmtWhen(lastRead(it))}${pct ? ` · ${pct}%` : ''}`
      : sh ? `${SHELF_LABEL[sh]}${sh !== 'lido' && pct ? ` · ${pct}%` : ''}`
        : pct >= 98 ? 'Concluído' : pct ? `${pct}%` : (it.genre && it.genre !== it.categoria ? it.genre : it.categoria) || '';
    const el = h('article', {
      class: `book grid${it.pending ? ' pending' : ''}${isBusy ? ' busy' : ''}`, tabindex: 0, role: 'button',
      'aria-label': `${it.title}${it.author ? `, ${it.author}` : ''}${it.pending ? ' (arquivo pendente)' : ''}`, 'aria-busy': isBusy ? 'true' : null,
      onclick: () => open(it),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(it); } },
    },
    h('div', { class: 'cover-wrap' }, cover,
      isFav(it) ? h('span', { class: `fav-badge${favPop === it.key ? ' pop' : ''}`, title: 'Favorito' }, icon('star', 14)) : null,
      pct ? h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct }, h('span', { style: `width:${pct}%` })) : null,
      isBusy ? h('div', { class: 'cl-busy', role: 'status' }, 'Baixando…') : null),
    h('div', { class: 'meta' },
      h('div', { class: 'book-title' }, it.title), h('div', { class: 'book-author' }, it.author || ''), h('div', { class: 'cl-tag' }, tag),
      h('button', { class: 'info-btn', type: 'button', 'aria-label': `Mais opções de ${it.title}`, 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); openMenu(it, e.currentTarget); }, onkeydown: (e) => e.stopPropagation() }, icon('more', 18))));
    return el;
  }
  const getCard = (it, o) => { if (o?.date) return card(it, o); let el = cards.get(it.key); if (!el) { el = card(it); cards.set(it.key, el); } return el; };

  /* --- listas por aba --- */
  function baseList() {
    if (tab === 'todos') return st.chip === 'aparelho' ? items.filter((i) => i.book) : items;
    if (tab === 'favoritos') return items.filter(isFav);
    if (tab === 'recentes') return items.filter((i) => lastRead(i)).sort((a, b) => lastRead(b) - lastRead(a)).slice(0, 60);
    if (tab === 'estante') {
      if (st.chip === 'historico') return items.filter((i) => lastRead(i)).sort((a, b) => lastRead(b) - lastRead(a));
      return items.filter((i) => { const s = shelfOf(i); return s && (st.chip === 'todos' || s === st.chip); });
    }
    return items; // categorias
  }
  const ordered = (list) => (tab === 'recentes' || (tab === 'estante' && st.chip === 'historico') ? list : [...list].sort(SORT_FN[st.sort]));
  const matches = (list) => {
    const qs = norm(st.query).split(/\s+/).filter(Boolean);
    return qs.length ? list.filter((i) => qs.every((w) => hayOf(i).includes(w))) : list;
  };
  const showDate = () => tab === 'recentes' || (tab === 'estante' && st.chip === 'historico');

  function emptyState() {
    if (st.query) return h('div', { class: 'empty small' }, icon('search', 36), h('p', {}, 'Nenhuma obra encontrada.'));
    const e = (ic, t, p) => h('div', { class: 'empty small' }, icon(ic, 40), h('h2', {}, t), h('p', {}, p));
    if (tab === 'favoritos') return e('star', 'Nenhum favorito ainda', 'Toque em ⋮ no livro e escolha “Favoritar”.');
    if (tab === 'recentes') return e('clock', 'Nada lido recentemente', 'Os livros que você abrir aparecem aqui.');
    if (tab === 'estante') return st.chip === 'historico'
      ? e('clock', 'Sem histórico ainda', 'Os livros que você abrir ficam registrados aqui.')
      : e('bookmark', 'Sua estante está vazia', 'Toque em ⋮ em qualquer livro e escolha “Quero ler”, “Lendo” ou “Lido”.');
    if (tab === 'todos' && st.chip === 'aparelho') return e('book', 'Nenhum livro no aparelho', 'Os livros que você abrir ficam guardados aqui para ler sem internet.');
    return failed.size === SOURCES.length ? e('book', 'Catálogo indisponível', 'Não foi possível carregar a lista agora. Verifique a conexão e tente novamente.') : e('book', 'Biblioteca vazia', 'Ainda não há livros. Importe um arquivo EPUB ou PDF.');
  }

  /* --- chips --- */
  function drawChips() {
    const chip = (key, label, n) => h('button', { type: 'button', class: `chip${st.chip === key ? ' on' : ''}`, 'aria-pressed': String(st.chip === key), onclick: () => { st.chip = key; render(); } }, label, n != null ? h('span', { class: 'chip-n' }, String(n)) : null);
    const link = (href, label) => h('a', { class: 'chip', href }, label);
    if (tab === 'todos') {
      chipsBox.replaceChildren(chip('tudo', 'Tudo'), chip('aparelho', 'No aparelho', items.filter((i) => i.book).length), h('span', { class: 'chip-sep' }), link('#biblioteca', 'Meus arquivos'),
        h('button', { type: 'button', class: 'chip', onclick: () => fileInput.click() }, icon('plus', 18), 'Importar'));
    } else if (tab === 'estante') {
      const c = (s) => items.filter((i) => shelfOf(i) === s).length;
      chipsBox.replaceChildren(chip('todos', 'Todos', items.filter((i) => shelfOf(i)).length), chip('lendo', 'Lendo', c('lendo')), chip('quero', 'Quero ler', c('quero')), chip('lido', 'Lidos', c('lido')),
        chip('historico', 'Histórico', items.filter((i) => lastRead(i)).length), h('span', { class: 'chip-sep' }), link('#colecoes', 'Coleções'), link('#capas', 'Capas'), link('#biblioteca', 'Meus arquivos'));
    } else if (tab === 'categorias') {
      const stats = categoryStats();
      chipsBox.replaceChildren(h('button', { type: 'button', class: `chip${st.cat === '' ? ' on' : ''}`, 'aria-pressed': String(st.cat === ''), onclick: () => { st.cat = ''; render(); } }, 'Todas'),
        ...stats.map(([name, n]) => h('button', { type: 'button', class: `chip${st.cat === name ? ' on' : ''}`, 'aria-pressed': String(st.cat === name), onclick: () => { st.cat = name; render(); } }, name, h('span', { class: 'chip-n' }, String(n)))),
        h('button', { type: 'button', class: 'chip', onclick: newCategory }, icon('plus', 18), 'Nova categoria'));
    } else chipsBox.replaceChildren();
    chipsBox.hidden = !chipsBox.childElementCount;
  }

  function categoryStats() {
    const n = new Map();
    for (const it of items) for (const c of catsOf(it)) n.set(c, (n.get(c) || 0) + 1);
    const order = [...BUILTIN, ...customCats().filter((c) => !BUILTIN.includes(c))];
    const out = order.filter((c) => n.has(c) || customCats().includes(c)).map((c) => [c, n.get(c) || 0]);
    for (const [c, k] of n) if (!order.includes(c) && c !== SEM_CAT) out.push([c, k]); // categorias do leitor que depois foram apagadas
    if (n.has(SEM_CAT)) out.push([SEM_CAT, n.get(SEM_CAT)]);
    return out;
  }

  function newCategory() {
    const inp = h('input', { type: 'text', placeholder: 'Ex.: Para estudar', maxlength: 40, 'aria-label': 'Nome da categoria' });
    modal({ title: 'Nova categoria', body: h('div', {}, h('p', { class: 'hint' }, 'Depois, use ⋮ → Categorias… em um livro para colocá-lo nela. Um livro pode estar em várias categorias.'), inp),
      actions: [{ label: 'Cancelar' }, { label: 'Criar', kind: 'primary', onClick: async () => { const n = await addCustomCat(inp.value); if (!n) return false; st.cat = n; render(); } }] });
    setTimeout(() => inp.focus(), 50);
  }

  /* --- desenho --- */
  function drawGrid(list, opts) {
    const id = ++drawId, FIRST = 36, CHUNK = 48;
    grid.hidden = false; sections.hidden = true;
    grid.replaceChildren(...(list.length ? list.slice(0, FIRST).map((i) => getCard(i, opts)) : [emptyState()]));
    let i = FIRST;
    const more = () => {
      if (id !== drawId || i >= list.length) return;
      const frag = document.createDocumentFragment();
      for (const it of list.slice(i, i + CHUNK)) frag.append(getCard(it, opts));
      i += CHUNK; grid.append(frag);
      if (i < list.length) { if (window.requestIdleCallback) requestIdleCallback(more, { timeout: 250 }); else setTimeout(more, 16); }
    };
    if (list.length > FIRST) setTimeout(more, 0);
  }

  function drawSections() {
    drawId++;
    grid.hidden = true; sections.hidden = false;
    const out = [];
    for (const [name, n] of categoryStats()) {
      const list = ordered(items.filter((i) => catsOf(i).includes(name)));
      if (!list.length) continue;
      out.push(h('section', { class: 'hub-sec' },
        h('div', { class: 'hub-sec-h' }, h('h2', {}, name), h('span', { class: 'hint' }, `${n} ${n === 1 ? 'obra' : 'obras'}`), h('button', { class: 'btn text', type: 'button', onclick: () => { st.cat = name; render(); } }, 'Ver tudo')),
        h('div', { class: 'hub-row books grid' }, list.slice(0, 12).map((i) => card(i)))));
    }
    sections.replaceChildren(...(out.length ? out : [emptyState()]));
  }

  function render() {
    if (!alive) return;
    drawChips();
    sortSel.hidden = tab === 'recentes' || (tab === 'estante' && st.chip === 'historico');
    let list = matches(baseList());
    if (tab === 'categorias') {
      const delBtn = st.cat && customCats().includes(st.cat)
        ? h('button', { class: 'chip', type: 'button', onclick: async () => { if (await confirmDialog(`Excluir a categoria “${st.cat}”? Os livros não são apagados.`, { confirmLabel: 'Excluir', danger: true })) { await removeCustomCat(st.cat); st.cat = ''; for (const i of items) { i._c = i._h = null; } cards.clear(); render(); } } }, icon('trash', 18), 'Excluir categoria')
        : null;
      if (delBtn) chipsBox.append(delBtn);
      if (!st.cat && !st.query) { count.textContent = `${items.length} ${items.length === 1 ? 'obra' : 'obras'} em ${categoryStats().length} categorias`; drawSections(); return; }
      if (st.cat) list = list.filter((i) => catsOf(i).includes(st.cat));
    }
    list = ordered(list);
    count.textContent = `${list.length} ${list.length === 1 ? 'obra' : 'obras'}`;
    drawGrid(list, { date: showDate() });
  }

  /* --- inicialização --- */
  const onChange = () => { for (const i of items) { i._c = i._h = null; } cards.clear(); render(); };
  const offUL = onUL(onChange);
  const refresh = async () => { if (!alive) return; await reload(); render(); };
  listeners.add(refresh);
  let t = 0;
  const onLib = () => { clearTimeout(t); t = setTimeout(refresh, 400); };
  window.addEventListener('bd:library', onLib);
  const onCov = async () => { await loadLocalCovers(); onChange(); };
  window.addEventListener('bd:covers', onCov);

  await loadLocalCovers();
  loadRemoteCovers().then((chg) => { if (chg && alive) onChange(); });
  await loadParts(); // do cache (instantâneo) ou da rede
  await reload();
  render();

  return () => { alive = false; drawId++; offUL(); listeners.delete(refresh); window.removeEventListener('bd:library', onLib); window.removeEventListener('bd:covers', onCov); clearTimeout(t); blobUrls.forEach((u) => URL.revokeObjectURL(u)); blobUrls.clear(); };
}
