import { randomBytes } from 'crypto';
import { redis } from './redis';
import { notifyRemoved } from './botEvents';
import type { Rights } from './config';

/**
 * The server's view of a room. Redis is the only place it lives: LiveKit holds media and
 * participants, nothing else, so there is never a second copy to disagree with.
 */
export interface RoomState {
    id: string;
    name: string;
    createdAt: number;
    /** Identity of the creator, who moderates the room. */
    creator?: string;
    maxParticipants: number; // 0 = unlimited
    /** Salt for the client-side key derivation (public) and the scrypt hash of the derived key. */
    password?: { salt: string; verifier: string };
    rights: Rights;
    /** A room from the config: it exists while it is listed there, empty or not. */
    permanent?: { position: number };
}

// The old room cache used `lala:room:<id>` for a different shape; these keys must not overlap it.
const ROOMS = 'lala:rooms';
const roomKey = (id: string) => `lala:room-state:${id}`;
const bansKey = (id: string) => `lala:room-bans:${id}`;
// Address -> identity banned from it: a ban outlasts a new device ID, for the room's lifetime.
const banIpsKey = (id: string) => `lala:room-ban-ips:${id}`;
const mutedKey = (id: string) => `lala:room-muted:${id}`;
const voiceKey = (id: string) => `lala:room-voice:${id}`;
/** Bots people added to the room: hash identity -> JSON `Invitation`. */
export const botsKey = (id: string) => `lala:room-bots:${id}`;
const NAME_PREFIX = 'lala:room-name:';

/** Live room names are unique regardless of case and surrounding spaces. */
const nameKey = (name: string) => NAME_PREFIX + name.trim().toLowerCase();

/** 16 hex chars, 64 bits: opaque, and unguessable enough to keep room URLs private. */
export const generateRoomId = () => randomBytes(8).toString('hex');

// Claims the name for a new room and stores it, or returns the live room that already
// holds the name. One script, so two people creating "General" at once get one room.
const CLAIM = `
local current = redis.call('GET', KEYS[1])
if current then
  local existing = redis.call('GET', ARGV[3] .. current)
  if existing then return existing end
end
redis.call('SET', KEYS[1], ARGV[1])
redis.call('SET', ARGV[3] .. ARGV[1], ARGV[2])
redis.call('SADD', KEYS[2], ARGV[1])
return false
`;

// Drops a room and releases its name, unless a newer room already took the name over.
const DROP = `
if redis.call('GET', KEYS[5]) == ARGV[1] then redis.call('DEL', KEYS[5]) end
redis.call('DEL', KEYS[1], KEYS[2], KEYS[3], KEYS[6], KEYS[7], KEYS[8])
redis.call('SREM', KEYS[4], ARGV[1])
`;

// Updates an existing room, renaming its name claim atomically if the name changed.
// KEYS[1] = roomKey(id), KEYS[2] = oldNameKey, KEYS[3] = newNameKey
// ARGV[1] = id, ARGV[2] = json, ARGV[3] = roomKey('')
const UPDATE = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 'not_found' end
if KEYS[2] ~= KEYS[3] then
  local holder = redis.call('GET', KEYS[3])
  if holder and holder ~= ARGV[1] and redis.call('EXISTS', ARGV[3] .. holder) == 1 then
    return 'name_taken'
  end
  if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
  redis.call('SET', KEYS[3], ARGV[1])
end
redis.call('SET', KEYS[1], ARGV[2])
return 'ok'
`;

/** Stores a new room under its name, or returns the live room that already has that name. */
export async function claimRoom(room: RoomState): Promise<{ room: RoomState; created: boolean }> {
    const existing = await redis().eval(CLAIM, 2, nameKey(room.name), ROOMS, room.id, JSON.stringify(room), roomKey('')) as string | null;
    return existing ? { room: JSON.parse(existing), created: false } : { room, created: true };
}

/** Updates an existing room's state and atomically moves its name claim if renamed. */
export async function updateRoom(room: RoomState, previousName: string): Promise<'ok' | 'not_found' | 'name_taken'> {
    return await redis().eval(
        UPDATE, 3, roomKey(room.id), nameKey(previousName), nameKey(room.name),
        room.id, JSON.stringify(room), roomKey(''),
    ) as 'ok' | 'not_found' | 'name_taken';
}

/** Stores a configured room under its name, taking the name over from a live room that has it. */
export async function putPermanentRoom(room: RoomState): Promise<void> {
    await redis().multi()
        .set(roomKey(room.id), JSON.stringify(room))
        .set(nameKey(room.name), room.id)
        .sadd(ROOMS, room.id)
        .exec();
}

export async function getRoom(id: string): Promise<RoomState | undefined> {
    const raw = await redis().get(roomKey(id));
    return raw ? JSON.parse(raw) : undefined;
}

export async function findRoomByName(name: string): Promise<RoomState | undefined> {
    const id = await redis().get(nameKey(name));
    return id ? getRoom(id) : undefined;
}

export async function listRoomStates(): Promise<RoomState[]> {
    const ids = await redis().smembers(ROOMS);
    if (ids.length === 0) return [];
    const raws = await redis().mget(ids.map(roomKey));
    return raws.filter((raw): raw is string => raw !== null).map((raw) => JSON.parse(raw));
}

export async function dropRoom(id: string): Promise<void> {
    const room = await getRoom(id);
    const name = room ? nameKey(room.name) : NAME_PREFIX;
    const added = await redis().hkeys(botsKey(id));
    await redis().eval(DROP, 8, roomKey(id), bansKey(id), mutedKey(id), ROOMS, name, voiceKey(id), botsKey(id), banIpsKey(id), id);
    // Bots added to the room learn that it is gone.
    notifyRemoved(id, added);
}

/** Banned identities with the name each had when banned, so moderators can tell them apart. */
export async function listBans(id: string): Promise<Array<{ identity: string; name: string }>> {
    return Object.entries(await redis().hgetall(bansKey(id))).map(([identity, name]) => ({ identity, name }));
}
/**
 * Banned by identity, or by the address the banned person last came from. A new device ID
 * is free to make, so the identity alone would keep no one out. `ip` is left out for callers
 * the address must not count against (bots, which share their host's, and moderators).
 */
export async function isBanned(id: string, identity: string, ip?: string): Promise<boolean> {
    const [byIdentity, byIp] = await Promise.all([
        redis().hexists(bansKey(id), identity),
        ip ? redis().hexists(banIpsKey(id), ip) : Promise.resolve(0),
    ]);
    return byIdentity === 1 || byIp === 1;
}

export async function addBan(id: string, identity: string, name: string, ip?: string | null): Promise<void> {
    const tx = redis().multi().hset(bansKey(id), identity, name);
    if (ip) tx.hset(banIpsKey(id), ip, identity);
    await tx.exec();
}

export async function removeBan(id: string, identity: string): Promise<void> {
    const ips = Object.entries(await redis().hgetall(banIpsKey(id))).filter(([, who]) => who === identity).map(([ip]) => ip);
    const tx = redis().multi().hdel(bansKey(id), identity);
    if (ips.length > 0) tx.hdel(banIpsKey(id), ...ips);
    await tx.exec();
}

export const listMuted = (id: string) => redis().smembers(mutedKey(id));
export const setMuted = (id: string, identity: string, muted: boolean) =>
    muted ? redis().sadd(mutedKey(id), identity) : redis().srem(mutedKey(id), identity);

export const listVoiced = (id: string) => redis().smembers(voiceKey(id));

/** Given the floor by a moderator in a room where they otherwise may not speak. */
export const setVoice = (id: string, identity: string, voiced: boolean) =>
    voiced ? redis().sadd(voiceKey(id), identity) : redis().srem(voiceKey(id), identity);

/** What moderators have set for someone in a room, and whether someone added them (bots). */
export async function flagsOf(id: string, identity: string): Promise<Flags> {
    const [muted, voiced, invited] = await Promise.all([
        redis().sismember(mutedKey(id), identity),
        redis().sismember(voiceKey(id), identity),
        redis().hexists(botsKey(id), identity),
    ]);
    return { muted: muted === 1, voiced: voiced === 1, invited: invited === 1 };
}

export interface Flags {
    muted: boolean;
    voiced: boolean;
    /** A bot someone added to the room; see botInvites.ts. */
    invited?: boolean;
}
