const ORIGIN = "https://thekimcuongnet-ui.github.io";
export default function handler(req, res) {
  res.setHeader("access-control-allow-origin", ORIGIN);
  res.setHeader("access-control-allow-methods", "GET, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("cache-control", "no-store");
  res.setHeader("vary", "Origin");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  if (req.headers.origin && req.headers.origin !== ORIGIN) return res.status(403).json({ error: "Forbidden origin" });
  return res.status(200).json({
    ok: true, service: "ai-chat-admin-backend",
    storageConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    timestamp: new Date().toISOString()
  });
}
