import { get } from "@vercel/blob";
import { createHash } from "node:crypto";

const ORIGIN = "https://thekimcuongnet-ui.github.io";
const OWNER_KEY = "admin-owner/owner.json";
const REPO = process.env.GITHUB_REPOSITORY || "thekimcuongnet-ui/Ai-chat";
const WORKFLOW = process.env.GITHUB_WORKFLOW_FILE || "bot.yml";

const json = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": ORIGIN,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "Origin"
  }
});

async function ownerRecord() {
  const blob = await get(OWNER_KEY, { access: "private" });
  if (!blob) return null;
  return JSON.parse(await new Response(blob.stream).text());
}

async function github(path, init = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Thiếu GITHUB_TOKEN trên Vercel");
  const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
      ...(init.headers || {})
    }
  });
  if (!res.ok && res.status !== 204) {
    const detail = await res.text();
    throw new Error(`GitHub API ${res.status}: ${detail.slice(0, 300)}`);
  }
  return res.status === 204 ? null : res.json();
}

async function discord(path, init = {}) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) throw new Error("Thiếu DISCORD_TOKEN trên Vercel");
  const res = await fetch(`https://discord.com/api/v10/${path}`, {
    ...init,
    headers: {
      authorization: `Bot ${token}`,
      "content-type": "application/json",
      ...(init.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Discord API ${res.status}: ${data.message || "request failed"}`);
  return data;
}

export default async function handler(req) {
  if (req.method === "OPTIONS") return json({}, 204);
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (req.headers.origin && req.headers.origin !== ORIGIN) return json({ error: "Forbidden origin" }, 403);

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
  catch { return json({ error: "Invalid JSON" }, 400); }

  const deviceKey = typeof body?.deviceKey === "string" ? body.deviceKey : "";
  if (deviceKey.length < 40 || deviceKey.length > 200) return json({ error: "Unauthorized" }, 401);

  try {
    const owner = await ownerRecord();
    const fingerprint = createHash("sha256").update(deviceKey).digest("hex");
    if (!owner || owner.fingerprint !== fingerprint) return json({ error: "Unauthorized device" }, 403);

    switch (body.action) {
      case "github_status": {
        const runs = await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/runs?per_page=5`);
        return json({ ok: true, runs: (runs.workflow_runs || []).map(r => ({
          id: r.id, name: r.name, status: r.status, conclusion: r.conclusion,
          html_url: r.html_url, created_at: r.created_at
        })) });
      }
      case "github_start": {
        await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/dispatches`, {
          method: "POST", body: JSON.stringify({ ref: "main" })
        });
        return json({ ok: true, message: "Đã gửi yêu cầu chạy workflow." });
      }
      case "github_stop": {
        const runs = await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/runs?status=in_progress&per_page=10`);
        const active = runs.workflow_runs || [];
        for (const run of active) await github(`actions/runs/${run.id}/cancel`, { method: "POST" });
        return json({ ok: true, canceled: active.length });
      }
      case "discord_channels": {
        const guildId = process.env.DISCORD_GUILD_ID;
        if (!guildId) throw new Error("Thiếu DISCORD_GUILD_ID trên Vercel");
        const channels = await discord(`guilds/${guildId}/channels`);
        return json({ ok: true, channels: channels.filter(c => c.type === 0 || c.type === 5).map(c => ({
          id: c.id, name: c.name, type: c.type
        })) });
      }
      case "discord_messages": {
        const channelId = String(body.channelId || "");
        if (!/^\d{17,20}$/.test(channelId)) return json({ error: "Channel ID không hợp lệ" }, 400);
        const messages = await discord(`channels/${channelId}/messages?limit=50`);
        return json({ ok: true, messages: messages.map(m => ({
          id: m.id, content: m.content, timestamp: m.timestamp,
          author: { id: m.author?.id, username: m.author?.username, avatar: m.author?.avatar,
            bot: m.author?.bot },
          attachments: (m.attachments || []).map(a => ({ url: a.url, filename: a.filename }))
        })).reverse() });
      }
      case "discord_send": {
        const channelId = String(body.channelId || "");
        const content = String(body.content || "").trim();
        if (!/^\d{17,20}$/.test(channelId)) return json({ error: "Channel ID không hợp lệ" }, 400);
        if (!content || content.length > 2000) return json({ error: "Tin nhắn phải từ 1 đến 2000 ký tự" }, 400);
        const message = await discord(`channels/${channelId}/messages`, {
          method: "POST", body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
        });
        return json({ ok: true, messageId: message.id });
      }
      default:
        return json({ error: "Action không hợp lệ" }, 400);
    }
  } catch (error) {
    return json({ error: error.message || "Backend error" }, 503);
  }
}
