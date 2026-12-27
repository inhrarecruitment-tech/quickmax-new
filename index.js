
const corsHeaders = {
  "Content-Type": "application/json",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders,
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

  if (!response.ok) throw new Error("Your session is invalid. Please sign in again.");

  return response.json();
}

async function initializePayment(request, env) {
  const user = await getUser(request, env);
  const body = await request.json();
  const amount = Number(body.amount);

  if (!Number.isFinite(amount) || amount < 1 || amount > 10000) {
    return json({ error: "Enter a deposit between GH₵1 and GH₵10,000." }, 400);
  }

  if (!user.email) return json({ error: "Your account has no email address." }, 400);

  const reference = `QM_${crypto.randomUUID().replaceAll("-", "")}`;

  const response = await fetch("https://api.paystack.co/transaction/initialize", {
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
      metadata: {
        user_id: user.id,
        platform: "QuickMax",
      },
    }),
  });

  const result = await response.json();

  if (!response.ok || !result.status) {
    return json({ error: result.message || "Payment initialization failed." }, 502);
  }

  return json({
    authorization_url: result.data.authorization_url,
    reference: result.data.reference,
  });
}

async function verifyPayment(request, env) {
  const user = await getUser(request, env);
  const body = await request.json();
  const reference = String(body.reference || "");

  if (!/^QM_[a-f0-9]{32}$/i.test(reference)) {
    return json({ error: "Invalid payment reference." }, 400);
  }

  const response = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: {
        Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
      },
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

  // The database function credits the wallet once per reference.
  const creditResponse = await fetch(
    `${env.SUPABASE_URL}/rest/v1/rpc/credit_wallet_from_paystack`,
    {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_user_id: user.id,
        p_reference: reference,
        p_amount: payment.amount / 100,
      }),
    }
  );

  if (!creditResponse.ok) {
    return json({ error: "Payment verified, but wallet update needs attention. Contact support with your reference.", reference }, 502);
  }

  return json({
    success: true,
    message: "Payment verified.",
    reference,
    amount: payment.amount / 100,
    currency: "GHS",
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }

      if (url.pathname === "/api/health" && request.method === "GET") {
        return json({ success: true, service: "QuickMax API", version: "1.0" });
      }

      if (url.pathname === "/api/payments/initialize" && request.method === "POST") {
        return await initializePayment(request, env);
      }

      if (url.pathname === "/api/payments/verify" && request.method === "POST") {
        return await verifyPayment(request, env);
      }

      if (url.pathname.startsWith("/api/")) {
        return json({ error: "API endpoint not found." }, 404);
      }

      if (env.ASSETS) return env.ASSETS.fetch(request);

      return new Response("QuickMax assets are not configured.", { status: 503 });
    } catch (error) {
      return json({ error: error.message || "An unexpected error occurred." }, 400);
    }
  },
};
