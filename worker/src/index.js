export class OwnerGate {
  constructor(state) { this.state = state; }
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return this.json({ error: "Method not allowed" }, 405);
    let body;
    try { body = await request.json(); } catch { return this.json({ error: "Invalid JSON" }, 400); }
    const key = typeof body.deviceKey === "string" ? body.deviceKey : "";
    if (key.length < 40 || key.length > 200) return this.json({ error: "Invalid device key" }, 400);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    const fingerprint = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
    let owner = await this.state.storage.get("owner");
    if (url.pathname === "/claim") {
      if (!owner) {
        await this.state.storage.put("owner", fingerprint);
        owner = fingerprint;
      }
      return this.json({ owner: owner === fingerprint, claimable: false });
    }
    if (url.pathname === "/verify") return this.json({ owner: owner === fingerprint, claimable: !owner });
    return this.json({ error: "Not found" }, 404);
  }
  json(data, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/claim" && url.pathname !== "/verify") return new Response("Not found", { status: 404 });
    const id = env.OWNER_GATE.idFromName("uhk-ai-chat-single-owner");
    return env.OWNER_GATE.get(id).fetch(request);
  }
};