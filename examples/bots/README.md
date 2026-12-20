# Example bot: Dice

A bot that people add to their room from "Add bot". It rolls dice on `!roll 2d6` and answers
with a card, and leaves the room for good on `!leave`. It uses the [client API](../../docs/api.md#bots)
and LiveKit's Node SDK, and runs anywhere that can reach the Lala server: it needs no open
port or webhook URL.

In `config/lala.yaml`, with the secret from `node dist/bot-secret.js dice` (see
[self-hosting](../../docs/self-hosting.md#bots)):

```yaml
bots:
  dice:
    name: Dice
    secret: "scrypt$16384$8$1$…"
    publicKey: "…"         # optional: lets people add it to password rooms
    invite: everyone       # who may add it: everyone, members or admins
    rights: [chat]
```

Run it with Node 22 or later:

```sh
npm ci
LALA_URL=https://lala.example.com \
LALA_BOT_CREDENTIAL=dice.<secret> \
LALA_BOT_PRIVATE_KEY=<private-key> \
node dice.mjs
```

`LALA_BOT_PRIVATE_KEY` is only needed when `publicKey:` is set for password rooms.

The e2e suite (`e2e/tests/add-bot.spec.ts`) runs this bot under two accounts.

## Example bot: LLM assistant (`llm.mjs`)

Answers in persistent text chats when mentioned (`@Assistant`), replied to, or called with
`!ask`, and in voice rooms' call chat on `!ask`. Image attachments in text chats (PNG, JPEG,
WebP, GIF up to 5 MB) are forwarded to multimodal models automatically. Works with any
OpenAI-compatible Chat Completions endpoint (OpenAI, Gemini, OpenRouter, Ollama, vLLM).

In `config/lala.yaml`:

```yaml
bots:
  assistant:
    name: Assistant
    secret: "scrypt$16384$8$1$…"
    chats: [general]       # text chat IDs the bot may read and reply in
    invite: members        # optional: allow adding it to voice rooms for !ask
    rights: [chat]
```

Run it:

```sh
LALA_URL=https://lala.example.com \
LALA_BOT_CREDENTIAL=assistant.<secret> \
LLM_API_KEY=<provider-key> \
LLM_MODEL=gpt-4o-mini \
node llm.mjs
```

## Run with Docker

Copy `.env.example` to `.env`, fill in the values, and start the bots you want:

```sh
cp .env.example .env
docker compose --profile dice up -d --build
docker compose --profile assistant up -d --build
```

The container runs read-only as the unprivileged `node` user with all Linux capabilities dropped.
No open ports are needed.

### Voice (speech-to-speech) with LiveKit Agents

For voice calls where the model listens and speaks (Gemini Live, OpenAI Realtime, or
STT → LLM → TTS), run a `livekit-agents` worker as a normal Lala bot rather than using
LiveKit's `AgentDispatch` (which would require `LIVEKIT_API_SECRET`). Grant the bot
`rights: [speak, listen, chat]`, wait for `invited` on `GET /api/bot/events`, fetch a room
token with `POST /api/token`, and connect `AgentSession` to that room. In multi-person rooms,
gate turns with a wake word or explicit `!ask` trigger so the model does not interrupt
human-to-human conversation.
