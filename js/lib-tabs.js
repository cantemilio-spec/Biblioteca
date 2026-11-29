// Abas da Biblioteca: Todos os livros, Estante (pessoal), Categorias, Favoritos e Recentes.
import { h } from './ui.js';

export const CLASSIC_TABS = [['br', 'Literatura brasileira'], ['pt', 'Literatura portuguesa'], ['in', 'Clássicos internacionais']];
const TABS = [['todos', 'Todos os livros', '#todos'], ['estante', 'Estante', '#estante'], ['categorias', 'Categorias', '#categorias'], ['favoritos', 'Favoritos', '#favoritos'], ['recentes', 'Recentes', '#recentes']];

// Livros vindos de catálogos do projeto (Clássicos, Acervo, Internacional e Estante na nuvem): ficam fora de "Meus arquivos" e das Coleções.
export const isCatalogBook = (b) => b?.source === 'adamastor' || b?.source === 'estante' || b?.source === 'acervo' || b?.source === 'literatura';

export function libTabs(active) {
  const nav = h('nav', { class: 'lib-tabs', 'aria-label': 'Seções da Biblioteca' },
    TABS.map(([k, label, href]) => h('a', { href, 'aria-current': k === active ? 'page' : null }, label)));
  setTimeout(() => { const a = nav.querySelector('[aria-current]'); if (a) nav.scrollLeft = Math.max(0, a.offsetLeft - 16); }, 0);
  return nav;
}
