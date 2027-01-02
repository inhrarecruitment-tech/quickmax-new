import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync("src/index.js", "utf8");
const refundSql = readFileSync("supabase/instant_refund_quickmax_order.sql", "utf8");

test("shared operator quotes do not require customer authentication", () => {
  const start = worker.indexOf('url.pathname === "/api/5sim/prices"');
  const end = worker.indexOf("\n      }", start);
  const route = worker.slice(start, end);
  assert.ok(start >= 0 && end > start, "shared quote route exists");
  assert.match(route, /getQuotes\(country, env\)/);
  assert.doesNotMatch(route, /getUser\(/);
});

test("virtual-number purchase requires an authenticated customer", () => {
  const start = worker.indexOf("async function createVirtualNumber");
  const body = worker.slice(start, worker.indexOf("\nasync function getOrder", start));
  assert.ok(start >= 0, "purchase handler exists");
  assert.match(body, /const user = await getUser\(request, env\)/);
  assert.match(body, /await getQuotes\(countryCode, env\)/);
  assert.match(body, /operatorQuote\.availableCount < 1/);
  assert.match(body, /Math\.abs\(operatorQuote\.priceGhs - expectedPriceGhs\) > 0\.01/);
});

test("customer cancellation enforces 90 seconds and prevents refund after SMS", () => {
  const start = worker.indexOf("async function cancelOrder");
  const end = worker.indexOf("\nasync function scheduledRefunds", start);
  const body = worker.slice(start, end);
  assert.ok(start >= 0 && end > start, "cancellation handler exists");
  assert.match(body, /if \(order\.sms_code\)/);
  assert.match(body, /ageMs < 90_000/);
  assert.match(body, /CUSTOMER_CANCEL_REQUESTED/);
  assert.match(body, /rpc\/refund_quickmax_order/);
});

test("customer refund response schedules supplier cancellation and notification in background", () => {
  const start = worker.indexOf("async function cancelOrder");
  const end = worker.indexOf("\nasync function scheduledRefunds", start);
  const body = worker.slice(start, end);
  assert.ok(start >= 0 && end > start, "cancellation handler exists");
  assert.match(body, /const followUp = Promise\.allSettled\(/);
  assert.match(body, /ctx\.waitUntil\(followUp\)/);
  assert.ok(body.indexOf("refunded_at") < body.indexOf("ctx.waitUntil(followUp)"));
});

test("automatic ten-minute refund performs a final supplier refresh first", () => {
  const start = worker.indexOf("async function scheduledRefunds");
  const end = worker.indexOf("\nexport default", start);
  const body = worker.slice(start, end);
  assert.ok(start >= 0 && end > start, "scheduled refund handler exists");
  const finalCheck = body.indexOf("await refreshSupplierOrder(order, env)");
  const refund = body.indexOf('"AUTO_CANCEL_10_MIN"');
  assert.ok(finalCheck >= 0 && refund > finalCheck, "supplier refresh precedes automatic refund");
  assert.match(body, /latest\.refunded_at \|\| latest\.sms_code/);
});

test("refund database function locks the order and credits at most once", () => {
  assert.match(refundSql, /FOR UPDATE/);
  assert.match(refundSql, /ON CONFLICT \(reference\) DO NOTHING/);
  assert.match(refundSql, /IF v_transaction_id IS NULL THEN RETURN false/);
  assert.match(refundSql, /GRANT EXECUTE ON FUNCTION public\.refund_quickmax_order[\s\S]*TO service_role/);
});

test("admin authorization is bound to the configured owner identity", () => {
  const start = worker.indexOf("async function getAdminUser");
  const end = worker.indexOf("\nasync function getAdminOverview", start);
  const body = worker.slice(start, end);
  assert.ok(start >= 0 && end > start, "admin authorization helper exists");
  assert.match(body, /userId !== QUICKMAX_OWNER_USER_ID/);
  assert.match(body, /userEmail !== QUICKMAX_OWNER_EMAIL/);
  assert.match(body, /configuredEmail !== QUICKMAX_OWNER_EMAIL/);
});
