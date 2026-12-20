// LLM assistant: an example Lala bot that answers in text chats (on @mention, reply or
// `!ask`, including image attachments) and in voice rooms' call chat (on `!ask`).
// Works with any OpenAI-compatible Chat Completions endpoint (OpenAI, Gemini, OpenRouter,
// Ollama, vLLM). See README.md.
//
//   LALA_URL=https://lala.example.com LALA_BOT_CREDENTIAL=llm.<secret> \
//   LLM_API_KEY=<key> LLM_MODEL=gpt-4o-mini node llm.mjs

import { createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, hkdfSync } from 'node:crypto';
import { Room, RoomEvent, dispose } from '@livekit/rtc-node';

const BASE = (process.env.LALA_URL ?? '').replace(/\/+$/, '');
const CREDENTIAL = process.env.LALA_BOT_CREDENTIAL ?? '';
const PRIVATE_KEY = process.env.LALA_BOT_PRIVATE_KEY ?? '';
const LLM_API_URL = (process.env.LLM_API_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const LLM_API_KEY = process.env.LLM_API_KEY ?? '';
const LLM_MODEL = process.env.LLM_MODEL || 'gpt-4o-mini';
const SYSTEM_PROMPT = process.env.LLM_SYSTEM_PROMPT
    || 'You are a concise, helpful assistant in a group chat. Reply in the same language as the user.';

if (!BASE || !CREDENTIAL || !LLM_API_KEY) {
    console.error('Set LALA_URL, LALA_BOT_CREDENTIAL and LLM_API_KEY (optional: LALA_BOT_PRIVATE_KEY, LLM_API_URL, LLM_MODEL).');
    process.exit(2);
}

// Fixed ASN.1 DER prefixes for raw 32-byte X25519 keys.
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const KDF_HKDF = 1; // livekit-client uses HKDF for ArrayBuffer keys (enum value in rtc-ffi-bindings).

/** Opens a sealed room media key (password rooms) using this bot's X25519 private key. */
function openSealedKey(sealedKeyB64, roomId, identity) {
    if (!PRIVATE_KEY) throw new Error('LALA_BOT_PRIVATE_KEY is required to join password rooms');
    const privRaw = Buffer.from(PRIVATE_KEY, 'base64');
    const envelope = Buffer.from(sealedKeyB64, 'base64');
    if (privRaw.length !== 32) throw new Error('Invalid LALA_BOT_PRIVATE_KEY (expected 32-byte base64)');
    if (envelope.length !== 92) throw new Error('Invalid sealedKey length');
    const privKey = createPrivateKey({ key: Buffer.concat([X25519_PKCS8_PREFIX, privRaw]), format: 'der', type: 'pkcs8' });
    const botPubRaw = createPublicKey(privKey).export({ format: 'der', type: 'spki' }).subarray(-32);
    const ephPubRaw = envelope.subarray(0, 32);
    const iv = envelope.subarray(32, 44);
    const ciphertext = envelope.subarray(44, 76);
    const tag = envelope.subarray(76, 92);
    const ephPubKey = createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, ephPubRaw]), format: 'der', type: 'spki' });
    const shared = diffieHellman({ privateKey: privKey, publicKey: ephPubKey });
    const wrapKey = Buffer.from(hkdfSync('sha256', shared, Buffer.concat([ephPubRaw, botPubRaw]), 'lala bot room key', 32));
    const decipher = createDecipheriv('aes-256-gcm', wrapKey, iv);
    decipher.setAAD(Buffer.from(`lala room key\0${roomId}\0${identity}`));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

const CHAT_TOPIC = 'lk.chat';
const MAX_REPLY_CHARS = 3900;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const COMMANDS = [
    { name: '!ask', description: 'ask the assistant a question' },
    { name: '!leave', description: 'remove the assistant from this room', scope: 'room' },
];

let botIdentity = '';
let who = CREDENTIAL.split('.')[0];
const log = (...args) => console.log(new Date().toISOString(), `[${who}]`, ...args);

/** Calls the Lala API as the bot. */
async function api(method, path, body) {
    const res = await fetch(`${BASE}/api${path}`, {
        method,
        headers: { Authorization: `Bearer ${CREDENTIAL}`, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${data.error ?? ''}`), { status: res.status, code: data.error });
    return data;
}

/** Downloads an image attachment from Lala as a base64 data URL for multimodal models. */
async function fetchImageDataUrl(attachment) {
    if (!attachment.url || !IMAGE_TYPES.has(attachment.type) || attachment.size > MAX_IMAGE_BYTES) return null;
    const url = attachment.url.startsWith('http') ? attachment.url : `${BASE}${attachment.url}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${CREDENTIAL}` } });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMAGE_BYTES) return null;
    return `data:${attachment.type};base64,${buf.toString('base64')}`;
}

/** Sends a prompt (plus optional images) to an OpenAI-compatible Chat Completions endpoint. */
async function askLlm(prompt, images = []) {
    const userContent = images.length > 0
        ? [
            { type: 'text', text: prompt || 'Describe this image.' },
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
        : prompt;

    const res = await fetch(`${LLM_API_URL}/chat/completions`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${LLM_API_KEY}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model: LLM_MODEL,
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: userContent },
            ],
        }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`LLM ${res.status}: ${data.error?.message ?? res.statusText}`);
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('LLM returned an empty reply');
    return text.length > MAX_REPLY_CHARS ? `${text.slice(0, MAX_REPLY_CHARS - 1)}…` : text;
}

// ---- Persistent text chats ----

async function onTextChatMessage(message) {
    if (!message || message.identity === botIdentity) return;
    const mentionTag = `<@${botIdentity}>`;
    const raw = (message.text ?? '').trim();
    const mentioned = raw.includes(mentionTag);
    const isAsk = /^!ask(?:\s|$)/i.test(raw);
    const repliedToBot = message.reply?.identity === botIdentity;
    if (!mentioned && !isAsk && !repliedToBot) return;

    const cleaned = raw
        .replaceAll(mentionTag, '')
        .replace(/^!ask\b/i, '')
        .trim();

    const imageAttachments = (message.attachments ?? [])
        .filter((a) => IMAGE_TYPES.has(a.type) && a.size <= MAX_IMAGE_BYTES)
        .slice(0, MAX_IMAGES);
    const images = (await Promise.all(imageAttachments.map(fetchImageDataUrl))).filter(Boolean);

    if (!cleaned && images.length === 0) return;

    const contextPrefix = message.reply?.text
        ? `[Replying to ${message.reply.name}: ${message.reply.text}]\n`
        : '';
    const prompt = `${contextPrefix}${message.name}: ${cleaned}`;

    try {
        const reply = await askLlm(prompt, images);
        await api('POST', `/chats/${encodeURIComponent(message.channel)}/messages`, {
            text: reply,
            replyTo: message.id,
        });
    } catch (err) {
        log(`text chat reply failed in #${message.channel}:`, err.message);
    }
}

// ---- Voice rooms (call chat) ----

const rooms = new Map();
const roomKeys = new Map();
let stopping = false;

async function join(roomId, roomName, sealedKey) {
    if (rooms.has(roomId)) return;
    if (sealedKey) roomKeys.set(roomId, openSealedKey(sealedKey, roomId, botIdentity));
    const roomKey = roomKeys.get(roomId);
    const { token, url } = await api('POST', '/token', { room: roomId });
    const room = new Room();
    rooms.set(roomId, room);
    room.registerTextStreamHandler(CHAT_TOPIC, (reader, { identity }) => {
        reader.readAll().then((text) => onRoomChat(roomId, room, identity, text)).catch((err) => log('reading chat failed:', err.message));
    });
    room.on(RoomEvent.Disconnected, () => {
        if (rooms.get(roomId) !== room) return;
        rooms.delete(roomId);
        log(`disconnected from ${roomName}`);
        if (!stopping) setTimeout(() => rejoin(roomId, roomName), 2000);
    });
    await room.connect(url, token, {
        autoSubscribe: false,
        dynacast: false,
        ...(roomKey && {
            encryption: {
                keyProviderOptions: {
                    sharedKey: new Uint8Array(roomKey),
                    keyDerivationFunction: KDF_HKDF,
                    ratchetWindowSize: 0,
                    failureTolerance: -1,
                },
            },
        }),
    });
    log(`joined ${roomName}`);
}

async function rejoin(roomId, roomName) {
    try {
        await join(roomId, roomName);
    } catch (err) {
        if (err.status === 403 || err.status === 404) roomKeys.delete(roomId);
        log(`not rejoining ${roomName}: ${err.message}`);
    }
}

async function leave(roomId) {
    const room = rooms.get(roomId);
    rooms.delete(roomId);
    roomKeys.delete(roomId);
    await room?.disconnect();
}

async function onRoomChat(roomId, room, from, text) {
    if (from === botIdentity) return;
    const trimmed = text.trim();
    if (trimmed === '!leave') {
        await room.localParticipant.sendText('Bye!', { topic: CHAT_TOPIC });
        await api('DELETE', `/rooms/${encodeURIComponent(roomId)}/bots/me`).catch((err) => log(err.message));
        await leave(roomId);
        return;
    }
    if (!/^!ask\s+/i.test(trimmed)) return;
    const question = trimmed.replace(/^!ask\s+/i, '').trim();
    if (!question) return;
    const name = room.remoteParticipants.get(from)?.name || 'Someone';
    try {
        const reply = await askLlm(`${name}: ${question}`);
        await room.localParticipant.sendText(reply, { topic: CHAT_TOPIC });
    } catch (err) {
        log(`room chat reply failed in ${roomId}:`, err.message);
        await room.localParticipant.sendText('Could not reach the model right now.', { topic: CHAT_TOPIC }).catch(() => {});
    }
}

// ---- Events from the server ----

async function readEvents(res, onEvent) {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            let event = 'message';
            let data = '';
            for (const line of block.split('\n')) {
                if (line.startsWith('event:')) event = line.slice(6).trim();
                else if (line.startsWith('data:')) data += line.slice(5).trim();
            }
            if (data) onEvent(event, JSON.parse(data));
        }
    }
}

function onEvent(event, data) {
    if (event === 'invited') {
        log(`added to ${data.room.name} by ${data.byName}`);
        join(data.room.id, data.room.name, data.sealedKey).catch((err) => {
            rooms.delete(data.room.id);
            roomKeys.delete(data.room.id);
            log(`joining ${data.room.name} failed: ${err.message}`);
        });
    } else if (event === 'removed') {
        log(`removed from ${data.room.id}`);
        leave(data.room.id).catch((err) => log(err.message));
    } else if (event === 'chat_message') {
        onTextChatMessage(data.message).catch((err) => log(err.message));
    }
}

async function listen() {
    let delay = 1000;
    while (!stopping) {
        try {
            const res = await fetch(`${BASE}/api/bot/events`, { headers: { Authorization: `Bearer ${CREDENTIAL}`, Accept: 'text/event-stream' } });
            if (res.status === 401) throw Object.assign(new Error('the credential was refused'), { fatal: true });
            if (!res.ok) throw new Error(`events: ${res.status}`);
            log('connected to bot event stream');
            delay = 1000;
            await readEvents(res, onEvent);
        } catch (err) {
            if (err.fatal) throw err;
            if (!stopping) log(`event stream: ${err.message}`);
        }
        if (!stopping) await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 30_000);
    }
}

async function stop() {
    stopping = true;
    await Promise.allSettled([...rooms.keys()].map(leave));
    await dispose();
    process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

for (let attempt = 0; ; attempt++) {
    try {
        const info = await api('GET', '/bot');
        botIdentity = info.identity;
        who = info.name;
        await api('POST', '/bot/profile', { status: `Model: ${LLM_MODEL}`, commands: COMMANDS });
        for (const room of info.rooms) {
            join(room.id, room.name).catch((err) => log(`joining ${room.name} failed:`, err.message));
        }
        log(`signed in as ${botIdentity} (${info.chats.length} chats, ${info.rooms.length} static rooms)`);
        break;
    } catch (err) {
        if (err.status === 401 || attempt >= 30) {
            console.error(err.message);
            process.exit(1);
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
}
await listen();
