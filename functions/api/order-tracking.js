const DEFAULT_GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzpo2bqr5hf-5HL4bC3VTFQ9ZZ4nChimEfJ7ho7s0bUvxijhHaTPqIB8J6A1TjFekIY/exec";
const ALLOWED_ACTIONS = new Set([
  "verifyCustomer",
  "getOrders",
  "getOrderDetails",
  "editOrder",
  "cancelOrder",
  "updateOrderStatus"
]);
const GOOGLE_CONTENT_HOST = "script.googleusercontent.com";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function jsonResponse(payload, status, origin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin"
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  return new Response(JSON.stringify(payload), { status: status || 200, headers });
}

function getTrustedGoogleContentUrl(location, baseUrl) {
  if (!location) throw new Error("Google Apps Script redirect did not include a Location header.");
  const target = new URL(location, baseUrl);
  if (target.protocol !== "https:" || target.hostname !== GOOGLE_CONTENT_HOST || target.username || target.password) {
    throw new Error("Google Apps Script returned an untrusted redirect destination.");
  }
  return target.toString();
}

async function fetchAppsScriptContent(upstreamUrl, payload) {
  // Apps Script ContentService deliberately redirects its output to a one-time
  // script.googleusercontent.com URL. Handle this manually: following a 302
  // automatically can turn POST into GET and discard the JSON request body.
  let response = await fetch(upstreamUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Accept": "application/json"
    },
    body: JSON.stringify(payload),
    redirect: "manual"
  });

  if (!REDIRECT_STATUSES.has(response.status)) return response;

  let contentUrl = getTrustedGoogleContentUrl(response.headers.get("Location"), upstreamUrl);
  let contentResponse = null;

  // GET only the verified one-time ContentService URL; never forward customer
  // identity or order-edit data to a redirect target.
  for (let hop = 0; hop < 3; hop += 1) {
    contentResponse = await fetch(contentUrl, {
      method: "GET",
      headers: { "Accept": "application/json" },
      redirect: "manual"
    });

    // Google's ContentService delivery layer can briefly return 404 while its
    // one-time output URL is propagating. Retry that same trusted URL once.
    if ((contentResponse.status === 404 || contentResponse.status >= 500) && hop === 0) {
      await new Promise(resolve => setTimeout(resolve, 700));
      contentResponse = await fetch(contentUrl, {
        method: "GET",
        headers: { "Accept": "application/json" },
        redirect: "manual"
      });
    }

    if (!REDIRECT_STATUSES.has(contentResponse.status)) return contentResponse;
    contentUrl = getTrustedGoogleContentUrl(contentResponse.headers.get("Location"), contentUrl);
  }

  throw new Error("Google Apps Script returned too many ContentService redirects.");
}

export async function onRequest(context) {
  const { request, env } = context;
  const requestUrl = new URL(request.url);
  const originHeader = request.headers.get("Origin");
  const allowedOrigin = requestUrl.origin;

  if (request.method === "OPTIONS") {
    if (originHeader && originHeader !== allowedOrigin) {
      return jsonResponse({ ok: false, message: "Origin not allowed." }, 403);
    }
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": allowedOrigin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Accept",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin"
      }
    });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST for order tracking." }, 405, allowedOrigin);
  }
  if (originHeader && originHeader !== allowedOrigin) {
    return jsonResponse({ ok: false, code: "ORIGIN_NOT_ALLOWED", message: "Origin not allowed." }, 403);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 64 * 1024) {
    return jsonResponse({ ok: false, code: "REQUEST_TOO_LARGE", message: "Request is too large." }, 413, allowedOrigin);
  }

  let payload;
  try {
    payload = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, code: "INVALID_JSON", message: "Invalid request." }, 400, allowedOrigin);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !ALLOWED_ACTIONS.has(String(payload.action || ""))) {
    return jsonResponse({ ok: false, code: "INVALID_ACTION", message: "Unsupported tracking request." }, 400, allowedOrigin);
  }

  // The target is fixed to this site's Google Apps Script deployment. It is
  // never accepted from the incoming browser request, so this is not an open proxy.
  const upstreamUrl = env.KAILU_GOOGLE_SCRIPT_URL || env.GOOGLE_SCRIPT_URL || DEFAULT_GOOGLE_SCRIPT_URL;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(?:\?.*)?$/.test(upstreamUrl)) {
    return jsonResponse({ ok: false, code: "BACKEND_CONFIGURATION", message: "Google Apps Script backend is not configured correctly." }, 503, allowedOrigin);
  }

  let upstream;
  try {
    upstream = await fetchAppsScriptContent(upstreamUrl, payload);
  } catch (_) {
    return jsonResponse({ ok: false, code: "BACKEND_UNAVAILABLE", message: "Google Sheets service is temporarily unavailable. Check the Apps Script Web App deployment." }, 502, allowedOrigin);
  }

  const responseText = await upstream.text();
  let responseData;
  try {
    responseData = JSON.parse(responseText);
  } catch (_) {
    return jsonResponse({ ok: false, code: "INVALID_BACKEND_RESPONSE", message: "Google Apps Script returned an unreadable response. Check its Web App deployment." }, 502, allowedOrigin);
  }

  return jsonResponse(responseData, upstream.ok ? 200 : 502, allowedOrigin);
}
