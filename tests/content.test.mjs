import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { collections, inspectSource, patchSource } from '../scripts/content/source.mjs';

const entries = kind => readdirSync(collections[kind].path)
  .filter(name => name.endsWith('.njk'))
  .map(name => readFileSync(collections[kind].path + '/' + name, 'utf8'));

test('each original film and sponsor survives a no-op and an isolated field change', () => {
  for (const [kind, count] of [['films', 33], ['sponsors', 11]]) {
    const files = entries(kind);
    assert.ok(files.length >= count);
    for (const source of files) {
      const data = inspectSource(kind, source);
      assert.equal(patchSource(kind, source, structuredClone(data)), source);
      const key = kind === 'films' ? 'backgroundcolor' : 'tier';
      const value = kind === 'films' ? 'Aqua' : data.tier === 'partner' ? 'sponsor' : 'partner';
      const after = patchSource(kind, source, { ...data, [key]: value });
      assert.equal(after.replace(key + ': "' + value + '"', key + ': ' + data[key]), source);
    }
  }
});

const film = readFileSync('src/extrapages/films/border-wall-construction-2020.njk', 'utf8');
test('nested rich edits preserve the next filmmaker, protected fields, comments and body', () => {
  const source = film.replace('title:', '# Preserve me\nextra: 0012\ntitle:') + '{% include "example" %}\n';
  const data = inspectSource('films', source);
  assert.equal(data.extra, undefined);
  assert.equal(data.layout, undefined);
  data.authors[0].bio = '<p>New <em>text</em> with <a href="https://example.org/">a link</a>.</p>';
  const result = patchSource('films', source, data);
  assert.ok(result.includes('# Preserve me\nextra: 0012'));
  assert.equal(result.slice(result.indexOf('  - name: Julie')), source.slice(source.indexOf('  - name: Julie')));
  assert.match(inspectSource('films', result).authors[0].bio, /<em>text<\/em>/);
  data.authors.reverse();
  const reordered = patchSource('films', source, data);
  assert.equal(inspectSource('films', reordered).authors[0].name, data.authors[0].name);
  assert.equal(patchSource('films', reordered, inspectSource('films', reordered)), reordered);
});

test('block scalars, unknown fields, empty strings, CRLF and the following keys survive', () => {
  const source = film.replace(/artistStatement: .+/, 'artistStatement: |\n  Original\n  Second')
    .replaceAll('\n', '\r\n');
  const data = inspectSource('films', source);
  data.artistStatement = '<p>New <strong>statement</strong></p>';
  const output = patchSource('films', source, data);
  assert.ok(output.endsWith(source.slice(source.indexOf('year:'))));
  assert.ok(!output.includes('Original'));
  assert.ok(!/(?<!\r)\n/.test(output));
});

test('reject attempts to change hidden fields, add active markup, or escape media roots', () => {
  const base = inspectSource('films', film);
  for (const change of [{ layout: 'other' }, { image: '/img/films/../example.png' },
    { year: ['2035'] }, { title: '{{ metadata }}' }, { youtubeId: '" onload=' },
    { artistStatement: '<script>alert(1)</script>' }, { artistStatement: '<a href="javascript:x">x</a>' },
    { authors: [{ name: 'New', bio: '<img src=x onerror=alert(1)>' }] }]) {
    assert.throws(() => patchSource('films', film, { ...base, ...change }), JSON.stringify(change));
  }
  assert.throws(() => inspectSource('films', film.replace('title:', 'title: Other\ntitle:')));
  const source = entries('sponsors')[0];
  const data = inspectSource('sponsors', source);
  for (const url of ['javascript:x', 'https://example.org/" onload="', 'file:///etc/hosts']) {
    assert.throws(() => patchSource('sponsors', source, { ...data, url }));
  }
});

test('local drafts support new films, author updates, staged uploads and title safeguards', async t => {
  const { mkdtemp, readFile, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { workspace } = await import('../scripts/content/workspace.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'fronteras-model-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const w = workspace(dir);
  await assert.rejects(w.upload('films', Buffer.from('<svg/>')), /PNG/);
  const image = await w.upload('films', await readFile('src/_includes/img/films/coyote.jpg'));
  const data = { title: 'Example', image, authors: [{ name: 'One' }], year: ['2023'] };
  const start = w.record('films/example');
  const saved = await w.act({ ...start, op: 'save', data });
  assert.equal(saved.sha, null);
  const next = await w.act({ ...saved, op: 'save', data: { ...saved.draft.values, year: ['2025'] } });
  assert.equal(next.draft.values.authors[0].name, 'One');
  await assert.rejects(w.act({ ...next, op: 'publish' }), /Preview/);
  await w.act({ ...next, op: 'discard' });
  assert.ok(!w.catalog().items.find(r => r.id === start.id));
  const again = await w.act({ ...start, op: 'save', data });
  assert.equal(again.draft.values.title, 'Example');
  await assert.rejects(w.act({ ...w.record('films/new-film'), op: 'save', data: { ...data, title: 'Coyote' } }), /already in use/);
  const old = w.record('films/coyote');
  const draft = await w.act({ ...old, op: 'save', data: { ...old.data, title: 'Different Title' } });
  const path = join(w.repo, 'src/extrapages/films/coyote.njk');
  await writeFile(path, (await readFile(path, 'utf8')).replace('Dusty Deen', 'New credit'));
  assert.ok(w.record(old.id).stale);
  await assert.rejects(w.act({ ...draft, op: 'save', data: old.data }), /source or draft changed/);
  assert.equal(w.record(old.id).draft.values.title, 'Different Title');
});
