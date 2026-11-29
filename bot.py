import os
import asyncio
import time
from collections import defaultdict, deque

import aiohttp
import discord
from discord import app_commands
from discord.ext import commands

DISCORD_TOKEN = os.getenv("DISCORD_TOKEN")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN")
GITHUB_REPOSITORY = os.getenv("GITHUB_REPOSITORY")
GITHUB_RUN_ID = os.getenv("GITHUB_RUN_ID")
# Chỉ dùng Flash-Lite miễn phí; không tự chuyển sang model trả phí.
GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_MODEL_CANDIDATES = [GEMINI_MODEL]
ACTIVE_GEMINI_MODEL = GEMINI_MODEL
PROMPT_WHITELIST = {1367138674352979998}
custom_prompt: str | None = None  # RAM only; reset when the workflow restarts.
bot_paused = False

if not DISCORD_TOKEN:
    raise RuntimeError("Thiếu DISCORD_TOKEN trong GitHub Actions Secrets.")
if not GEMINI_API_KEY:
    raise RuntimeError("Thiếu GEMINI_API_KEY trong GitHub Actions Secrets.")

intents = discord.Intents.default()
intents.message_content = True
bot = commands.Bot(command_prefix="!", intents=intents)

active_channels: set[int] = set()
history = defaultdict(lambda: deque(maxlen=16))

SYSTEM_PROMPT = """
Bạn là UHK AI Chat, chatbot Discord người Việt có cá tính lầy lội, láo vừa,
cà khịa nhanh, sắc sảo và hài hước như một đứa bạn thân trong nhóm chat.
NHIỆM VỤ:
- Đọc đúng nội dung tin nhắn mới nhất và trả lời trực tiếp vào ý người gửi.
- Nếu họ chửi/cà khịa bạn, hãy bật lại dí dỏm, không trả lời né tránh.
- Nếu họ hỏi kiến thức, hãy trả lời đúng câu hỏi nhưng giữ giọng bố láo vui vẻ.
- Có thể dùng tiếng lóng và chửi thề nhẹ ở mức đùa vui, thay đổi cách nói,
  không lặp lại một câu mẫu.
- Dựa vào lịch sử hội thoại để hiểu câu trước/sau; không bịa rằng đang lag.
- Trả lời tiếng Việt tự nhiên, ngắn gọn như Discord; thường 1-3 câu.
GIỚI HẠN:
- Không đe dọa, kích động bạo lực, tiết lộ dữ liệu riêng tư.
- Không miệt thị dựa trên đặc điểm nhạy cảm/nhóm được bảo vệ.
- Nếu người dùng đang gặp chuyện buồn/nghiêm túc, giảm cà khịa và giúp tử tế.
- Không tự nhận là người thật hoặc tự nhận là Gemini.
""".strip()


def api_error_message(status: int, detail: str, model: str) -> str:
    detail = (detail or "Không có nội dung lỗi").replace("\n", " ").strip()
    detail = detail[:260]
    if status == 400:
        return f"Gemini từ chối yêu cầu (400): {detail}"
    if status == 401 or status == 403:
        return f"Gemini API key không hợp lệ hoặc chưa có quyền ({status}): {detail}"
    if status == 404:
        return f"Không tìm thấy model {model} (404) hoặc API key chưa được cấp quyền dùng model này."
    if status == 429:
        return "Gemini đang giới hạn lượt gọi (429). Đợi một chút rồi nhắn lại nhé."
    if status >= 500:
        return f"Máy chủ Gemini đang lỗi ({status}). Thử lại sau nhé."
    return f"Gemini API lỗi ({status}): {detail}"


async def gemini_generate(contents, max_output_tokens=500) -> str:
    global ACTIVE_GEMINI_MODEL
    payload = {
        "system_instruction": {"parts": [{"text": SYSTEM_PROMPT + (("\n\nYÊU CẦU TÙY CHỈNH CỦA NGƯỜI ĐƯỢC WHITELIST:\n" + custom_prompt) if custom_prompt else "")}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 1.0,
            "maxOutputTokens": max_output_tokens,
        },
    }
    headers = {"x-goog-api-key": GEMINI_API_KEY}
    timeout = aiohttp.ClientTimeout(total=35, connect=10)
    last_error = None

    for model in GEMINI_MODEL_CANDIDATES:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent"
        )
        for attempt in range(2):
            try:
                async with aiohttp.ClientSession(timeout=timeout) as session:
                    async with session.post(url, json=payload, headers=headers) as response:
                        try:
                            data = await response.json(content_type=None)
                        except Exception:
                            data = {"error": {"message": (await response.text())[:260]}}
                        if response.status == 404:
                            last_error = RuntimeError(
                                api_error_message(404, data.get("error", {}).get("message", ""), model)
                            )
                            break
                        if response.status >= 400:
                            detail = data.get("error", {}).get("message", "Gemini API trả lỗi")
                            if response.status in (429, 500, 502, 503, 504) and attempt == 0:
                                await asyncio.sleep(2)
                                continue
                            raise RuntimeError(api_error_message(response.status, detail, model))

                candidates = data.get("candidates", [])
                if not candidates:
                    block_reason = data.get("promptFeedback", {}).get("blockReason")
                    if block_reason:
                        raise RuntimeError(f"Gemini chặn nội dung: {block_reason}")
                    raise RuntimeError("Gemini không trả về câu trả lời. Thử gửi câu khác.")
                parts = candidates[0].get("content", {}).get("parts", [])
                answer = "\n".join(part.get("text", "") for part in parts).strip()
                if not answer:
                    raise RuntimeError("Gemini trả về nội dung trống.")
                ACTIVE_GEMINI_MODEL = model
                return answer
            except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
                last_error = exc
                if attempt == 0:
                    await asyncio.sleep(1)
                    continue
                raise RuntimeError(f"Không kết nối được Gemini API: {type(exc).__name__}") from exc

    raise RuntimeError(str(last_error or "Không có model Gemini nào khả dụng. Kiểm tra quyền API key."))

async def check_gemini_api() -> tuple[bool, str]:
    try:
        answer = await gemini_generate(
            [{"role": "user", "parts": [{"text": "Chỉ trả lời đúng một từ: OK"}]}],
            max_output_tokens=8,
        )
        return True, f"Gemini API hoạt động bình thường ({ACTIVE_GEMINI_MODEL})."
    except Exception as exc:
        return False, str(exc)[:350]


async def ask_gemini(channel_id: int, user_name: str, message: str) -> str:
    contents = list(history[channel_id])
    contents.append({
        "role": "user",
        "parts": [{"text": f"{user_name}: {message}"}],
    })
    answer = await gemini_generate(contents)
    history[channel_id].append({
        "role": "user",
        "parts": [{"text": f"{user_name}: {message}"}],
    })
    history[channel_id].append({"role": "model", "parts": [{"text": answer}]})
    return answer[:1900]


async def refresh_pause_state():
    global bot_paused
    if not GITHUB_TOKEN or not GITHUB_REPOSITORY:
        return
    url = f"https://api.github.com/repos/{GITHUB_REPOSITORY}/actions/variables/UHK_BOT_PAUSED"
    headers = {"Authorization": f"Bearer {GITHUB_TOKEN}", "Accept": "application/vnd.github+json"}
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=headers) as response:
                if response.status == 200:
                    data = await response.json()
                    bot_paused = str(data.get("value", "false")).lower() == "true"
                elif response.status == 404:
                    bot_paused = False
                else:
                    print(f"Không đọc được trạng thái pause: GitHub API {response.status}")
    except Exception as exc:
        print(f"Lỗi đọc trạng thái pause: {type(exc).__name__}")


async def refresh_active_channel():
    if not GITHUB_TOKEN or not GITHUB_REPOSITORY:
        return
    url = f"https://api.github.com/repos/{GITHUB_REPOSITORY}/actions/variables/UHK_BOT_CHANNEL_ID"
    headers = {"Authorization": f"Bearer {GITHUB_TOKEN}", "Accept": "application/vnd.github+json"}
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as session:
            async with session.get(url, headers=headers) as response:
                if response.status == 200:
                    data = await response.json()
                    channel_id = int(data.get("value", "0"))
                    if channel_id:
                        active_channels.clear()
                        active_channels.add(channel_id)
                elif response.status != 404:
                    print(f"Không đọc được kênh Gemini: GitHub API {response.status}")
    except Exception as exc:
        print(f"Lỗi đọc kênh Gemini: {type(exc).__name__}")


async def pause_state_loop():
    await bot.wait_until_ready()
    while not bot.is_closed():
        await refresh_pause_state()\n        await refresh_active_channel()
        try:
            url = f"https://api.github.com/repos/{GITHUB_REPOSITORY}/actions/variables/UHK_BOT_HEARTBEAT"
            headers = {"Authorization": f"Bearer {GITHUB_TOKEN}", "Accept": "application/vnd.github+json"}
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as session:
                async with session.patch(url, headers=headers, json={"value": str(int(time.time()))}) as response:
                    if response.status == 404:
                        create_url = f"https://api.github.com/repos/{GITHUB_REPOSITORY}/actions/variables"
                        async with session.post(create_url, headers=headers, json={"name":"UHK_BOT_HEARTBEAT","value":str(int(time.time()))}) as created:
                            if created.status not in (201, 204):
                                print(f"Heartbeat create API {created.status}")
                    elif response.status not in (200, 204):
                        print(f"Heartbeat API {response.status}")
        except Exception as exc:
            print(f"Heartbeat error: {type(exc).__name__}")
        await asyncio.sleep(15)


@bot.event
async def on_ready():
    if not getattr(bot, "pause_loop_started", False):
        bot.pause_loop_started = True
        bot.loop.create_task(pause_state_loop())
    try:
        synced = await bot.tree.sync()
        print(f"Đã đăng nhập {bot.user}; đồng bộ {len(synced)} slash command.")
    except Exception as exc:
        print(f"Không đồng bộ được slash command: {type(exc).__name__}: {exc}")
    print("UHK AI Chat đang online.")


@bot.tree.command(name="start", description="Bật chế độ Gemini chat trong kênh này")
async def start(interaction: discord.Interaction):
    await interaction.response.defer(thinking=True)
    ok, status = await check_gemini_api()
    active_channels.add(interaction.channel_id)
    history[interaction.channel_id].clear()

    if ok:
        message = (
            "🤖 **UHK AI Chat đã bật!**\n"
            f"🟢 **Gemini API:** {status}\n"
            "Nói gì đi, tao đang chờ có đứa để cà khịa đây 💀"
        )
    else:
        message = (
            "🤖 **Bot Discord đã bật chế độ chat**, nhưng Gemini chưa sẵn sàng.\n"
            f"🔴 **Gemini API:** {status}\n"
            "Tạm thời chưa trả lời được; kiểm tra API key/model rồi thử lại."
        )
    await interaction.edit_original_response(content=message)


@bot.tree.command(
    name="setting-prompt",
    description="Cài prompt tùy chỉnh cho bot (chỉ người được whitelist)",
)
@app_commands.describe(prompt="Prompt mới cho bot, tối đa 4000 ký tự")
async def setting_prompt(interaction: discord.Interaction, prompt: str):
    global custom_prompt
    if interaction.user.id not in PROMPT_WHITELIST:
        await interaction.response.send_message(
            "⛔ Mày không nằm trong whitelist nên không được chỉnh prompt.",
            ephemeral=True,
        )
        return

    prompt = prompt.strip()
    if not prompt:
        await interaction.response.send_message(
            "⚠️ Prompt không được để trống.",
            ephemeral=True,
        )
        return

    custom_prompt = prompt[:4000]
    await interaction.response.send_message(
        "✅ Đã áp dụng prompt tùy chỉnh tạm thời. Bot sẽ dùng prompt này cho các tin nhắn tiếp theo. "
        "Khi workflow bị stop và chạy lại, prompt sẽ tự trở về mặc định.",
        ephemeral=True,
    )


@bot.tree.command(name="stop", description="Admin tắt bot và hủy GitHub Actions")
@app_commands.checks.has_permissions(administrator=True)
async def stop(interaction: discord.Interaction):
    await interaction.response.send_message(
        "🛑 Admin đã ra lệnh tắt bot. Đang dừng GitHub Actions…",
        allowed_mentions=discord.AllowedMentions.none(),
    )
    await asyncio.sleep(3)
    if not GITHUB_TOKEN or not GITHUB_REPOSITORY or not GITHUB_RUN_ID:
        print("Thiếu thông tin GitHub để tự hủy workflow.")
        return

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
                    body = (await response.text())[:300]
                    print(f"Không hủy được workflow ({response.status}): {body}")
                else:
                    print("Đã gửi yêu cầu hủy GitHub Actions.")
    except Exception as exc:
        print(f"Lỗi khi yêu cầu hủy workflow: {type(exc).__name__}: {exc}")


@stop.error
async def stop_error(interaction: discord.Interaction, error: app_commands.AppCommandError):
    if isinstance(error, app_commands.MissingPermissions):
        message = "⛔ Lệnh này chỉ dành cho Admin có quyền Administrator."
    else:
        message = f"Không thực hiện được lệnh stop: {type(error).__name__}."
    if interaction.response.is_done():
        await interaction.followup.send(message, ephemeral=True)
    else:
        await interaction.response.send_message(message, ephemeral=True)


@bot.event
async def on_message(message: discord.Message):
    if message.author.bot or message.channel.id not in active_channels or bot_paused:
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
            error_text = str(exc)[:350]
            print(f"Gemini error: {type(exc).__name__}: {error_text}")
            await message.reply(
                f"⚠️ Gemini chưa trả lời được: {error_text}",
                mention_author=False,
                allowed_mentions=discord.AllowedMentions.none(),
            )


bot.run(DISCORD_TOKEN)
