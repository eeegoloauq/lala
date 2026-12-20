/**
 * In-page API for the demo build (`npm run build:demo`). Mirrors packages/api routes and
 * error codes so the client runs unchanged. Never bundled into regular builds (IS_DEMO).
 */
import type { AccessStatus, AddedBot, Me, PresenceBot, PresenceChoice, PresencePerson, PresenceProfile, PresenceStatus, RoomBan, RoomBot, RoomInfo, ServerBan, TokenResponse } from '../../lib/types';
import { shownStatus } from '../../lib/presence';
import { setDemoAvatars } from '../../lib/avatarUtils';
import { deriveRoomKeys } from '../../lib/roomKeys';
import type { BotDetails } from '../../lib/bots';
import { DEMO_GAME, DEMO_GAME_2, demoAvatar } from './avatars';
import { demoChat } from './chat';

setDemoAvatars(demoAvatar);

interface Person { identity: string; name: string; bot?: BotDetails }

interface DemoRoom {
    id: string;
    name: string;
    createdAt: number;
    creator: string;
    maxParticipants: number;
    permanent: boolean;
    salt?: string;
    key?: string;
    people: Person[];
    muted: Set<string>;
    deafened: Set<string>;
    serverMuted: Set<string>;
    voiced: Set<string>;
    sharing: Set<string>;
    bans: RoomBan[];
    added: AddedBot[];
}

const ME = 'demo00000000000000000000000000000you';
export const DEMO_PASSWORD = 'lala';
export const MY_IDENTITY = ME;

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
const person = (name: string): Person => ({ identity: `demo-${name.toLowerCase()}-${randomId()}`, name });
const DICE_BOT: Person = {
    identity: 'bot-dice',
    name: 'Dice',
    bot: {
        name: 'Dice',
        status: 'Ready to roll',
        commands: [
            { name: '!roll', description: 'dice such as 2d6' },
            { name: '!leave', description: 'remove Dice from this room', scope: 'room' },
        ],
        speaks: false,
        chats: true,
        listens: false,
    },
};

interface RadioTrack {
    title: string;
    artist?: string;
    duration?: string;
    addedBy?: string;
}

const RADIO_TRACKS: readonly RadioTrack[] = [
    { title: 'Teardrop', artist: 'Massive Attack', duration: '5:29' },
    { title: 'All I Need', artist: 'Air', duration: '4:28' },
    { title: 'Roygbiv', artist: 'Boards of Canada', duration: '2:31' },
];
const radioStatus = (track: RadioTrack) => [track.title, track.artist].filter(Boolean).join(' · ');
let radioTrack = RADIO_TRACKS[0];
export const RADIO_ID = 'bot-radio';

const RADIO: Person = {
    identity: RADIO_ID,
    name: 'Radio',
    bot: {
        name: 'Radio',
        status: radioStatus(radioTrack),
        commands: [
            { name: '!play', description: 'song name' },
            { name: '!skip', description: 'next song' },
            { name: '!queue', description: "what's next" },
            { name: '!np', description: 'current song' },
        ],
        speaks: true,
        chats: true,
        listens: false,
    },
};

const [SASHA, BRUNO, KOFI] = ['Sasha', 'Bruno', 'Kofi'].map(person);
const EVERYONE = [SASHA, BRUNO, KOFI];

function room(name: string, people: Person[], extra: Partial<DemoRoom> = {}): DemoRoom {
    return {
        id: randomId(),
        name,
        createdAt: Date.now() - 1000 * 60 * 25,
        creator: people[0]?.identity ?? ME,
        maxParticipants: 0,
        permanent: false,
        people,
        muted: new Set(),
        deafened: new Set(),
        serverMuted: new Set(),
        voiced: new Set(),
        sharing: new Set(),
        bans: [],
        added: [],
        ...extra,
    };
}

const rooms: DemoRoom[] = [
    room('Lounge', [BRUNO, SASHA, RADIO], { id: 'lounge', permanent: true, muted: new Set([SASHA.identity]) }),
    room('Chill', [], { id: 'chill', permanent: true }),
    room(`Locked · ${DEMO_PASSWORD}`, [], { id: 'locked' }),
];

const presence = new Map<string, PresenceStatus>([
    [BRUNO.identity, 'online'],
    [SASHA.identity, 'online'],
    [KOFI.identity, 'idle'],
]);

const MIN = 60_000;
const demoStart = Date.now();
const PROFILES = new Map<string, PresenceProfile>([
    [BRUNO.identity, {
        timeZone: 'Europe/Berlin',
        device: 'desktop',
        activity: { kind: 'playing', name: 'Hollow Depths', startedAt: demoStart - 45 * MIN, image: DEMO_GAME },
    }],
    [SASHA.identity, { timeZone: 'America/New_York', device: 'desktop' }],
    [KOFI.identity, {
        timeZone: 'Africa/Accra',
        device: 'desktop',
        activity: { kind: 'playing', name: 'Orbital Freight', startedAt: demoStart - 12 * MIN, image: DEMO_GAME_2 },
    }],
]);

let mine: { status: PresenceChoice; idle: boolean; name: string } = { status: 'online', idle: false, name: 'You' };
let myProfile: PresenceProfile = {};
let myAvatarVersion: string | undefined;

const chat = demoChat(ME, () => mine.name, EVERYONE);
export const onChatEvent = chat.onEvent;

const BEFORE_RULES = new Set(['/access', '/me', '/me/avatar', '/chats', '/rules/accept']);
const serverBans: ServerBan[] = [];

const lockedRoom = rooms.find(r => r.id === 'locked')!;
const lockedKeys = (async () => {
    lockedRoom.salt = btoa(randomId());
    lockedRoom.key = (await deriveRoomKeys(DEMO_PASSWORD, lockedRoom.salt)).authKey;
})();

const listeners = new Set<() => void>();
const changed = () => listeners.forEach(fn => fn());

export function onRoomsChanged(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export interface CallState {
    people: readonly Person[];
    muted: ReadonlySet<string>;
    deafened: ReadonlySet<string>;
    serverMuted: ReadonlySet<string>;
    sharing: ReadonlySet<string>;
    added: readonly AddedBot[];
}

export function callState(roomId: string): CallState | null {
    const r = rooms.find(x => x.id === roomId);
    return r ? { people: [...r.people], muted: new Set(r.muted), deafened: new Set(r.deafened), serverMuted: new Set(r.serverMuted), sharing: new Set(r.sharing), added: [...r.added] } : null;
}

export function currentRadioTrack(): RadioTrack {
    return radioTrack;
}

export function nextRadioTrack(): RadioTrack {
    const current = RADIO_TRACKS.findIndex(track => radioStatus(track) === radioStatus(radioTrack));
    return RADIO_TRACKS[(current + 1) % RADIO_TRACKS.length];
}

export function findRadioTrack(query: string): RadioTrack {
    const normalized = query.toLowerCase();
    return RADIO_TRACKS.find(({ title, artist }) =>
        [title, `${artist} ${title}`, `${title} ${artist}`].some(value => value.toLowerCase() === normalized)
    ) ?? { title: Array.from(query).slice(0, 60).join('') };
}

export function setRadioTrack(roomId: string, track: RadioTrack): void {
    const radio = rooms.find(r => r.id === roomId)?.people.find(p => p.identity === RADIO_ID);
    if (!radio?.bot) return;
    radioTrack = track;
    radio.bot = { ...radio.bot, status: radioStatus(track) };
    changed();
}

export function enterRoom(roomId: string, name: string): void {
    const r = rooms.find(x => x.id === roomId);
    if (!r || r.people.some(p => p.identity === ME)) return;
    r.people.push({ identity: ME, name });
    changed();
}

export function setMyState(roomId: string, state: { muted: boolean; deafened: boolean; sharing: boolean }): void {
    const r = rooms.find(x => x.id === roomId);
    if (!r) return;
    for (const [set, on] of [[r.muted, state.muted], [r.deafened, state.deafened], [r.sharing, state.sharing]] as const) {
        if (on) set.add(ME); else set.delete(ME);
    }
    changed();
}

export function leaveRoom(roomId: string): void {
    const r = rooms.find(x => x.id === roomId);
    if (!r) return;
    removePerson(r, ME);
    changed();
}

function removePerson(r: DemoRoom, identity: string) {
    r.people = r.people.filter(p => p.identity !== identity);
    for (const set of [r.muted, r.deafened, r.serverMuted, r.voiced, r.sharing]) set.delete(identity);
}

function describePresence(): PresencePerson[] {
    return [
        ...EVERYONE.map(({ identity, name }) => {
            const status = presence.get(identity) ?? 'offline';
            return { identity, name, status, profile: status === 'offline' ? undefined : PROFILES.get(identity) };
        }),
        { identity: ME, name: mine.name, avatar: myAvatarVersion, status: shownStatus(mine.status, mine.idle), profile: myProfile },
    ];
}

function describeBots(): PresenceBot[] {
    return [DICE_BOT, RADIO].map(p => ({
        identity: p.identity,
        name: p.name,
        avatar: demoAvatar(p.identity) ? 'demo' : undefined,
        online: true,
        status: p.bot?.status ?? '',
        commands: p.bot?.commands ?? [],
        rights: { speak: !!p.bot?.speaks, chat: !!p.bot?.chats, listen: !!p.bot?.listens },
        chats: ['general'],
    }));
}

function describe(r: DemoRoom): RoomInfo {
    return {
        id: r.id,
        displayName: r.name,
        numParticipants: r.people.length,
        maxParticipants: r.maxParticipants,
        passwordSalt: r.salt,
        creationTime: r.createdAt,
        participants: r.people.map(({ identity, name }) => ({ identity, name })),
        adminIdentity: r.creator,
        permanent: r.permanent,
        stage: false,
        canModerate: true,
        canJoin: true,
        screenSharingParticipants: [...r.sharing],
        mutedParticipants: [...r.muted],
        deafenedParticipants: [...r.deafened],
        serverMutedParticipants: [...r.serverMuted],
        voicedParticipants: [...r.voiced],
        cannotSpeakParticipants: [],
        listeningParticipants: r.people.filter(p => p.bot?.listens).map(p => p.identity),
        canAddBots: true,
        addedBots: r.added,
    };
}

type Body = Record<string, unknown>;
const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = () => json(200, { ok: true });
const fail = (status: number, error: string) => json(status, { error });

export async function handle(path: string, init: RequestInit = {}): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase();
    const body: Body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    await new Promise(resolve => setTimeout(resolve, 60));

    if (chat.rulesPending() && !BEFORE_RULES.has(path.split('?')[0])) return fail(403, 'rules_required');
    const chatAnswer = chat.handle(path, method, init);
    if (chatAnswer) return chatAnswer;

    if (path === '/access' && method === 'GET') return json(200, { required: false, granted: true } satisfies AccessStatus);
    if (path === '/me') return json(200, { identity: ME, role: 'admin', allowed: true, canCreateRooms: true, serverName: 'Lala', avatar: myAvatarVersion, textChats: true } satisfies Me);
    if (path === '/me/avatar' && method === 'POST') {
        myAvatarVersion = Math.random().toString(16).slice(2, 10).padEnd(16, '0');
        return json(200, { avatar: myAvatarVersion });
    }
    if (path === '/me/avatar' && method === 'DELETE') {
        myAvatarVersion = undefined;
        return new Response(null, { status: 204 });
    }
    if (path === '/presence' && method === 'GET') return json(200, { people: describePresence(), bots: describeBots() });
    if (path === '/presence' && method === 'PUT') {
        mine = { status: body.status as PresenceChoice, idle: !!body.idle, name: String(body.name ?? '').slice(0, 50) || 'You' };
        const sent = (body.profile ?? {}) as PresenceProfile;
        const next: PresenceProfile = { about: typeof sent.about === 'string' ? sent.about.slice(0, 190) : undefined, timeZone: sent.timeZone, device: sent.device };
        if (JSON.stringify(next) !== JSON.stringify(myProfile)) { myProfile = next; changed(); }
        return new Response(null, { status: 204 });
    }
    if (path === '/rooms' && method === 'GET') return json(200, { rooms: rooms.map(describe) });
    if (path === '/rooms' && method === 'POST') return createRoom(body);
    if (path === '/token' && method === 'POST') return token(body);
    if (path === '/admin/bans') return json(200, { bans: serverBans });
    if (path === '/admin/ban' || path === '/admin/unban') return serverBan(path === '/admin/ban', String(body.identity ?? ''));

    const b = path.match(/^\/rooms\/([^/]+)\/bots(?:\/([a-z0-9-]+))?$/);
    if (b) return roomBots(decodeURIComponent(b[1]), b[2], method);

    const m = path.match(/^\/rooms\/([^/]+)(?:\/admin\/([a-z]+))?$/);
    const r = m && rooms.find(x => x.id === decodeURIComponent(m[1]));
    if (m && !r) return fail(404, 'room_not_found');
    if (r && !m![2]) {
        if (method === 'GET') return json(200, describe(r));
        if (method === 'DELETE') {
            if (r.permanent) return fail(403, 'forbidden');
            rooms.splice(rooms.indexOf(r), 1);
            changed();
            return ok();
        }
    }
    if (r && m![2]) return moderate(r, m![2], body);
    return fail(404, 'not_found');
}

function roomBots(roomId: string, key: string | undefined, method: string): Response {
    const r = rooms.find(x => x.id === roomId);
    if (!r) return fail(404, 'room_not_found');
    if (!key && method === 'GET') {
        const bots: RoomBot[] = [{
            key: 'dice',
            identity: DICE_BOT.identity,
            name: DICE_BOT.name,
            listens: false,
            online: true,
            added: r.added.some(a => a.identity === DICE_BOT.identity),
            status: DICE_BOT.bot?.status,
        }];
        return json(200, { bots });
    }
    if (key !== 'dice') return fail(404, 'bot_not_found');
    if (method === 'POST') {
        if (r.salt) return fail(409, 'password_room');
        const created = !r.added.some(a => a.identity === DICE_BOT.identity);
        if (created) r.added.push({ identity: DICE_BOT.identity, addedBy: ME, addedByName: r.people.find(p => p.identity === ME)?.name ?? 'You' });
        changed();
        setTimeout(() => {
            if (!r.added.some(a => a.identity === DICE_BOT.identity) || r.people.some(p => p.identity === DICE_BOT.identity)) return;
            r.people.push(DICE_BOT);
            changed();
        }, 700);
        return json(created ? 201 : 200, { ok: true });
    }
    if (method === 'DELETE') {
        if (!r.added.some(a => a.identity === DICE_BOT.identity)) return fail(404, 'not_found');
        r.added = r.added.filter(a => a.identity !== DICE_BOT.identity);
        removePerson(r, DICE_BOT.identity);
        changed();
        return ok();
    }
    return fail(404, 'not_found');
}

function createRoom(body: Body): Response {
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 50) : '';
    const max = body.maxParticipants ?? 0;
    if (!name || !Number.isInteger(max) || (max as number) < 0 || (max as number) > 100) return fail(400, 'invalid_input');
    const existing = rooms.find(x => x.name === name);
    if (existing) return json(200, describe(existing));
    const password = body.password as { salt?: string; key?: string } | undefined;
    const created = room(name, [], { creator: ME, createdAt: Date.now(), maxParticipants: max as number, salt: password?.salt, key: password?.key });
    rooms.push(created);
    changed();
    return json(201, describe(created));
}

async function token(body: Body): Promise<Response> {
    const r = rooms.find(x => x.id === body.room);
    if (!r) return fail(404, 'room_not_found');
    if (r.bans.some(b => b.identity === ME)) return fail(403, 'banned');
    if (r === lockedRoom) await lockedKeys;
    if (r.key && !body.passwordKey) return fail(401, 'password_required');
    if (r.key && body.passwordKey !== r.key) return fail(401, 'wrong_password');
    const inside = r.people.some(p => p.identity === ME);
    if (!inside && r.maxParticipants && r.people.length >= r.maxParticipants) return fail(403, 'room_full');
    if (!inside) {
        r.people.push({ identity: ME, name: typeof body.name === 'string' && body.name ? body.name : 'You' });
        changed();
    }
    return json(200, { token: 'demo', identity: ME, url: '', canModerate: true } satisfies TokenResponse);
}

function moderate(r: DemoRoom, action: string, body: Body): Response {
    if (action === 'bans') return json(200, { bans: r.bans });
    const target = String(body.identity ?? '');
    const name = r.people.find(p => p.identity === target)?.name ?? r.bans.find(b => b.identity === target)?.name ?? target;
    switch (action) {
        case 'kick': removePerson(r, target); break;
        case 'ban':
            if (!r.bans.some(b => b.identity === target)) r.bans.push({ identity: target, name });
            removePerson(r, target);
            break;
        case 'unban': r.bans = r.bans.filter(b => b.identity !== target); break;
        case 'mute':
            if (typeof body.muted !== 'boolean') return fail(400, 'invalid_input');
            if (body.muted) r.serverMuted.add(target); else r.serverMuted.delete(target);
            break;
        case 'move': {
            const to = rooms.find(x => x.id === body.to);
            const targetPerson = r.people.find(p => p.identity === target);
            if (!to || to === r) return fail(to ? 400 : 404, to ? 'invalid_input' : 'room_not_found');
            if (!targetPerson || target === ME) return fail(targetPerson ? 400 : 404, targetPerson ? 'invalid_input' : 'not_found');
            if (to.key) return fail(400, 'password_room');
            if (to.bans.some(b => b.identity === target)) return fail(403, 'banned');
            if (to.maxParticipants && to.people.length >= to.maxParticipants) return fail(403, 'room_full');
            removePerson(r, target);
            to.people.push(targetPerson);
            break;
        }
        case 'voice':
            if (typeof body.allowed !== 'boolean') return fail(400, 'invalid_input');
            if (body.allowed) r.voiced.add(target); else r.voiced.delete(target);
            break;
        default: return fail(404, 'not_found');
    }
    changed();
    return ok();
}

function serverBan(ban: boolean, identity: string): Response {
    if (!identity) return fail(400, 'invalid_input');
    const i = serverBans.findIndex(b => b.identity === identity);
    if (ban && i < 0) {
        const name = rooms.flatMap(r => r.people).find(p => p.identity === identity)?.name ?? identity;
        serverBans.push({ identity, name });
        for (const r of rooms) removePerson(r, identity);
        changed();
    }
    if (!ban && i >= 0) serverBans.splice(i, 1);
    return ok();
}
