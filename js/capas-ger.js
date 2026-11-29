// Gerenciador de Capas: percorre TODO o catálogo (nuvem/R2, coleções, livros do aparelho), acha capas SEM baixar os livros,
// guarda só a imagem (aparelho + R2, quando o Worker aceita) e deixa o que for duvidoso para revisão manual.
// Reaproveita: findCover (capas.js) → metadata.js; normalizeCover (covers.js); db.js; capas-store.js; Worker em tools/worker-capas.js.
import { h, icon, toast, modal, confirmDialog, bimg } from './ui.js';
import * as db from './db.js';
import { getSetting, setSetting } from './settings.js';
import { loadAllItems } from './hub.js';
import { findCover } from './capas.js';
import { searchBooks, fetchCover, SOURCE_LABEL } from './metadata.js';
import { normalizeCover } from './covers.js';
import { API_BASE } from './classics.js';
import { rkey, loadLocalCovers, loadRemoteCovers, hasExtraCover, hasLocalCover, hasRemoteCover, markRemote, remoteInfo } from './capas-store.js';
import { norm } from './books.js';

const GAP_MS = 1200, BATCH = 10, BATCH_PAUSE_MS = 3000, OFFLINE_STOP = 3, SHOW = 60;
const KEY = 'capasMgr', TOKEN = 'capasToken';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readSt = () => { const s = getSetting(KEY); return s && typeof s === 'object' ? { r: { ...(s.r || {}) }, run: s.run || '' } : { r: {}, run: '' }; };
const hasCover = (it) => !!(it.cover || it.book?.coverSource || hasExtraCover(it));

/** Grava a capa onde ela é usada: livro do aparelho (se houver) e/ou obra do catálogo. Sem `replace`, nunca troca capa existente. */
export async function persistCover(it, blob, source, { replace = false } = {}) {
  let wrote = false;
  if (it.book) { if (replace) { await db.setCover(it.book.id, blob, source); wrote = true; } else wrote = await db.setCoverIfMissing(it.book.id, blob, source); }
  if (it.catalog) { const w = await db.setCatCover(it.key, blob, source, { replace }); wrote = wrote || w; if (w) await upload(it, blob, replace); }
  return wrote;
}

/** Envia a imagem ao R2 pelo Worker. O token é digitado pelo administrador e fica só neste aparelho (nunca no código). */
async function upload(it, blob, replace) {
  const tok = getSetting(TOKEN);
  if (!tok || !it.catalog) return 'off';
  try {
    const r = await fetch(`${API_BASE}/api/cover/${encodeURIComponent(rkey(it))}${replace ? '?replace=1' : ''}`, { method: 'PUT', credentials: 'omit', headers: { authorization: `Bearer ${tok}`, 'content-type': blob.type || 'image/jpeg' }, body: blob });
    if (r.status === 201 || r.status === 409) { markRemote(rkey(it)); return 'ok'; }
    return r.status === 401 ? 'auth' : 'erro';
  } catch { return 'erro'; }
}

const STATUS = { found: ['Encontrada', 'ok'], review: ['Revisar', 'pend'], miss: ['Não encontrada', 'err'] };

export async function mountCapas(root) {
  let alive = true, running = false, stop = false;
  let items = [], st = readSt(), filter = 'sem', query = '', limit = SHOW, prog = null, note = '';
  const save = () => setSetting(KEY, st).catch(() => {});

  const summary = () => {
    const c = { total: items.length, existing: 0, found: 0, miss: 0, review: 0, todo: 0, pendUp: 0 };
    for (const it of items) {
      const s = st.r[it.key]?.s, has = hasCover(it);
      if (has) { if (s === 'found') c.found++; else c.existing++; if (hasLocalCover(it) && !hasRemoteCover(it)) c.pendUp++; }
      else if (s === 'miss') c.miss++; else if (s === 'review') c.review++; else c.todo++;
    }
    return c;
  };

  async function refreshItems() {
    await Promise.all([loadLocalCovers(), loadRemoteCovers()]);
    items = (await loadAllItems()).filter((i) => !i.ghost && (i.catalog || i.book));
  }

  /* ---------- busca automática, em lotes, retomável ---------- */
  async function run({ retry = false } = {}) {
    if (running) return;
    if (!navigator.onLine) { toast('Sem conexão. Tente de novo quando estiver online.', 'error'); return; }
    running = true; stop = false; note = '';
    st.run = 'andamento'; save(); draw();
    try {
      await Promise.all([loadLocalCovers(), loadRemoteCovers({ force: true })]);
      items = (await loadAllItems()).filter((i) => !i.ghost && (i.catalog || i.book));
      // 0) capas já guardadas no aparelho que ainda não foram para o R2
      if (getSetting(TOKEN)) for (const it of items.filter((i) => hasLocalCover(i) && !hasRemoteCover(i))) { if (stop) break; const c = await db.getCatCover(it.key); if (c?.blob) await upload(it, c.blob, false); }
      const todo = items.filter((it) => !hasCover(it) && (st.r[it.key]?.s !== 'review') && (retry || st.r[it.key]?.s !== 'miss'));
      let off = 0;
      for (let i = 0; i < todo.length && !stop && alive; i++) {
        const it = todo[i];
        prog = { i, n: todo.length, title: it.title };
        if (i && i % BATCH === 0) { draw(); await sleep(BATCH_PAUSE_MS); if (stop || !alive) break; }
        draw();
        const f = await findCover({ title: it.title, author: it.author, isbn: it.book?.isbn || it.catalog?.isbn || '' }, { variants: true, quality: true });
        if (f.r === 'offline') { if (++off >= OFFLINE_STOP || !navigator.onLine) { note = 'As fontes de capas não responderam. A busca foi pausada; toque em "Retomar" mais tarde.'; break; } await sleep(GAP_MS * 2); i--; continue; }
        off = 0;
        const prev = st.r[it.key];
        if (f.r === 'found') { const ok = await persistCover(it, f.blob, f.source); st.r[it.key] = ok ? { s: 'found', t: Date.now(), src: f.source } : (prev || { s: 'miss', t: Date.now(), n: 1 }); }
        else if (f.r === 'review') st.r[it.key] = { s: 'review', t: Date.now(), c: f.cands };
        else st.r[it.key] = { s: 'miss', t: Date.now(), n: (prev?.n || 0) + 1 };
        save();
        await loadLocalCovers();
        await sleep(GAP_MS);
      }
      const left = items.length && (stop || note);
      st.run = left ? 'parcial' : ''; if (!left) note = 'Busca concluída.';
    } catch (e) { st.run = 'parcial'; note = e?.message || 'A busca foi interrompida.'; }
    finally { running = false; prog = null; save(); await loadLocalCovers(); try { await refreshItems(); } catch { /* mantém a lista */ } draw(); }
  }

  /* ---------- aplicar uma capa escolhida (revisão e correção manual) ---------- */
  async function apply(it, blobOrUrl, source) {
    const had = hasCover(it);
    if (had && !(await confirmDialog('Esta obra já tem capa. Substituir pela nova?', { confirmLabel: 'Substituir', title: 'Substituir capa' }))) return false;
    try {
      const blob = typeof blobOrUrl === 'string' ? await fetchCover(blobOrUrl) : blobOrUrl;
      await persistCover(it, blob, source, { replace: true });
      st.r[it.key] = { s: 'found', t: Date.now(), src: source, manual: true }; save();
      await loadLocalCovers(); toast('Capa salva.'); draw(); return true;
    } catch (e) { toast(e?.message || 'Não foi possível salvar a capa.', 'error'); return false; }
  }

  function fixDialog(it) {
    const title = h('input', { type: 'text', value: it.title, 'aria-label': 'Título', maxlength: 200 });
    const author = h('input', { type: 'text', value: it.author, 'aria-label': 'Autor', maxlength: 200 });
    const isbn = h('input', { type: 'text', value: it.book?.isbn || '', 'aria-label': 'ISBN (opcional)', inputmode: 'numeric', maxlength: 20 });
    const res = h('div', { class: 'cg-cands', role: 'list' });
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true });
    let dlg;
    const pick = async (blobOrUrl, source) => { if (await apply(it, blobOrUrl, source)) dlg.close(); };
    const search = async () => {
      res.replaceChildren(h('p', { class: 'hint', role: 'status' }, 'Pesquisando…'));
      try {
        const r = await searchBooks({ title: title.value, author: author.value, isbn: isbn.value });
        const c = r.candidates.filter((x) => x.coverUrl).slice(0, 12);
        if (!c.length) { res.replaceChildren(h('p', { class: 'hint' }, 'Nenhuma capa encontrada. Ajuste o título/autor ou envie uma imagem do aparelho.')); return; }
        res.replaceChildren(...c.map((x) => h('button', { class: 'cg-cand', type: 'button', role: 'listitem', title: `${x.title} — ${(x.authors || []).join(', ')}`, onclick: () => pick(x.coverUrl, x.source) },
          h('img', { src: x.coverUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', decoding: 'async' }), h('span', {}, x.title), h('small', {}, `${(x.authors || [])[0] || ''} · ${SOURCE_LABEL[x.source] || x.source}`))));
      } catch { res.replaceChildren(h('p', { class: 'hint', role: 'alert' }, 'As fontes não responderam. Verifique a conexão e tente de novo.')); }
    };
    file.addEventListener('change', async () => {
      const f = file.files[0]; file.value = ''; if (!f) return;
      try { await pick(await normalizeCover(f, { minWidth: 100 }), 'manual'); } catch (e) { toast(e?.message || 'Imagem inválida.', 'error'); }
    });
    const body = h('div', { class: 'cg-fix' },
      h('label', {}, 'Título', title), h('label', {}, 'Autor', author), h('label', {}, 'ISBN (opcional)', isbn),
      h('div', { class: 'cg-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: search }, icon('search', 18), 'Pesquisar capas'), h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, icon('image', 18), 'Enviar imagem'), file),
      res);
    dlg = modal({ title: `Capa de “${it.title}”`, body, wide: true });
    search();
  }

  /* ---------- tela ---------- */
  const el = { stats: h('div', { class: 'imp-cards' }), bar: h('div', { class: 'cg-prog', hidden: true }), btns: h('div', { class: 'cg-actions' }), admin: h('div', { class: 'cg-admin' }), chips: h('div', { class: 'chips' }), list: h('ul', { class: 'cg-list' }), more: h('button', { class: 'btn', type: 'button', hidden: true }) };
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Buscar obra por título ou autor', 'aria-label': 'Buscar obra', autocomplete: 'off', oninput: (e) => { query = e.target.value; limit = SHOW; drawList(); } });
  const card = (n, l, cls) => h('div', { class: `imp-card ${cls || ''}` }, h('strong', {}, String(n)), h('span', {}, l));

  function drawStats() {
    const c = summary();
    el.stats.replaceChildren(card(c.total, 'Livros analisados'), card(c.existing, 'Capas já existentes'), card(c.found, 'Capas encontradas', 'ok'), card(c.miss, 'Não encontradas', c.miss ? 'err' : ''), card(c.review, 'Para revisão', c.review ? 'pend' : ''));
    return c;
  }
  function drawProgress() {
    el.bar.hidden = !prog && !note;
    if (prog) {
      const pct = prog.n ? Math.round((prog.i / prog.n) * 100) : 0;
      el.bar.replaceChildren(h('div', { class: 'imp-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': prog.n, 'aria-valuenow': prog.i, 'aria-label': 'Progresso da busca' }, h('span', { style: `width:${pct}%` })),
        h('p', { class: 'hint', role: 'status' }, `Buscando ${prog.i + 1} de ${prog.n}: ${prog.title}`));
    } else if (note) el.bar.replaceChildren(h('p', { class: 'hint', role: 'status' }, note));
  }
  function drawButtons(c) {
    const pend = c.todo, again = c.miss;
    if (running) { el.btns.replaceChildren(h('button', { class: 'btn', type: 'button', onclick: () => { stop = true; el.btns.querySelector('button').disabled = true; } }, 'Pausar busca')); return; }
    const resume = st.run === 'parcial' || st.run === 'andamento';
    el.btns.replaceChildren(
      h('button', { class: 'btn primary', type: 'button', disabled: !pend && !resume && !(c.pendUp && getSetting(TOKEN)), onclick: () => run() }, icon('search', 18), resume ? 'Retomar busca' : 'Buscar capas automaticamente'),
      h('button', { class: 'btn', type: 'button', disabled: !again, onclick: () => run({ retry: true }) }, `Tentar de novo nas sem capa${again ? ` (${again})` : ''}`));
  }
  function drawAdmin() {
    const info = remoteInfo(), tok = !!getSetting(TOKEN), wasOpen = !!el.admin.querySelector('details')?.open;
    const input = h('input', { type: 'password', autocomplete: 'off', placeholder: tok ? '•••••••• (salvo neste aparelho)' : 'Token de administrador', 'aria-label': 'Token de administrador do R2' });
    const r2 = info.ok === false ? 'O Worker ainda não tem os endereços de capas (veja tools/LEIA-ME-CAPAS.md). As capas ficam só neste aparelho.' : info.ok ? `${info.n} capa(s) no R2.` : 'Servidor não consultado.';
    el.admin.replaceChildren(h('details', { class: 'cg-det', open: wasOpen }, h('summary', {}, 'Armazenamento no R2 (administrador)'),
      h('p', { class: 'hint' }, `${r2} ${tok ? 'Token salvo: as capas encontradas também são enviadas ao R2.' : 'Sem token, as capas encontradas ficam apenas neste aparelho.'} O token nunca é gravado no código do app.`),
      h('div', { class: 'cg-actions' }, input,
        h('button', { class: 'btn', type: 'button', onclick: async () => { const v = input.value.trim(); if (!v) return; await setSetting(TOKEN, v); toast('Token salvo neste aparelho.'); draw(); } }, 'Salvar token'),
        tok ? h('button', { class: 'btn', type: 'button', onclick: async () => { await setSetting(TOKEN, null); toast('Token removido.'); draw(); } }, 'Remover') : null)));
  }
  const FILTERS = [['sem', 'Sem capa'], ['revisar', 'Revisar'], ['achadas', 'Encontradas'], ['todas', 'Todas']];
  function drawList() {
    const q = norm(query);
    const rows = items.filter((it) => {
      const s = st.r[it.key]?.s, has = hasCover(it);
      if (filter === 'sem' && (has || s === 'review')) return false;
      if (filter === 'revisar' && !(s === 'review' && !has)) return false;
      if (filter === 'achadas' && !(has && s === 'found')) return false;
      return !q || norm(`${it.title} ${it.author}`).includes(q);
    }).sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true }));
    el.chips.replaceChildren(...FILTERS.map(([k, l]) => h('button', { class: `chip${filter === k ? ' on' : ''}`, type: 'button', onclick: () => { filter = k; limit = SHOW; drawList(); } }, l)));
    el.list.replaceChildren(...(rows.length ? rows.slice(0, limit).map(row) : [h('li', { class: 'hint' }, filter === 'sem' ? 'Nenhuma obra sem capa.' : 'Nada por aqui.')]));
    el.more.hidden = rows.length <= limit; el.more.textContent = `Mostrar mais (${rows.length - limit})`;
  }
  function row(it) {
    const s = st.r[it.key], has = hasCover(it);
    const [lb, cls] = has ? (s?.s === 'found' ? STATUS.found : ['Com capa', 'ok']) : (STATUS[s?.s] || ['Pendente', 'pend']);
    const cands = !has && s?.s === 'review' ? h('div', { class: 'cg-cands inline' }, (s.c || []).map((x) => h('button', { class: 'cg-cand', type: 'button', title: `${x.title} — ${x.author} (${Math.round(x.s * 100)}% de semelhança)`, onclick: () => apply(it, x.u, x.source) },
      h('img', { src: x.u, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', decoding: 'async' }), h('small', {}, `${Math.round(x.s * 100)}%`)))) : null;
    return h('li', { class: 'cg-row' }, h('div', { class: 'cg-main' }, h('div', { class: 'imp-row' }, h('span', { class: 'imp-title' }, it.title), h('span', { class: `imp-tag ${cls}` }, lb)),
      h('div', { class: 'hint' }, [it.author, it.categoria].filter(Boolean).join(' · ') || '—'), cands),
      h('button', { class: 'btn', type: 'button', onclick: () => fixDialog(it) }, 'Corrigir'));
  }
  function draw() { if (!alive) return; const c = drawStats(); drawProgress(); drawButtons(c); drawAdmin(); drawList(); }

  el.more.addEventListener('click', () => { limit += SHOW; drawList(); });
  root.replaceChildren(
    h('div', { class: 'view-head head-brand' }, bimg(), h('div', {}, h('h1', {}, 'Gerenciador de Capas'), h('p', { class: 'hint' }, 'Encontra capas para todo o acervo, mesmo dos livros que nunca foram baixados. Só a imagem é baixada; os livros não são tocados.'))),
    el.stats, el.btns, el.bar, el.admin, h('div', { class: 'search-wrap' }, search), el.chips, el.list, h('div', { class: 'cg-more' }, el.more));
  el.list.replaceChildren(h('li', { class: 'hint', role: 'status' }, 'Carregando o catálogo…'));
  try { await refreshItems(); } catch { /* lista vazia */ }
  draw();
  const onCov = async () => { if (!running) { await loadLocalCovers(); draw(); } };
  window.addEventListener('bd:covers', onCov);
  return () => { alive = false; stop = true; window.removeEventListener('bd:covers', onCov); };
}
