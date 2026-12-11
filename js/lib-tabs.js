// Abas da Biblioteca: Todos os livros, Estante (pessoal), Categorias, Favoritos e Recentes.
import { h } from './ui.js';

export const CLASSIC_TABS = [['br', 'Literatura brasileira'], ['pt', 'Literatura portuguesa'], ['in', 'Clássicos internacionais']];
const TABS = [['todos', 'Todos os livros', '#todos'], ['estante', 'Estante', '#estante'], ['categorias', 'Categorias', '#categorias'], ['favoritos', 'Favoritos', '#favoritos'], ['recentes', 'Recentes', '#recentes']];

// Livros vindos de catálogos do projeto (Clássicos, Acervo, Internacional e Estante na nuvem): ficam fora de "Meus arquivos" e das Coleções.
export const isCatalogBook = (b) => b?.source === 'adamastor' || b?.source === 'estante' || b?.source === 'acervo' || b?.source === 'literatura';

// Posição da aba anterior: o traço de seleção desliza dela até a nova (as abas são recriadas a cada página)
let last = null;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce';

export function libTabs(active) {
  const nav = h('nav', { class: 'lib-tabs', 'aria-label': 'Seções da Biblioteca' },
    TABS.map(([k, label, href]) => h('a', { href, 'aria-current': k === active ? 'page' : null }, label)));
  const ind = h('span', { class: 'tab-ind', 'aria-hidden': 'true' });
  nav.append(ind);
  requestAnimationFrame(() => {
    const a = nav.querySelector('[aria-current]'); if (!a) return;
    const x = a.offsetLeft, w = a.offsetWidth, left = Math.max(0, x - 16);
    const from = last && Date.now() - last.t < 6000 ? last : null;
    ind.style.width = `${w}px`;
    nav.classList.add('has-ind');
    if (from && !calm()) {
      nav.scrollLeft = from.sl; // continua de onde a lista de abas estava e só então rola até a nova
      ind.style.transition = 'none'; ind.style.transform = `translateX(${from.x}px) scaleX(${from.w / w})`; void ind.offsetWidth;
      ind.style.transition = ''; ind.style.transform = `translateX(${x}px)`;
      nav.scrollTo({ left, behavior: 'smooth' });
    } else { ind.style.transform = `translateX(${x}px)`; nav.scrollLeft = left; }
    last = { x, w, sl: left, t: Date.now() };
  });
  return nav;
}
