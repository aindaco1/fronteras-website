import { execFileSync, execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync, readFileSync, readdirSync, mkdirSync, renameSync, writeFileSync, lstatSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { promisify, isDeepStrictEqual as same } from 'node:util';
import sharp from 'sharp';
import { collections, inspectSource, patchSource, check, locationFor, imagePattern, empty, mediaRoots } from './source.mjs';
import film from '../../src/extrapages/films/films.11tydata.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const read = file => readFileSync(file, 'utf8');
const cli = promisify(execFile);
const conflict = 'The source or draft changed. Compare your edits with the current version before continuing.';

export function workspace(folder) {
  const base = resolve(folder);
  const repo = join(base, 'local');
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args],
    { cwd: repo, encoding: 'utf8', maxBuffer: 2 ** 22 }).trimEnd();
  if (!existsSync(repo)) {
    execFileSync('git', ['clone', '--quiet', '--no-local', '--depth=1', '--no-tags', process.cwd(), repo]);
    git('remote', 'remove', 'origin');
  }
  check(!lstatSync(repo).isSymbolicLink() && existsSync(join(repo, '.git')) && !git('remote'),
    'Only the isolated review repository is allowed.');
  const snapshots = new Map();
  const staged = join(base, 'media');
  const mediaPath = path => join(repo, 'src/_includes', path);
  const reviewPath = path => join(staged, path);
  const records = kind => readdirSync(join(repo, collections[kind].path))
     .filter(file => file.endsWith(collections[kind].extension))
    .map(file => kind + '/' + file.slice(0, -collections[kind].extension.length));
  const files = id => {
    const { kind, slug, path } = locationFor(id);
    return { kind, slug, path, file: join(repo, path), state: join(base, kind + '-' + slug + '.json') };
  };
  function record(id) {
    const { file, state, kind } = files(id);
    if (existsSync(file)) check(lstatSync(file).isFile(), 'Unsupported content path.');
    const saved = existsSync(state) ? JSON.parse(read(state)) : null;
    const source = existsSync(file) ? read(file) : null;
    const sha = source === null ? null : hash(source);
    const data = source === null ? {} : inspectSource(kind, source);
    const draft = saved?.draft;
    return { id, sha, data, revision: (source || draft) ? saved?.revision || null : null, draft, updatedAt: saved?.updatedAt,
      stale: !!draft && draft.sha !== sha, canRestore: !!saved?.previous };
  }
  function library(kind) {
    return [mediaPath, reviewPath].flatMap(path => {
      const dir = path('/img/' + kind);
      return existsSync(dir) ? readdirSync(dir).map(f => '/img/' + kind + '/' + f).filter(f => imagePattern.test(f)) : [];
    });
  }
  function catalog() {
    const ids = new Set(Object.keys(collections).flatMap(records));
    for (const filename of readdirSync(base).filter(f => /^(films|sponsors|installations|posts)-.*\.json$/.test(f))) {
      ids.add(filename.slice(0, -5).replace('-', '/'));
    }
    return { collections, media: [...new Set(Object.keys(collections).flatMap(mediaRoots))].flatMap(library),
      items: [...ids].map(record).filter(r => r.sha || r.draft) };
  }

  async function upload(kind, bytes, folder = mediaRoots(kind)[0]) {
    check(Object.hasOwn(collections, kind) && mediaRoots(kind).includes(folder) && bytes.length <= 8 * 1024 * 1024, 'Choose an image under 8 MB.');
    const image = sharp(bytes, { limitInputPixels: 24000000 });
    const info = await image.metadata().catch(() => null);
    check(['png', 'jpeg', 'webp'].includes(info?.format) && !info.pages, 'Choose a still PNG, JPEG or WebP image.');
    await image.stats();
    const path = '/img/' + folder + '/' + hash(bytes).slice(0, 20) + '.' + info.format;
    const dest = reviewPath(path);
    mkdirSync(dirname(dest), { recursive: true });
    if (!existsSync(dest)) writeFileSync(dest, bytes, { flag: 'wx' });
    return path;
  }

  function save(id, before, draft, prior) {
    const { state } = files(id);
    const revision = randomUUID();
    const payload = { revision, draft, updatedAt: new Date().toISOString(),
      previous: prior ?? (before.canRestore ? JSON.parse(read(state)).previous : null) };
    writeFileSync(state + '.tmp', JSON.stringify(payload), { mode: 0o600 });
    renameSync(state + '.tmp', state);
    return record(id);
  }

  function target(current, values) {
    const { kind, file } = files(current.id);
    const old = current.sha ? read(file) : empty(kind);
    // Filmmaker positions are relative to the last version the editor saw.
    const baseSource = current.draft && !current.stale ? current.draft.source : old;
    const source = current.sha && same(values, current.data) ? old : patchSource(kind, baseSource, values);
    const data = inspectSource(kind, source);
    const uploads = [];
    const images = values => collections[kind].fields.filter(f => f.type === 'image').flatMap(f => values[f.name] || []);
    for (const path of images(data)) {
      if (images(current.data).includes(path)) continue;
      check(imagePattern.test(path), 'Invalid image.');
      if (!existsSync(mediaPath(path))) {
        check(existsSync(reviewPath(path)), 'Image unavailable. Pick another file.');
        uploads.push(path);
      }
    }
    if (kind === 'installations' && data.filmsScreened) {
      const titles = new Set(records('films').map(id => record(id).data.title));
      check(data.filmsScreened.every(t => titles.has(t)), 'Choose existing films.');
    }
    const detail = kind === 'films' || kind === 'installations';
    const url = detail ? film.eleventyComputed.permalink(data) :
      kind === 'posts' ? '/posts/' + files(current.id).slug + '/' : null;
    let warning = '';
    if (detail) {
      check(/^\/[\w-]+\/$/.test(url), 'Choose a title with a valid page address.');
      if (current.sha && data.title !== current.data.title) {
        warning = 'Changing a film or installation title requires review of its URL and installation links. Keep the current title to publish.';
      }
      if (!current.sha || warning) {
        const taken = ['films', 'installations'].flatMap(records).some(id => id !== current.id &&
          film.eleventyComputed.permalink(record(id).data) === url);
        check(!taken && (current.sha && url === film.eleventyComputed.permalink(current.data) ||
          !existsSync(join('docs', url, 'index.html'))), 'That page address is already in use.');
      }
    }
    return { source, data, uploads: [...new Set(uploads)], url, warning };
  }

  async function render(current, change) {
    const head = git('rev-parse', 'HEAD');
    const tmp = await mkdtemp(join(base, 'preview-'));
    try {
      for (const path of ['src', '_11ty', 'scripts/content/ui', '.eleventy.js', '.eleventyignore', 'package.json', '.nojekyll', 'CNAME']) {
        await cp(join(repo, path), join(tmp, path), { recursive: true, mode: constants.COPYFILE_FICLONE });
      }
      // Use the stylesheet that the preview server serves under its content hash.
      await cp('src/_includes/css/index.css', join(tmp, 'src/_includes/css/index.css'));
      for (const path of ['node_modules', 'shared']) await symlink(resolve(path), join(tmp, path), 'dir');
      await writeFile(join(tmp, files(current.id).path), change.source);
      for (const path of change.uploads) await cp(reviewPath(path), join(tmp, 'src/_includes', path));
      await cli(process.execPath, [resolve('node_modules/@11ty/eleventy/cmd.cjs'), '--quiet'], {
        cwd: tmp, timeout: 30000, env: { PATH: process.env.PATH, ELEVENTY_ENV: 'production', SPONSOR_FORMS: 'true' }
      });
      const filmPage = change.url;
      const kind = files(current.id).kind;
      const listing = kind === 'sponsors' ? 'sponsor' : kind;
      const pages = filmPage ? [[kind === 'films' ? 'Film page' : 'Detail page', filmPage]] : [];
      if (['films', 'sponsors'].includes(kind)) for (const year of ['2025', '2023']) pages.push([year, '/' + listing + (year === '2023' ? '-2023' : '') + '/']);
      const html = await Promise.all(pages.map(([, path]) => readFile(join(tmp, 'docs', path, 'index.html'), 'utf8')));
      const key = randomUUID();
      snapshots.set(key, { id: current.id, revision: current.revision, sha: current.sha,
        digest: hash(change.source), head, html });
      if (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value);
      return { key, pages, warning: change.warning, source: change.source, original: current.sha ? read(files(current.id).file) : '' };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  let building = false;
  async function act({ id, sha, revision, op, data, key }) {
    const current = record(id);
    if (!sha && !revision && (current.sha || current.revision)) {
      check(false, 'This name is already in use.');
    }
    const { file, state, kind, path } = files(id);
    check(current.revision === revision && current.sha === sha, conflict, 409);
    if (op === 'discard') return save(id, current, null);
    if (op === 'restore') {
      check(current.canRestore && !current.draft, 'Discard the pending draft first.');
      const source = JSON.parse(read(state)).previous;
      return save(id, current, { sha, source, values: inspectSource(kind, source), restore: true });
    }
    check(!current.stale || op === 'resolve', conflict, 409);
    if (op === 'resolve' || op === 'save') {
      check(data && typeof data === 'object' && !Array.isArray(data), 'Invalid draft.');
      const change = target(current, data);
      return save(id, current, hash(change.source) === sha ? null : { sha, values: change.data, source: change.source });
    }
    const draft = current.draft;
    const change = target(current, draft?.values || current.data);
    if (op === 'preview') {
      check(!building, 'Another preview is building. Please retry.', 409);
      building = true;
      try { return await render(current, change); }
      finally { building = false; }
    }
    const snapshot = snapshots.get(key);
    check(op === 'publish' && draft && snapshot?.id === id && snapshot.revision === revision &&
      snapshot.sha === sha && snapshot.digest === hash(change.source) && snapshot.head === git('rev-parse', 'HEAD'),
      'Preview this draft again before publishing.', 409);
    check(!change.warning, change.warning);
    check(!git('status', '--porcelain', '--untracked-files=no'), 'Local copy has other edits. Check the revision.', 409);
    const paths = [path];
    for (const img of change.uploads) {
      mkdirSync(dirname(mediaPath(img)), { recursive: true });
      writeFileSync(mediaPath(img), readFileSync(reviewPath(img)), { flag: 'wx' });
      paths.push('src/_includes' + img);
    }
    const prior = current.sha ? read(file) : null;
    writeFileSync(file, change.source, { flag: current.sha ? 'w' : 'wx' });
    git('add', '--', ...paths);
    git('-c', 'user.email=preview@example.test', '-c', 'user.name=Local review', 'commit',
      '--no-gpg-sign', '--quiet', '-m', 'Review ' + id, '--', ...paths);
    snapshots.delete(key);
    return { ...save(id, current, null, prior), commit: git('rev-parse', '--short', 'HEAD') };
  }
  return { repo, record, catalog, act, upload,
    html: (key, n) => snapshots.get(key)?.html[n],
    image: path => imagePattern.test(path) && [mediaPath(path), reviewPath(path)].find(existsSync) };
}
