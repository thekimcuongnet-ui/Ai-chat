export default async function handler(req) {
  return new Response(JSON.stringify({
    ok: true,
    service: "ai-chat-admin-backend",
    storageConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    timestamp: new Date().toISOString()
  }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "https://thekimcuongnet-ui.github.io",
      "access-control-allow-methods": "GET, OPTIONS",
      "vary": "Origin"
    }
  });
}
