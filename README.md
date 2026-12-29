# QuickMax

QuickMax is a customer-facing virtual-number and digital-services platform.

## Project layout

- `src/index.js` — Cloudflare Worker API, authentication checks, wallet, payments, orders, 5SIM integration, refunds, and scheduled refund processing.
- `public/index.html` — customer web application and admin interface.
- `public/sw.js` — service worker and app-shell cache.
- `public/manifest.webmanifest` — installable PWA metadata.
- `public/icons/icon.svg` — app icon.
- `supabase/*.sql` — database functions, permissions, and deposit/refund migrations.
- `wrangler.toml` — Cloudflare Worker and static asset configuration.

## Deployment

The Cloudflare Worker is named `quickmax-new`. Its entry point is `src/index.js`; static files are served from `public/` through the `ASSETS` binding.

Deployments are connected to the GitHub `main` branch. A successful GitHub commit does not by itself prove that Cloudflare has deployed it. Confirm the latest deployment in Cloudflare before testing the live site.

## Important configuration

Set private supplier, payment, and database credentials as Cloudflare Worker secrets or environment variables. Never put private keys in `public/` or in browser JavaScript. The Supabase publishable/anon key may be used in the browser with correctly configured database policies.

## Operational safeguards

- Keep wallet credits and refunds server-side.
- Keep owner/admin authorization server-side.
- Do not remove or change payment, order, supplier, or refund logic without testing the related workflow.
- The optional receipt OCR library is loaded only when an administrator starts a receipt scan.
