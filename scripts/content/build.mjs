// Package only the already-public records in the build checkout. Never include the local workspace.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compile } from 'sass';
import sharp from 'sharp';
import { collections, locationFor, inspectSource, imagePattern } from './source.mjs';

const dest = 'docs/admin/forms/content/';
const shell = 'shared/dust-wave-platform/packages/admin-shell/src/';
const ui = 'scripts/content/ui/';
mkdirSync(dest + 'library', { recursive:true });
for (const file of ['appearance-browser.js','editor.js','editor-codec.js','editor-codec-browser.js',
  'unsaved-changes.js','unsaved-changes-browser.js']) copyFileSync(shell + file, dest + file);
copyFileSync(ui + 'content.js',dest + 'content.js');
writeFileSync(dest + 'content.css',compile(ui + 'content.scss',{style:'compressed'}).css);
copyFileSync('src/_includes/fonts/Sega.TTF',dest + 'sega.ttf');
copyFileSync('node_modules/@fontsource/roboto-mono/files/roboto-mono-latin-400-normal.woff2',dest + 'mono.woff2');
writeFileSync(dest + 'index.html',readFileSync(ui + 'index.html','utf8')
  .replace('Local preview','Festival admin')
  .replace('<head>',`<head>
  <meta name="robots" content="noindex,nofollow,noarchive">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:">`));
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
