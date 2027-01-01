import { config } from './config';
import { isBotIdentity } from './bots';
import { announceModeration, getRoomService, isNotFound } from './livekit';
import { loadPresence } from './presence';
import { getRoom, listRoomStates } from './rooms';
import { refuseMove } from '../routes/admin';

const MOVE_COOLDOWN_MS = 60_000;

// When each currently-idle identity was first seen idle while in a non-AFK call.
const idleSince = new Map<string, number>();
// Avoid re-sending a move event before the client finishes switching rooms.
const movedAt = new Map<string, number>();

export interface AfkCandidate {
    identity: string;
    name: string;
    roomId: string;
}

/** Pure selector for unit tests: returns participants who should be moved to AFK now. */
export function selectAfkMoves(
    candidates: readonly AfkCandidate[],
    idleIds: ReadonlySet<string>,
    afterMs: number,
    now: number,
    sinceMap: Map<string, number>,
    cooldownMap: Map<string, number>,
): AfkCandidate[] {
    const active = new Set<string>();
    const moves: AfkCandidate[] = [];
    for (const c of candidates) {
        if (isBotIdentity(c.identity) || !idleIds.has(c.identity)) continue;
        active.add(c.identity);
        const lastMoved = cooldownMap.get(c.identity);
        if (lastMoved !== undefined && now - lastMoved < MOVE_COOLDOWN_MS) continue;
        let since = sinceMap.get(c.identity);
        if (since === undefined) {
            since = now;
            sinceMap.set(c.identity, since);
        }
        if (now - since >= afterMs) {
            moves.push(c);
            sinceMap.delete(c.identity);
            cooldownMap.set(c.identity, now);
        }
    }
    for (const id of sinceMap.keys()) {
        if (!active.has(id)) sinceMap.delete(id);
    }
    for (const [id, at] of cooldownMap) {
        if (now - at >= MOVE_COOLDOWN_MS) cooldownMap.delete(id);
    }
    return moves;
}

/** Moves people who stayed idle past `afk.after` into the configured AFK room with mic off. */
export async function sweepAfk(now = Date.now()): Promise<void> {
    const afk = config().afk;
    if (!afk) {
        if (idleSince.size > 0) idleSince.clear();
        if (movedAt.size > 0) movedAt.clear();
        return;
    }

    const afkRoom = await getRoom(afk.roomId);
    if (!afkRoom || afkRoom.password) return;

    const [states, liveRooms] = await Promise.all([listRoomStates(), getRoomService().listRooms()]);
    const activeIds = new Set(liveRooms.filter((r) => r.numParticipants > 0).map((r) => r.name));
    const roomsToCheck = states.filter((r) => r.id !== afk.roomId && activeIds.has(r.id));
    const lists = await Promise.all(roomsToCheck.map(async (room) => ({
        roomId: room.id,
        participants: await getRoomService().listParticipants(room.id).catch((err) => {
            if (isNotFound(err)) return [];
            throw err;
        }),
    })));
    const candidates: AfkCandidate[] = [];
    for (const { roomId, participants } of lists) {
        for (const p of participants) {
            if (!isBotIdentity(p.identity)) {
                candidates.push({ identity: p.identity, name: p.name || p.identity, roomId });
            }
        }
    }

    if (candidates.length === 0) {
        idleSince.clear();
        return;
    }

    const { online, states: presenceStates } = await loadPresence(candidates.map((c) => c.identity));
    const idleIds = new Set<string>();
    for (const id of online) {
        if (presenceStates.get(id)?.idle) idleIds.add(id);
    }

    const moves = selectAfkMoves(candidates, idleIds, afk.afterMinutes * 60_000, now, idleSince, movedAt);
    for (const m of moves) {
        if (await refuseMove(m.identity, afkRoom)) continue;
        console.log(`[afk] ${m.roomId}: moving ${m.name} (${m.identity}) to ${afkRoom.id}`);
        await announceModeration(m.roomId, {
            action: 'moved',
            target: m.identity,
            targetName: m.name,
            byName: 'AFK',
            to: { id: afkRoom.id, name: afkRoom.name },
            mute: true,
        }).catch((err) => { if (!isNotFound(err)) throw err; });
    }
}
