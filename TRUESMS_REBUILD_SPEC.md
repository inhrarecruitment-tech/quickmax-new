# QuickMax TrueSMS-Inspired Rebuild

This is a staging-only implementation plan. Do not merge this branch into main or deploy it to the production Cloudflare Worker without the owner's explicit approval.

## Reference scope

Recreate the publicly visible customer experience of https://truesms.online/ using QuickMax branding and original implementation. Do not copy TrueSMS source code, logos, proprietary artwork, or protected text.

Publicly visible product areas observed:
- Marketing/home page explaining temporary SMS verification numbers.
- Service catalogue (WhatsApp, Telegram, Facebook, Instagram, Google, TikTok, Discord, Uber are shown on the reference homepage).
- Country and service selection with live availability.
- Provider/server comparison before purchase.
- Wallet top-up and payment currency selection.
- Order page with incoming SMS/code display and order status.
- Order history/dashboard and wallet transaction history.
- Help centre, support, FAQ, terms, privacy and refund information.

## QuickMax integrations that must remain authoritative

- Cloudflare Worker API in src/index.js.
- Supabase email/password authentication and existing database policies.
- 5SIM supplier API and live stock/price responses.
- Existing Ghana-cedi wallet and manual Mobile Money deposit flow.
- Existing Paystack server-side verification integration.
- Server-side owner-only admin authorization.
- Existing support channels and PWA install configuration.

Do not move secrets into browser code. Do not fake inventory, provider options, prices, phone numbers, SMS codes, payment confirmations, or refunds. The UI must display only availability returned by the existing backend.

## Approved QuickMax order/refund policy (must not be replaced by the reference site's policy)

1. A purchase timestamp is recorded only after a successful order creation.
2. Customer cancellation is disabled for the first 90 seconds.
3. After 90 seconds, eligible customers can request cancellation.
4. On an eligible customer cancellation, credit the QuickMax wallet immediately and request supplier cancellation asynchronously.
5. Refund must be idempotent: at most one wallet credit per order, including retries and concurrent requests.
6. Automatically cancel and refund an eligible no-code order after 10 minutes, with a final supplier refresh immediately before refund.
7. Keep supplier cancellation status distinct from the customer wallet refund status.
8. Never remove a wallet refund solely because a supplier later rejects cancellation or delivers a late code.

## UX acceptance checklist

- Responsive layout for Android Chrome, iPhone Safari and desktop.
- Clear QuickMax header/navigation, wallet balance and sign-in state.
- Searchable service catalogue; no service is preselected.
- Country selector with flags and search.
- Marketplace lists live provider/operator choices and live prices from the backend.
- Clearly distinguish unavailable services/countries from purchasable ones.
- Checkout confirms selected service, country, provider and exact GHS amount before purchase.
- Successful purchase opens a dedicated order waiting page, not a generic dashboard.
- Waiting page shows number/order details, live status, SMS code when actually received, copy action, and the approved 90-second cancellation countdown.
- Orders, wallet, deposits, support and account pages remain functional.
- Admin controls remain separate from customer navigation and owner-authorized on the server.
- Avoid blank-page failures; provide a visible error/retry state if an API request fails.

## Safe delivery sequence

1. Keep this work on branch truesms-rebuild-staging.
2. Inspect and map existing frontend state, API routes and database contracts before modifying behavior.
3. Implement one isolated customer-facing stage at a time.
4. Run syntax/build checks and review changed files after each stage.
5. Test API contracts and user journeys with safe test data; never modify production customer balances or orders during tests.
6. Do not change main, Cloudflare production configuration, or production secrets without explicit approval.
