# Festival editor guide

Open [Admin](https://fronterasmicrofilm.com/admin/), enter your email
and complete Turnstile. Open the one-time email link within 15 minutes to open [Content](https://fronterasmicrofilm.com/admin/forms/content/).
For inquiries, recipients and branded notifications, use [Forms](FORMS.md).
Sign out from **Account** on shared devices.

The festival owner can add or revoke admins in **Account**. Added admins
can manage forms and publish content. Share the sign-in page with them
directly. Adding an address does not send an invitation.

## Edit and publish

1. Choose a collection. Search by name or title, or filter by year where
   available. Open an entry or start a new one. Check the spelling of new
   titles before saving because the dashboard uses them for filenames.
2. **Save draft** keeps work private. **Undo edits** goes back to your last
   save. **Discard draft** removes the saved changes. Save before closing
   the tab. If another editor has saved work, compare both versions before
   choosing which one to keep.
3. **Preview** saves any changes. Check the text, phone view, images and
   changed fields. The online preview shows editorial content. Use the
   local preview for the page layout, listings and surrounding legacy markup.
4. **Publish** and confirm only when the draft and media are ready for the
   public website and its public Git history. Reopen Preview if more than
   15 minutes have passed. The approval applies to that revision alone.
5. Reload to check progress. Approval requests a build immediately. A scheduled
   check picks up missed approvals every 15 minutes. Scheduling and site builds can take longer. Check
   [Actions](https://github.com/aindaco1/fronteras-website/actions) and
   open the public page and listing after deployment. If the entry needs
   review, check its fields and artwork before trying again. For a stuck
   publication or a live correction, contact the maintainer with the entry
   name. Keep private drafts and submission details out of public issues.

## Films

Choose a festival year and a landscape still. Add each filmmaker with
their full name, Instagram handle without `@`, and biography. Use the arrows
to set credit order. Select text to format a biography or artist statement
and add links. Paste a YouTube link or its eleven-character ID. Use **Preview on YouTube** to check the clip before publishing. Use
a transparent PNG for a laurel. Check contrast between the navigation
logo, page background and artwork.

## Installations

Choose a hero image, description, background, year and filmmaker credits.
Show all films or filter the list to select individual screenings. Checked titles stay visible when you filter. For a custom background, use the color swatch or type six hex digits without the #.
Publish new films first. Add gallery images in viewing order. Older gallery
paths continue to work. Changes to existing film and installation titles,
deletions and new festival years need a maintainer to check links, redirects,
screenings and year-specific listings.

## Sponsors

Enter the organization name, HTTPS website, logo, years and tier. Organizers
appear first, followed by partners and then sponsors. Check the logo on
both light and dark backgrounds, and verify the link after publication.

## Posts

Give the post a descriptive title, a short summary for search and sharing
(up to 160 characters), and a publication date and time. The picker preserves seconds and the clock time you enter. Choose a tag from the menu or use **Other** for a custom tag. Check the
navigation logo, header image and any social override. The editor shows
editable prose in order and preserves embedded code, galleries and complex
markup. Ask a maintainer to change those sections. A future date alone
does not schedule publication.

## Media library

Choose an image in the field's library or upload a still JPEG, PNG or WebP
up to 8 MB and 24 megapixels. Only use cleared artwork. Remove private
metadata before upload. Original files are public once published. Unused
staged uploads can expire after seven days. The build prepares optimized
copies. Keep the original website paths.

| Field | Website folder |
| --- | --- |
| Film still or laurel | `/img/films/` |
| Installation hero | `/img/sketches/` |
| Installation gallery | `/img/installations/` |
| Sponsor logo | `/img/sponsors/` |
| Post artwork | `/img/blog/` |

### Image Size Quick Reference

Use these shared preparation targets before uploading. The file size targets are editorial guidance; they are not all enforced by the CMS form.

| Type | Dimensions | File Size Target | Format |
| --- | --- | --- | --- |
| Film Still | At least 1920px wide, landscape | Under 500KB | JPG |
| Installation Hero | At least 1920px wide, landscape | Under 500KB | JPG |
| Installation Gallery | At least 1200px on longest side | Under 300KB each | JPG |
| Sponsor Logo | 400-500px square, or horizontal with similar height | Under 200KB | PNG (transparent) |
| Post Header | 1600×900px (16:9) | Under 350KB | JPG or PNG |
| Laurel Badge | Variable | Under 100KB | PNG (transparent) |

## Local content review

Follow [local setup](DEVELOPMENT.md#local-content-dashboard), then open
[Content on this computer](http://127.0.0.1:18806/admin/content/). Local
drafts stay in a separate copy. Preview builds the site with external
links, scripts and submissions restricted. **Publish locally** commits to
that copy only. **Restore previous version** prepares a draft for review
and another local publication. Local changes never sync to production.
