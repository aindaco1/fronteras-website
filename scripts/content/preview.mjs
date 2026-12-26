import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { compile } from 'sass';
import { preview } from '../../workers/forms/preview.mjs';
import { workspace } from './workspace.mjs';
import { check, ContentError } from './source.mjs';
import { pathToFileURL } from 'node:url';

const prefix = '/admin/content/';
const allowed = new Set(['appearance-browser.js', 'editor.js', 'editor-codec.js', 'editor-codec-browser.js',
  'unsaved-changes.js', 'unsaved-changes-browser.js']);
const mime = { '.gif': 'image/gif', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
function response(data, type, headers = {}) {
  return new Response(data, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', ...headers } });
}

async function bytes(request, max) {
  check(request.body && Number(request.headers.get('content-length')) <= max, 'File too large.', 413);
  const chunks = [];
  let length = 0;
  for await (const chunk of request.body) {
    length += chunk.length;
    check(length <= max, 'File too large.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function contentPreview(port = 18806, dir = '.cache/content-review') {
  const store = workspace(dir);
  const cookie = 'festival_content=' + randomUUID();
  const origin = 'http://127.0.0.1:' + port;
  const ui = resolve('scripts/content/ui');
  const shell = resolve('shared/dust-wave-platform/packages/admin-shell/src');
  const serve = async (request, path) => {
    if (!path.startsWith(prefix)) {
      if (path === '/admin/forms/') {
        const html = await readFile('docs/admin/forms/index.html', 'utf8');
        return new Response(html.replace('/admin/forms/content/', '/admin/content/'),
          { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      // The sandbox has an opaque origin. Only public font files need CORS.
      if (/^\/assets\/fonts\/[\w.-]+\.(woff2|ttf)$/.test(path)) {
        return response(await readFile('docs' + path), mime[extname(path)], { 'Access-Control-Allow-Origin': '*' });
      }
      const asset = store.image(path);
      if (asset) return response(await readFile(asset), mime[extname(asset).toLowerCase()]);
      return null;
    }
    const name = path.slice(prefix.length);
    try {
      check(new URL(request.url).origin === origin, 'Invalid host.', 403);
      if (!name && request.method === 'GET') {
        return response(await readFile(ui + '/index.html'), 'text/html; charset=utf-8',
          { 'Set-Cookie': cookie + '; HttpOnly; SameSite=Strict; Path=' + prefix });
      }
      check(request.headers.get('Cookie')?.split(/;\s*/).includes(cookie), 'Reopen Content to start a local session.', 401);
      if (request.method === 'POST') {
        check(request.headers.get('Origin') === origin, 'Invalid origin.', 403);
        if (name === 'upload') {
          const image = await store.upload(request.headers.get('X-Collection'), await bytes(request, 8 * 1024 * 1024), request.headers.get('X-Folder') || undefined);
          return Response.json({ image });
        }
        check(name === 'record' && request.headers.get('content-type') === 'application/json', 'Invalid request.', 400);
        const input = JSON.parse((await bytes(request, 256 * 1024)).toString('utf8'));
        return Response.json(await store.act(input), { headers: { 'Cache-Control': 'no-store' } });
      }
      check(request.method === 'GET', 'Invalid method.', 405);
      if (name === 'catalog') return Response.json(store.catalog(), { headers: { 'Cache-Control': 'no-store' } });
      const match = name.match(/^view\/([a-f0-9-]+)\/(\d)$/);
      if (match) {
        const html = store.html(match[1], Number(match[2]));
        check(html, 'Preview expired. Build a new preview.', 404);
        // No embedded players, external navigation, forms or API calls in rendered drafts.
        return response(html.replaceAll(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '<p>Video disabled during local review</p>')
          .replaceAll(/<a\b[^>]*>/gi, '<a>').replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi,
            block => block.includes('colcade') || block.includes('new Colcade(') ? block : ''),
        'text/html; charset=utf-8', { 'Content-Security-Policy':
          "sandbox allow-scripts; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'" });
      }
      if (name === 'content.css') return response(compile(ui + '/content.scss').css, 'text/css');
      const files = { 'content.js': ui + '/content.js', 'sega.ttf': 'src/_includes/fonts/Sega.TTF',
        'mono.woff2': 'node_modules/@fontsource/roboto-mono/files/roboto-mono-latin-400-normal.woff2' };
      const file = allowed.has(name) ? shell + '/' + name : Object.hasOwn(files, name) && files[name];
      check(file, 'Unknown file.', 404);
      return response(await readFile(file), mime[extname(file)]);
    } catch (error) {
      if (!(error instanceof ContentError)) console.error(error);
      return Response.json({ error: error.status ? error.message : 'The review could not be completed. Check the local server.' },
        { status: error.status || 500 });
    }
  };
  return preview(port, serve);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { origin } = await contentPreview(Number(process.env.FORMS_PORT || 18806));
  console.log('Local Content dashboard ' + origin + prefix + ' · no live publishing');
}
