# Development Guide

For developers maintaining the Fronteras website. See [CMS-GUIDE.md](CMS-GUIDE.md) for content editing and [CONTRIBUTING.md](../CONTRIBUTING.md) for documentation conventions.

## Local content dashboard

Use `npm ci`, `npm ci --prefix workers/forms` and `npm run preview:content` on
Node 24.22.1 or newer on the supported 24 line. This starts the sponsor
preview with an additional [Content view](http://127.0.0.1:18806/admin/content/).
The [editor walkthrough](CMS-GUIDE.md#local-content-review) covers drafts and
rollback. The dashboard is outside Eleventy's input directory. Its local
routes exist only when this launcher is used.

The first launch makes a shallow local clone from committed HEAD, removes
its remote and keeps review state under `.cache/content-review/`. The
`local/` checkout records test commits. Private draft files and staged images
live next to it. Subsequent launches reuse it. Before changing the baseline,
stop the server, preserve any work and move that directory aside. A fresh
launch starts from the new committed source. Never copy the review directory
into the published site.

## Festival publishing

The [schema](../scripts/content/collections.json) and `scripts/content/source.mjs`
own paths, fields and validation. Admin Shell 0.33.0 handles dashboard navigation, video links, direct sign-in, rich text and
source spans. Design Core supplies the select caret and editor bounds.
Git remains authoritative. Keep original YAML, body markup, old gallery
folders, nested credits and references intact. CI packages the editor,
catalog of public entries and image previews after media optimization.
Never place drafts, access lists or local review state in that artifact.

1. Preserve the [existing form settings](FORMS.md), routes, secrets and
   D1 binding. Record a recovery bookmark and apply the additive
   `0004_content.sql` and `0005_admin.sql` before updating the Worker.
   Bind `FESTIVAL_OWNER` as a secret for the single administrator who
   can grant or revoke access. A revocation clears the user's sessions.
   Test anonymous denial and recheck the public sponsor form.
2. Sign in at `/admin/` to open `/admin/forms/content/`. Its private API
   checks the session, current grant, request origin, CSRF token and revision.
   D1 stores drafts, staged images and an audit trail. Preview tokens last
   15 minutes and apply only to the same editor and revision.
3. `/api/forms/publications` accepts only a signed GitHub Actions identity
   for this repository, audience and main-branch publisher. The private
   Fronteras Festival Publishing app is installed only on this repository.
   Keep its ID, installation ID and PKCS8 signing key in the Worker secret
   `PUBLISHING_APP` as JSON fields `id`, `installation` and `key`. A publish
   approval requests a short-lived installation token for this repository
   and sends only a `festival-approved` event. The scheduled check remains
   available during rotation or an outage. Remove the secret to disable
   immediate dispatch. The
   check job reads the queue without logging drafts. A separate job with
   repository write permission validates one approved revision against
   its source digest, decodes media, builds, commits the selected files and
   pushes without force. It invokes the existing Pages workflow on main.
   Run **Publish approved festival content** manually to expedite a check.
4. Check both publication and deployment. A commit receipt alone does not
   confirm the public page. A rejected draft stays editable. For an
   interrupted push, rerun the publisher to reconcile its revision. For
   a committed change whose build failed, fix the build and rerun
   **Build and Deploy**. Revert a bad content commit in Git and redeploy.
5. To roll back the editor, pause the publication workflow, check any
   in-flight jobs, preserve D1, and revert the website and Platform pin
   together. Restore the matching Worker version. Leave the added tables
   intact. Edit via reviewed Git changes until the dashboard returns.
   GitHub Pages continues hosting the site independently of the retired
   Pages CMS configuration. Remove only this repository from the legacy
   app installation after narrowing the installation to the sites still using it.

## Sponsor form

See [FORMS.md](FORMS.md) for local review, Worker access, hosting and rollback.
The website keeps the original Formspree route until `SPONSOR_FORMS=true`.

## Local Setup

Use Node.js 24 to match the [GitHub Actions workflow](../.github/workflows/build-deploy.yml). From the repository root:

```bash
git submodule update --init --recursive
npm ci
npm start
```

The site is available at http://localhost:8080/ with Sass and Eleventy watching for changes. The development server writes lightweight generated pages to `dev/` and serves large passthrough assets directly from `src/`.

The metadata checks use LinkeDOM. The npm override in [package.json](../package.json)
replaces its `htmlparser2` 10 dependency with Eleventy's version 11 so both use
patched `domutils`. When LinkeDOM updates its parser, try removing the override,
refresh the lockfile, and verify with `npm ci`, `npm ls htmlparser2 domutils`,
`npm audit`, and `npm run build`.

The [development runner](../scripts/start.js) removes both `dev/` and `docs/` at startup and shutdown, including Ctrl-C and normal termination. Source files and compiled local CSS remain under `src/`.

## Commands and Output

Run these commands from the repository root. [package.json](../package.json) defines the scripts.

| Command | Behavior |
|---------|----------|
| `npm start` | Starts the local development server and manages generated-output cleanup |
| `npm run build` | Cleans output, compiles Sass, builds the production site, and runs local performance checks |
| `npm run sass` | Compiles `src/_includes/css/index.scss` to compressed `index.css` without a source map |
| `npm run clean` | Removes `dev/` and `docs/` |
| `npm run clean:artifacts` | Also removes generated browser reports and Jev captures/reports; keeps dependencies, fixtures, and baselines |
| `npm run test:performance` | Checks an existing production build in `docs/`; already included in `npm run build` |
| `npm run build:ci` | GitHub Actions only: builds, optimizes media, and validates the optimized output |
| `npm run test:performance:ci` | Checks an existing optimized build in `docs/`; included in `npm run build:ci` |
| `npm test` | Offline regression checks, including the immutable Platform pin and Jev controls |
| `npm run test:visual:container` | Compares an existing local build against reviewed desktop/mobile screenshots |
| `npm run test:jev` | Builds, runs offline/browser checks, and prepares a zero-network Jev preview |

`npm run build` leaves the generated `docs/` directory available for local inspection and retains original media formats. Both output directories are ignored by Git. Store maintained documentation in `documentation/`; `docs/` is the website artifact uploaded for deployment.

### CI Media Processing

[optimize-media.mjs](../scripts/optimize-media.mjs) refuses to run outside GitHub Actions. The workflow installs FFmpeg and caches optimized media in `.cache/media`.

After the production build, the optimizer:

- Converts referenced JPG and PNG files to WebP when the result is smaller.
- Transcodes referenced MP4 and WebM files to VP9/Opus WebM.
- Writes media under `/assets/img/` with content hashes in filenames, rewrites generated references, and removes the raw output `img/` directory.
- Preserves the original media in `src/`.

CI defaults can be adjusted with `MEDIA_IMAGE_QUALITY` (80), `MEDIA_VIDEO_CRF` (40), and `MEDIA_VIDEO_MAX_DIMENSION` (1280 pixels).

## Architecture

- **Static site generator:** Eleventy v3, configured in [.eleventy.js](../.eleventy.js).
- **Templates:** Nunjucks layouts and HTML processing; Liquid processing for Markdown. Page source formats include `.md`, `.njk`, `.html`, and `.liquid`.
- **Styling:** Sass, compiled from [index.scss](../src/_includes/css/index.scss).
- **CMS:** [Festival dashboard](#festival-publishing) with a versioned [collection schema](../scripts/content/collections.json).
- **Collections:** Posts in `src/posts/`, custom tags via [_11ty/getTagList.js](../_11ty/getTagList.js), and film, installation, and sponsor collections defined in `.eleventy.js`. Festival collections currently filter the 2023 and 2025 editions.
- **Site metadata:** [metadata.json](../src/_data/metadata.json); the configured domain is `fronterasmicrofilm.com`, also used in [CNAME](../CNAME) and the sitemap configuration.

### Source Map

| Location | Purpose |
|----------|---------|
| `src/_data/` | Shared metadata, navigation, and content data |
| `src/_includes/layouts/` | Base, page, post, film, installation, and redirect templates |
| `src/_includes/components/` | Shared navigation, header, footer, icons, and post-list components |
| `src/_includes/css/` | Sass source and compiled local CSS |
| `src/_includes/img/` | Original images, videos, and other downloadable media |
| `src/_includes/js/` | Browser scripts, including Colcade |
| `src/_includes/fonts/` | Local font assets; Roboto Mono is supplied by `@fontsource/roboto-mono` |
| `src/_includes/favicons/` | Favicons and related metadata |
| `src/posts/` | Blog posts in Markdown |
| `src/extrapages/films/` | Film entries in Nunjucks with YAML front matter |
| `src/extrapages/installations/` | Installation entries in Nunjucks with YAML front matter |
| `src/extrapages/sponsors/` | Sponsor entries in Nunjucks with YAML front matter |

The [base layout](../src/_includes/layouts/base.njk) provides the shared page shell; [film](../src/_includes/layouts/film.njk), [installation](../src/_includes/layouts/installation.njk), and [post](../src/_includes/layouts/post.njk) layouts render those content types.

Eleventy assigns content hashes to the compiled stylesheet, Colcade script, and four font files, and copies them under `/assets/`. It also passes through original media, favicons, `CNAME`, and `.nojekyll`. CI then fingerprints and optimizes media as described above.

The `imageDimensions` shortcode reads original image metadata using the existing
Sharp dependency and reserves space in film and installation grids. This prevents
lazy-image loading from changing Colcade's initial column assignments. It does
not modify media; optimization remains restricted to CI.

### Code Conventions

- Use two-space indentation, UTF-8, LF line endings, a final newline, and no trailing whitespace, as specified in [.editorconfig](../.editorconfig).
- Load Sass modules with `@use`. The compiler rejects deprecated Sass `@import` rules.
  Keep the cascade order in `index.scss` and load shared values with `@use "variables" as theme;`
  in each module that needs them. Use `math.div()` from `sass:math` for division.
- Use Luxon through the `readableDate` and `htmlDateString` filters. Format display dates as `dd LLL yyyy` in UTC.
- Reuse the existing layouts and components. Use Colcade for two-column masonry grids and initialize it inside `window.addEventListener('load', ...)`.
- When adding CMS fields, update `scripts/content/collections.json`, the relevant layout or collection logic, and the corresponding section of the CMS guide together. Check existing entries as well as newly created content. Adding a festival year also requires reviewing Eleventy's year-specific collections and the pages that consume them.

## Validation

For code, template, stylesheet, or content changes, run `npm run build` and inspect affected pages in the local browser. The build already runs [validate-performance.mjs](../scripts/validate-performance.mjs), which checks generated HTML and assets for:

- Hashed stylesheet and font references, the expected four local font files, and removal of retired external fonts and libraries.
- Homepage image-loading priorities and navigation-toggle markup.
- Deferred Colcade loading on the film and installation pages that use masonry.
- Existence of referenced core assets on the homepage and films page.

The CI check additionally requires fingerprinted media, verifies its referenced files, and rejects remaining raw media references or the raw `docs/img/` output directory. These are generated-output checks; inspect the rendered site to assess layout and interaction.

See [TESTING.md](TESTING.md) for screenshot comparisons, baseline review, the
optional CI workflow, and advisory Jev text checks. Normal builds remain offline;
Jev is never a substitute for a screenshot comparison or release verification.

For changes limited to repository documentation, check relative links, heading anchors, filenames, and `git diff --check`. These guides are outside Eleventy's `src/` input, so a website build is not needed solely to validate prose or documentation moves.

## Deployment

The [Build and Deploy workflow](../.github/workflows/build-deploy.yml) runs on pull requests targeting `main`, pushes to `main`, and manual dispatches. Pull requests build and validate without deploying. Pushes to `main` and manual dispatches also upload and deploy the generated `docs/` artifact to GitHub Pages.

The build job initializes the pinned Platform submodule, uses Node.js 24,
installs locked dependencies with `npm ci`, runs offline regression checks,
restores the media cache, installs FFmpeg, and runs `npm run build:ci`.

### Repository Settings

In repository **Settings → Pages**, use **GitHub Actions** as the source.

When Cloudflare integration is configured, set the repository variable `CLOUDFLARE_ENABLED` to `true` and provide the secrets used by the current workflow: `CLOUDFLARE_ZONE`, `CLOUDFLARE_EMAIL`, and `CLOUDFLARE_KEY`. Cache-rule synchronization also accepts `CLOUDFLARE_API_TOKEN` and prefers it when present; the purge action still uses the email/key secrets.

With Cloudflare enabled, the deploy job runs these steps after publishing to Pages:

1. [Synchronize cache rules](../scripts/sync-cloudflare-cache-rules.mjs) for the site's `/assets/` URLs, including one-year caching and immutable response headers.
2. Purge the Cloudflare cache.
3. [Verify production assets](../scripts/verify-production-assets.mjs) by fetching the live homepage and checking a hashed stylesheet, font, and image. Each asset must return successfully with the expected cache headers and reach a Cloudflare `HIT` on a repeat fetch.

The live verification script defaults to 36 attempts with five seconds between attempts. `PRODUCTION_VERIFY_ATTEMPTS` and `PRODUCTION_VERIFY_DELAY_MS` override those defaults. The read-only check can also be run manually against the configured production site:

```bash
node scripts/verify-production-assets.mjs
```

A successful local build establishes local output validity. Check the relevant workflow run for deployment results, and check the live site for published content. If a cache step fails after the Pages deployment succeeds, inspect that step separately: publication may already have completed. Cloudflare steps are skipped when its integration variable is not enabled.

The repository also retains [netlify.toml](../netlify.toml), configured to run the local production build and publish `docs/`. The deployment workflow described here uses GitHub Pages.

### Post-deployment cleanup

After the exact deployed commit passes the workflow and live verification,
preserve any needed live Jev evidence, then run `npm run clean:artifacts`.
Keep `node_modules/`, the pinned `shared/dust-wave-platform/` checkout, source
media, lockfiles, fixtures, and `tests/browser/baselines/` for local work. Keep
the matching Playwright image; do not prune other projects' containers or caches.
The next `npm run build` or `npm run test:jev` recreates generated output.

Fetch/prune remote-tracking references, then remove only branches whose work is
confirmed merged and which are not used by another worktree. Leave the checkout
on synchronized `main`. Untracked source files are not build output; inspect or
archive them before removing anything.

## Public sharing

Film, installation and post layouts use the same share component. Site Shell
builds the fallback links and enhances the canonical URL with native sharing,
copy and social destinations. Eleventy fingerprints each local script, icon
sprite and stylesheet. The existing page artwork remains the social preview.
