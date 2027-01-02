const API = "https://5sim.net/v1";
const PAYSTACK = "https://api.paystack.co";

const APP_ORIGIN = "https://quickmax-new.inhra-recruitment.workers.dev";

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000",
};

const corsHeaders = {
  ...securityHeaders,
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Vary": "Origin",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function secureAssetResponse(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" },
  });
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function countrySlug(code) {
  const map = {
    GB: "england", US: "usa", CA: "canada", DE: "germany", FR: "france",
    NL: "netherlands", BE: "belgium", ES: "spain",
    IT: "italy", PT: "portugal", PL: "poland",
    SE: "sweden", NO: "norway", FI: "finland",
    DK: "denmark", AT: "austria", CH: "switzerland",
    IE: "ireland", CZ: "czech", GR: "greece",
    RO: "romania", HU: "hungary",
  };
  return map[code];
}

const AFRICAN_COUNTRY_CODES = new Set(["DZ","AO","BJ","BW","BF","BI","CV","CM","CF","TD","KM","CG","CD","CI","DJ","EG","GQ","ER","SZ","ET","GA","GM","GH","GN","GW","KE","LS","LR","LY","MG","MW","ML","MR","MU","MA","MZ","NA","NE","NG","RW","ST","SN","SC","SL","SO","ZA","SS","SD","TZ","TG","TN","UG","ZM","ZW"]);

async function getFiveSimCountries() {
  const response = await fetch(`${API}/guest/countries`);
  if (!response.ok) throw new Error("Unable to load the 5SIM country directory.");
  const payload = await response.json();
  const entries = Array.isArray(payload) ? payload.map((item) => [item.slug || item.name || item.text_en, item]) : Object.entries(payload || {});
  return entries.map(([slug, item]) => {
    // 5SIM returns iso and prefix as objects, e.g. { "gb": 1 } and { "+44": 1 }.
    // Also accept string formats in case the provider changes its response.
    const firstKey = (value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.keys(value)[0] || ""
      : value;
    const rawCode = firstKey(item?.iso || item?.iso_code || item?.countryCode || item?.code || "");
    const code = String(rawCode || "").trim().toUpperCase();
    const name = String(item?.text_en || item?.name || item?.title || slug || "").trim();
    const rawDial = firstKey(item?.prefix || item?.phone_code || item?.dial_code || "");
    const dial = String(rawDial || "");
    return { code, name, dial, slug: String(slug).toLowerCase(), region: "International" };
  }).filter((item) => /^[A-Z]{2}$/.test(item.code) && item.name && !AFRICAN_COUNTRY_CODES.has(item.code)).sort((a, b) => a.name.localeCompare(b.name));
}

async function getFiveSimCountrySlug(countryCode) {
  const code = String(countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || AFRICAN_COUNTRY_CODES.has(code)) return null;
  const countries = await getFiveSimCountries();
  return countries.find((item) => item.code === code)?.slug || null;
}


const SERVICES = [
  "whatsapp", "telegram", "google", "openai", "paypal",
  "amazon", "uber", "signal", "discord", "tiktok",
];

function serviceName(id) {
  const names = {
    whatsapp: "WhatsApp",
    telegram: "Telegram",
    google: "Google / Gmail",
    openai: "OpenAI / ChatGPT",
    paypal: "PayPal",
    amazon: "Amazon",
    uber: "Uber",
    signal: "Signal",
    discord: "Discord",
    tiktok: "TikTok",
  };
  return names[id] || id;
}

function getPriceEntries(data, country, service) {
  const found = [];

  function walk(value, path = []) {
    if (!value || typeof value !== "object") return;

    if (
      !Array.isArray(value) &&
      value.cost !== undefined &&
      value.count !== undefined
    ) {
      const cost = Number(value.cost);
      const count = Number(value.count);

      if (
        Number.isFinite(cost) &&
        cost > 0 &&
        Number.isFinite(count) &&
        count >= 0
      ) {
        found.push({ cost, count, path });
      }
      return;
    }

    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, [...path, String(i)]));
    } else {
      for (const [key, v] of Object.entries(value)) {
        walk(v, [...path, key.toLowerCase()]);
      }
    }
  }

  walk(data);

  return found.filter((entry) => {
    const path = entry.path.join("/");
    return path.includes(country) && path.includes(service);
  });
}

const QUICKMAX_OWNER_USER_ID = "9d0e18fd-68fb-4e32-bdcd-41d6dfacea32";
const QUICKMAX_OWNER_EMAIL = "inhra.recruitment@gmail.com";

async function getAdminUser(request, env) {
  const user = await getUser(request, env);
  const userId = String(user.id || "").trim();
  const userEmail = String(user.email || "").trim().toLowerCase();
  const configuredEmail = String(env.QUICKMAX_ADMIN_EMAIL || "").trim().toLowerCase();

  if (
    userId !== QUICKMAX_OWNER_USER_ID ||
    userEmail !== QUICKMAX_OWNER_EMAIL ||
    configuredEmail !== QUICKMAX_OWNER_EMAIL
  ) {
    throw new Error("Administrator access is not authorized.");
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Admin data service is not configured.");
  return user;
}

async function getAdminOverview(request, env) {
  await getAdminUser(request, env);
  const tables = ["orders", "wallets", "wallet_transactions", "support_tickets"];
  const results = await Promise.all(tables.map(async (table) => {
    try { return [table, await db(env, table + "?select=*&limit=100")]; }
    catch (error) { return [table, { _error: error.message }]; }
  }));
  let customers = [], customersError = "";
  try {
    const response = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=100`, {
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.msg || payload.message || "Unable to load customers.");
    customers = payload.users || [];
  } catch (error) { customersError = error.message; }
  const data = Object.fromEntries(results);
  return json({
    success: true,
    customers: customers.filter((u) => u.id !== QUICKMAX_OWNER_USER_ID).map((u) => ({ id: u.id, email: u.email, full_name: String(u.user_metadata?.full_name || u.user_metadata?.name || u.user_metadata?.fullName || "").slice(0,160), phone: String(u.phone || u.user_metadata?.phone || "").slice(0,40), created_at: u.created_at, last_sign_in_at: u.last_sign_in_at, confirmed_at: u.confirmed_at })),
    customersError, orders: data.orders, wallets: data.wallets,
    wallet_transactions: data.wallet_transactions, support_tickets: data.support_tickets,
    note: "Latest 100 records per section. Read-only administrator view."
  });
}

async function searchAdminCustomers(request, env) {
  await getAdminUser(request, env);
  const url = new URL(request.url);
  const term = String(url.searchParams.get("q") || "").trim().toLowerCase();
  if (term.length < 2) return json({ success: true, customers: [] });
  const matches = [];
  for (let page = 1; page <= 100 && matches.length < 30; page++) {
    const response = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=100`, {
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.msg || payload.message || "Unable to search customers.");
    const users = payload.users || [];
    matches.push(...users.filter((u) => u.id !== QUICKMAX_OWNER_USER_ID && [u.email, u.id, u.user_metadata?.full_name, u.user_metadata?.name, u.user_metadata?.fullName].some((v) => String(v || "").toLowerCase().includes(term))).map((u) => ({
      id: u.id, email: u.email, full_name: String(u.user_metadata?.full_name || u.user_metadata?.name || u.user_metadata?.fullName || "").slice(0,160), phone: String(u.phone || u.user_metadata?.phone || "").slice(0,40), created_at: u.created_at, last_sign_in_at: u.last_sign_in_at, confirmed_at: u.confirmed_at
    })));
    if (users.length < 100) break;
  }
  const selected = matches.slice(0, 30);
  if (!selected.length) return json({ success: true, customers: [] });
  const ids = selected.map((u) => u.id);
  let wallets = [];
  try {
    wallets = await db(env, `wallets?select=user_id,balance&user_id=in.(${ids.join(",")})`);
  } catch (_) {}
  return json({ success: true, customers: selected.map((u) => ({
    ...u, balance: Number((wallets || []).find((w) => w.user_id === u.id)?.balance || 0)
  })) });
}

async function getAdminPrices(request, env) {
  await getAdminUser(request, env);
  const rows = await db(env, "qm2_price_overrides?select=country_code,service_id,operator,price_ghs,updated_at&order=country_code.asc,service_id.asc,operator.asc");
  return json({ success: true, overrides: rows || [] });
}

async function saveAdminPrice(request, env) {
  const owner = await getAdminUser(request, env);
  let body;
  try { body = await request.json(); } catch { throw new Error("Invalid request body."); }
  const countryCode = String(body.countryCode || "").trim().toUpperCase();
  const serviceId = String(body.serviceId || "").trim().toLowerCase();
  const operator = String(body.operator || "").trim().toLowerCase();
  const priceGhs = Number(body.priceGhs);
  if (!/^[A-Z]{2}$/.test(countryCode) || AFRICAN_COUNTRY_CODES.has(countryCode)) throw new Error("Choose a supported non-African country.");
  if (!SERVICES.includes(serviceId)) throw new Error("Choose a supported service.");
  if (!/^[a-z0-9_-]{1,40}$/.test(operator) || operator === "any") throw new Error("Choose a valid operator.");
  if (!Number.isFinite(priceGhs) || priceGhs <= 0 || priceGhs > 100000 || Math.round(priceGhs * 100) !== priceGhs * 100) {
    throw new Error("Enter a price from GH₵0.01 to GH₵100,000 with up to 2 decimal places.");
  }
  const rows = await db(env, "qm2_price_overrides?on_conflict=country_code,service_id,operator", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      country_code: countryCode, service_id: serviceId, operator,
      price_ghs: round2(priceGhs), updated_by: owner.id, updated_at: new Date().toISOString()
    })
  });
  return json({ success: true, override: rows?.[0] || null });
}

async function adjustCustomerWallet(request, env) {
  const owner = await getAdminUser(request, env);
  let body;
  try { body = await request.json(); }
  catch { throw new Error("Invalid request body."); }

  const targetUserId = String(body.targetUserId || "").trim();
  const direction = String(body.direction || "").trim();
  const reason = String(body.reason || "").trim();
  const requestId = String(body.requestId || "").trim();
  const amount = Number(body.amount);

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUserId)) {
    throw new Error("Select a valid customer account.");
  }
  if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) {
    throw new Error("Enter a valid amount with up to 2 decimal places.");
  }
  if (direction !== "credit" && direction !== "debit") {
    throw new Error("Choose credit or debit.");
  }
  if (reason.length < 5 || reason.length > 500) {
    throw new Error("Enter a reason between 5 and 500 characters.");
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new Error("Invalid adjustment request. Please try again.");
  }

  const reference = "QM-OWNER-ADJUST-" + requestId;
  const result = await db(env, "rpc/owner_adjust_wallet", {
    method: "POST",
    body: JSON.stringify({
      p_target_user_id: targetUserId,
      p_actor_user_id: owner.id,
      p_amount: amount,
      p_direction: direction,
      p_reason: reason,
      p_reference: reference
    })
  });

  return json({ success: true, adjustment: result });
}



async function notifyOwnerNewMomoDeposit(env, deposit, payment, user) {
  const apiKey = String(env.RESEND_API_KEY || "").trim();
  if (!apiKey) return;
  const amount = "GH₵ " + Number(payment.claimed_amount || 0).toFixed(2);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#172033"><h2>New QuickMax MoMo receipt</h2><p>A customer has submitted a payment receipt that requires manual review.</p><p><b>Claimed amount:</b> ${amount}<br><b>Network:</b> ${String(payment.network || deposit.network || "").toUpperCase()}<br><b>Customer:</b> ${String(user.email || "Signed-in customer")}<br><b>Request ID:</b> ${String(deposit.id)}</p><p>Sign in to QuickMax Master Admin to inspect the receipt and verify the actual incoming transfer. Do not approve based on the screenshot alone.</p><p><a href="https://quickmax-new.inhra-recruitment.workers.dev">Open QuickMax</a></p></div>`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL || "QuickMax Alerts <onboarding@resend.dev>",
      to: ["inhra.recruitment@gmail.com"],
      subject: "QuickMax: New MoMo deposit receipt submitted",
      html
    })
  });
  if (!response.ok) throw new Error("Email notification provider rejected the request: " + (await response.text()).slice(0,300));
}


function b64urlToBytes(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function bytesToB64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function joinBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
async function hkdf(secret, salt, info, length) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}
async function createVapidAuthorization(endpoint, env) {
  const publicKey = b64urlToBytes(env.VAPID_PUBLIC_KEY);
  const privateKey = b64urlToBytes(env.VAPID_PRIVATE_KEY);
  if (publicKey.length !== 65 || privateKey.length !== 32) throw new Error("VAPID keys are not configured correctly.");
  const jwk = {
    kty: "EC", crv: "P-256",
    x: bytesToB64url(publicKey.slice(1, 33)),
    y: bytesToB64url(publicKey.slice(33, 65)),
    d: bytesToB64url(privateKey), ext: true
  };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const audience = new URL(endpoint).origin;
  const encode = value => bytesToB64url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = encode({ typ: "JWT", alg: "ES256" }) + "." + encode({
    aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: "mailto:inhra.recruitment@gmail.com"
  });
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned)));
  return "vapid t=" + unsigned + "." + bytesToB64url(signature) + ", k=" + env.VAPID_PUBLIC_KEY;
}
async function encryptWebPush(subscription, payload) {
  const uaPublic = b64urlToBytes(subscription.p256dh);
  const authSecret = b64urlToBytes(subscription.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Invalid push subscription keys.");
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const serverKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, serverKeys.privateKey, 256));
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey));
  const keyInfo = joinBytes(new TextEncoder().encode("WebPush: info\0"), uaPublic, serverPublic);
  const ikm = await hkdf(shared, authSecret, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  const plain = joinBytes(new TextEncoder().encode(JSON.stringify(payload)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plain));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = serverPublic.length;
  return joinBytes(header, serverPublic, cipher);
}
async function sendWebPush(subscription, payload, env) {
  const body = await encryptWebPush(subscription, payload);
  const authorization = await createVapidAuthorization(subscription.endpoint, env);
  return fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/octet-stream",
      "Content-Encoding": "aes128gcm",
      "TTL": "86400",
      "Urgency": "high"
    },
    body
  });
}
async function registerPushSubscription(request, env) {
  const user = await getUser(request, env);
  let body;
  try { body = await request.json(); } catch { throw new Error("Invalid push subscription."); }
  const sub = body.subscription || {};
  const endpoint = String(sub.endpoint || "");
  const p256dh = String(sub.keys?.p256dh || "");
  const auth = String(sub.keys?.auth || "");
  if (!endpoint.startsWith("https://") || endpoint.length > 2048 || p256dh.length < 80 || auth.length < 20) {
    throw new Error("The browser returned an invalid push subscription. Please try again.");
  }
  await db(env, "quickmax_push_subscriptions?on_conflict=endpoint", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: user.id, endpoint, p256dh, auth, updated_at: new Date().toISOString() })
  });
  return json({ success: true, message: "This device is registered for QuickMax alerts." });
}
async function sendOwnerPushNotification(env, payload) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  let subscriptions = [];
  try {
    subscriptions = await db(env, "quickmax_push_subscriptions?user_id=eq." + encodeURIComponent(QUICKMAX_OWNER_USER_ID) + "&select=id,endpoint,p256dh,auth");
  } catch (error) {
    console.error("QuickMax push subscription lookup failed:", error.message);
    return;
  }
  await Promise.all((subscriptions || []).map(async sub => {
    try {
      const response = await sendWebPush(sub, payload, env);
      if (response.status === 404 || response.status === 410) {
        await db(env, "quickmax_push_subscriptions?id=eq." + encodeURIComponent(sub.id), { method: "DELETE" });
      } else if (!response.ok) {
        console.error("QuickMax push provider returned", response.status, (await response.text()).slice(0, 180));
      }
    } catch (error) {
      console.error("QuickMax push delivery failed:", error.message);
    }
  }));
}


async function sendCustomerPush(env, userIds, payload) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !userIds.length) return { accepted: 0, failed: 0 };
  const ids = userIds.map(id => encodeURIComponent(id)).join(",");
  const subs = await db(env, "quickmax_push_subscriptions?user_id=in.(" + ids + ")&select=id,user_id,endpoint,p256dh,auth");
  let accepted = 0, failed = 0;
  await Promise.all((subs || []).map(async sub => {
    try {
      const response = await sendWebPush(sub, payload, env);
      if (response.status === 404 || response.status === 410) {
        await db(env, "quickmax_push_subscriptions?id=eq." + encodeURIComponent(sub.id), { method: "DELETE" });
        failed++;
      } else if (response.ok) accepted++;
      else { failed++; console.error("Customer push provider returned", response.status); }
    } catch (error) { failed++; console.error("Customer push failed:", error.message); }
  }));
  return { accepted, failed, subscriptions: (subs || []).length };
}

async function notifyQuickMaxCustomer(env, userId, title, message, tag) {
  try {
    const push = await sendCustomerPush(env, [userId], { title, body: message, url: "/", tag: tag || "quickmax-account-update" });
    let emailAccepted = 0, emailFailed = 0;
    if (env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) {
      try {
        const response = await fetch(env.SUPABASE_URL + "/auth/v1/admin/users/" + encodeURIComponent(userId), {
          headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY }
        });
        const customer = await response.json();
        if (response.ok && customer.email) {
          const safe = value => String(value).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
          const sent = await fetch("https://api.resend.com/emails", {
            method: "POST", headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
            body: JSON.stringify({ from: env.RESEND_FROM_EMAIL, to: [customer.email], subject: "QuickMax: " + title, html: "<div style=\"font-family:Arial,sans-serif;line-height:1.6;color:#172033\"><h2>" + safe(title) + "</h2><p>" + safe(message) + "</p><p>QuickMax Customer Support</p></div>" })
          });
          if (sent.ok) emailAccepted++; else emailFailed++;
        }
      } catch (_) { emailFailed++; }
    }
    try { await db(env, "quickmax_notification_logs", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ actor_user_id: null, target_type: "individual", target_user_id: userId, channel: emailAccepted || emailFailed ? "both" : "push", title, message, recipient_count: 1, push_accepted: push.accepted || 0, push_failed: push.failed || 0, email_accepted: emailAccepted, email_failed: emailFailed }) }); } catch (logError) { console.error("QuickMax automatic notification log failed:", logError.message); }
    console.log("QuickMax customer notification result", { userId, pushAccepted: push.accepted, pushFailed: push.failed, emailAccepted, emailFailed });
  } catch (error) { console.error("QuickMax customer notification failed:", error.message); }
}

async function adminSendCustomerMessage(request, env) {
  const owner = await getAdminUser(request, env);
  let body;
  try { body = await request.json(); } catch { throw new Error("Invalid message request."); }
  const title = String(body.title || "").trim().slice(0, 90);
  const message = String(body.message || "").trim().slice(0, 500);
  const target = String(body.target || "");
  const customerId = String(body.customerId || "");
  const channel = String(body.channel || "push");
  if (!title || !message) throw new Error("Enter a title and message.");
  if (!["all", "individual"].includes(target)) throw new Error("Choose all customers or one customer.");
  if (!["push", "email", "both"].includes(channel)) throw new Error("Choose a valid delivery channel.");
  if (target === "individual" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customerId)) throw new Error("Select a valid customer.");
  if (channel !== "push" && !env.RESEND_API_KEY) throw new Error("Customer email is unavailable until RESEND_API_KEY is configured.");
  if (channel !== "push" && !env.RESEND_FROM_EMAIL) throw new Error("Set a verified RESEND_FROM_EMAIL before sending customer emails.");
  let users = [];
  if (target === "individual") {
    const response = await fetch(env.SUPABASE_URL + "/auth/v1/admin/users/" + encodeURIComponent(customerId), {
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY }
    });
    const data = await response.json();
    if (!response.ok || !data.id || data.id === QUICKMAX_OWNER_USER_ID) throw new Error("Customer account not found.");
    users = [data];
  } else {
    for (let page = 1; page <= 100; page++) {
      const response = await fetch(env.SUPABASE_URL + "/auth/v1/admin/users?page=" + page + "&per_page=100", {
        headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY }
      });
      const data = await response.json();
      if (!response.ok) throw new Error("Unable to load customer accounts.");
      const batch = (data.users || []).filter(u => u.id !== QUICKMAX_OWNER_USER_ID);
      users.push(...batch);
      if ((data.users || []).length < 100) break;
    }
  }
  const userIds = users.map(u => u.id);
  let push = { accepted: 0, failed: 0, subscriptions: 0 };
  let email = { accepted: 0, failed: 0 };
  if (channel === "push" || channel === "both") {
    push = await sendCustomerPush(env, userIds, { title, body: message, url: "/", tag: "quickmax-owner-message-" + Date.now() });
  }
  if (channel === "email" || channel === "both") {
    const recipients = users.filter(u => u.email);
    for (const u of recipients) {
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: env.RESEND_FROM_EMAIL,
            to: [u.email],
            subject: "QuickMax: " + title,
            html: "<div style=\"font-family:Arial,sans-serif;line-height:1.6;color:#172033\"><h2>" + title.replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])) + "</h2><p>" + message.replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])) + "</p><p>QuickMax Customer Support</p></div>"
          })
        });
        if (response.ok) email.accepted++; else email.failed++;
      } catch (_) { email.failed++; }
    }
  }
  const log = await db(env, "quickmax_notification_logs", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      actor_user_id: owner.id, target_type: target,
      target_user_id: target === "individual" ? customerId : null,
      channel, title, message, recipient_count: users.length,
      push_accepted: push.accepted || 0, push_failed: push.failed || 0,
      email_accepted: email.accepted || 0, email_failed: email.failed || 0
    })
  });
  return json({ success: true, recipients: users.length, push, email, log: log?.[0] || null,
    note: "Accepted means the provider accepted the request; it does not confirm the customer saw it." });
}
async function getMyWebsiteNotifications(request, env) {
  const user = await getUser(request, env);
  const logs = await db(env, "quickmax_notification_logs?select=id,target_type,target_user_id,title,message,created_at&order=created_at.desc&limit=100");
  const notifications = (logs || []).filter(item =>
    item.target_type === "all" || item.target_user_id === user.id
  ).slice(0, 50);
  return json({ success: true, notifications });
}

async function getAdminCustomerMessages(request, env) {
  await getAdminUser(request, env);
  const logs = await db(env, "quickmax_notification_logs?select=*&order=created_at.desc&limit=50");
  return json({ success: true, messages: logs || [] });
}

async function createMomoDeposit(request, env) {
  const user = await getUser(request, env);
  let body;
  try { body = await request.json(); } catch { throw new Error("Invalid deposit submission."); }

  const amount = round2(Number(body.amount));
  const claimedAmount = round2(Number(body.claimedAmount));
  const network = String(body.network || "").toLowerCase();
  const imageData = String(body.imageData || "");
  const existingRequestId = String(body.requestId || "").trim();

  if (!Number.isFinite(amount) || amount < 5 || amount > 100000) throw new Error("Deposit amount must be at least GH₵5.");
  if (!["mtn", "telecel", "at"].includes(network)) throw new Error("Choose a supported MoMo network.");
  if (!Number.isFinite(claimedAmount) || claimedAmount <= 0 || claimedAmount > amount) throw new Error("Enter a valid amount sent.");
  const match = imageData.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error("Upload a valid JPG, PNG or WebP payment screenshot.");
  const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error("Screenshot must be 5MB or smaller.");

  let deposit;
  if (existingRequestId) {
    const rows = await db(env, "quickmax_deposit_requests?id=eq." + encodeURIComponent(existingRequestId) + "&user_id=eq." + encodeURIComponent(user.id) + "&select=*&limit=1");
    deposit = rows?.[0];
    if (!deposit) throw new Error("Deposit request not found.");
    if (["approved", "rejected"].includes(deposit.status)) throw new Error("This deposit request is already closed.");
    if (round2(amount) !== round2(Number(deposit.requested_amount))) throw new Error("Additional receipts must match the original request amount.");
  } else {
    const rows = await db(env, "quickmax_deposit_requests", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: user.id, requested_amount: amount, network, status: "awaiting_payment" })
    });
    deposit = rows?.[0];
  }
  if (!deposit?.id) throw new Error("Unable to create the deposit request.");

  const ext = match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg";
  const path = user.id + "/" + deposit.id + "/" + crypto.randomUUID() + "." + ext;
  const upload = await fetch(env.SUPABASE_URL + "/storage/v1/object/quickmax-deposit-receipts/" + path.split("/").map(encodeURIComponent).join("/"), {
    method: "POST",
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "Content-Type": match[1], "x-upsert": "false" },
    body: bytes
  });
  if (!upload.ok) {
    const detail = await upload.text();
    throw new Error("Screenshot upload failed: " + (detail || "Please try again."));
  }

  try {
    await db(env, "quickmax_deposit_payments", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        request_id: deposit.id, user_id: user.id, network,
        claimed_amount: claimedAmount, screenshot_path: path,
        status: "pending_review", ocr_data: {}
      })
    });
    await db(env, "quickmax_deposit_requests?id=eq." + encodeURIComponent(deposit.id), {
      method: "PATCH", body: JSON.stringify({ status: "pending_review", updated_at: new Date().toISOString() })
    });
  } catch (error) {
    await fetch(env.SUPABASE_URL + "/storage/v1/object/quickmax-deposit-receipts/" + path.split("/").map(encodeURIComponent).join("/"), {
      method: "DELETE", headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY }
    }).catch(() => {});
    throw error;
  }
  try {
    await sendOwnerPushNotification(env, {
      title: "QuickMax: New MoMo deposit",
      body: "A customer submitted a " + "GH₵ " + claimedAmount.toFixed(2) + " " + network.toUpperCase() + " receipt. Tap to review.",
      url: "/"
    });
  } catch (pushError) {
    console.error("QuickMax owner push notification failed:", pushError.message);
  }
  try {
    await notifyOwnerNewMomoDeposit(env, deposit, { claimed_amount: claimedAmount, network }, user);
  } catch (notificationError) {
    console.error("QuickMax owner email notification failed:", notificationError.message);
  }
  return json({ success: true, requestId: deposit.id, message: "Receipt submitted. Please allow up to 5 minutes for review." });
}

async function getMyMomoDeposits(request, env) {
  const user = await getUser(request, env);
  const requests = await db(env, "quickmax_deposit_requests?user_id=eq." + encodeURIComponent(user.id) + "&select=*&order=created_at.desc&limit=20");
  const ids = (requests || []).map(r => r.id);
  let payments = [];
  if (ids.length) payments = await db(env, "quickmax_deposit_payments?user_id=eq." + encodeURIComponent(user.id) + "&request_id=in.(" + ids.join(",") + ")&select=id,request_id,network,claimed_amount,verified_amount,status,admin_note,created_at&order=created_at.asc");
  return json({ success: true, requests: (requests || []).map(r => ({ ...r, payments: (payments || []).filter(p => p.request_id === r.id) })) });
}

async function reviewMomoPayment(request, env) {
  const owner = await getAdminUser(request, env);
  let body;
  try { body = await request.json(); } catch { throw new Error("Invalid review request."); }
  const paymentId = String(body.paymentId || "");
  const status = String(body.status || "");
  const verifiedAmount = body.verifiedAmount === null || body.verifiedAmount === "" ? null : round2(Number(body.verifiedAmount));
  const note = String(body.note || "").trim().slice(0, 500);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) throw new Error("Invalid receipt ID.");
  if (!["verified", "rejected"].includes(status)) throw new Error("Choose verified or rejected.");
  if (status === "verified" && (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0)) throw new Error("Enter the amount actually verified.");
  const rows = await db(env, "quickmax_deposit_payments?id=eq." + encodeURIComponent(paymentId) + "&select=*&limit=1");
  const payment = rows?.[0];
  if (!payment) throw new Error("Receipt not found.");
  const updated = await db(env, "quickmax_deposit_payments?id=eq." + encodeURIComponent(paymentId), {
    method: "PATCH", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ status, verified_amount: status === "verified" ? verifiedAmount : null, admin_note: note || null, reviewed_at: new Date().toISOString() })
  });
  const all = await db(env, "quickmax_deposit_payments?request_id=eq." + encodeURIComponent(payment.request_id) + "&user_id=eq." + encodeURIComponent(payment.user_id) + "&select=status,verified_amount");
  const total = round2((all || []).filter(p => p.status === "verified").reduce((sum, p) => sum + Number(p.verified_amount || 0), 0));
  const reqs = await db(env, "quickmax_deposit_requests?id=eq." + encodeURIComponent(payment.request_id) + "&select=requested_amount,status&limit=1");
  const req = reqs?.[0];
  if (req && !["approved", "rejected"].includes(req.status)) {
    const nextStatus = total >= Number(req.requested_amount) ? "pending_review" : total > 0 ? "underpaid" : "pending_review";
    await db(env, "quickmax_deposit_requests?id=eq." + encodeURIComponent(payment.request_id), {
      method: "PATCH", body: JSON.stringify({ verified_amount: total, status: nextStatus, updated_at: new Date().toISOString() })
    });
  }
  if (status === "rejected") await notifyQuickMaxCustomer(env, payment.user_id, "Deposit receipt rejected", "Your submitted receipt was rejected. Please open QuickMax and contact support if you believe this is incorrect.", "quickmax-deposit-rejected");
  return json({ success: true, payment: updated?.[0] || null, verifiedTotal: total });
}

async function approveMomoDeposit(request, env) {
  const owner = await getAdminUser(request, env);
  let body;
  try { body = await request.json(); } catch { throw new Error("Invalid approval request."); }
  const requestId = String(body.requestId || "");
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error("Invalid deposit request ID.");
  const result = await db(env, "rpc/approve_quickmax_momo_deposit", {
    method: "POST",
    body: JSON.stringify({ p_request_id: requestId, p_actor_user_id: owner.id, p_admin_note: String(body.note || "").slice(0, 500) })
  });
  const requestRows = await db(env, "quickmax_deposit_requests?id=eq." + encodeURIComponent(requestId) + "&select=user_id&limit=1");
  if (requestRows?.[0]?.user_id) await notifyQuickMaxCustomer(env, requestRows[0].user_id, "Deposit approved", "Your QuickMax deposit has been approved and your wallet has been credited.", "quickmax-deposit-approved");
  return json({ success: true, result });
}

async function getAdminMomoDeposits(request, env) {
  await getAdminUser(request, env);
  const requests = await db(env, "quickmax_deposit_requests?select=*&order=created_at.desc&limit=100");
  const ids = (requests || []).map(r => r.id);
  let payments = [];
  if (ids.length) payments = await db(env, "quickmax_deposit_payments?request_id=in.(" + ids.join(",") + ")&select=*&order=created_at.asc");
  const signed = await Promise.all((payments || []).map(async p => {
    try {
      const response = await fetch(env.SUPABASE_URL + "/storage/v1/object/sign/quickmax-deposit-receipts/" + p.screenshot_path.split("/").map(encodeURIComponent).join("/"), {
        method: "POST",
        headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 600 })
      });
      const data = await response.json();
      return { ...p, screenshot_url: response.ok ? (env.SUPABASE_URL + "/storage/v1" + (data.signedURL || data.signedUrl || "")) : null };
    } catch { return { ...p, screenshot_url: null }; }
  }));
  return json({ success: true, requests: (requests || []).map(r => ({ ...r, payments: signed.filter(p => p.request_id === r.id) })) });
}

async function getUser(request, env) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");

  if (!token) throw new Error("Please sign in first.");

  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw new Error("Your session is invalid. Please sign in again.");
  }

  return response.json();
}

async function db(env, path, options = {}) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let data = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    console.error("QuickMax database request failed:", response.status, data?.code || "database_error");
    throw new Error("A data operation could not be completed. Please try again.");
  }

  return data;
}

async function fiveSim(env, path) {
  const response = await fetch(`${API}/${path}`, {
    headers: {
      Authorization: `Bearer ${env.FIVE_SIM_API_KEY}`,
      Accept: "application/json",
    },
  });

  const text = await response.text();
  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  return { ok: response.ok, status: response.status, data };
}

async function getQuotes(countryCode, env) {
  const country = await getFiveSimCountrySlug(countryCode);
  if (!country) throw new Error("This country is not currently supported by 5SIM.");

  const response = await fetch(
    `${API}/guest/prices?country=${encodeURIComponent(country)}`
  );

  if (!response.ok) {
    throw new Error("Unable to retrieve live supplier prices.");
  }

  const data = await response.json();
  const rate = Number(env.USD_TO_GHS_RATE);

  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error("QuickMax exchange rate is not configured.");
  }

  const overrideRows = await db(env, "qm2_price_overrides?select=country_code,service_id,operator,price_ghs&country_code=eq." + encodeURIComponent(countryCode)).catch(() => []);
  const overrideMap = new Map((overrideRows || []).map((row) => [
    String(row.service_id).toLowerCase() + "|" + String(row.operator).toLowerCase(),
    Number(row.price_ghs)
  ]));
  const quotes = [];

  for (const service of SERVICES) {
    const entries = getPriceEntries(data, country, service);
    if (!entries.length) continue;

    const operatorMap = new Map();

    for (const entry of entries) {
      const operator = String(entry.path[entry.path.length - 1] || "").toLowerCase();
      if (!operator) continue;

      const priceGhs = service === "whatsapp"
        ? round2(entry.cost * rate + 100)
        : round2(entry.cost * rate * 3);

      const manualPrice = overrideMap.get(service + "|" + operator);
      const finalPriceGhs = Number.isFinite(manualPrice) && manualPrice > 0 ? round2(manualPrice) : priceGhs;
      const existing = operatorMap.get(operator);
      if (!existing) {
        operatorMap.set(operator, {
          operator,
          supplierCostUsd: entry.cost,
          priceGhs: finalPriceGhs,
          availableCount: entry.count,
        });
      } else {
        // Keep every supplier row for this operator in the stock total,
        // while retaining the lowest supplier price for the customer quote.
        existing.availableCount += entry.count;
        if (entry.cost < existing.supplierCostUsd) {
          existing.supplierCostUsd = entry.cost;
          existing.priceGhs = finalPriceGhs;
        }
      }
    }

    const operators = Array.from(operatorMap.values())
      // Only show operators that currently have at least one available number.
      .filter((item) => item.operator !== "any" && item.availableCount > 0)
      .sort((a, b) => a.priceGhs - b.priceGhs);

    if (!operators.length) continue;

    quotes.push({
      serviceId: service,
      priceGhs: operators[0].priceGhs,
      availableCount: operators.reduce((sum, item) => sum + item.availableCount, 0),
      operators,
    });
  }

  return quotes;
}

async function verifyPaystackWebhookSignature(request, rawBody, env) {
  const modernHeader = request.headers.get("Paystack-Signature") || request.headers.get("paystack-signature");
  const legacyHeader = request.headers.get("x-paystack-signature");

  async function hmacHex(secret, message) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-512" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(message)
    );
    return Array.from(new Uint8Array(signature))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  function equalHex(a, b) {
    if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b) || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  // Prefer the modern signing secret when configured. Paystack can also
  // include the legacy header while the API secret remains active, so retain
  // that verified fallback rather than rejecting a valid legacy signature.
  if (modernHeader) {
    const secret = String(env.PAYSTACK_WEBHOOK_SECRET || "");
    if (secret.startsWith("whsec_")) {
      const fields = modernHeader.split(",").map((part) => part.trim());
      const timestampField = fields.find((part) => part.startsWith("t="));
      const timestamp = timestampField ? timestampField.slice(2) : "";
      const seconds = Number(timestamp);
      if (Number.isFinite(seconds) && Math.abs(Date.now() / 1000 - seconds) <= 300) {
        const signatures = fields
          .filter((part) => part.startsWith("v1="))
          .map((part) => part.slice(3).split(":").pop())
          .filter(Boolean);
        if (signatures.length) {
          const expected = await hmacHex(secret, timestamp + "." + rawBody);
          if (signatures.some((signature) => equalHex(signature, expected))) return true;
        }
      }
    }
  }

  // Paystack's legacy X-Paystack-Signature is an HMAC-SHA512 of the exact
  // raw body using the live API secret. It remains valid while that key is active.
  const apiSecret = String(env.PAYSTACK_SECRET_KEY || "");
  if (!legacyHeader || !apiSecret) return false;
  const expected = await hmacHex(apiSecret, rawBody);
  return equalHex(legacyHeader.trim(), expected);
}

async function handlePaystackWebhook(request, env) {
  const rawBody = await request.text();
  const validSignature = await verifyPaystackWebhookSignature(request, rawBody, env);
  if (!validSignature) {
    return json({ error: "Invalid Paystack webhook signature." }, 401);
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid webhook payload." }, 400);
  }

  if (event?.event !== "charge.success") {
    return json({ success: true, received: true, ignored: true });
  }

  const reference = String(event?.data?.reference || "");
  const userId = String(event?.data?.metadata?.user_id || "");
  if (!/^QM_[a-f0-9]{32}$/i.test(reference) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return json({ error: "Invalid QuickMax payment metadata." }, 200);
  }

  try {
    // Never trust the webhook amount or status alone. Re-verify the reference
    // directly with Paystack before crediting the customer's wallet.
    const verification = await verifyPayment(reference, { id: userId }, env);
    const result = await verification.json();

    if (verification.status >= 500) {
      return json({ error: "Temporary payment verification failure. Paystack should retry." }, 500);
    }
    if (!verification.ok || !result.success) {
      // A signed but invalid/non-QuickMax payment is acknowledged without credit.
      return json({ success: true, received: true, credited: false, reason: result.error || "Payment not eligible." });
    }

    return json({
      success: true,
      received: true,
      credited: Boolean(result.credited),
      reference,
    });
  } catch (error) {
    console.error("QuickMax Paystack webhook processing failed:", error?.message || String(error));
    // Return 5xx for transient API/database failures so Paystack can retry.
    return json({ error: "Payment processing temporarily failed. Please retry." }, 500);
  }
}

async function recoverPaystackDeposit(request, env) {
  await getAdminUser(request, env);
  let body;
  try { body = await request.json(); }
  catch { return json({ error: "Invalid request body." }, 400); }

  const reference = String(body.reference || "").trim();
  if (!/^QM_[a-f0-9]{32}$/i.test(reference)) {
    return json({ error: "Invalid QuickMax payment reference." }, 400);
  }

  // Verify with Paystack directly; never trust a browser-supplied amount or user ID.
  const response = await fetch(
    `${PAYSTACK}/transaction/verify/${encodeURIComponent(reference)}`,
    { headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` } }
  );
  const payload = await response.json();
  if (!response.ok || !payload.status || payload.data?.status !== "success") {
    return json({ error: "Paystack has not confirmed this payment as successful." }, 409);
  }

  const payment = payload.data;
  const userId = String(payment.metadata?.user_id || "");
  if (
    payment.reference !== reference ||
    payment.currency !== "GHS" ||
    payment.metadata?.platform !== "QuickMax" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId) ||
    !Number.isSafeInteger(payment.amount) ||
    payment.amount < 100
  ) {
    return json({ error: "Verified payment details do not match a valid QuickMax deposit." }, 409);
  }

  const credit = await db(env, "rpc/credit_wallet_from_paystack", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: userId,
      p_reference: reference,
      p_amount: payment.amount / 100,
    }),
  });

  const wallets = await db(env, `wallets?user_id=eq.${userId}&select=balance`);
  if (!wallets?.[0]) {
    throw new Error("Customer wallet was not found after payment verification.");
  }

  return json({
    success: true,
    message: credit ? "Verified Paystack deposit recovered and credited." : "This payment reference was already credited; no duplicate credit was made.",
    reference,
    amountGhs: payment.amount / 100,
    customerUserId: userId,
    balanceGhs: Number(wallets[0].balance || 0),
    creditedNow: Boolean(credit),
  });
}

async function initializePayment(request, env) {
  if (!env.PAYSTACK_SECRET_KEY) {
    return json({ error: "Online payments are temporarily unavailable. Please contact support." }, 503);
  }
  const user = await getUser(request, env);
  const body = await request.json();

  const amount = Number(body.amountGhs ?? body.amount);

  if (!Number.isFinite(amount) || amount < 1 || amount > 10000) {
    return json({ error: "Enter a deposit between GH₵1 and GH₵10,000." }, 400);
  }

  if (!user.email) {
    return json({ error: "Your account has no email address." }, 400);
  }

  const reference = `QM_${crypto.randomUUID().replaceAll("-", "")}`;

  const channels = String(body.channel || "").toLowerCase().includes("card")
    ? ["card"]
    : ["mobile_money"];

  const response = await fetch(`${PAYSTACK}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: user.email,
      amount: Math.round(amount * 100),
      currency: "GHS",
      reference,
      callback_url: new URL(request.url).origin + "/",
      channels,
      metadata: {
        user_id: user.id,
        platform: "QuickMax",
      },
    }),
  });

  const result = await response.json();

  if (
    !response.ok ||
    !result.status ||
    result.data?.reference !== reference ||
    typeof result.data?.authorization_url !== "string" ||
    !result.data.authorization_url.startsWith("https://")
  ) {
    return json({
      error: result.message || "Payment initialization could not be validated. Please try again.",
    }, 502);
  }

  return json({
    authorizationUrl: result.data.authorization_url,
    authorization_url: result.data.authorization_url,
    reference: result.data.reference,
  });
}

async function verifyPayment(reference, user, env) {
  if (!env.PAYSTACK_SECRET_KEY) {
    return json({ error: "Online payments are temporarily unavailable. Please contact support." }, 503);
  }
  if (!/^QM_[a-f0-9]{32}$/i.test(reference)) {
    return json({ error: "Invalid payment reference." }, 400);
  }

  const response = await fetch(
    `${PAYSTACK}/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` },
    }
  );

  const result = await response.json();

  if (!response.ok || !result.status || result.data?.status !== "success") {
    return json({ error: "Payment has not been confirmed." }, 400);
  }

  const payment = result.data;

  if (
    String(payment.reference || "") !== reference ||
    payment.currency !== "GHS" ||
    payment.metadata?.platform !== "QuickMax" ||
    payment.metadata?.user_id !== user.id ||
    !Number.isSafeInteger(payment.amount) ||
    payment.amount < 100
  ) {
    return json({ error: "Payment details could not be validated." }, 400);
  }

  const credit = await db(env, "rpc/credit_wallet_from_paystack", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: user.id,
      p_reference: reference,
      p_amount: payment.amount / 100,
    }),
  });

  const wallet = await db(
    env,
    `wallets?user_id=eq.${user.id}&select=balance`
  );

  return json({
    success: true,
    message: "Payment verified.",
    reference,
    amount: payment.amount / 100,
    currency: "GHS",
    balanceGhs: Number(wallet?.[0]?.balance || 0),
    credited: credit,
  });
}

async function createVirtualNumber(request, env) {
  const user = await getUser(request, env);
  const body = await request.json();

  const countryCode = String(body.countryCode || "").toUpperCase();
  const service = String(body.serviceId || "").toLowerCase();
  const operator = String(body.operator || "").toLowerCase();
  const country = await getFiveSimCountrySlug(countryCode);
  const expectedPriceGhs = Number(body.expectedPriceGhs);

  if (
    !country ||
    !SERVICES.includes(service) ||
    !/^[a-z0-9_-]{1,40}$/.test(operator)
  ) {
    return json({ error: "Select a valid country, service, and operator." }, 400);
  }

  if (!Number.isFinite(expectedPriceGhs) || expectedPriceGhs <= 0) {
    return json({ error: "Please refresh the operator price before ordering." }, 400);
  }

  // Refresh the live operator quote immediately before reserving customer funds.
  const quotes = await getQuotes(countryCode, env);
  const serviceQuote = quotes.find((q) => q.serviceId === service);
  const operatorQuote = serviceQuote?.operators?.find((item) => item.operator === operator);

  if (!operatorQuote || operatorQuote.availableCount < 1) {
    return json({ error: "This operator is currently unavailable. Choose another operator." }, 409);
  }

  if (Math.abs(operatorQuote.priceGhs - expectedPriceGhs) > 0.01) {
    return json({
      error: "This operator's price has changed. Please return to the marketplace and confirm the new price.",
      currentPriceGhs: operatorQuote.priceGhs,
    }, 409);
  }

  const rate = Number(env.USD_TO_GHS_RATE);
  const priceGhs = operatorQuote.priceGhs;
  const reference = `QM_${crypto.randomUUID().replaceAll("-", "")}`;

  const orderRows = await db(env, "rpc/create_quickmax_order", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: user.id,
      p_reference: reference,
      p_amount: priceGhs,
      p_service: service,
      p_country: country,
      p_country_code: countryCode,
      p_country_name: countryCode,
      p_service_name: `${serviceName(service)} (${operator})`,
      p_supplier_cost_usd: operatorQuote.supplierCostUsd,
      p_exchange_rate: rate,
    }),
  });

  const orderId = orderRows;
  const maxPrice = encodeURIComponent(String(operatorQuote.supplierCostUsd));
  const buy = await fiveSim(
    env,
    `user/buy/activation/${country}/${encodeURIComponent(operator)}/${encodeURIComponent(service)}?maxPrice=${maxPrice}`
  );

  if (!buy.ok) {
    // A 5xx response can be ambiguous: do not refund until the supplier
    // confirms that no activation was created.
    if (buy.status >= 500) {
      return json({
        error: "Supplier response is uncertain. Your order is being checked. Do not place another order yet.",
        order: { id: orderId, reference, operator },
      }, 202);
    }

    await db(env, "rpc/fail_quickmax_purchase", {
      method: "POST",
      body: JSON.stringify({
        p_order_id: orderId,
        p_reason: "5SIM rejected the purchase: " +
          String(buy.data?.message || buy.data?.error || "Supplier rejection"),
      }),
    });

    return json({ error: "Supplier rejected the purchase. Your wallet has been refunded." }, 400);
  }

  // 5SIM can return an HTTP 200 response containing a plain-text rejection.
  // Treat a clear no-inventory response as a confirmed failure and refund it.
  const supplierMessage = String(
    buy.data?.message || buy.data?.error || ""
  ).trim();

  if (
    buy.ok &&
    /no free phones|no numbers available|no available numbers/i.test(supplierMessage)
  ) {
    await db(env, "rpc/fail_quickmax_purchase", {
      method: "POST",
      body: JSON.stringify({
        p_order_id: orderId,
        p_reason: "5SIM confirmed no inventory: " + supplierMessage,
      }),
    });

    return json({
      error: "This operator has no available numbers. Your wallet has been refunded. Please choose another operator.",
    }, 409);
  }

  const supplierId = buy.data?.id;
  const phone = buy.data?.phone;

  if (!supplierId) {
    // Without a supplier activation ID, automated status checks are impossible.
    // Record the supplier response for support review; never guess/refund.
    await db(
      env,
      `orders?id=eq.${orderId}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          provider_status: ("REVIEW_REQUIRED: " + supplierMessage).slice(0, 250),
          updated_at: new Date().toISOString(),
        }),
      }
    );

    return json({
      error: "5SIM has not returned an activation reference. Your order is held for review; please do not order again yet.",
      order: { id: orderId, reference, operator },
    }, 202);
  }

  // Persist the activation ID even if the phone number is temporarily absent.
  // The scheduled checker can then reconcile the supplier order safely.
  await db(
    env,
    `orders?id=eq.${orderId}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        supplier_reference: String(supplierId),
        phone_number: phone || null,
        supplier_cost_usd: Number.isFinite(Number(buy.data.price))
          ? Number(buy.data.price)
          : operatorQuote.supplierCostUsd,
        provider_status: buy.data.status || "PENDING",
        expires_at: buy.data.expires || null,
        status: "processing",
        updated_at: new Date().toISOString(),
      }),
    }
  );

  if (!phone) {
    return json({
      error: "Your supplier activation is being checked. The phone number is not ready yet; please do not place another order.",
      order: { id: orderId, reference, operator },
    }, 202);
  }

  return json({
    success: true,
    order: {
      id: orderId,
      reference,
      phone_number: phone,
      operator,
      amount_ghs: priceGhs,
      status: "processing",
    },
  });
}

async function getOrder(orderId, user, env) {
  let rows = await db(
    env,
    `orders?id=eq.${encodeURIComponent(orderId)}&user_id=eq.${user.id}&select=*`
  );

  let order = rows?.[0];
  if (!order) return json({ error: "Order not found." }, 404);

  if (order.supplier_reference && !order.refunded_at) {
    await refreshSupplierOrder(order, env);
    rows = await db(
      env,
      `orders?id=eq.${encodeURIComponent(orderId)}&user_id=eq.${user.id}&select=*`
    );
    order = rows?.[0] || order;
  }

  return json({ success: true, order });
}

async function refreshSupplierOrder(order, env) {
  const result = await fiveSim(
    env,
    `user/check/${encodeURIComponent(order.supplier_reference)}`
  );

  if (!result.ok) {
    throw new Error("Unable to check supplier order. Please try again.");
  }

  const data = result.data || {};
  const sms = Array.isArray(data.sms) ? data.sms : [];
  const code = sms.find((item) => item?.code)?.code || null;
  const status = String(data.status || "").toUpperCase();

  // A real SMS code is the only condition that completes a verification order.
  if (code) {
    await db(
      env,
      `orders?id=eq.${order.id}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          sms_code: String(code),
          provider_status: status,
          status: "completed",
          updated_at: new Date().toISOString(),
        }),
      }
    );

    if (!order.sms_code) {
      await notifyQuickMaxCustomer(env, order.user_id, "Your verification code has arrived", "Your QuickMax SMS code is ready. Open My Orders to copy it securely.", "quickmax-order-completed");
    }
    return;
  }

  if (status === "CANCELED" || status === "TIMEOUT") {
    await db(env, "rpc/refund_quickmax_order", {
      method: "POST",
      body: JSON.stringify({
        p_order_id: order.id,
        p_provider_status: status,
        p_provider_confirmed: true,
      }),
    });
    await notifyQuickMaxCustomer(env, order.user_id, "Order refunded", "Your QuickMax order was cancelled or timed out by the supplier. The refund has been processed to your wallet.", "quickmax-order-refunded");
    return;
  }

  // 5SIM's RECEIVED state alone is not proof that an SMS code was delivered.
  // Keep the order processing until an actual code is present.
  await db(
    env,
    `orders?id=eq.${order.id}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        provider_status: status || "PENDING",
        status: "processing",
        updated_at: new Date().toISOString(),
      }),
    }
  );
}
async function requestSupplierCancellation(order, env) {
  if (!order.supplier_reference) return;
  try {
    const result = await fiveSim(
      env,
      `user/cancel/${encodeURIComponent(order.supplier_reference)}`
    );
    const providerStatus = result.ok
      ? String(result.data?.status || "CANCEL_REQUESTED").toUpperCase()
      : "CANCEL_REQUEST_ERROR";
    await db(env, `orders?id=eq.${encodeURIComponent(order.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        provider_status: providerStatus,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch (error) {
    console.error("QuickMax supplier cancellation follow-up failed:", error?.message || "unknown");
    await db(env, `orders?id=eq.${encodeURIComponent(order.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        provider_status: "CANCEL_REQUEST_ERROR",
        updated_at: new Date().toISOString(),
      }),
    }).catch(() => {});
  }
}

async function cancelOrder(orderId, user, env, ctx) {
  const rows = await db(
    env,
    `orders?id=eq.${encodeURIComponent(orderId)}&user_id=eq.${user.id}&select=*`
  );
  const order = rows?.[0];
  if (!order) return json({ error: "Order not found." }, 404);
  if (order.refunded_at) {
    return json({ success: true, alreadyRefunded: true, message: "This order has already been refunded." });
  }
  if (order.sms_code) {
    return json({ error: "A verification code has arrived. This order is no longer eligible for a refund." }, 409);
  }
  if (!order.supplier_reference) {
    return json({ error: "The supplier number is not confirmed yet. Please refresh this order shortly." }, 409);
  }

  const createdAt = Date.parse(order.created_at || "");
  if (!Number.isFinite(createdAt)) {
    return json({ error: "Order time could not be verified. Please contact QuickMax support." }, 409);
  }
  const ageMs = Date.now() - createdAt;
  if (ageMs < 90_000) {
    const secondsLeft = Math.ceil((90_000 - ageMs) / 1000);
    return json({ error: `You can cancel this order in ${secondsLeft} seconds.`, secondsRemaining: secondsLeft }, 409);
  }

  // The database locks the order and credits the wallet exactly once before
  // the supplier API is contacted. A supplier rejection does not reverse credit.
  await db(env, "rpc/refund_quickmax_order", {
    method: "POST",
    body: JSON.stringify({
      p_order_id: order.id,
      p_provider_status: "CUSTOMER_CANCEL_REQUESTED",
      p_provider_confirmed: false,
    }),
  });

  const updatedRows = await db(
    env,
    `orders?id=eq.${encodeURIComponent(order.id)}&user_id=eq.${user.id}&select=refunded_at,status`
  );
  if (!updatedRows?.[0]?.refunded_at) {
    return json({ error: "The refund could not be confirmed. Please refresh your wallet before trying again." }, 409);
  }

  // Return the wallet credit immediately; supplier cancellation continues in
  // the Worker's background task and is tracked separately.
  // Keep both follow-up operations off the customer response path. Each
  // task handles its own failure so a slow notification provider cannot delay
  // confirmation after the wallet refund has been verified.
  const followUp = Promise.allSettled([
    requestSupplierCancellation(order, env),
    notifyQuickMaxCustomer(
      env, order.user_id, "Refund credited to your wallet",
      "Your QuickMax wallet has been refunded. Supplier cancellation is being finalized separately.",
      "quickmax-order-refunded"
    ),
  ]);
  if (ctx?.waitUntil) ctx.waitUntil(followUp);
  else await followUp;

  return json({
    success: true,
    refunded: true,
    message: "Refund credited to your wallet immediately. Supplier cancellation is being finalized.",
  });
}

async function scheduledRefunds(env) {
  const orders = await db(
    env,
    "orders?status=in.(pending,processing,completed)&supplier_reference=not.is.null&sms_code=is.null&refunded_at=is.null&select=*&limit=100"
  );

  for (const order of orders || []) {
    try {
      const createdAt = Date.parse(order.created_at || "");
      const ageMs = Number.isFinite(createdAt) ? Date.now() - createdAt : 0;

      if (ageMs >= 10 * 60 * 1000) {
        // Make one final supplier check at the ten-minute boundary so a code
        // that arrived just before expiry is not refunded accidentally.
        await refreshSupplierOrder(order, env);
        const latestRows = await db(
          env,
          `orders?id=eq.${encodeURIComponent(order.id)}&select=refunded_at,sms_code,status`
        );
        const latest = latestRows?.[0];
        if (!latest || latest.refunded_at || latest.sms_code) continue;

        // Automatic ten-minute refund. The RPC is row-locked and idempotent.
        await db(env, "rpc/refund_quickmax_order", {
          method: "POST",
          body: JSON.stringify({
            p_order_id: order.id,
            p_provider_status: "AUTO_CANCEL_10_MIN",
            p_provider_confirmed: false,
          }),
        });

        const updatedRows = await db(
          env,
          `orders?id=eq.${encodeURIComponent(order.id)}&select=refunded_at`
        );
        if (updatedRows?.[0]?.refunded_at) {
          await requestSupplierCancellation(order, env);
          await notifyQuickMaxCustomer(
            env, order.user_id, "Automatic refund credited",
            "Your order reached the ten-minute limit without an SMS code. Your wallet has been refunded.",
            "quickmax-order-refunded"
          ).catch(() => {});
        }
        continue;
      }

      await refreshSupplierOrder(order, env);
    } catch (error) {
      // Supplier/API failures never establish a delivered code or successful
      // cancellation. Keep the order for the next scheduled reconciliation.
      console.error("QuickMax scheduled order check failed:", error?.message || "unknown");
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    try {
      if (request.method === "OPTIONS") {
        const origin = request.headers.get("Origin");
        const headers = new Headers(securityHeaders);
        if (origin === APP_ORIGIN) {
          headers.set("Access-Control-Allow-Origin", APP_ORIGIN);
          headers.set("Vary", "Origin");
          headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
          headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
          headers.set("Access-Control-Max-Age", "86400");
        }
        return new Response(null, { status: 204, headers });
      }

      if (url.pathname === "/api/payments/paystack/webhook" && request.method === "POST") {
        return await handlePaystackWebhook(request, env);
      }

      if (url.pathname === "/api/push/public-key" && request.method === "GET") {
        if (!env.VAPID_PUBLIC_KEY) return json({ success: false, error: "Push notifications are not configured yet." }, 503);
        return json({ success: true, publicKey: env.VAPID_PUBLIC_KEY });
      }
      if (url.pathname === "/api/push/subscribe" && request.method === "POST") {
        return await registerPushSubscription(request, env);
      }

      if (url.pathname === "/api/deposits/momo" && request.method === "POST") {
        return await createMomoDeposit(request, env);
      }
      if (url.pathname === "/api/deposits/momo" && request.method === "GET") {
        return await getMyMomoDeposits(request, env);
      }
      if (url.pathname === "/api/admin/momo-deposits" && request.method === "GET") {
        return await getAdminMomoDeposits(request, env);
      }
      if (url.pathname === "/api/admin/momo-deposits/review" && request.method === "POST") {
        return await reviewMomoPayment(request, env);
      }
      if (url.pathname === "/api/admin/momo-deposits/approve" && request.method === "POST") {
        return await approveMomoDeposit(request, env);
      }

      if (url.pathname === "/api/notifications" && request.method === "GET") {
        return await getMyWebsiteNotifications(request, env);
      }

      if (url.pathname === "/api/admin/messages" && request.method === "GET") {
        return await getAdminCustomerMessages(request, env);
      }
      if (url.pathname === "/api/admin/messages" && request.method === "POST") {
        return await adminSendCustomerMessage(request, env);
      }

      if (url.pathname === "/api/admin/customers/search" && request.method === "GET") {
        return await searchAdminCustomers(request, env);
      }

      if (url.pathname === "/api/admin/payments/paystack/recover" && request.method === "POST") {
        return await recoverPaystackDeposit(request, env);
      }

      if (url.pathname === "/api/admin/wallet-adjust" && request.method === "POST") {
        return await adjustCustomerWallet(request, env);
      }

      if (url.pathname === "/api/admin/prices" && request.method === "GET") {
        return await getAdminPrices(request, env);
      }

      if (url.pathname === "/api/admin/prices" && request.method === "POST") {
        return await saveAdminPrice(request, env);
      }

      if (url.pathname === "/api/admin/overview" && request.method === "GET") {
        await getAdminUser(request, env);
        return await getAdminOverview(request, env);
      }

      if (url.pathname === "/api/health" && request.method === "GET") {
        return json({
          success: true,
          service: "QuickMax API",
          version: "2.0",
          fiveSimConfigured: Boolean(env.FIVE_SIM_API_KEY),
          paystackConfigured: Boolean(env.PAYSTACK_SECRET_KEY),
          exchangeRate: Number(env.USD_TO_GHS_RATE || 0),
        });
      }

      if (url.pathname === "/api/5sim/countries" && request.method === "GET") {
        return json({ countries: await getFiveSimCountries() });
      }

      if (url.pathname === "/api/5sim/prices" && request.method === "GET") {
        // Supplier stock and prices are shared catalogue data, not customer data.
        // Keep this read-only endpoint public so new accounts can load the same inventory.
        const country = url.searchParams.get("country") || "GB";
        return json({ quotes: await getQuotes(country, env) });
      }

      if (
        url.pathname === "/api/orders/virtual-number" &&
        request.method === "POST"
      ) {
        return await createVirtualNumber(request, env);
      }

      if (
        url.pathname === "/api/payments/paystack/initialize" &&
        request.method === "POST"
      ) {
        return await initializePayment(request, env);
      }

      if (
        url.pathname === "/api/payments/initialize" &&
        request.method === "POST"
      ) {
        return await initializePayment(request, env);
      }

      if (
        url.pathname === "/api/payments/paystack/verify" &&
        request.method === "GET"
      ) {
        const user = await getUser(request, env);
        const reference = url.searchParams.get("reference") || "";
        return await verifyPayment(reference, user, env);
      }

      if (
        url.pathname === "/api/payments/verify" &&
        request.method === "POST"
      ) {
        const user = await getUser(request, env);
        const body = await request.json();
        return await verifyPayment(String(body.reference || ""), user, env);
      }

      const orderMatch = url.pathname.match(/^\/api\/orders\/([^/]+)$/);

      if (orderMatch && request.method === "GET") {
        const user = await getUser(request, env);
        return await getOrder(orderMatch[1], user, env);
      }

      const cancelMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/cancel$/);

      if (cancelMatch && request.method === "POST") {
        const user = await getUser(request, env);
        return await cancelOrder(cancelMatch[1], user, env, ctx);
      }

      if (url.pathname.startsWith("/api/")) {
        return json({ error: "API endpoint not found." }, 404);
      }

      if (env.ASSETS) return secureAssetResponse(await env.ASSETS.fetch(request));

      return new Response("QuickMax assets are not configured.", { status: 503 });
    } catch (error) {
      return json({
        error: error.message || "An unexpected error occurred.",
      }, 400);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(scheduledRefunds(env));
  },
};