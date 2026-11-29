# Capas no R2 — como ativar (uma vez)

O app já acha capas sozinho e guarda no aparelho. Para as capas também ficarem no **mesmo bucket R2** e aparecerem em
todos os aparelhos, o Worker precisa dos endereços de capas. O código está em `tools/worker-capas.js` (não toca nos EPUB/PDF).

1. No código do seu Worker, cole o conteúdo de `worker-capas.js` (ou importe-o) e, **na primeira linha** do `fetch`:
   ```js
   const capa = await handleCovers(request, env); if (capa) return capa;
   ```
   Ele só responde a `/api/covers` e `/api/cover/<chave>`; qualquer outro caminho segue o seu código normal.
2. Confirme o nome do binding do bucket: o módulo procura `COVERS_BUCKET`, `BUCKET`, `R2`, `BOOKS` ou `LIVROS`. Se o seu for outro, acrescente o nome na lista `BUCKETS`.
3. Crie o token de escrita (segredo, nunca no código): `wrangler secret put COVERS_TOKEN` e escolha um valor longo e aleatório.
4. (Opcional) `ALLOWED_ORIGIN` = `https://cantemilio-spec.github.io` (já é o padrão).
5. No app: Ajustes → Gerenciador de Capas → "Armazenamento no R2" → cole o token → Salvar. O token fica só naquele aparelho.

As imagens ficam em `capas/<chave>` no bucket. Chave da nuvem = id do livro; demais coleções = `<fonte>-<id>`.
Uma capa já existente **nunca é sobrescrita** (resposta 409); só a correção manual usa `?replace=1`.
