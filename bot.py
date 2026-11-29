import os
import asyncio
from collections import defaultdict, deque

import aiohttp
import discord
from discord import app_commands
from discord.ext import commands

DISCORD_TOKEN = os.environ["DISCORD_TOKEN"]
GEMINI_API_KEY = os.environ["GEMINI_API_KEY"]
GITHUB_TOKEN = os.environ["GITHUB_TOKEN"]
GITHUB_REPOSITORY = os.environ["GITHUB_REPOSITORY"]
GITHUB_RUN_ID = os.environ["GITHUB_RUN_ID"]
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
GEMINI_URL = (
    f"https://generativelanguage.googleapis.com/v1beta/models/"
    f"{GEMINI_MODEL}:generateContent"
)

intents = discord.Intents.default()
intents.message_content = True
bot = commands.Bot(command_prefix="!", intents=intents)

# Chat chỉ hoạt động trong những kênh đã được bật bằng /start.
active_channels: set[int] = set()
history = defaultdict(lambda: deque(maxlen=12))

SYSTEM_PROMPT = (
    "Bạn là chatbot Discord người Việt, nói chuyện cực kỳ lầy lội, bố láo, "
    "cà khịa và có khi chửi thề nhẹ theo kiểu bạn bè thân thiết. Hãy đáp trả "
    "tự nhiên, sắc sảo, hài hước, đôi khi roast người đang chat nhưng không "
    "được đe dọa, kích động bạo lực, tiết lộ thông tin riêng tư, hoặc miệt thị "
    "người khác dựa trên đặc điểm nhạy cảm/nhóm được bảo vệ. Không công kích "
    "quá đà khi người dùng đang nghiêm túc hoặc gặp chuyện buồn. Trả lời bằng "
    "tiếng Việt, ngắn gọn như chat Discord. Không tự nhận là Gemini."
)

async def ask_gemini(channel_id: int, user_name: str, message: str) -> str:
    contents = list(history[channel_id])
    contents.append({
        "role": "user",
        "parts": [{"text": f"{user_name}: {message}"}],
    })
    payload = {
        "system_instruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 1.0,
            "maxOutputTokens": 500,
        },
    }
    headers = {"x-goog-api-key": GEMINI_API_KEY}
    timeout = aiohttp.ClientTimeout(total=45)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.post(GEMINI_URL, json=payload, headers=headers) as response:
            data = await response.json()
            if response.status >= 400:
                detail = data.get("error", {}).get("message", "Gemini API lỗi")
                raise RuntimeError(detail)
    candidates = data.get("candidates", [])
    if not candidates:
        raise RuntimeError("Gemini không trả về câu trả lời.")
    parts = candidates[0].get("content", {}).get("parts", [])
    answer = "\n".join(part.get("text", "") for part in parts).strip()
    if not answer:
        raise RuntimeError("Gemini trả về nội dung trống.")
    history[channel_id].append({"role": "user", "parts": [{"text": f"{user_name}: {message}"}]})
    history[channel_id].append({"role": "model", "parts": [{"text": answer}]})
    return answer[:1900]

@bot.event
async def on_ready():
    try:
        synced = await bot.tree.sync()
        print(f"Đã đăng nhập {bot.user}; đồng bộ {len(synced)} slash command.")
    except Exception as exc:
        print(f"Không đồng bộ được slash command: {exc}")
    print("UHK AI Chat đang online.")

@bot.tree.command(name="start", description="Bật chế độ Gemini chat trong kênh này")
async def start(interaction: discord.Interaction):
    active_channels.add(interaction.channel_id)
    history[interaction.channel_id].clear()
    await interaction.response.send_message(
        "🤖 Gemini đã nhập cuộc. Nói gì đi, tao đang rảnh để cà khịa đây!",
        allowed_mentions=discord.AllowedMentions.none(),
    )

@bot.tree.command(name="stop", description="Admin tắt bot và hủy GitHub Actions")
@app_commands.checks.has_permissions(administrator=True)
async def stop(interaction: discord.Interaction):
    await interaction.response.send_message(
        "🛑 Admin đã ra lệnh tắt. Đang hủy GitHub Actions, bot sẽ offline ngay!",
        allowed_mentions=discord.AllowedMentions.none(),
    )
    await asyncio.sleep(2)
    url = (
        f"https://api.github.com/repos/{GITHUB_REPOSITORY}/"
        f"actions/runs/{GITHUB_RUN_ID}/cancel"
    )
    headers = {
        "Authorization": f"Bearer {GITHUB_TOKEN}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    timeout = aiohttp.ClientTimeout(total=15)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=headers) as response:
                if response.status not in (202, 409):
                    body = await response.text()
                    print(f"Không hủy được workflow ({response.status}): {body}")
    except Exception as exc:
        print(f"Lỗi khi yêu cầu hủy workflow: {exc}")

@stop.error
async def stop_error(interaction: discord.Interaction, error: app_commands.AppCommandError):
    if isinstance(error, app_commands.MissingPermissions):
        message = "⛔ Lệnh này chỉ dành cho Admin có quyền Administrator."
    else:
        message = "Không thực hiện được lệnh stop."
    if interaction.response.is_done():
        await interaction.followup.send(message, ephemeral=True)
    else:
        await interaction.response.send_message(message, ephemeral=True)

@bot.event
async def on_message(message: discord.Message):
    if message.author.bot or message.channel.id not in active_channels:
        return
    content = message.content.strip()
    if not content:
        return
    async with message.channel.typing():
        try:
            answer = await ask_gemini(
                message.channel.id,
                message.author.display_name,
                content,
            )
            await message.reply(
                answer,
                mention_author=False,
                allowed_mentions=discord.AllowedMentions.none(),
            )
        except Exception as exc:
            print(f"Gemini error: {exc}")
            await message.reply(
                "Ủa Gemini đang lag, đợi tí rồi nói tiếp nha 💀",
                mention_author=False,
                allowed_mentions=discord.AllowedMentions.none(),
            )

bot.run(DISCORD_TOKEN)
