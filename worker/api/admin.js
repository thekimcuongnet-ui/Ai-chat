import { get } from "@vercel/blob";
import { createHash } from "node:crypto";

const ORIGIN = "https://thekimcuongnet-ui.github.io";
const OWNER_KEY = "admin-owner/owner.json";
const REPO = process.env.GITHUB_REPOSITORY || "thekimcuongnet-ui/Ai-chat";
const WORKFLOW = process.env.GITHUB_WORKFLOW_FILE || "bot.yml";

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
async function ownerRecord() {
  const blob = await get(OWNER_KEY, { access: "private" });
  if (!blob) return null;
  return JSON.parse(await new Response(blob.stream).text());
}
async function github(path, init = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Thiếu GITHUB_TOKEN trên Vercel");
  const response = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json", authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28", "content-type": "application/json",
      ...(init.headers || {})
    }
  });
  if (!response.ok && response.status !== 204) {
    const detail = await response.text();
    throw new Error(`GitHub API ${response.status}: ${detail.slice(0, 300)}`);
  }
  return response.status === 204 ? null : response.json();
}
async function discord(path, init = {}) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) throw new Error("Thiếu DISCORD_TOKEN trên Vercel");
  const response = await fetch(`https://discord.com/api/v10/${path}`, {
    ...init,
    headers: { authorization: `Bot ${token}`, "content-type": "application/json", ...(init.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Discord API ${response.status}: ${data.message || "request failed"}`);
  return data;
}
export default async function handler(req, res) {
  headers(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return reply(res, 405, { error: "Method not allowed" });
  if (req.headers.origin && req.headers.origin !== ORIGIN) return reply(res, 403, { error: "Forbidden origin" });
  const body = typeof req.body === "string" ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
  if (!body || typeof body !== "object") return reply(res, 400, { error: "Invalid JSON" });
  const deviceKey = typeof body.deviceKey === "string" ? body.deviceKey : "";
  if (deviceKey.length < 40 || deviceKey.length > 200) return reply(res, 401, { error: "Unauthorized" });
  try {
    const owner = await ownerRecord();
    const fingerprint = createHash("sha256").update(deviceKey).digest("hex");
    if (!owner || owner.fingerprint !== fingerprint) return reply(res, 403, { error: "Unauthorized device" });
    switch (body.action) {
      case "github_status": {
        const runs = await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/runs?per_page=5`);
        return reply(res, 200, { ok: true, runs: (runs.workflow_runs || []).map(r => ({
          id: r.id, name: r.name, status: r.status, conclusion: r.conclusion,
          html_url: r.html_url, created_at: r.created_at
        })) });
      }
      case "github_start":
        await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }) });
        return reply(res, 200, { ok: true, message: "Đã gửi yêu cầu chạy workflow." });
      case "github_stop": {
        const runs = await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/runs?status=in_progress&per_page=10`);
        const active = runs.workflow_runs || [];
        for (const run of active) await github(`actions/runs/${run.id}/cancel`, { method: "POST" });
        return reply(res, 200, { ok: true, canceled: active.length });
      }
      case "discord_channels": {
        const guildId = process.env.DISCORD_GUILD_ID;
        if (!guildId) throw new Error("Thiếu DISCORD_GUILD_ID trên Vercel");
        const channels = await discord(`guilds/${guildId}/channels`);
        return reply(res, 200, { ok: true, channels: channels.filter(c => c.type === 0 || c.type === 5).map(c => ({ id: c.id, name: c.name, type: c.type })) });
      }
      case "discord_messages": {
        const channelId = String(body.channelId || "");
        if (!/^\\d{17,20}$/.test(channelId)) return reply(res, 400, { error: "Channel ID không hợp lệ" });
        const messages = await discord(`channels/${channelId}/messages?limit=50`);
        return reply(res, 200, { ok: true, messages: messages.map(m => ({
          id: m.id, content: m.content, timestamp: m.timestamp,
          author: { id: m.author?.id, username: m.author?.username, avatar: m.author?.avatar, bot: m.author?.bot },
          attachments: (m.attachments || []).map(a => ({ url: a.url, filename: a.filename }))
        })).reverse() });
      }
      case "discord_send": {
        const channelId = String(body.channelId || "");
        const content = String(body.content || "").trim();
        if (!/^\\d{17,20}$/.test(channelId)) return reply(res, 400, { error: "Channel ID không hợp lệ" });
        if (!content || content.length > 2000) return reply(res, 400, { error: "Tin nhắn phải từ 1 đến 2000 ký tự" });
        const message = await discord(`channels/${channelId}/messages`, { method: "POST", body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) });
        return reply(res, 200, { ok: true, messageId: message.id });
      }
      default: return reply(res, 400, { error: "Action không hợp lệ" });
    }
  } catch (error) {
    console.error("admin api error:", error);
    return reply(res, 503, { error: error.message || "Backend error" });
  }
}
