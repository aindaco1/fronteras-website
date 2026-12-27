import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname } from 'node:path';
import { dashboardHeader } from '../../scripts/content/ui/dashboard.mjs';
import { starter } from './src/model.js';
import { edit } from './src/index.js';

const types = { '.json':'application/json', '.js':'text/javascript', '.html':'text/html; charset=utf-8', '.css':'text/css',
  '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.ttf':'font/ttf',
  '.jpg':'image/jpeg', '.webp':'image/webp', '.jpeg':'image/jpeg' };
export async function preview(port=18806, localContent) {
  const origin = 'http://127.0.0.1:' + port;
  const root = new URL('../../docs/', import.meta.url);
  const admin = 'festival@example.test';
  const bindings = { MODE:'local', SITE_BASE:origin, REVIEW_SESSION:crypto.randomUUID(), ADMIN_EMAILS:admin, CONTENT_PUBLISHERS:admin,
    FORM_TO:admin, FORM_FROM:'Festival <forms@example.test>' };
  const bundle = await build({entryPoints:[fileURLToPath(new URL('./src/index.js',import.meta.url))],
    bundle:true, write:false, format:'esm', platform:'browser', target:'es2022'});
  const mf = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port,workers:[{
    name:'festival-preview',modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-09-07',
    d1Databases:['FORMS_DB'],bindings, outboundService:()=>new Response(null,{status:403}),
    serviceBindings:{ ASSETS: async request=>{
      let path = new URL(request.url).pathname;
      if (localContent) {
        const content = await localContent(request, path);
        if (content) return content;
      }
      if (path === '/') return Response.redirect(origin+'/sponsor/');
      if (path.endsWith('/')) path += 'index.html';
      try {
        if (!/^\/(?:sponsor\/index.html|admin\/forms\/(?:index\.html|content\/[\w./-]+)|(?:img|favicons|assets)\/[\w./-]+)$/.test(path)) throw new Error();
        let data = await readFile(new URL(path.slice(1),root));
        if (localContent && path === '/admin/forms/index.html') {
          data = data.toString().replace(/<header>[\s\S]*?<\/header>/,dashboardHeader('forms',true));
        }
        return new Response(data,{headers:{'Content-Type':types[extname(path).toLowerCase()]||'application/octet-stream',
          'Cache-Control':'no-store','Content-Security-Policy':"connect-src 'self'; form-action 'self'; frame-ancestors 'none'"}});
      } catch { return new Response('Outside this preview',{status:404}); }
    }}
  }]}));
  try {
    const db = await mf.getD1Database('FORMS_DB');
    const migrations = new URL('./migrations/',import.meta.url);
    for (const name of (await readdir(migrations)).filter(name=>name.endsWith('.sql')).sort()) {
      const sql = await readFile(new URL(name,migrations),'utf8');
      await db.batch(sql.split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
    }
    const env = {...bindings,FORMS_DB:db};
    await edit(env,admin,{revision:0,operation:'publish',draft:starter()});
    return {origin,env,db,mf,dispose:()=>mf.dispose()};
  } catch (error) { await mf.dispose();throw error; }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {origin}=await preview(Number(process.env.FORMS_PORT||18806));
  console.log(`Sponsor ${origin}/sponsor/ · Admin ${origin}/admin/forms/ · Temporary D1, no mail or live verification`);
}
