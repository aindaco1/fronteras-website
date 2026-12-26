// Runs only in the protected main-branch publication workflow.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { collections, empty, inspectSource, patchSource, locationFor, check, imagePattern } from './source.mjs';
import film from '../../src/extrapages/films/films.11tydata.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const read = file => readFileSync(file,'utf8');
const permalink = film.eleventyComputed.permalink;
const images = (kind, data) => collections[kind].fields.filter(f => f.type === 'image').flatMap(f => data[f.name] || []);
function records(kind) {
  const {path, extension} = collections[kind];
  return readdirSync(path).filter(n => n.endsWith(extension)).map(n => inspectSource(kind, read(path+'/'+n)));
}

export function prepare({id,sha,values}) {
  const {kind,path} = locationFor(id);
  const present = existsSync(path);
  check((present ? hash(read(path)) : null) === sha,'The original changed.',409);
  if (!present) check(!readdirSync(dirname(path)).some(file => (dirname(path)+'/'+file).toLowerCase() === path.toLowerCase()),'Duplicate filename.');
  const original = present ? read(path) : empty(kind);
  const before = inspectSource(kind, original);
  const source = patchSource(kind,original,values);
  const data = inspectSource(kind,source);
  if (kind === 'installations' || kind === 'films') {
    if (present) check(before.title === data.title,'Title changes need a redirect review.');
    else {
      const url = permalink(data);
      check(/^\/[a-z0-9-]+\/$/.test(url) && !['films','installations'].flatMap(records).some(i => permalink(i) === url),
        'Duplicate or invalid title.');
    }
    if (kind === 'installations') {
      const titles = new Set(records('films').map(i => i.title));
      check(!data.filmsScreened || data.filmsScreened.every(t => titles.has(t)), 'Unknown film.');
    }
  }
  const uploads = images(kind,data).filter(p => !images(kind,before).includes(p) && !existsSync('src/_includes'+p));
  for (const path of uploads) check(imagePattern.test(path) && /\/[a-f0-9]{64}\.(png|webp|jpeg)$/.test(path),'Unknown artwork.');
  return { path, source, uploads:[...new Set(uploads)] };
}

const endpoint = 'https://fronterasmicrofilm.com/api/forms/publications';
const run = (cmd, ...args) => execFileSync(cmd,args,{ encoding:'utf8',stdio:['ignore','pipe','pipe'] }).trim();
const git = (...args) => run('git',...args);
async function client() {
  const tokenURL = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  tokenURL.searchParams.set('audience',endpoint);
  const oidc = await fetch(tokenURL,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
  check(oidc.ok,'Cannot verify publisher.');
  const {value} = await oidc.json();
  return async (url = '', receipt) => {
    const res = await fetch(endpoint + url,{method:receipt?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer '+value,'Content-Type':'application/json'},body:receipt&&JSON.stringify(receipt)});
    check(res.ok,'Cannot read approved changes.');
    return res;
  };
}

async function publish() {
  const api = await client();
  const job = await (await api()).json();
  if (!job) return;
  const {revision} = job;
  check(/^[0-9a-f-]{36}$/.test(revision),'Invalid revision.');
  const message = 'Publish festival content '+revision;
  const {path} = locationFor(job.id);
  // A completed push can outlive the response. Reconcile before attempting another write.
  let commit = git('log','--fixed-strings','--grep='+message,'--format=%H','-1','--',path);
  let digest;
  if (commit) digest = hash(execFileSync('git',['show',commit+':'+path]));
  else {
    try {
      const {source,uploads} = prepare(job);
      digest = hash(source);
      const files = [path];
      for (const image of uploads) {
        const bytes = Buffer.from(await (await api('?path='+encodeURIComponent(image))).arrayBuffer());
        check(bytes.length<=8388608 && image.endsWith('/'+hash(bytes)+'.'+image.split('.').at(-1)),'Invalid upload.');
        const photo = sharp(bytes,{limitInputPixels:24000000});
        const info = await photo.metadata();
        check(!info.pages && image.endsWith('.'+info.format),'Unsupported image.');
        await photo.stats();
        const file = 'src/_includes'+image;
        mkdirSync(dirname(file),{recursive:true});
        writeFileSync(file,bytes,{flag:'wx'});
        files.push(file);
      }
      writeFileSync(path,source,{flag:job.sha ? 'w':'wx'});
      // Suppress build output because diagnostic excerpts can contain unpublished text.
      run('npm','run','build:forms');
      git('add','--',...files);
      check(git('diff','--cached','--name-only'),'No source changes.');
      git('-c','user.name=Fronteras Publishing','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com',
        'commit','--quiet','-m',message,'--',...files);
      commit = git('rev-parse','HEAD');
    } catch {
      await api('',{revision,commit:null});
      throw new Error('Revision rejected. Review the private draft.');
    }
    // A stale checkout cannot overwrite a newer head. Leave ambiguous results queued.
    git('push','origin','HEAD:refs/heads/main');
  }
  await api('',{revision,commit,digest});
  appendFileSync(process.env.GITHUB_OUTPUT,'published=true\n');
  console.log('Publication submitted at '+commit);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  publish().catch(() => { console.error('Publication stopped. Check the private queue and main branch.'); process.exitCode=1; });
}
