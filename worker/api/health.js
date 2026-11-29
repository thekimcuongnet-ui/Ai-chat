const ORIGIN = "https://thekimcuongnet-ui.github.io";

export default async function handler(req) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": ORIGIN,
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "Origin"
  };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
  if (req.headers.origin && req.headers.origin !== ORIGIN) return new Response(JSON.stringify({ error: "Forbidden origin" }), { status: 403, headers });
  return new Response(JSON.stringify({
    ok: true,
    service: "ai-chat-admin-backend",
    storageConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    timestamp: new Date().toISOString()
  }), { status: 200, headers });
}
