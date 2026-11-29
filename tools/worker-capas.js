// Endpoints de CAPAS para o Worker do Boto Azul (Cloudflare). Reaproveita o MESMO bucket R2 dos livros: as imagens ficam
// no prefixo "capas/", sem tocar nos EPUB/PDF. Nada aqui contém chave: o token de escrita é um SECRET do Worker.
//
//   GET  /api/covers              -> { covers: ["<chave>", ...] }   (quais obras já têm capa no R2)
//   GET  /api/cover/<chave>       -> a imagem (404 se não existir)
//   PUT  /api/cover/<chave>       -> grava (exige "Authorization: Bearer <COVERS_TOKEN>"); NÃO substitui capa existente
//   PUT  /api/cover/<chave>?replace=1 -> substitui (correção manual do administrador)
//
// Uso no seu Worker (primeira linha do fetch):   const r = await handleCovers(request, env); if (r) return r;
// Configuração: wrangler secret put COVERS_TOKEN   ·   (opcional) variável ALLOWED_ORIGIN = https://cantemilio-spec.github.io
const KEY_RE = /^[a-z0-9_-]{1,80}$/i;
const MAX_BYTES = 1.5 * 1024 * 1024;
const PREFIX = 'capas/';
const BUCKETS = ['COVERS_BUCKET', 'BUCKET', 'R2', 'BOOKS', 'LIVROS'];

const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

function sniff(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return '';
}
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function sameSecret(a, b) { // comparação em tempo constante (sobre os hashes, que têm tamanho fixo)
  const enc = new TextEncoder(), [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const A = new Uint8Array(x), B = new Uint8Array(y); let d = 0;
  for (let i = 0; i < A.length; i++) d |= A[i] ^ B[i];
  return d === 0;
}

export async function handleCovers(request, env) {
  const url = new URL(request.url), path = url.pathname;
  if (path !== '/api/covers' && !path.startsWith('/api/cover/')) return null;
  const allowed = env.ALLOWED_ORIGIN || 'https://cantemilio-spec.github.io';
  const origin = request.headers.get('origin');
  const cors = { 'access-control-allow-origin': request.method === 'PUT' && origin === allowed ? allowed : (request.method === 'PUT' ? 'null' : '*'), vary: 'Origin' };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-origin': origin === allowed ? allowed : '*', 'access-control-allow-methods': 'GET, PUT, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' } });
  const bucket = BUCKETS.map((n) => env[n]).find(Boolean);
  if (!bucket) return json({ error: 'Bucket R2 não configurado.' }, 500, cors);

  if (path === '/api/covers' && request.method === 'GET') {
    const keys = []; let cursor;
    for (let i = 0; i < 20; i++) { // até 20 mil capas
      const page = await bucket.list({ prefix: PREFIX, cursor, limit: 1000 });
      for (const o of page.objects) keys.push(o.key.slice(PREFIX.length));
      if (!page.truncated) break; cursor = page.cursor;
    }
    return json({ covers: keys.filter((k) => KEY_RE.test(k)) }, 200, { ...cors, 'cache-control': 'public, max-age=60' });
  }

  const key = decodeURIComponent(path.slice('/api/cover/'.length));
  if (!KEY_RE.test(key)) return json({ error: 'Chave inválida.' }, 400, cors);

  if (request.method === 'GET') {
    const obj = await bucket.get(PREFIX + key);
    if (!obj) return json({ error: 'Sem capa.' }, 404, cors);
    const etag = `"${obj.httpEtag || obj.etag || ''}"`.replace(/^""|""$/g, '"');
    const h = { ...cors, 'content-type': obj.httpMetadata?.contentType || 'image/jpeg', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff', etag };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: h });
    return new Response(obj.body, { status: 200, headers: h });
  }

  if (request.method === 'PUT') {
    if (!env.COVERS_TOKEN) return json({ error: 'Escrita desativada (COVERS_TOKEN não definido).' }, 503, cors);
    const m = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '');
    if (!m || !(await sameSecret(m[1], env.COVERS_TOKEN))) return json({ error: 'Não autorizado.' }, 401, cors);
    if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) return json({ error: 'Imagem grande demais.' }, 413, cors);
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_BYTES || !buf.byteLength) return json({ error: 'Imagem vazia ou grande demais.' }, 413, cors);
    const type = sniff(new Uint8Array(buf, 0, Math.min(16, buf.byteLength)));
    if (!type) return json({ error: 'O arquivo não é uma imagem JPEG, PNG ou WebP.' }, 415, cors);
    const replace = url.searchParams.get('replace') === '1';
    const meta = { httpMetadata: { contentType: type }, customMetadata: { sha256: hex(await crypto.subtle.digest('SHA-256', buf)), at: new Date().toISOString() } };
    const put = await bucket.put(PREFIX + key, buf, replace ? meta : { ...meta, onlyIf: { etagDoesNotMatch: '*' } }); // sem replace: nunca sobrescreve
    if (!put) return json({ key, exists: true, created: false }, 409, cors);
    return json({ key, created: true, replaced: replace }, 201, cors);
  }
  return json({ error: 'Método não permitido.' }, 405, cors);
}
