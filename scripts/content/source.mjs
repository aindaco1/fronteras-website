import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { parseDocument, parse, isMap, isSeq, isScalar } from 'yaml';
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

// Paths and permissions stay independent of editable schema metadata.
const schema = parse(readFileSync('.pages.yml', 'utf8'));
export const collections = Object.fromEntries(['films', 'sponsors'].map(kind => {
  const item = schema.content.find(section => section.name === kind);
  check(item?.path === 'src/extrapages/' + kind && item.format === 'yaml-frontmatter', 'Check the CMS contract.');
  const fields = item.fields.filter(field => !field.hidden);
  for (const field of fields) {
    check(['string', 'select', 'image', 'object', 'rich-text'].includes(field.type), 'Unsupported field ' + field.name);
  }
  return [kind, { ...item, fields }];
}));

export function split(source) {
  const match = source.match(/^(---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$)[\s\S]*)$/m);
  check(match?.index === 0, 'Expected YAML frontmatter.');
  const [, start, text, end] = match;
  const doc = parseDocument(text, { uniqueKeys: true });
  check(!doc.errors.length && !doc.warnings.length && isMap(doc.contents), 'Check the source YAML.');
  return { start, text, end, root: doc.contents, data: doc.toJS({ maxAliasCount: 0 }) };
}

export function inspectSource(kind, source) {
  const { data } = split(source);
  const values = {};
  for (const { name, fields } of collections[kind].fields) {
    if (!(name in data)) continue;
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
    } else if (field.type === 'select') {
      const list = field.options.multiple ? value : [value];
      check(Array.isArray(list) && list.length && new Set(list).size === list.length &&
        list.every(v => field.options.values.includes(v) || (name === 'backgroundcolor' && /^[0-9a-f]{6}$/i.test(v))),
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
  const { start, end, root, text } = split(source);
  const output = start + replaceFields(text, root, changes, start.endsWith('\r\n') ? '\r\n' : '\n') + end;
  const after = inspectSource(kind, output);
  const expected = { ...original, ...changes };
  if (expected.authors) expected.authors = expected.authors.map((row, index) => ({ ...row, index }));
  check(same(expected, after), 'Edit would change another field. The original was kept.');
  return output;
}
