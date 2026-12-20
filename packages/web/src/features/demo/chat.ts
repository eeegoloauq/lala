/**
 * In-page text chats for the demo build: #general with a short history and #announcements
 * with the latest release notes read from git tags at build time.
 */
import releases from 'virtual:lala-releases';
import type { ChannelsResponse, ChatAttachment, ChatEvent, ChatMessage, ServerRules, TextChannel } from '../../lib/types';

interface Person { identity: string; name: string }
interface DemoChannel extends Omit<TextChannel, 'canPost' | 'lastMessageId'> {
    messages: ChatMessage[];
}

const MAX_LENGTH = 4000;
const MAX_REACTIONS = 20;
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}]|\u200d|\ufe0f|\u20e3)*$/u;
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|audio\/(mpeg|ogg|wav|webm|mp4|flac)|video\/(mp4|webm))$/;

const RULES_TEXT = `Demo instance. State lives in your browser and resets on reload.`;

let seq = 0;
const newId = (at: number) => `${at}-${seq++}`;

function releaseText(version: string, notes: string): string {
    const [title, ...rest] = notes.split('\n');
    const body = rest.join('\n')
        .replace(/\n {2,}(\S)/g, ' $1')
        .replace(/^(New|Fixed|Changed|Removed)$/gm, '**$1**');
    return `## Lala ${version}: ${title}\n${body.trim()}`;
}

export function demoChat(me: string, myName: () => string, people: readonly Person[]) {
    const rules: Omit<ServerRules, 'accepted'> = { text: RULES_TEXT, version: '1', required: true, updatedAt: Date.now() - 86_400_000 };
    let accepted = false;
    const pending = new Map<string, ChatAttachment>();
    const pinnedAt = new Map<string, number>();
    const listeners = new Set<(e: ChatEvent) => void>();
    const emit = (e: ChatEvent) => listeners.forEach(fn => fn(e));
    const byName = (name: string) => people.find(p => p.name === name) ?? people[0];

    const message = (channel: string, who: Person, text: string, at: number, extra: Partial<ChatMessage> = {}): ChatMessage =>
        ({ id: newId(at), channel, identity: who.identity, name: who.name, text, at, ...extra });
    const preview = (m: ChatMessage) => ({ id: m.id, identity: m.identity, name: m.name, text: m.text.slice(0, 200) });

    const general: DemoChannel = { id: 'general', name: 'general', topic: 'General', messages: [] };
    const announcements: DemoChannel = { id: 'announcements', name: 'announcements', topic: 'Releases', messages: [] };
    const channels = [general, announcements];

    const now = Date.now();
    const first = message(
        'general',
        byName('Bruno'),
        'A few quick tips:\n- Noise suppression (`RNNoise`) is in **Settings → Audio**\n- Text-to-speech can read call chat aloud (**Settings → Chat**)\n- Password rooms are end-to-end encrypted — keys stay on your device',
        now - 180 * 60_000,
        { pinned: true, reactions: { '👍': [byName('Sasha').identity, byName('Kofi').identity] } },
    );
    pinnedAt.set(first.id, first.at);
    general.messages.push(
        first,
        message('general', byName('Sasha'), 'In a call you can invite **Dice** via **+ Add bot** or control **Radio** with `!play` and `!skip`.', now - 110 * 60_000, { reply: preview(first) }),
        message('general', byName('Kofi'), 'Screen share does up to 60 fps with system audio in Chrome and the desktop app.', now - 40 * 60_000),
    );

    const lala = { identity: 'bot-lala', name: 'Lala' };
    for (const r of [...releases].reverse()) {
        announcements.messages.push(message('announcements', lala, releaseText(r.version, r.notes), Date.parse(r.date) || now));
    }
    if (!releases.length) announcements.messages.push(message('announcements', lala, 'Release notes show up here.', now - 3600_000));

    const describe = (c: DemoChannel): TextChannel =>
        ({ id: c.id, name: c.name, topic: c.topic, canPost: true, lastMessageId: c.messages.at(-1)?.id });

    const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const fail = (status: number, error: string) => json(status, { error });
    const noContent = () => new Response(null, { status: 204 });

    return {
        rulesPending: () => rules.required && !accepted,

        onEvent(fn: (e: ChatEvent) => void): () => void {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },

        handle(path: string, method: string, init: RequestInit): Response | null {
            const url = new URL(path, 'http://demo');
            const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
            if (url.pathname === '/rules/accept' && method === 'POST') {
                if (body.version !== rules.version) return fail(409, 'invalid_input');
                accepted = true;
                return noContent();
            }
            if (url.pathname === '/chats' && method === 'GET') {
                const visible = rules.required && !accepted ? [] : channels;
                const mentions = visible.flatMap(c => c.messages.filter(m => m.text.includes(`<@${me}>`)).map(m => ({ channel: c.id, id: m.id }))).slice(-50);
                return json(200, { channels: visible.map(describe), rules: { ...rules, accepted }, mentions } satisfies ChannelsResponse);
            }
            const m = url.pathname.match(/^\/chats\/([^/]+)\/(messages|files|pins|search)(?:\/([^/]+))?(?:\/reactions\/([^/]+))?$/);
            if (!m) return null;
            const channel = channels.find(c => c.id === decodeURIComponent(m[1]));
            if (!channel) return fail(404, 'channel_not_found');
            const [, , kind, messageId, emoji] = m;

            if (kind === 'search' && !messageId && method === 'GET') {
                const q = (url.searchParams.get('q') ?? '').trim();
                if (!q || q.length > 200) return fail(400, 'invalid_input');
                const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 25, 1), 50);
                const needle = q.toLowerCase();
                const matches = channel.messages
                    .filter(x => x.text.toLowerCase().includes(needle) || x.attachments?.some(a => a.name.toLowerCase().includes(needle)))
                    .slice()
                    .reverse();
                return json(200, { messages: matches.slice(0, limit), more: matches.length > limit });
            }

            if (kind === 'files' && method === 'POST') {
                const file = init.body as Blob;
                const name = decodeURIComponent(new Headers(init.headers).get('X-File-Name') ?? 'file').slice(0, 200);
                const type = INLINE.test(file.type) ? file.type : 'application/octet-stream';
                const attachment: ChatAttachment = { id: `f${Date.now()}${seq++}`, name, type, size: file.size, url: URL.createObjectURL(new Blob([file], { type })) };
                pending.set(attachment.id, attachment);
                return json(201, { attachment });
            }

            if (kind === 'pins') {
                if (!messageId && method === 'GET') {
                    const pins = channel.messages.filter(x => x.pinned).sort((a, b) => (pinnedAt.get(b.id) ?? 0) - (pinnedAt.get(a.id) ?? 0));
                    return json(200, { messages: pins });
                }
                const target = channel.messages.find(x => x.id === messageId);
                if (!target || (method !== 'PUT' && method !== 'DELETE')) return fail(404, 'not_found');
                target.pinned = method === 'PUT' || undefined;
                if (target.pinned) pinnedAt.set(target.id, Date.now()); else pinnedAt.delete(target.id);
                emit({ type: 'chat_pinned', channel: channel.id, message: target });
                return noContent();
            }

            if (!messageId && method === 'GET') {
                const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 100);
                const before = url.searchParams.get('before');
                const end = before ? channel.messages.findIndex(x => x.id === before) : channel.messages.length;
                const upTo = end < 0 ? channel.messages.length : end;
                const from = Math.max(0, upTo - limit);
                return json(200, { messages: channel.messages.slice(from, upTo), more: from > 0 });
            }
            if (!messageId && method === 'POST') {
                const text = typeof body.text === 'string' ? body.text.trim() : '';
                const files = Array.isArray(body.attachments) ? body.attachments as Array<{ id: string; spoiler?: boolean }> : [];
                const attachments = files.map(f => pending.get(f.id) && { ...pending.get(f.id)!, spoiler: !!f.spoiler || undefined });
                if ((!text && !attachments.length) || text.length > MAX_LENGTH || attachments.some(a => !a)) return fail(400, 'invalid_input');
                const original = typeof body.replyTo === 'string' ? channel.messages.find(x => x.id === body.replyTo) : undefined;
                if (body.replyTo !== undefined && !original) return fail(404, 'not_found');
                files.forEach(f => pending.delete(f.id));
                const msg = message(channel.id, { identity: me, name: myName() }, text, Date.now(), {
                    attachments: attachments.length ? attachments as ChatAttachment[] : undefined,
                    reply: original && preview(original),
                });
                channel.messages.push(msg);
                emit({ type: 'chat_message', message: msg });
                return json(201, msg);
            }
            const target = channel.messages.find(x => x.id === messageId);
            if (!target) return fail(404, 'not_found');
            if (!emoji && method === 'DELETE') {
                channel.messages.splice(channel.messages.indexOf(target), 1);
                pinnedAt.delete(target.id);
                emit({ type: 'chat_deleted', channel: channel.id, id: target.id });
                return noContent();
            }
            if (emoji && (method === 'PUT' || method === 'DELETE')) {
                const e = decodeURIComponent(emoji);
                if (!EMOJI.test(e) || e.length > 16) return fail(400, 'invalid_input');
                const reactions = { ...target.reactions };
                const list = reactions[e] ?? [];
                if (method === 'PUT') {
                    if (!list.length && Object.keys(reactions).length >= MAX_REACTIONS) return fail(409, 'invalid_input');
                    if (!list.includes(me)) reactions[e] = [...list, me];
                } else {
                    reactions[e] = list.filter(i => i !== me);
                    if (!reactions[e].length) delete reactions[e];
                }
                target.reactions = reactions;
                emit({ type: 'chat_reactions', channel: channel.id, id: target.id, reactions });
                return noContent();
            }
            return fail(404, 'not_found');
        },
    };
}
