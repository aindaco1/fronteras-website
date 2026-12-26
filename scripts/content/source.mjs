import schema from './collections.json' with { type: 'json' };
import * as yaml from 'yaml';
import { openFrontmatter, proseRegions } from '../../shared/dust-wave-platform/packages/admin-shell/src/editor-source.js';
import { isDeepStrictEqual as same } from 'node:util';
import { parseDocument, isMap, isSeq, isScalar } from 'yaml';
import { DOMParser } from 'linkedom';
import { sanitizeClipboardHtml, RICH_TEXT_POLICY } from '../../shared/dust-wave-platform/packages/admin-shell/src/editor-codec.js';

export class ContentError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}
export function check(ok, message, status) {
  if (!ok) throw new ContentError(message, status);
}

// These are the only writable roots. Changing a label cannot change a destination.
const paths = { films: 'src/extrapages/films', sponsors: 'src/extrapages/sponsors',
  installations: 'src/extrapages/installations', posts: 'src/posts' };
export const collections = Object.fromEntries(Object.entries(paths).map(([kind, path]) =>
  [kind, { ...schema[kind], path, extension: kind === 'posts' ? '.md' : '.njk' }]));
export const imagePattern = /^\/img\/[\w-]+\/[\w.-]+\.(gif|png|jpe?g|webp)$/i;
export function locationFor(id) {
  check(typeof id === 'string' && /^(films|sponsors|installations|posts)\/[a-z0-9][\w-]{0,124}$/.test(id), 'Unknown record.', 404);
  const [kind, slug] = id.split('/');
  const { path, extension } = collections[kind];
  return { kind, slug, path: path + '/' + slug + extension };
}
export function empty(kind) {
  const initial = { posts: 'layout: layouts/post.njk', films: 'layout: layouts/film.njk',
    installations: 'layout: layouts/installation.njk', sponsors: 'tier: sponsor' };
  return '---\n' + initial[kind] + '\n---\n';
}
export function mediaRoots(kind) {
  return [...new Set(collections[kind].fields.filter(f => f.type === 'image').map(f => f.options.path))];
}

export function split(source) {
  const match = source.match(/^(---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$)[\s\S]*)$/m);
  check(match?.index === 0, 'Expected YAML frontmatter.');
  const [, start, text, end] = match;
  const doc = parseDocument(text, { uniqueKeys: true });
  check(!doc.errors.length && !doc.warnings.length && isMap(doc.contents), 'Check the source YAML.');
  return { start, text, end, root: doc.contents, data: doc.toJS({ maxAliasCount: 0 }) };
}

export function inspectSource(kind, source) {
  const { data, body } = openFrontmatter(source, yaml);
  const values = {};
  for (const { name, fields } of collections[kind].fields) {
    if (name === 'body') {
      values.body = proseRegions(body).map(r => r.text);
      if (!body.trim()) values.body = [''];
      continue;
    }
    if (!Object.hasOwn(data, name)) continue;
    values[name] = fields ? data[name].map((row, index) => ({
      index, ...Object.fromEntries(fields.filter(f => f.name in row).map(f => [f.name, row[f.name]]))
    })) : data[name];
  }
  return values;
}

function rich(value, bio) {
  check(!/<(?!\/?(?:p|div|br|i|em|b|strong|u|a)(?:\s|\/?>))/i.test(value)
    && !/\son[a-z]+\s*=|(?:javascript|data|vbscript)\s*:/i.test(value), 'Unsupported formatting or link.');
  const safe = sanitizeClipboardHtml(value, { ...RICH_TEXT_POLICY, allowLists: false, allowHeadings: false }, { DOMParser });
  check(!/<a(?:\s|>)/i.test(value) || /<a href=/.test(safe), 'Check the link address.');
  // The template already wraps a biography in a paragraph.
  return bio ? safe.replace(/<\/p><p>/g, '<br><br>').replace(/<\/?p>/g, '') : safe;
}

function validate(fields, data, before) {
  check(data && typeof data === 'object' && !Array.isArray(data), 'Invalid record.');
  const values = {};
  for (const [name, value] of Object.entries(data)) {
    const field = fields.find(f => f.name === name);
    check(field, 'This field is protected.');
    if (same(value, before[name])) continue;
    if (name === 'authors') {
      check(Array.isArray(value) && value.length <= 50, 'Check the filmmaker list.');
      const seen = new Set();
      values.authors = value.map(({ index, ...row }) => {
        if (index !== undefined) {
          check(Number.isInteger(index) && before.authors?.[index] && !seen.has(index), 'Invalid filmmaker order.');
          seen.add(index);
        }
        const old = before.authors?.[index] || {};
        return { ...old, ...validate(field.fields, row, old) };
      });
    } else if (name === 'body') {
      check(Array.isArray(value) && value.length === before.body.length, 'Keep each protected section in place.');
      check(value.every((line, i) => line === before.body[i] || (typeof line === 'string' && line.length <= 12000 &&
        !/[<>\x00]|\{[{%#]|(?:javascript|vbscript|data)\s*:|!\[|^\s*---/im.test(line))), 'Use ordinary text and safe links.');
      values[name] = value;
    } else if (name === 'showAllFilms') {
      check(typeof value === 'boolean', 'Check the screening setting.');
      values[name] = value;
    } else if (name === 'galleryImages' || name === 'filmsScreened') {
      check(Array.isArray(value) && value.length <= 100 && new Set(value).size === value.length &&
        value.every(v => typeof v === 'string' && v.length <= 300 && !/[<>{}\r\n]/.test(v) &&
        (name !== 'galleryImages' || (imagePattern.test(v) && (v.startsWith('/img/installations/') || before[name]?.includes(v))))),
      'Check the list of images or films.');
      values[name] = value;
    } else if (field.type === 'select') {
      const list = field.options.multiple ? value : [value];
      check(Array.isArray(list) && list.length && new Set(list).size === list.length &&
        list.every(v => typeof v === 'string' && (field.options.values.includes(v) || (name === 'tags' && /^[\w-]+$/.test(v)) || (name === 'backgroundcolor' && /^[0-9a-f]{6}$/i.test(v)))),
      'Check ' + field.label + '.');
      values[name] = value;
    } else {
      check(typeof value === 'string' && value.length <= (field.type === 'rich-text' ? 24000 : 512)
        && !/\{[{%#]|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value), 'Check ' + field.label + '.');
      if (field.type === 'rich-text') {
        values[name] = rich(value, name === 'bio');
        continue;
      }
      check(!/[<>"\r\n]/.test(value), 'Use plain text for ' + field.label + '.');
      if (name === 'date') {
        const day = value.slice(0, 10);
        check(/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
          && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day), 'Check the date and time.');
      }
      if (name === 'url') check(/^https:\/\/[^\s\\]+$/i.test(value) && URL.canParse(value), 'Use an HTTPS website address.');
      if (name === 'instagram') check(/^[a-zA-Z0-9._]{0,30}$/.test(value), 'Enter the handle without @.');
      if (name === 'youtubeId') check(!value || /^[\w-]{11}$/.test(value), 'Enter the 11-character YouTube ID.');
      if (value && field.type === 'image') {
        check(value.startsWith('/img/' + field.options.path + '/') && /^\/img\/\w+\/[\w.-]+\.(png|jpe?g|webp)$/i.test(value),
          'Choose an image from the collection.');
      }
      values[name] = value;
    }
  }
  for (const f of fields.filter(f => f.required)) {
    check(String(values[f.name] ?? before[f.name] ?? '').trim(), f.label + ' is required.');
  }
  return values;
}

// Write only changed spans. Leave unrelated spelling, comments and body bytes alone.
function replaceFields(text, map, changes, nl, from = 0, to = text.length, indent = '') {
  const edits = [];
  for (const [name, value] of Object.entries(changes)) {
    const node = map.get(name, true);
    let encoded = JSON.stringify(value);
    if (!node) {
      edits.push([to, to, indent + name + ': ' + encoded + nl]);
      continue;
    }
    let [a, b] = node.range;
    if (name === 'authors' && isSeq(node) && !node.flow && node.items.length && value.length) {
      const parts = node.items.map(item => text.lastIndexOf('\n', item.range[0]) + 1);
      a = parts[0];
      encoded = value.map(row => {
        const { index, ...fields } = row;
        if (index === undefined) return '  - ' + JSON.stringify(fields) + nl;
        const pair = node.items[index];
        const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !same(pair.get(k), v)));
        if (pair.flow) return '  - ' + JSON.stringify({ ...pair.toJSON(), ...fields }) + nl;
        return replaceFields(text, pair, changed, nl, parts[index], parts[index + 1] ?? b, '    ');
      }).join('');
    } else {
      if (name === 'authors') {
        encoded = JSON.stringify(value.map(({ index, ...fields }) => ({ ...node.items?.[index]?.toJSON(), ...fields })));
      }
      check(isScalar(node) || isSeq(node), 'Unsupported source structure.');
      if (isSeq(node) && !node.flow) {
        a = text.lastIndexOf('\n', a) + 1;
        encoded = '  ' + encoded;
      }
      if (text[b - 1] === '\n') encoded += nl;
      if (a === b) encoded = ' ' + encoded;
    }
    edits.push([a, b, encoded]);
  }
  let result = text.slice(from, to);
  for (const [a, b, value] of edits.sort((x, y) => y[0] - x[0])) {
    result = result.slice(0, a - from) + value + result.slice(b - from);
  }
  return result;
}

export function patchSource(kind, source, data) {
  const original = inspectSource(kind, source);
  const changes = validate(collections[kind].fields, data, original);
  if (!Object.keys(changes).length) return source;
  if (!changes.authors) {
    const document = openFrontmatter(source, yaml);
    let body = document.body;
    if (changes.body) {
      const regions = proseRegions(body);
      if (!body.trim()) body = changes.body[0];
      else for (let i = regions.length - 1; i >= 0; i--) {
        const { start, end } = regions[i];
        body = body.slice(0, start) + changes.body[i] + body.slice(end);
      }
      delete changes.body;
    }
    return document.patch(changes, body);
  }
  const { start, end, root, text } = split(source);
  const output = start + replaceFields(text, root, changes, start.endsWith('\r\n') ? '\r\n' : '\n') + end;
  const after = inspectSource(kind, output);
  const expected = { ...original, ...changes };
  if (expected.authors) expected.authors = expected.authors.map((row, index) => ({ ...row, index }));
  check(same(expected, after), 'Edit would change another field. The original was kept.');
  return output;
}
