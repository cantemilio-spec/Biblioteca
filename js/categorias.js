// Categorias da biblioteca. Um livro pode estar em várias; o registro é sempre o mesmo (nada é duplicado).
// As categorias automáticas vêm dos dados reais do livro (categoria/gênero/subcategoria); o leitor pode acrescentar outras.
import { norm } from './books.js';

export const BUILTIN = ['Literatura brasileira', 'Literatura estrangeira', 'Romance', 'Ficção científica', 'Fantasia', 'Filosofia', 'História', 'Psicologia', 'Ciências', 'Política e economia', 'Suspense e mistério', 'Poesia', 'Biografias', 'Desenvolvimento pessoal', 'Infantil'];
export const SEM_CAT = 'Sem categoria';

const RULES = [
  ['Literatura brasileira', /brasileir/],
  ['Literatura estrangeira', /internacion|estrangeir|portugues|ingles|ingles|frances|grega|grego|alema|alemao|russa|russo|espanhol|italian|americana|japones|chines|literatura mundial/],
  ['Romance', /romance/],
  ['Ficção científica', /ficcao cientifica|ficcao-cientifica|sci-?fi/],
  ['Fantasia', /fantasia/],
  ['Filosofia', /filosof/],
  ['História', /historia|historico/],
  ['Psicologia', /psicolog/],
  ['Ciências', /ciencia|fisica|biologia|quimica|matematica|astronomia/],
  ['Política e economia', /politic|economia/],
  ['Suspense e mistério', /suspense|misterio|terror|policial|thriller/],
  ['Poesia', /poesia|poema|poetic/],
  ['Biografias', /biografi|memorias|autobiograf/],
  ['Desenvolvimento pessoal', /desenvolvimento pessoal|autoajuda|auto-ajuda|produtividade|habito/],
  ['Infantil', /infantil|infanto|crianca/],
];

/** Categorias automáticas de um item (a partir dos metadados dele). */
export function autoCats(it) {
  const t = norm(`${it.categoria || ''} ${it.genre || ''}`);
  return t ? RULES.filter(([, re]) => re.test(t)).map(([n]) => n) : [];
}

/** Todas as categorias de um item: automáticas + escolhidas pelo leitor; "Sem categoria" se não tiver nenhuma. */
export function categoriesOf(it, ul) {
  const set = new Set([...autoCats(it), ...(ul?.cats || [])]);
  return set.size ? [...set] : [SEM_CAT];
}
