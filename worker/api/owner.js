import { list, put } from "@vercel/blob";
import { createHash } from "node:crypto";

const ALLOWED_ORIGIN = "https://thekimcuongnet-ui.github.io";
const KEY = "admin-owner/owner.json";

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": ALLOWED_ORIGIN,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "vary": "Origin"
    }
  });
}

async function readOwner() {
  const result = await list({ prefix: KEY, limit: 1 });
  const blob = result.blobs?.find((item) => item.pathname === KEY);
  if (!blob) return null;
  const res = await fetch(blob.downloadUrl, { cache: "no-store" });
  if (!res.ok) throw new Error("Cannot read owner record");
  return await res.json();
}

export default async function handler(req) {
  if (req.method === "OPTIONS") return response({}, 204);
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);
  if (req.headers.origin && req.headers.origin !== ALLOWED_ORIGIN) return response({ error: "Forbidden origin" }, 403);
  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
  catch { return response({ error: "Invalid JSON" }, 400); }
  const deviceKey = typeof body?.deviceKey === "string" ? body.deviceKey : "";
  const action = body?.action;
  if (deviceKey.length < 40 || deviceKey.length > 200) return response({ error: "Invalid device key" }, 400);
  if (!["verify", "claim"].includes(action)) return response({ error: "Invalid action" }, 400);
  const fingerprint = createHash("sha256").update(deviceKey).digest("hex");
  try {
    let owner = await readOwner();
    if (action === "claim" && !owner) {
      try {
        await put(KEY, JSON.stringify({ fingerprint, createdAt: new Date().toISOString() }), {
          access: "private",
          addRandomSuffix: false,
          allowOverwrite: false,
          contentType: "application/json"
        });
        owner = { fingerprint };
      } catch {
        // Another device may have claimed at the same time; read the winner.
        owner = await readOwner();
      }
    }
    return response({ owner: !!owner && owner.fingerprint === fingerprint, claimable: !owner });
  } catch (error) {
    return response({ error: "Owner storage unavailable" }, 503);
  }
}
