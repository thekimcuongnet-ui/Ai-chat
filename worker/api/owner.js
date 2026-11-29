import { get, put } from "@vercel/blob";
import { createHash } from "node:crypto";

const ORIGIN = "https://thekimcuongnet-ui.github.io";
const KEY = "admin-owner/owner.json";

function headers(res) {
  res.setHeader("access-control-allow-origin", ORIGIN);
  res.setHeader("access-control-allow-methods", "POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("cache-control", "no-store");
  res.setHeader("vary", "Origin");
}
function reply(res, status, data) {
  headers(res);
  return res.status(status).json(data);
}
async function readOwner() {
  const blob = await get(KEY, { access: "private" });
  if (!blob) return null;
  return JSON.parse(await new Response(blob.stream).text());
}
export default async function handler(req, res) {
  headers(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return reply(res, 405, { error: "Method not allowed" });
  if (req.headers.origin && req.headers.origin !== ORIGIN) return reply(res, 403, { error: "Forbidden origin" });
  const body = typeof req.body === "string" ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
  if (!body || typeof body !== "object") return reply(res, 400, { error: "Invalid JSON" });
  const deviceKey = typeof body.deviceKey === "string" ? body.deviceKey : "";
  const action = body.action;
  if (deviceKey.length < 40 || deviceKey.length > 200) return reply(res, 400, { error: "Invalid device key" });
  if (!["verify", "claim"].includes(action)) return reply(res, 400, { error: "Invalid action" });
  const fingerprint = createHash("sha256").update(deviceKey).digest("hex");
  try {
    let owner = await readOwner();
    if (action === "claim" && !owner) {
      try {
        await put(KEY, JSON.stringify({ fingerprint, createdAt: new Date().toISOString() }), {
          access: "private", addRandomSuffix: false, allowOverwrite: false,
          contentType: "application/json"
        });
        owner = { fingerprint };
      } catch {
        owner = await readOwner();
      }
    }
    return reply(res, 200, { owner: !!owner && owner.fingerprint === fingerprint, claimable: !owner });
  } catch (error) {
    console.error("owner storage error:", error);
    return reply(res, 503, { error: "Owner storage unavailable" });
  }
}
