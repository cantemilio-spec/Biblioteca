# Boto Azul — Design System (identidade editorial)

Biblioteca digital livre. Referência visual: bibliotecas digitais e revistas literárias — papel, tinta, filetes e tipografia com serifa. Nada de cartões arredondados, sombras ou "dashboard".

## 1. Princípios
1. **O livro é o protagonista**: capas e títulos primeiro; a interface recua.
2. **Filetes no lugar de caixas**: hierarquia por linhas finas (1px) e tipografia, não por cartões.
3. **Cada aba tem composição própria** (ver seção 7).
4. **Pouca informação por vez**: o que é secundário fica recolhido ou em texto pequeno.
5. **Movimento mínimo**: sem animações de entrada; só transições de cor. "Reduzir animações" continua valendo.

## 2. Cor (`css/theme.css`)
| Token | Claro | Escuro | Uso |
|---|---|---|---|
| `--bg` | #F6F4EF (papel) | #0F1A20 | fundo |
| `--surface` | #FBFAF7 | #15222A | campos, menus |
| `--surface-2/-3` | #EEEBE3 / #E4E0D6 | #1C2B34 / #26373F | hover, trilhas |
| `--text` | #14222B (≈15:1) | #E9ECEA | texto, filetes fortes |
| `--text-2` | #5A6A74 (≈5,3:1) | #A3B1B9 | texto secundário |
| `--border` | #D9D4C9 | #2E3F48 | filetes finos |
| `--primary` | **#6DA5C0** (Azul Boto) | igual | filetes de destaque, barras, indicador de aba, botão primário |
| `--link` | #2F6A87 (≈5,2:1) | #8CBFD9 | links e texto em azul |

Regra: **#6DA5C0 nunca é cor de texto sobre o papel** (≈2,5:1); texto sobre ele usa `--on-primary` (#0F1A20). Sem segundo acento. Alto contraste e tema escuro mantidos.

## 3. Tipografia (fontes locais em `fonts/`, licença OFL)
- **Newsreader** (títulos, nomes de livros, números grandes) — `--font-display`.
- **Source Sans 3** (interface, rótulos) — `--font-ui`.
- Escala: 12 / 14 / 16 / 20 / 28–36 / 40 px (rem equivalentes). H1 2rem; saudação do Início 2,25rem itálico.
- Autores e rótulos: caixa-alta, 600, `letter-spacing` .06–.1em, 11–12px.
- `font-display: swap`; fallback Georgia/system-ui. Subconjunto latino em WOFF.

## 4. Espaçamento e grade
Base de 4px. Margens 16px (celular) / 24px (tablet) / 48px (desktop). Grade de capas auto-fill (96–156px × `--grid-k`). Seções separadas por filete de 1px na cor do texto + 32px de respiro.

## 5. Raios, filetes, sombras
Capas 1–3px; botões 6px; campos 4px; diálogos 8–10px; **sem sombras** (exceto uma sombra mínima na capa e no menu flutuante). Indicadores circulares só onde a forma é semântica (spinner, check).

## 6. Ícones
Traço único de 2px, sem preenchimento (`js/ui.js`). Ícones decorativos foram retirados dos títulos de seção e das pílulas. Marcador de favorito = fita azul no canto da capa.

## 7. Componentes e composição por aba
- **Navegação (celular)**: barra fixa, plana e editorial — mesmo fundo do app (`--bg`), linha superior de 1px (`--nav-line`), sem vidro, sombra ou cápsula. Quatro abas (Início, Biblioteca, Estatísticas, Ajustes) em quatro colunas idênticas (`grid` `minmax(0,1fr)`), ícones lineares finos (traço 1,6) e rótulo pequeno abaixo. Inativo: cinza-azulado (`--nav-fg`); ativo: #6DA5C0 (`--nav-on`) com um traço de 2px no topo, centrado na aba, que desliza na mesma grade. Oculta no leitor; respeita `env(safe-area-inset-bottom)`.
- **Navegação (≥600px)**: trilho lateral (≥1100: com nomes) com as mesmas quatro abas; item ativo = filete azul de 3px.
- **Início**: saudação em itálico + destaque grande do livro atual (capa 128px, título serifado, barra fina), meta do dia como linha de texto, prateleiras horizontais, coleções/categorias como lista de texto sublinhada.
- **Biblioteca**: título, abas em texto com sublinhado, busca em linha única, ordenação discreta, filtros em caixa de 4px (selecionado = tinta), capas uniformes 2:3 com lombada, título serifado + autor em caixa-alta, ⋮ fora da capa, seções por categoria com filete.
- **Estatísticas**: números grandes em serifa, rótulos pequenos em caixa-alta, um gráfico de barras, anel de meta reduzido, sem cartões.
- **Ajustes**: lista com filetes, título/descrição à esquerda, controle à direita, grupos por título serifado; sem cartões nem ícones por grupo.
- **Capa sem imagem**: fundo em papel tingido pela cor da categoria, filete superior colorido, título serifado, autor em caixa-alta.
- **Botões**: contorno 1px; primário = Azul Boto; destaque do Início = tinta (fundo `--text`).

## 8. Movimento
Transições de cor 150ms. Sem rise/pop/pulse. Diálogos e folhas mantêm fade/slide curtos (desligados por `data-motion="reduce"` e `prefers-reduced-motion`). **Não** aplicar animação/transform a `.lib-sticky` (quebra `position: sticky` no iOS).

## 9. Acessibilidade
Alvos de toque ≥ 40–44px (testado). Contrastes da seção 2. Foco visível 2px azul. Respeita escala de texto (`--grid-k`), alto contraste e movimento reduzido.

## 10. O que não muda
Rotas, IndexedDB, API/Worker/R2, leitor EPUB/PDF (apenas herda tokens), importação, capas, coleções, metas. Nomes de classes usados por testes e scripts (`.book`, `.chip`, `.lib-tabs`, `.cg-*`, `.imp-*`).

- **Transições e microinterações**: só `transform`/`opacity`, 140–280ms, curva `--ease`. Páginas: entrada com fade + deslocamento de 14px (10px entre abas da Biblioteca) no sentido da navegação (`--dx`, calculado em `js/main.js`); a página anterior esmaece numa cópia estática; a rolagem de cada rota é lembrada. Abas da Biblioteca: traço deslizante (`.tab-ind`). Capa tocada → leitor: a capa cresce e esmaece. Menus e janelas saem com animação; favoritar faz a estrela "aparecer"; botões, cartões e abas respondem ao toque. Com movimento reduzido (sistema ou Ajustes) tudo é desligado.
