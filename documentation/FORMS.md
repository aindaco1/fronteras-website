# Sponsor inquiries

The festival owns its form, English copy, inbox and delivery. Open **Content** in
the dashboard for [festival publishing](CMS-GUIDE.md). Form settings and
entries are separate from editorial drafts. Keep the shared Turnstile
widget within the available column at its natural width, including on a phone. No Community login, D1 binding, admin address or
secret is shared. Form Core validates the English schema and returns only
public fields. Worker Core provides Turnstile, email preparation, response limits
and retry helpers. Admin Shell supplies responsive widget sizing and the multi-email input.

## Dashboard tabs

Choose **Forms** in the dashboard to open [Edit form](https://fronterasmicrofilm.com/admin/forms/#edit).
Use **Inbox** to read inquiries. Links in submission emails still open the
[inbox](https://fronterasmicrofilm.com/admin/forms/) directly. Switching between
these tabs keeps unsaved edits. Save a draft before leaving Forms or reloading.

**Preview** follows your edits. Expand it on phones. **Version history** lets
you restore a published version as a private draft. The public form changes
only when you publish or change its availability.

## Local review

Install the pinned submodule and root dependencies as described in
[DEVELOPMENT.md](DEVELOPMENT.md), then run the following.

```sh
npm ci --prefix workers/forms
npm run preview:forms
```

Open [Sponsor](http://127.0.0.1:18806/sponsor/) and
[Forms](http://127.0.0.1:18806/admin/forms/#edit). Choose **Open local admin**.
Only loopback with the local preview configuration issues a review cookie.
Use synthetic data. Miniflare starts with temporary D1, a fictional festival
admin and simulated verification. Outbound mail is blocked. Restarting
discards everything. `FORMS_PORT` changes the port.

- Name and email are required. Message remains optional. The editor allows
  extra short and long questions. Publish opens intake. Pause stops submissions.
  A draft or a restored version remains private until published.
- **Send submissions to** defaults to `alonso@dustwave.xyz`. Enter or paste
  up to five addresses. Clear the list for inbox-only collection. Each gets
  a separate notice on new submissions after publication. Removing a recipient
  stops future attempts. Only authorized festival admins can open the inbox.
- Choose **Include in email** on each question and publish. Name, email and
  message start selected. New custom questions start unchecked. Blank answers
  are omitted. Clear all fields to send only the reference and inbox link.
  The visitor's email still supplies Reply-To. The private inbox keeps the
  complete submission with the original labels.
- Both plain text and festival-branded HTML use the same selected answers.
  The Worker freezes both parts
  before the first attempt, so retries retain their original content.
  The scheduler removes responses and queued mail after 90 days. Backups
  and mailbox retention are separate. Delivery status `accepted` records a
  provider receipt. Reconcile `uncertain` jobs before attempting another send.
- No JavaScript, failed API loads or blocked verification leave the festival
  contact email available. The browser never retries through another provider.

## Recipient rollback

Before reverting the Worker, hold delivery and restore the original single
address and legacy opt-in definition from the pre-upgrade backup. Retain
the expanded queue table and entry history. Review any remaining multi-address
jobs before re-enabling delivery. A page-only rollback can keep the new Worker.

## Before enabling the site

1. Publish and verify the Platform revision in the [pin test](../tests/platform.test.mjs)
   first. Branded notices use Worker Core 0.26.0. Roll back the Worker and its
   matching dependency pin together. Leave existing mail jobs intact.
2. Confirm the site origin, the contact address from site metadata, festival
   administrators and 90-day policy. Bind an independent `FORMS_DB` in the
   Worker configuration. Apply `0001_sponsor.sql` to empty databases. Back up
   existing storage, then apply `0002_recipients.sql` before the Worker update.
   This keeps existing jobs, leases and provider keys and changes the unique
   constraint to one job per entry and address.
   Apply `0003_email_fields.sql` with the updated Worker to publish the three
   built-in fields for the active form with the original single recipient,
   no pending draft and no existing field choices. Review any skipped form
   in the editor. To undo, restore the previous version and publish it.
   Apply `0004_content.sql` before upgrading the combined Worker, including
   for scheduled cleanup. See [publishing setup](DEVELOPMENT.md#festival-publishing).
   The checked-in config
   omits the production database ID, routes, administrator list and credentials.
3. Route `/api/forms/*`, `/admin/forms*` and `/v1/admin/*` on the festival
   host to the Worker. Keep `/admin/`, `/admin/enter/` and the sponsor endpoint
   public. Set the `FESTIVAL_OWNER` secret independently of the notification
   recipients. Sign-in checks the `fronteras_admin` Turnstile action and
   sends a one-use link through Resend. Links expire after 15 minutes.
   Sessions expire after 12 hours. The Worker checks grants on each request.
   Apply the auth migration before switching routes. When rolling back to a
   release that relied on Access, restore the previous edge protection first.
4. Configure `TURNSTILE_SITE_KEY` and secret `TURNSTILE_SECRET_KEY` for this
   hostname. The [server check](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
   requires action `sponsor`. Choose an authenticated `FORM_FROM`
   and the `RESEND_API_KEY` secret. Preserve the existing `FORM_TO` for old
   versions with notices enabled. Old opt-outs remain inbox only. Review the
   recipient list in the editor and publish to store it on the form.
   Keep `MODE` unset. Hold `FORM_EMAILS_ENABLED` off until routing and queued
   jobs have been reviewed. Check the scheduled trigger and controlled delivery.
5. Rehearse with isolated storage. Enable `SPONSOR_ADMIN=true` first, keeping
   `SPONSOR_FORMS` off. Use the festival dashboard to publish the reviewed
   starter. Check the public projection and verify anonymous inbox denial.
   Confirm both the public fallback and private dashboard before setting
   `SPONSOR_FORMS=true`. Check the normal URL after cache refresh.

## Rollback

Keep `SPONSOR_ADMIN=true`. Unset only `SPONSOR_FORMS` and rebuild to restore the original Formspree
action. Pause new intake in the dashboard. Keep private access, the
database, and scheduled expiry for existing entries. Hold notifications if
routing is uncertain. To roll back the dependency too, restore the original
commit, consumer pin test and lockfiles together after preserving Worker access.
