# UHK AI Chat

Discord chat bot powered by Gemini. The bot only starts when an administrator manually runs the GitHub Actions workflow.

## GitHub repository secrets

Add these under **Settings → Secrets and variables → Actions → New repository secret**:

- \`DISCORD_TOKEN\`: Discord bot token.
- \`GEMINI_API_KEY\`: Google Gemini API key.

The workflow provides its own \`GITHUB_TOKEN\`; no separate GitHub personal access token is required. Its \`actions: write\` permission lets the admin-only \`/stop\` command cancel the currently running workflow.

## Discord Developer Portal

Enable **Message Content Intent** for the bot under Bot → Privileged Gateway Intents. Invite the bot with scopes \`bot\` and \`applications.commands\`, and permissions to view channels, send messages, read message history, and use slash commands.

## Start and stop

1. Open **Actions → UHK AI Chat Bot → Run workflow** to start the bot manually.
2. In Discord, use \`/start\` in the channel where Gemini should chat.
3. Use \`/stop\` as a server Administrator to cancel the running GitHub Actions job and take the bot offline.
4. To bring it online again, manually run the workflow again.

GitHub-hosted runners have a maximum job duration. This workflow is configured for 6 hours; it does not restart itself. GitHub Actions scheduling and runner availability are not a guaranteed 24/7 hosting service.


## Chat controls

After starting the bot with `/start` in a channel, the bot replies to ordinary user messages by default.

- `/reply-all enabled:true`: reply to every user message in the current channel.
- `/reply-all enabled:false`: only reply when mentioned or when someone replies to one of the bot's messages.
- `/reply-bots enabled:true`: also reply to messages sent by other Discord bots/apps.
- `/reply-bots enabled:false`: ignore other bots/apps again.

Only server Administrators can change these settings. The settings are per-channel and reset when the bot workflow restarts. To prevent bot-to-bot loops, the bot ignores its own messages and stops after three consecutive bot-triggered replies until a human sends a message.

## Image understanding

The bot can analyze image attachments sent in the active channel. The Gemini version sends images to Gemini directly. The Groq version keeps `openai/gpt-oss-120b` for chat and uses `qwen/qwen3.8-27b` as a separate vision model to describe images first.
