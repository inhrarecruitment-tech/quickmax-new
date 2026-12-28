const API = "https://5sim.net/v1";
const PAYSTACK = "https://api.paystack.co";

const corsHeaders = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders,
  });
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function countrySlug(code) {
  const map = {
    GB: "england", DE: "germany", FR: "france",
    NL: "netherlands", BE: "belgium", ES: "spain",
    IT: "italy", PT: "portugal", PL: "poland",
    SE: "sweden", NO: "norway", FI: "finland",
    DK: "denmark", AT: "austria", CH: "switzerland",
    IE: "ireland", CZ: "czech", GR: "greece",
    RO: "romania", HU: "hungary",
  };
  return map[code];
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
        count > 0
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
    throw new Error(
      data?.message || data?.details || "Database request failed."
    );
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
  const country = countrySlug(countryCode);
  if (!country) throw new Error("Unsupported country.");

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

  const quotes = [];

  for (const service of SERVICES) {
    const entries = getPriceEntries(data, country, service);
    if (!entries.length) continue;

    const cheapest = Math.min(...entries.map((x) => x.cost));
    const available = entries.reduce((sum, x) => sum + x.count, 0);

    const priceGhs = service === "whatsapp"
      ? round2(cheapest * rate + 100)
      : round2(cheapest * rate * 3);

    quotes.push({
      serviceId: service,
      priceGhs,
      availableCount: available,
    });
  }

  return quotes;
}

async function initializePayment(request, env) {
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
      channels,
      metadata: {
        user_id: user.id,
        platform: "QuickMax",
      },
    }),
  });

  const result = await response.json();

  if (!response.ok || !result.status) {
    return json({
      error: result.message || "Payment initialization failed.",
    }, 502);
  }

  return json({
    authorizationUrl: result.data.authorization_url,
    authorization_url: result.data.authorization_url,
    reference: result.data.reference,
  });
}

async function verifyPayment(reference, user, env) {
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

  if (!response.ok || !result.status || result.data.status !== "success") {
    return json({ error: "Payment has not been confirmed." }, 400);
  }

  const payment = result.data;

  if (
    payment.currency !== "GHS" ||
    payment.metadata?.user_id !== user.id ||
    !Number.isFinite(payment.amount) ||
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
  const country = countrySlug(countryCode);

  if (!country || !SERVICES.includes(service)) {
    return json({ error: "Invalid country or service." }, 400);
  }

  const quotes = await getQuotes(countryCode, env);
  const quote = quotes.find((q) => q.serviceId === service);

  if (!quote || quote.availableCount < 1) {
    return json({ error: "This service is currently unavailable." }, 400);
  }

  const rate = Number(env.USD_TO_GHS_RATE);
  const priceGhs = quote.priceGhs;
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
      p_service_name: serviceName(service),
      p_supplier_cost_usd: null,
      p_exchange_rate: rate,
    }),
  });

  const orderId = orderRows;

  const buy = await fiveSim(
    env,
    `user/buy/activation/${country}/any/${encodeURIComponent(service)}`
  );

  if (!buy.ok) {
    // A 5xx response may mean the supplier created an order but the
    // response failed. Never refund automatically in that situation.
    if (buy.status >= 500) {
      return json({
        error: "Supplier response is uncertain. Your order is being checked. Do not place another order yet.",
        order: { id: orderId, reference },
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

  const supplierId = buy.data?.id;
  const phone = buy.data?.phone;

  if (!supplierId || !phone) {
    return json({
      error: "Supplier response needs verification. Your order is pending review.",
      order: { id: orderId, reference },
    }, 202);
  }

  await db(
    env,
    `orders?id=eq.${orderId}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        supplier_reference: String(supplierId),
        phone_number: phone,
        provider_status: buy.data.status || "PENDING",
        expires_at: buy.data.expires || null,
        status: "processing",
        updated_at: new Date().toISOString(),
      }),
    }
  );

  return json({
    success: true,
    order: {
      id: orderId,
      reference,
      phone_number: phone,
      amount_ghs: priceGhs,
      status: "processing",
    },
  });
}

async function getOrder(orderId, user, env) {
  const rows = await db(
    env,
    `orders?id=eq.${encodeURIComponent(orderId)}&user_id=eq.${user.id}&select=*`
  );

  const order = rows?.[0];
  if (!order) return json({ error: "Order not found." }, 404);

  if (order.supplier_reference && !order.refunded_at) {
    await refreshSupplierOrder(order, env);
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

    return;
  }

  if (status === "RECEIVED") {
    await db(
      env,
      `orders?id=eq.${order.id}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          provider_status: status,
          status: "completed",
          updated_at: new Date().toISOString(),
        }),
      }
    );

    return;
  }

  await db(
    env,
    `orders?id=eq.${order.id}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        provider_status: status || "PENDING",
        updated_at: new Date().toISOString(),
      }),
    }
  );
}

async function cancelOrder(orderId, user, env) {
  const rows = await db(
    env,
    `orders?id=eq.${encodeURIComponent(orderId)}&user_id=eq.${user.id}&select=*`
  );

  const order = rows?.[0];
  if (!order) return json({ error: "Order not found." }, 404);

  if (order.refunded_at) {
    return json({ success: true, message: "This order has already been refunded." });
  }

  if (!order.supplier_reference) {
    return json({
      error: "Supplier order confirmation is pending. No refund has been issued yet.",
    }, 409);
  }

  if (order.sms_code) {
    return json({ error: "This order has already received an SMS code." }, 409);
  }

  const result = await fiveSim(
    env,
    `user/cancel/${encodeURIComponent(order.supplier_reference)}`
  );

  if (!result.ok) {
    return json({
      error: "5SIM has not confirmed cancellation. Your order remains pending and no refund has been issued.",
    }, 409);
  }

  const status = String(result.data?.status || "").toUpperCase();

  if (status !== "CANCELED" && status !== "TIMEOUT") {
    return json({
      error: "Supplier cancellation is not confirmed. No refund has been issued.",
      providerStatus: status,
    }, 409);
  }

  await db(env, "rpc/refund_quickmax_order", {
    method: "POST",
    body: JSON.stringify({
      p_order_id: order.id,
      p_provider_status: status,
      p_provider_confirmed: true,
    }),
  });

  return json({ success: true, message: "Order cancelled and wallet refunded." });
}

async function scheduledRefunds(env) {
  const orders = await db(
    env,
    "orders?status=in.(pending,processing)&supplier_reference=not.is.null&sms_code=is.null&refunded_at=is.null&select=*&limit=50"
  );

  for (const order of orders || []) {
    try {
      await refreshSupplierOrder(order, env);
    } catch {
      // Leave the order pending. A temporary failure is never proof
      // that a supplier activation was cancelled.
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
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

      if (url.pathname === "/api/5sim/prices" && request.method === "GET") {
        await getUser(request, env);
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
        return await cancelOrder(cancelMatch[1], user, env);
      }

      if (url.pathname.startsWith("/api/")) {
        return json({ error: "API endpoint not found." }, 404);
      }

      if (env.ASSETS) return env.ASSETS.fetch(request);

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