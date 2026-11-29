// Catálogos públicos do Boto Azul.
// A Estante utiliza a API Cloudflare; as demais fontes continuam estáticas.

import { h, icon, toast, menu, bimg } from './ui.js';
import * as db from './db.js';
import { importFile } from './importer.js';
import { norm } from './books.js';
import { libTabs, CLASSIC_TABS, isCatalogBook } from './lib-tabs.js';

export const CLASSICS_SOURCE = 'adamastor';

export const API_BASE = 'https://boto-azul-api.cant-emilio.workers.dev';

export const CFG = {
  adamastor: {
    source: 'adamastor',
    dir: 'public/books/adamastor/',
    tabKey: 'todos',
    label: 'Buscar nos clássicos',
    hint: 'Clássicos da literatura. Toque para abrir; o livro é baixado só na primeira vez.'
  },

  acervo: {
    source: 'acervo',
    dir: 'public/books/acervo/',
    label: 'Buscar no acervo',
    hint: 'Acervo de domínio público. Toque para abrir; o livro é baixado só na primeira vez.'
  },

  literatura: {
    source: 'literatura',
    dir: 'public/books/literatura-internacional/',
    label: 'Buscar na literatura internacional',
    hint: 'Literatura mundial organizada por nacionalidade.'
  },

  estante: {
    source: 'estante',
    dir: 'public/books/estante/',
    tabKey: 'estante',
    label: 'Buscar na estante',
    hint: 'Livros disponibilizados na nuvem privada do Boto Azul.'
  },
};

const CATEGORY_NAMES = {
  acervo: 'Acervo',
  adamastor: 'Clássicos',
  estante: 'Estante',
  'literatura-internacional': 'Literatura internacional',
};

export function tint(id) {
  let n = 0;

  for (const c of id) {
    n = (n * 31 + c.charCodeAt(0)) >>> 0;
  }

  return `hsl(${198 + (n % 14)} ${26 + (n % 10)}% ${34 + (n % 14)}%)`;
}

/* ---------- Catálogo com cache ----------
   Antes, toda abertura de aba baixava o catálogo de novo (cache: 'no-cache') e só mostrava os livros depois disso.
   Agora: memória (troca de abas = instantâneo) → localStorage (reabrir o app = instantâneo) → rede.
   Se a cópia local tem mais de CAT_TTL, ela é mostrada na hora e atualizada em segundo plano (a grade se refaz só se algo mudou). */
const CAT_TTL = 5 * 60e3;
const CAT_KEY = (s) => `bd-cat2:${s}`;
const memCat = new Map();   // source -> { t, raw, cat }
const inflight = new Map(); // source -> Promise (evita pedidos repetidos ao mesmo catálogo)

const catalogUrl = (cfg) => (cfg.source === 'estante' ? `${API_BASE}/api/books` : `${cfg.dir}catalogo.json`);

function readStored(source) {
  try {
    const v = JSON.parse(localStorage.getItem(CAT_KEY(source)));
    return v && typeof v.raw === 'string' && typeof v.t === 'number' ? v : null;
  } catch { return null; }
}
function writeStored(source, v) {
  try { if (v.raw.length < 1.5e6) localStorage.setItem(CAT_KEY(source), JSON.stringify(v)); } catch { /* sem espaço ou sem storage: segue só com a memória */ }
}

async function fetchRaw(cfg) {
  const r = await fetch(catalogUrl(cfg)); // cache HTTP normal (sem 'no-cache'): o navegador pode revalidar com ETag
  if (!r.ok) throw new Error(`${cfg.source === 'estante' ? 'API ' : ''}HTTP ${r.status}`);
  return r.text();
}

function refreshCatalog(cfg) {
  const key = cfg.source;
  let p = inflight.get(key);
  if (!p) {
    p = fetchRaw(cfg).then((raw) => {
      const prev = memCat.get(key);
      const same = prev && prev.raw === raw;
      const v = { t: Date.now(), raw, cat: same ? prev.cat : parseCatalog(cfg, JSON.parse(raw)) };
      memCat.set(key, v);
      writeStored(key, { t: v.t, raw });
      return { v, changed: !same };
    }).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

export async function getCatalog(cfg, { onFresh } = {}) {
  const key = cfg.source;
  let hit = memCat.get(key);
  if (!hit) {
    const s = readStored(key);
    if (s) {
      try { hit = { t: s.t, raw: s.raw, cat: parseCatalog(cfg, JSON.parse(s.raw)) }; memCat.set(key, hit); } catch { hit = null; }
    }
  }
  if (hit) {
    if (Date.now() - hit.t > CAT_TTL) refreshCatalog(cfg).then(({ v, changed }) => { if (changed) onFresh?.(v.cat); }).catch(() => {});
    return hit.cat;
  }
  return (await refreshCatalog(cfg)).v.cat;
}

function parseCatalog(cfg, data) {
  // ESTANTE: livros vindos da API Cloudflare.
  if (cfg.source === 'estante') {
    const list = Array.isArray(data?.books) ? data.books : [];

    const books = list
      .filter((b) =>
        b &&
        typeof b.id === 'string' &&
        /^[a-f0-9]+$/i.test(b.id) &&
        typeof b.title === 'string' &&
        ['epub', 'pdf'].includes(
          String(b.format || '').toLowerCase()
        )
      )
      .map((b) => {
        const format = String(b.format).toLowerCase();

        let cover = null;

        if (typeof b.cover === 'string') {
          try {
            const u = new URL(b.cover);

            if (
              u.protocol === 'https:' ||
              u.protocol === 'http:'
            ) {
              cover = u.href;
            }
          } catch {
            cover = null;
          }
        }

        const category = String(
          b.category || 'estante'
        ).toLowerCase();

        const subcategory = String(
          b.subcategory || 'Geral'
        );

        return {
          id: b.id,
          titulo: b.title,
          autor: b.author || '',

          categoria:
            CATEGORY_NAMES[category] || category,

          genero: subcategory,

          subcategoria: subcategory,

          capa: cover,

          epub: `${API_BASE}/api/book/${encodeURIComponent(b.id)}`,

          formato: format,
          baixado: true,
          tamanho: b.size || null,
          capa_ok: !!cover,
          _cfg: cfg,
        };
      });

    return {
      info: {
        licenca: 'Obras disponibilizadas conforme autorização de distribuição.'
      },
      books,
    };
  }

  // OUTROS CATÁLOGOS: continuam no GitHub Pages.
  const j = data;
  const list = Array.isArray(j?.livros) ? j.livros : [];

  const ok = (p) =>
    typeof p === 'string' &&
    p.startsWith(cfg.dir) &&
    !p.includes('..');

  return {
    info: j,

    books: list
      .filter((b) =>
        b &&
        typeof b.id === 'string' &&
        typeof b.titulo === 'string' &&
        ok(b.epub)
      )
      .map((b) => ({
        ...b,
        capa: ok(b.capa) ? b.capa : null,
        _cfg: cfg,
      })),
  };
}

/** Baixa o livro sob demanda e guarda uma cópia no aparelho. */
export async function fetchClassic(c, cfg = CFG.adamastor) {
  const format = c.formato || 'epub';

  const extension = format === 'pdf' ? 'pdf' : 'epub';

  const mime = format === 'pdf'
    ? 'application/pdf'
    : 'application/epub+zip';

  const r = await fetch(c.epub);

  if (!r.ok) {
    throw new Error('Arquivo não encontrado no projeto.');
  }

  const blob = await r.blob();

  const file = new File(
    [blob],
    `${c.id}.${extension}`,
    { type: mime }
  );

  const res = await importFile(file);

  if (res.status === 'duplicate') {
    return res.book.id;
  }

  await db.updateBook(res.book.id, (b) => ({
    ...b,
    source: cfg.source,
    classicId: c.id,

    classicCat:
      CLASSIC_TABS.find(([, l]) => l === c.categoria)?.[0] || '',

    title: c.titulo,
    author: c.autor || b.author,
    genre: c.genero || b.genre,
    publisher: c.credito || b.publisher,
  }));

  return res.book.id;
}

export const mountClassics = (root, tab = '') =>
  mountCatalog(root, tab, CFG.adamastor);

export const mountEstante = (root) =>
  mountCatalog(root, '', CFG.estante);

export const mountAcervo = (root) =>
  mountCatalog(root, '', CFG.acervo);

export const mountLiteratura = (root) =>
  mountCatalog(root, '', CFG.literatura);

async function mountCatalog(root, tab, cfg) {
  const st = {
    query: '',
    cat: CLASSIC_TABS.find(([k]) => k === tab)?.[1] || '',
    saved: new Map(),
    busy: new Set(),
  };

  const grid = h('div', { class: 'books grid' });

  const bar = h('div', { class: 'lib-bar' });

  const count = h('p', {
    class: 'hint cl-count',
    'aria-live': 'polite',
  });

  root.replaceChildren(
    h('div', { class: 'view-head head-brand' },
      bimg(),

      h('div', {},
        h('h1', {}, 'Biblioteca'),

        h('p', { class: 'hint' },
          cfg.source === 'adamastor' &&
          CLASSIC_TABS.some(([k]) => k === tab)
            ? 'Clássicos da Literatura. Toque para abrir; o livro é baixado só na primeira vez.'
            : cfg.hint
        )
      )
    ),

    h('div', { class: 'lib-sticky' },

      libTabs(
        ['estante', 'acervo', 'literatura'].includes(cfg.source)
          ? cfg.source
          : CLASSIC_TABS.some(([k]) => k === tab)
            ? tab
            : 'todos'
      ),

      bar
    ),

    count,
    grid
  );

  const hooks = {}; // preenchido mais abaixo: atualização em segundo plano do catálogo
  const sources = cfg.source === 'adamastor' && !CLASSIC_TABS.some(([k]) => k === tab)
    ? [cfg, CFG.acervo, CFG.literatura, CFG.estante] // a tela de Clássicos também reúne as outras fontes
    : [cfg];
  const parts = new Map(); // source -> livros

  // Em paralelo (antes era uma fonte depois da outra): catálogos e livros já salvos no aparelho.
  const savedP = refreshSaved();
  const loaded = await Promise.allSettled(
    sources.map((c) => getCatalog(c, { onFresh: (fresh) => hooks.fresh?.(c.source, fresh) }))
  );

  if (loaded[0].status === 'rejected') {
    console.error('Erro ao carregar catálogo:', loaded[0].reason);

    grid.replaceWith(
      h('div', { class: 'empty small' },
        icon('book', 40),

        h('h2', {}, 'Catálogo indisponível'),

        h('p', {},
          'Não foi possível carregar a lista agora. Verifique a conexão e tente novamente.'
        ),

        h('button', {
          class: 'btn',
          type: 'button',
          onclick: () => mountCatalog(root, tab, cfg),
        }, 'Tentar novamente')
      )
    );

    bar.remove();
    count.remove();

    return;
  }

  const cat = loaded[0].value;

  loaded.forEach((r, i) => {
    if (r.status === 'fulfilled') parts.set(sources[i].source, r.value.books);
    else console.warn(`Fonte indisponível: ${sources[i].source}`, r.reason);
  });

  let books = sources.flatMap((c) => parts.get(c.source) || []);

  async function refreshSaved() {
    st.saved = new Map(
      (await db.getAll('books'))
        .filter(isCatalogBook)
        .map((b) => [b.classicId, b])
    );
  }

  // Cada card é montado uma vez e reaproveitado em buscas/filtros (antes, cada letra digitada recriava todos).
  const cards = new Map();
  const ck = (c) => `${c._cfg?.source || cfg.source}:${c.id}`;
  const getCard = (c) => {
    let el = cards.get(ck(c));
    if (!el) { el = card(c); cards.set(ck(c), el); }
    return el;
  };

  async function open(c) {
    if (!c.baixado) {
      toast('Este livro ainda não está disponível para baixar.');
      return;
    }

    const saved = st.saved.get(c.id);

    if (saved) {
      location.hash = `#ler-${saved.id}`;
      return;
    }

    if (st.busy.has(c.id)) return;

    st.busy.add(c.id);
    cards.delete(ck(c));
    draw();

    try {
      const id = await fetchClassic(c, c._cfg || cfg);

      location.hash = `#ler-${id}`;
    } catch (e) {
      st.busy.delete(c.id);
      cards.delete(ck(c));
      draw();

      toast(
        e?.name === 'TypeError'
          ? 'Sem conexão para baixar este livro agora.'
          : (e?.message || 'Não foi possível abrir este livro.'),
        'error'
      );
    }
  }

  function card(c) {
    const saved = st.saved.get(c.id);

    const pct = Math.round(
      (saved?.progress || 0) * 100
    );

    const busy = st.busy.has(c.id);

    const ph = () => {
      const p = h('div', {
        class: 'cover placeholder',
      },

        h('span', { class: 'ph-title' }, c.titulo),

        c.autor
          ? h('span', { class: 'ph-author' }, c.autor)
          : null
      );

      p.style.setProperty('--tint', tint(c.id));

      return p;
    };

    let cover;

    if (c.baixado && c.capa && c.capa_ok !== false) {
      // Capas carregam sob demanda (lazy) e fora do caminho crítico: os títulos aparecem primeiro, com a cor do livro de fundo.
      const img = h('img', {
        src: c.capa,
        alt: '',
        loading: 'lazy',
        decoding: 'async',
        fetchpriority: 'low',
        draggable: 'false',
      });

      cover = h('div', { class: 'cover' }, img);
      cover.style.background = tint(c.id);

      img.addEventListener('error', () => {
        cover.replaceWith(ph());
      }, {
        once: true,
      });
    } else {
      cover = ph();
    }

    return h('article', {
      class: `book grid${c.baixado ? '' : ' pending'}${busy ? ' busy' : ''}`,

      tabindex: 0,
      role: 'button',

      'aria-label':
        `${c.titulo}, ${c.autor}${c.baixado ? '' : ' (arquivo pendente)'}`,

      'aria-busy': busy ? 'true' : null,

      onclick: () => open(c),

      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open(c);
        }
      },
    },

      h('div', { class: 'cover-wrap' },

        cover,

        saved && pct
          ? h('div', {
              class: 'progress',
              role: 'progressbar',
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': pct,
            },
              h('span', {
                style: `width:${pct}%`
              })
            )
          : null,

        busy
          ? h('div', {
              class: 'cl-busy',
              role: 'status'
            }, 'Baixando…')
          : null
      ),

      h('div', { class: 'meta' },

        h('div', { class: 'book-title' }, c.titulo),

        h('div', { class: 'book-author' }, c.autor || ''),

        h('div', { class: 'cl-tag' },
          saved
            ? (
                pct >= 98
                  ? 'Concluído'
                  : pct
                    ? `${pct}%`
                    : c.genero || ''
              )
            : (c.genero || '')
        ),

        saved
          ? h('button', {
              class: 'info-btn',
              type: 'button',

              'aria-label': `Mais opções de ${c.titulo}`,
              'aria-haspopup': 'menu',

              onclick: (e) => {
                e.stopPropagation();

                menu(e.currentTarget, [
                  {
                    label: 'Abrir',
                    icon: 'book',
                    onClick: () => open(c),
                  },

                  { divider: true },

                  {
                    label: 'Remover do aparelho',
                    icon: 'trash',
                    danger: true,

                    onClick: async () => {
                      await db.deleteBook(saved.id);

                      await refreshSaved();

                      cards.delete(ck(c));

                      draw();

                      toast(
                        'Removido do aparelho. Você pode baixar de novo quando quiser.'
                      );
                    },
                  },
                ], {
                  title: c.titulo
                });
              },

              onkeydown: (e) => e.stopPropagation(),
            },
              icon('more', 18)
            )
          : null
      )
    );
  }

  function filtered() {
    const qs = norm(st.query)
      .split(/\s+/)
      .filter(Boolean);

    return books.filter((b) => {
      const hay = b._hay || (b._hay = norm(
        `${b.titulo} ${b.autor} ${b.genero} ${b.categoria} ${b.subcategoria || ''}`
      ));

      const categoryMatches =
        !st.cat ||
        b.categoria === st.cat ||
        b.genero === st.cat;

      return (
        categoryMatches &&
        qs.every((w) => hay.includes(w))
      );
    });
  }

  let drawId = 0;

  function draw() {
    const list = filtered();

    count.textContent =
      `${list.length} ${list.length === 1 ? 'obra' : 'obras'}`;

    const none =
      !books.length && cfg.source === 'literatura'
        ? h('div', { class: 'empty small' },
            icon('book', 40),

            h('h2', {},
              'Literatura internacional ainda não importada'
            ),

            h('p', {},
              'No GitHub, rode o workflow “Importar livros” (Actions). Os livros aparecem aqui quando ele terminar.'
            )
          )

        : !books.length && cfg.source === 'acervo'
          ? h('div', { class: 'empty small' },
              icon('book', 40),

              h('h2', {}, 'Acervo ainda não importado'),

              h('p', {},
                'No GitHub, rode o workflow “Importar acervo” (Actions).'
              )
            )

          : !books.length && cfg.source === 'estante'
            ? h('div', { class: 'empty small' },
                icon('book', 40),

                h('h2', {}, 'Estante vazia'),

                h('p', {},
                  'Ainda não há livros publicados na nuvem. Quando forem adicionados ao catálogo da API, aparecerão aqui.'
                )
              )

            : h('div', { class: 'empty small' },
                icon('search', 36),

                h('p', {}, 'Nenhuma obra encontrada.')
              );

    // Primeiro lote na hora; o resto entra em partes, sem travar a tela. Uma busca nova cancela o que faltava.
    const id = ++drawId;
    const FIRST = 36, CHUNK = 48;

    grid.replaceChildren(
      ...(list.length ? list.slice(0, FIRST).map(getCard) : [none])
    );

    let i = FIRST;

    const more = () => {
      if (id !== drawId || i >= list.length) return;

      const frag = document.createDocumentFragment();

      for (const c of list.slice(i, i + CHUNK)) frag.append(getCard(c));

      i += CHUNK;
      grid.append(frag);

      if (i < list.length) {
        if (window.requestIdleCallback) requestIdleCallback(more, { timeout: 250 });
        else setTimeout(more, 16);
      }
    };

    if (list.length > FIRST) setTimeout(more, 0);
  }

  const search = h('input', {
    type: 'search',
    class: 'search',
    placeholder: 'Buscar título ou autor',
    'aria-label': cfg.label,
    enterkeyhint: 'search',
    autocomplete: 'off',
  });

  const clear = h('button', {
    class: 'icon-btn clear',
    type: 'button',
    'aria-label': 'Limpar busca',
    hidden: true,

    onclick: () => {
      search.value = '';
      st.query = '';
      clear.hidden = true;

      draw();
      search.focus();
    },
  },
    icon('close', 20)
  );

  search.addEventListener('input', () => {
    st.query = search.value;

    clear.hidden = !st.query;

    draw(); // barato: os cards são reaproveitados e o texto de busca já está normalizado
  });

  bar.append(
    h('div', { class: 'toolbar' },

      h('div', { class: 'search-wrap' },
        icon('search', 22),
        search,
        clear
      )
    )
  );

  // Filtros por categoria e subcategoria na Estante (refeitos se o catálogo mudar em segundo plano).
  let chipsEl = null;

  function buildChips() {
    chipsEl?.remove();
    chipsEl = null;

    if (!(['estante', 'acervo', 'literatura'].includes(cfg.source) && books.length)) return;

    const values = new Set();

    for (const b of books) {
      if (b.categoria) values.add(b.categoria);

      if (
        cfg.source === 'estante' &&
        b.genero &&
        b.genero !== 'Geral'
      ) {
        values.add(b.genero);
      }
    }

    if (st.cat && !values.has(st.cat) && !CLASSIC_TABS.some(([, l]) => l === st.cat)) st.cat = '';

    const cats = ['', ...values];

    const chips = h('div', {
      class: 'chips',
      role: 'group',
      'aria-label': 'Categorias e subcategorias',
    },

      cats.map((c) =>
        h('button', {
          type: 'button',

          class: `chip${st.cat === c ? ' on' : ''}`,

          'aria-pressed': String(st.cat === c),

          onclick: (e) => {
            st.cat = c;

            chips.querySelectorAll('.chip').forEach((x) => {
              const on = x === e.currentTarget;

              x.classList.toggle('on', on);

              x.setAttribute(
                'aria-pressed',
                String(on)
              );
            });

            draw();
          },
        },
          c || 'Todos'
        )
      )
    );

    chipsEl = chips;
    bar.append(chips);
  }

  buildChips();

  // Catálogo atualizado em segundo plano: só refaz a tela se algo mudou.
  hooks.fresh = (source, fresh) => {
    parts.set(source, fresh.books);
    books = sources.flatMap((c) => parts.get(c.source) || []);
    cards.clear();
    buildChips();
    draw();
  };

  if (cat.info?.licenca) {
    root.append(
      h('p', {
        class: 'hint cl-license'
      },
        cat.info.licenca
      )
    );
  }

  await savedP;

  draw();
}