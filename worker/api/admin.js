const ORIGIN = "https://thekimcuongnet-ui.github.io";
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
async function setPause(paused) {
  const name = "UHK_BOT_PAUSED";
  const base = `https://api.github.com/repos/${REPO}/actions/variables/${name}`;
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Thiếu GITHUB_TOKEN trên Vercel");
  const headers = { accept:"application/vnd.github+json", authorization:`Bearer ${token}`, "x-github-api-version":"2022-11-28", "content-type":"application/json" };
  let response = await fetch(base, { headers });
  if (response.status === 404) {
    response = await fetch(`https://api.github.com/repos/${REPO}/actions/variables`, { method:"POST", headers, body:JSON.stringify({ name, value: String(paused) }) });
  } else if (response.ok) {
    response = await fetch(base, { method:"PATCH", headers, body:JSON.stringify({ value: String(paused) }) });
  }
  if (!response.ok) throw new Error(`Không cập nhật được trạng thái tạm dừng (GitHub API ${response.status}). Cần quyền Variables: Read and write cho GITHUB_TOKEN (và Actions: Read and write để chạy/hủy workflow).`);
}
async function setRepoVariable(name, value) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Thiếu GITHUB_TOKEN trên Vercel");
  const base = `https://api.github.com/repos/${REPO}/actions/variables/${name}`;
  const headers = { accept:"application/vnd.github+json", authorization:`Bearer ${token}`, "x-github-api-version":"2022-11-28", "content-type":"application/json" };
  let response = await fetch(base, { headers });
  if (response.status === 404) {
    response = await fetch(`https://api.github.com/repos/${REPO}/actions/variables`, { method:"POST", headers, body:JSON.stringify({ name, value:String(value) }) });
  } else if (response.ok) {
    response = await fetch(base, { method:"PATCH", headers, body:JSON.stringify({ value:String(value) }) });
  }
  if (!response.ok) throw new Error(`Không cập nhật được ${name} (GitHub API ${response.status}). Cần quyền Variables: Read and write cho GITHUB_TOKEN.`);
}
async function discord(path, init = {}) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) throw new Error("Thiếu DISCORD_TOKEN trên Vercel");
  const response = await fetch(`https://discord.com/api/v10/${path}`, {
    ...init,
    headers: { authorization: `Bot ${token}`, "content-type": "application/json", ...(init.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && Number(data.code) === 50001) {
      throw new Error("Bot Discord không có quyền truy cập máy chủ này (Missing Access). Hãy kiểm tra DISCORD_GUILD_ID có đúng server đã mời bot chưa; nếu bot chưa ở server, hãy mời bot vào server đó.");
    }
    if (response.status === 403 && Number(data.code) === 50013) {
      throw new Error("Bot đã vào server nhưng thiếu quyền. Cấp View Channels, Read Message History và Send Messages cho role của bot ở kênh cần dùng.");
    }
    throw new Error(`Discord API ${response.status}: ${data.message || "request failed"} (mã ${data.code || "không rõ"})`);
  }
  return data;
}
export default async function handler(req, res) {
  headers(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return reply(res, 405, { error: "Method not allowed" });
  if (req.headers.origin && req.headers.origin !== ORIGIN) return reply(res, 403, { error: "Forbidden origin" });
  const body = typeof req.body === "string" ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
  if (!body || typeof body !== "object") return reply(res, 400, { error: "Invalid JSON" });
  try {
    switch (body.action) {
      case "github_status": {
        const runs = await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/runs?per_page=5`);
        const readVariable = async name => {
          const response = await fetch("https://api.github.com/repos/" + REPO + "/actions/variables/" + name, {
            headers: { accept:"application/vnd.github+json", authorization:"Bearer " + process.env.GITHUB_TOKEN, "x-github-api-version":"2022-11-28" }
          });
          if (response.status === 404) return null;
          if (!response.ok) throw new Error("GitHub variable " + name + ": " + response.status);
          return (await response.json()).value;
        };
        const variableResults = await Promise.all(["UHK_BOT_PAUSED","UHK_BOT_HEARTBEAT"].map(async name => {
          try { return { value: await readVariable(name), error: null }; }
          catch (error) { return { value: null, error: error.message }; }
        }));
        const pausedValue = variableResults[0].value;
        const beat = Number(variableResults[1].value || 0);
        return reply(res, 200, { ok:true, paused:String(pausedValue || "false").toLowerCase()==="true",
          heartbeat:beat || null, heartbeatAge:beat ? Math.max(0, Math.floor(Date.now()/1000-beat)) : null,
          variablesWarning:variableResults.map(x=>x.error).filter(Boolean),
          runs:(runs.workflow_runs || []).map(r => ({ id:r.id, name:r.name, status:r.status, conclusion:r.conclusion, html_url:r.html_url, created_at:r.created_at })) });
      }
      case "github_start": {
        await setPause(false);
        await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }) });
        return reply(res, 200, { ok: true, message: "Đã gửi yêu cầu Start bot." });
      }
      case "bot_pause": {
        await setPause(true);
        return reply(res, 200, { ok: true, paused: true, message: "Đã tạm dừng bot. GitHub Action vẫn tiếp tục chạy." });
      }
      case "bot_resume": {
        await setPause(false);
        return reply(res, 200, { ok: true, paused: false, message: "Bot đã hoạt động trở lại." });
      }
      case "github_stop": {
        const runs = await github(`actions/workflows/${encodeURIComponent(WORKFLOW)}/runs?status=in_progress&per_page=10`);
        const active = runs.workflow_runs || [];
        for (const run of active) await github(`actions/runs/${run.id}/cancel`, { method: "POST" });
        return reply(res, 200, { ok: true, canceled: active.length });
      }
      case "discord_start_channel": {
        const channelId = String(body.channelId || "");
        if (!/^\d{17,20}$/.test(channelId)) return reply(res, 400, { error: "Channel ID không hợp lệ" });
        await setRepoVariable("UHK_BOT_CHANNEL_ID", channelId);
        return reply(res, 200, { ok:true, channelId, message:"Đã yêu cầu Gemini bắt đầu hoạt động trong kênh đã chọn. Bot sẽ nhận cấu hình trong vài giây." });
      }
      case "discord_channels": {
        const guildId = process.env.DISCORD_GUILD_ID;
        if (!guildId) throw new Error("Thiếu DISCORD_GUILD_ID trên Vercel");
        const botUser = await discord("users/@me");
        let channels;
        try {
          channels = await discord(`guilds/${guildId}/channels`);
        } catch (error) {
          throw new Error(`Discord token hiện thuộc bot ${botUser.username || "không rõ"} (ID ${botUser.id || "không rõ"}), nhưng GET danh sách kênh của server ${guildId} bị từ chối: ${error.message}. Nếu bot này đúng bot cũ, kiểm tra bot còn ở server; nếu không, DISCORD_TOKEN đang là token của bot khác.`);
        }
        return reply(res, 200, { ok: true, bot: { id: botUser.id, username: botUser.username }, channels: channels.filter(c => c.type === 0 || c.type === 5).map(c => ({ id: c.id, name: c.name, type: c.type })) });
      }
      case "discord_messages": {
        const channelId = String(body.channelId || "");
        if (!/^\d{17,20}$/.test(channelId)) return reply(res, 400, { error: "Channel ID không hợp lệ" });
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
        if (!/^\d{17,20}$/.test(channelId)) return reply(res, 400, { error: "Channel ID không hợp lệ" });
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
