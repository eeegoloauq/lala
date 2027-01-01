import { Router, type Request, type Response } from 'express';
import { TrackSource } from 'livekit-server-sdk';
import type { CreateRoomRequest, RoomInfo } from '@lala/shared';
import { getRoomService, isNotFound } from '../lib/livekit';
import { callerIdentity } from '../lib/identity';
import { config } from '../lib/config';
import { configRoomSalt, deriveRoomAuthKey, hashRoomKey } from '../lib/passwords';
import { can, canCreateRooms, isModerator, mayAddBot, mayEnter, permissionFor } from '../lib/rights';
import { clearRoomBots, listAddedBots } from '../lib/botInvites';
import { claimRoom, dropRoom, findRoomByName, flagsOf, generateRoomId, getRoom, listMuted, listRoomStates, listVoiced, putPermanentRoom, updateRoom, type RoomState } from '../lib/rooms';
import { broadcastSse } from '../lib/sse';
import { sanitizeDisplayText } from '../lib/sanitize';
import { isShutOut } from '../lib/bans';
import { botOf, isBotIdentity } from '../lib/bots';
import { avatarVersions } from '../lib/avatars';

type ListedRoom = Omit<RoomInfo, 'canModerate' | 'canJoin' | 'canAddBots'> & { state: RoomState };

// GET /api/rooms is unauthenticated and fans out one LiveKit call per room, and every
// client refetches it when anyone joins or leaves, so the list is cached briefly. The
// webhook invalidates it on room events.
const CACHE_TTL_MS = 2000;
let cache: { rooms: ListedRoom[]; expiresAt: number } | null = null;
let inflight: Promise<ListedRoom[]> | null = null;
let generation = 0;

export function invalidateRoomsCache(): void {
    generation++;
    cache = null;
    inflight = null;
}

function isStage(rights: RoomState['rights']): boolean {
    return rights.speak === 'admins' && rights.video === 'admins' && rights.screen === 'admins';
}

function readDeafened(metadata: string): boolean {
    try { return JSON.parse(metadata || '{}').deafened === true; } catch { return false; }
}

async function describe(state: RoomState, hasParticipants = true): Promise<ListedRoom> {
    const [participants, serverMuted, voiced, addedBots] = await Promise.all([
        hasParticipants
            ? getRoomService().listParticipants(state.id).catch((err) => {
                if (isNotFound(err)) return [];   // created a moment ago, LiveKit has no room yet
                throw err;
            })
            : Promise.resolve([]),
        listMuted(state.id),
        listVoiced(state.id),
        listAddedBots(state.id),
    ]);
    const avatars = await avatarVersions(participants.map((p) => p.identity));
    const withTrack = (source: TrackSource, muted?: boolean) => participants
        .filter((p) => p.tracks.some((t) => t.source === source && (muted === undefined || t.muted === muted)))
        .map((p) => p.identity);
    return {
        state,
        id: state.id,
        displayName: state.name,
        numParticipants: participants.length,
        maxParticipants: state.maxParticipants,
        passwordSalt: state.password?.salt,
        creationTime: state.createdAt,
        participants: participants.map((p) => ({ identity: p.identity, name: p.name || p.identity, avatar: avatars.get(p.identity) })),
        adminIdentity: state.creator,
        permanent: state.permanent !== undefined,
        stage: isStage(state.rights),
        screenSharingParticipants: withTrack(TrackSource.SCREEN_SHARE),
        mutedParticipants: withTrack(TrackSource.MICROPHONE, true),
        deafenedParticipants: participants.filter((p) => readDeafened(p.metadata)).map((p) => p.identity),
        serverMutedParticipants: serverMuted,
        voicedParticipants: voiced,
        // Bots speak or not by their config entry; the floor doesn't apply to them.
        cannotSpeakParticipants: participants
            .filter((p) => !isBotIdentity(p.identity) && !can(p.identity, state, 'speak'))
            .map((p) => p.identity),
        // From the config, so a bot can't claim it doesn't listen.
        listeningParticipants: participants.filter((p) => botOf(p.identity)?.rights.listen).map((p) => p.identity),
        addedBots,
    };
}

async function listRooms(): Promise<ListedRoom[]> {
    if (cache && cache.expiresAt > Date.now()) return cache.rooms;
    if (inflight) return inflight;
    const started = generation;
    const fetch = (async () => {
        const [states, liveRooms] = await Promise.all([listRoomStates(), getRoomService().listRooms()]);
        const activeIds = new Set(liveRooms.filter((r) => r.numParticipants > 0).map((r) => r.name));
        // Configured rooms first, in config order, then the others by age.
        const order = (s: RoomState) => s.permanent?.position ?? Number.MAX_SAFE_INTEGER;
        states.sort((a, b) => order(a) - order(b) || a.createdAt - b.createdAt);
        const rooms = await Promise.all(states.map((s) => describe(s, activeIds.has(s.id))));
        // A webhook may have invalidated the list while this was in flight.
        if (generation === started) cache = { rooms, expiresAt: Date.now() + CACHE_TTL_MS };
        return rooms;
    })();
    inflight = fetch;
    try {
        return await fetch;
    } finally {
        if (inflight === fetch) inflight = null;
    }
}

/** The cached part is the same for everyone; what the caller may do is not. */
function forCaller(req: Request, { state, ...room }: ListedRoom): RoomInfo {
    const caller = callerIdentity(req);
    return {
        ...room,
        canModerate: isModerator(caller, state),
        canJoin: can(caller, state, 'join'),
        canAddBots: [...config().bots.values()].some((bot) => mayAddBot(caller, state, bot)),
    };
}

function parsePassword(input: unknown): CreateRoomRequest['password'] | null {
    if (input === undefined) return undefined;
    const { salt, key } = (input ?? {}) as Record<string, unknown>;
    const valid = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 200;
    return valid(salt) && valid(key) ? { salt: salt as string, key: key as string } : null;
}

/**
 * State that LiveKit has no room for (a missed webhook, a crash mid-create) would list
 * rooms nobody can join. Rooms LiveKit has without state are left alone: they hold live
 * calls, can't be joined again and end once empty.
 */
export async function dropStaleRooms(): Promise<void> {
    const [states, live] = await Promise.all([listRoomStates(), getRoomService().listRooms()]);
    const liveIds = new Set(live.map((r) => r.name));
    const cutoff = Date.now() - 60_000;
    const stale = states.filter((s) => !s.permanent && !liveIds.has(s.id) && s.createdAt < cutoff);
    await Promise.all(stale.map((s) => dropRoom(s.id)));
    if (stale.length > 0) invalidateRoomsCache();
}

/** Makes the stored configured rooms match the config: added, updated and removed. */
export async function syncPermanentRooms(): Promise<void> {
    const rooms = config().rooms;
    const existing = await listRoomStates();
    for (const [position, room] of rooms.entries()) {
        const salt = room.password && configRoomSalt(room.id);
        await putPermanentRoom({
            id: room.id,
            name: room.name,
            createdAt: existing.find((s) => s.id === room.id)?.createdAt ?? Date.now(),
            maxParticipants: room.maxParticipants,
            password: room.password && salt
                ? { salt, verifier: await hashRoomKey(await deriveRoomAuthKey(room.password, salt)) }
                : undefined,
            rights: room.rights,
            permanent: { position },
        });
    }
    const listed = new Set(rooms.map((r) => r.id));
    await Promise.all(existing.filter((s) => s.permanent && !listed.has(s.id)).map((s) => dropRoom(s.id)));
    invalidateRoomsCache();
}

export async function listRoomsForCaller(req: Request): Promise<RoomInfo[]> {
    const rooms = mayEnter(callerIdentity(req)) ? await listRooms() : [];
    return rooms.map((room) => forCaller(req, room));
}

export function createRoomsRouter(): Router {
    const router = Router();

    router.get('/', async (req: Request, res: Response) => {
        res.json({ rooms: await listRoomsForCaller(req) });
    });

    router.get('/:id', async (req: Request<{ id: string }>, res: Response) => {
        const room = (await listRooms()).find((r) => r.id === req.params.id);
        if (!room) {
            res.status(404).json({ error: 'room_not_found' });
            return;
        }
        res.json(forCaller(req, room));
    });

    router.post('/', async (req: Request, res: Response) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === 'string' ? sanitizeDisplayText(body.name, 50) : '';
        const max = body.maxParticipants ?? 0;
        const password = parsePassword(body.password);
        const stage = body.stage ?? false;
        const creator = callerIdentity(req);
        if (!name || password === null || typeof stage !== 'boolean'
            || !Number.isInteger(max) || (max as number) < 0 || (max as number) > 100) {
            res.status(400).json({ error: 'invalid_input' });
            return;
        }
        if (!creator) {
            res.status(400).json({ error: 'identity_required' });
            return;
        }
        if (await isShutOut(creator, req.ip)) {
            res.status(403).json({ error: 'banned' });
            return;
        }
        // Someone who may not create rooms still gets a live room by its name.
        if (!canCreateRooms(creator)) {
            const existing = await findRoomByName(name);
            if (existing && mayEnter(creator)) res.json(forCaller(req, await describe(existing)));
            else res.status(403).json({ error: 'not_allowed' });
            return;
        }

        const { room, created } = await claimRoom({
            id: generateRoomId(),
            name,
            createdAt: Date.now(),
            creator,
            maxParticipants: max as number,
            password: password && { salt: password.salt, verifier: await hashRoomKey(password.key) },
            // On a stage only the creator (and admins) speak, show video or share a screen.
            rights: stage ? { ...config().defaults, speak: 'admins', video: 'admins', screen: 'admins' } : config().defaults,
        });
        if (created) {
            try {
                await getRoomService().createRoom({ name: room.id, emptyTimeout: 300, maxParticipants: room.maxParticipants });
            } catch (err) {
                await dropRoom(room.id);
                throw err;
            }
            invalidateRoomsCache();
        }
        res.status(created ? 201 : 200).json(forCaller(req, await describe(room)));
    });

    router.patch('/:id', async (req: Request<{ id: string }>, res: Response) => {
        const room = await getRoom(req.params.id);
        if (!room) {
            res.status(404).json({ error: 'room_not_found' });
            return;
        }
        if (room.permanent || !isModerator(callerIdentity(req), room)) {
            res.status(403).json({ error: 'forbidden' });
            return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const hasName = body.name !== undefined;
        const name = hasName ? (typeof body.name === 'string' ? sanitizeDisplayText(body.name, 50) : '') : room.name;
        const max = body.maxParticipants !== undefined ? body.maxParticipants : room.maxParticipants;
        const hasPassword = body.password !== undefined;
        const clearPassword = body.password === null;
        const parsedPassword = hasPassword && !clearPassword ? parsePassword(body.password) : undefined;
        const stage = body.stage !== undefined ? body.stage : isStage(room.rights);

        if (!name || parsedPassword === null || typeof stage !== 'boolean'
            || !Number.isInteger(max) || (max as number) < 0 || (max as number) > 100) {
            res.status(400).json({ error: 'invalid_input' });
            return;
        }

        const participants = await getRoomService().listParticipants(room.id).catch((err) => {
            if (isNotFound(err)) return [];
            throw err;
        });

        // Password rooms derive E2EE keys on the client; changing or removing the password
        // while people are connected would split encryption keys between current and new joiners.
        if (hasPassword && participants.length > 0) {
            res.status(409).json({ error: 'room_not_empty' });
            return;
        }

        const nextRights = stage
            ? { ...config().defaults, speak: 'admins' as const, video: 'admins' as const, screen: 'admins' as const }
            : config().defaults;
        const nextPassword = clearPassword
            ? undefined
            : parsedPassword
                ? { salt: parsedPassword.salt, verifier: await hashRoomKey(parsedPassword.key) }
                : room.password;

        const updated: RoomState = {
            ...room,
            name,
            maxParticipants: max as number,
            password: nextPassword,
            rights: nextRights,
        };

        const result = await updateRoom(updated, room.name);
        if (result === 'not_found') {
            res.status(404).json({ error: 'room_not_found' });
            return;
        }
        if (result === 'name_taken') {
            res.status(409).json({ error: 'name_taken' });
            return;
        }
        // Changing or removing the password invalidates any sealed room keys stored with old invitations.
        if (hasPassword) await clearRoomBots(room.id);

        // Bring connected participants' LiveKit grants in line when stage mode changes.
        if (stage !== isStage(room.rights) && participants.length > 0) {
            await Promise.all(participants.map(async (p) => {
                const flags = await flagsOf(updated.id, p.identity);
                await getRoomService().updateParticipant(updated.id, p.identity, {
                    permission: permissionFor(p.identity, updated, flags),
                }).catch((err) => { if (!isNotFound(err)) throw err; });
            }));
        }

        invalidateRoomsCache();
        broadcastSse('rooms_updated', { trigger: 'room_updated' });
        res.json(forCaller(req, await describe(updated)));
    });

    router.delete('/:id', async (req: Request<{ id: string }>, res: Response) => {
        const room = await getRoom(req.params.id);
        if (!room) {
            res.status(404).json({ error: 'room_not_found' });
            return;
        }
        // A configured room exists for as long as the config lists it.
        if (room.permanent || !isModerator(callerIdentity(req), room)) {
            res.status(403).json({ error: 'forbidden' });
            return;
        }
        await getRoomService().deleteRoom(room.id).catch((err) => { if (!isNotFound(err)) throw err; });
        await dropRoom(room.id);
        invalidateRoomsCache();
        res.json({ ok: true });
    });

    return router;
}
