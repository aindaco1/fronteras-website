// Package only the already-public records in the build checkout. Never include the local workspace.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dashboardHeader } from './ui/dashboard.mjs';
import { compile } from 'sass';
import sharp from 'sharp';
import { collections, locationFor, inspectSource, imagePattern } from './source.mjs';

const dest = 'docs/admin/forms/content/';
const shell = 'shared/dust-wave-platform/packages/admin-shell/src/';
const ui = 'scripts/content/ui/';
const icons = readFileSync('src/_includes/components/favicons.html','utf8');
const page = file => readFileSync(ui + file,'utf8').replace('</head>',icons + '</head>');
mkdirSync(dest + 'library', { recursive:true });
for (const file of ['video-field.js','appearance-browser.js','editor.js','editor-codec.js','editor-codec-browser.js',
  'tabs.js','tabs-browser.js','unsaved-changes.js','unsaved-changes-browser.js']) copyFileSync(shell + file, dest + file);
copyFileSync(ui + 'content.js',dest + 'content.js');
writeFileSync(dest + 'content.css',compile(ui + 'content.scss',{style:'compressed'}).css);
copyFileSync('src/_includes/fonts/Sega.TTF',dest + 'sega.ttf');
copyFileSync('node_modules/@fontsource/roboto-mono/files/roboto-mono-latin-400-normal.woff2',dest + 'mono.woff2');
writeFileSync(dest + 'index.html',page('index.html')
  .replace('<!-- dashboard -->',dashboardHeader('content'))
  .replace('<head>',`<head>
  <meta name="robots" content="noindex,nofollow,noarchive">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:">`));
const login=page('login.html');
mkdirSync('docs/admin/enter',{recursive:true});
writeFileSync('docs/admin/index.html',login);
writeFileSync('docs/admin/enter/index.html',login.replace(/<h1>[\s\S]*?<\/form>/,
      '<div data-sign-in data-auto-exchange><p role="status">Opening dashboard…</p></div>')
    .replace(/<a href=.*?<\/a>/,'<a href="/admin/">Request another link</a>'));
for(const file of ['passwordless-entry.js','api-client.js','passwordless-session.js','turnstile-browser.js'])
  copyFileSync(shell+file,'docs/admin/'+file);
copyFileSync(ui+'entry.js','docs/admin/entry.js');
for(const file of ['mono.woff2','sega.ttf'])copyFileSync(dest+file,'docs/admin/'+file);
// Eleventy copies this stylesheet before the optimizer fingerprints its artwork.
const css = readFileSync('docs/admin/login.css','utf8');
for (const [, path] of css.matchAll(/url\(["']?(\/[^)"']+)["']?\)/g)) {
  if (!existsSync('docs' + path)) throw new Error('Missing admin asset ' + path);
}
copyFileSync(shell+'passwordless-entry.css','docs/admin/account.css');
const items = [], images = {};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
for (const [kind, {path,extension}] of Object.entries(collections)) {
  for (const name of readdirSync(path).filter(name => name.endsWith(extension))) {
    const id = kind + '/' + name.slice(0,-extension.length);
    const source = readFileSync(locationFor(id).path,'utf8');
    items.push({ id, sha:digest(source), data:inspectSource(kind,source), revision:null });
  }
}
const root = 'src/_includes';
for (const folder of readdirSync(root + '/img',{withFileTypes:true}).filter(f => f.isDirectory())) {
  for (const file of readdirSync(root + '/img/' + folder.name)) {
    const path = '/img/' + folder.name + '/' + file;
    if (!imagePattern.test(path) || !existsSync(root + path)) continue;
    const name = 'library/' + digest(path).slice(0,24) + '.webp';
    await sharp(root + path).rotate().resize(600,450,{fit:'inside',withoutEnlargement:true}).webp({quality:80}).toFile(dest + name);
    images[path] = name;
  }
}
writeFileSync(dest + 'catalog.json',JSON.stringify({ collections, media:Object.keys(images), images, items }));
console.log('Packaged',items.length,'public records and',Object.keys(images).length,'media previews.');
