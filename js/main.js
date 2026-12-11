import { h, icon } from './ui.js';
import { initSettings, applyTheme, applyAppearance, watchSystemTheme } from './settings.js';
import { mountLibrary } from './library.js';
import { mountSettings } from './settings-view.js';
import { mountReader } from './reader.js';
import { mountStats } from './stats-view.js';
import { mountCollections } from './collections.js';
import { mountTodos, mountShelf, mountCategorias, mountFavoritos, mountRecentes } from './hub.js';
import { showWelcome } from './welcome.js';
import { mountPainel } from './painel.js';
import { mountCapas } from './capas-ger.js';
import { startCovers } from './capas.js';

const ROUTES = {
  inicio: { mount: (el) => mountLibrary(el, { home: true }) },
  biblioteca: { mount: (el) => mountLibrary(el) }, // "Meus arquivos": livros importados pelo leitor (gestão completa)
  todos: { mount: (el) => mountTodos(el), navKey: 'biblioteca' }, // Todos os livros
  estante: { mount: (el) => mountShelf(el), navKey: 'biblioteca' },
  categorias: { mount: (el) => mountCategorias(el), navKey: 'biblioteca' },
  favoritos: { mount: (el) => mountFavoritos(el), navKey: 'biblioteca' },
  recentes: { mount: (el) => mountRecentes(el), navKey: 'biblioteca' },
  // endereços antigos continuam funcionando e levam à lista unificada
  acervo: { mount: (el) => mountTodos(el), navKey: 'biblioteca' },
  literatura: { mount: (el) => mountTodos(el), navKey: 'biblioteca' },
  classicos: { mount: (el) => mountTodos(el), navKey: 'biblioteca' },
  colecoes: { mount: (el) => mountCollections(el), navKey: 'biblioteca' },
  capas: { mount: (el) => mountCapas(el), navKey: 'configuracoes' }, // Gerenciador de Capas (aberto pelos Ajustes e pela Biblioteca)
  importacao: { mount: (el) => mountPainel(el), navKey: 'configuracoes' }, // painel de acompanhamento (aberto pelos Ajustes)
  estatisticas: { mount: (el) => mountStats(el) },
  configuracoes: { mount: (el) => mountSettings(el) },
  ler: { fullscreen: true, mount: (el, id) => mountReader(el, id) },
};

// Barra inferior: as quatro abas de sempre (cápsula flutuante de vidro no celular; menu lateral nas telas largas).
const NAV = [
  { id: 'inicio', label: 'Início', icon: 'home', href: '#inicio' },
  { id: 'biblioteca', label: 'Biblioteca', icon: 'book', href: '#todos' },
  { id: 'estatisticas', label: 'Estatísticas', icon: 'chart', href: '#estatisticas' },
  { id: 'configuracoes', label: 'Ajustes', icon: 'sliders', href: '#configuracoes' },
];
const navLink = (n) => h('a', { href: n.href, 'data-route': n.id }, h('span', { class: 'ind' }, icon(n.icon, 24)), h('span', { class: 'lbl' }, n.label));
function setNavActive(id) {
  document.querySelectorAll('.nav a').forEach((a) => (a.dataset.route === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const pill = document.querySelector('.nav-pill');
  if (pill) pill.dataset.i = String(NAV.findIndex((n) => n.id === id)); // posição do destaque deslizante
}

let cleanup = null;
let routeToken = 0;
let enterT = 0;
let prev = null; // rota anterior: { seg, nav, hash }
const scrollMem = new Map(); // posição de rolagem por rota, para voltar exatamente onde estava
const TAB_ORDER = ['todos', 'estante', 'categorias', 'favoritos', 'recentes'];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce';
const EASE = 'cubic-bezier(.2, 0, 0, 1)';

// Capa tocada: guarda posição e aparência para a "continuidade" capa → leitor (só vale por alguns segundos)
let tapped = null;
document.addEventListener('click', (e) => {
  const card = e.target.closest?.('article.book'); const cov = card?.querySelector('.cover');
  if (!cov) { tapped = null; return; }
  const r = cov.getBoundingClientRect();
  tapped = r.width > 20 ? { t: Date.now(), r, node: cov.cloneNode(true) } : null;
}, true);

// Sentido do deslocamento: abas da barra seguem a ordem da barra; abas internas da Biblioteca seguem a ordem das abas; entrar numa subpágina avança, sair volta
function direction(seg, nav) {
  if (!prev) return 0;
  if (prev.nav === nav) {
    const a = TAB_ORDER.indexOf(prev.seg), b = TAB_ORDER.indexOf(seg);
    if (a >= 0 && b >= 0) return a === b ? 0 : (b > a ? 10 : -10);
    return prev.seg === nav ? 14 : -14;
  }
  const a = NAV.findIndex((n) => n.id === prev.nav), b = NAV.findIndex((n) => n.id === nav);
  return b > a ? 14 : -14;
}

// A página que sai some suavemente: uma cópia estática (sem custo de layout) esmaece e desliza pouco, só com transform e opacity
function fadeOutOld(main, dx) {
  if (calm() || !main.firstElementChild || main.querySelectorAll('*').length > 2500) return;
  const r = main.getBoundingClientRect();
  const c = main.cloneNode(true);
  c.removeAttribute('id'); c.removeAttribute('tabindex'); c.className = 'leave'; c.setAttribute('aria-hidden', 'true'); c.inert = true;
  Object.assign(c.style, { position: 'fixed', top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', overflow: 'hidden', pointerEvents: 'none', zIndex: '5' });
  document.getElementById('app').append(c);
  const done = () => c.remove();
  try { c.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate3d(${-dx * 0.6}px,0,0)` }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).onfinish = done; } catch { done(); }
  setTimeout(done, 400);
}

// Capa que "abre" no leitor: a capa tocada cresce a partir do lugar onde estava e esmaece enquanto o leitor aparece
function coverOpen(info) {
  if (calm() || !info?.node) return;
  const { r, node } = info, vw = innerWidth, vh = innerHeight;
  const s = Math.min((vw * 0.7) / r.width, (vh * 0.6) / r.height, 2.4);
  const dx = vw / 2 - (r.left + r.width / 2), dy = vh * 0.46 - (r.top + r.height / 2);
  node.removeAttribute('id');
  Object.assign(node.style, { position: 'fixed', top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '60', pointerEvents: 'none', transformOrigin: 'center', willChange: 'transform, opacity' });
  node.setAttribute('aria-hidden', 'true');
  document.body.append(node);
  const done = () => node.remove();
  try { node.animate([{ transform: 'none', opacity: 1 }, { transform: `translate3d(${dx}px,${dy}px,0) scale(${s})`, opacity: 0 }], { duration: 280, easing: EASE, fill: 'forwards' }).onfinish = done; } catch { done(); }
  setTimeout(done, 700);
}

async function route() {
  // aceita '#biblioteca', '#ler-<id>' e o formato antigo '#/ler/<id>'
  const raw = location.hash.replace(/^#\/?/, '');
  const cut = raw.search(/[-/]/);
  const seg = cut < 0 ? raw : raw.slice(0, cut), arg = cut < 0 ? '' : raw.slice(cut + 1);
  const key = ROUTES[seg] ? seg : 'inicio';
  const token = ++routeToken;
  const nav = ROUTES[key].navKey || key, fs = !!ROUTES[key].fullscreen;
  const main = document.getElementById('main');
  const dx = fs || prev?.fs ? 0 : direction(key, nav);
  if (prev) scrollMem.set(prev.hash, window.scrollY); // posição da página que está saindo
  if (prev && !fs && !prev.fs) fadeOutOld(main, dx);
  if (fs && prev && !prev.fs && tapped && Date.now() - tapped.t < 6000) coverOpen(tapped);
  tapped = null;
  setNavActive(nav);
  cleanup?.(); cleanup = null;
  document.getElementById('app').classList.toggle('reading', fs);
  window.scrollTo(0, 0);
  main.style.setProperty('--dx', `${dx}px`);
  main.classList.toggle('rd', fs || !!prev?.fs || dx === 0);
  main.classList.remove('enter'); void main.offsetWidth; main.classList.add('enter'); // entrada: some sozinha (só os filhos diretos são animados, então buscas/filtros não repetem)
  clearTimeout(enterT); enterT = setTimeout(() => main.classList.remove('enter'), 2500); // segurança caso a montagem demore
  const hash = `${key}-${arg}`;
  prev = { seg: key, nav, hash, fs };
  const result = (await ROUTES[key].mount(main, arg)) || null;
  if (token === routeToken) { clearTimeout(enterT); enterT = setTimeout(() => main.classList.remove('enter'), 320); }
  if (token !== routeToken) { result?.(); return; } // o usuário já navegou para outra rota
  cleanup = result;
  const y = scrollMem.get(hash);
  if (!fs && y) { window.scrollTo(0, y); setTimeout(() => { if (token === routeToken && window.scrollY === 0) window.scrollTo(0, y); }, 280); } // volta para onde estava (conteúdo pode chegar um instante depois)
  if (!fs) main.focus({ preventScroll: true });
}

async function boot() {
  await initSettings();
  applyTheme(); applyAppearance();
  watchSystemTheme();
  document.getElementById('app').append(
    h('nav', { class: 'nav', 'aria-label': 'Principal' },
      h('div', { class: 'brand' }, h('img', { src: 'icons/boto.png', alt: '', width: 32, height: 32 }), h('span', {}, 'Boto Azul')),
      h('div', { class: 'nav-pill' }, NAV.map(navLink))),
    h('main', { id: 'main', tabindex: '-1' })
  );
  window.addEventListener('hashchange', route);
  const reading = /^#\/?ler/.test(location.hash); // reabriu direto num livro: não interrompe a leitura
  await route();
  if (!reading) showWelcome();
  startCovers(); // busca automática de capas (livros sem capa + novos livros)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
