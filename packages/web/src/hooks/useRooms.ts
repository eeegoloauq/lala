import { useState, useEffect, useCallback, useRef } from 'react';
import type { RoomInfo, CreateRoomRequest } from '../lib/types';
import { getRooms, createRoom, getPresenceTicket } from '../lib/api';
import { peekBootstrapRooms, takeBootstrapTicket } from '../lib/bootstrap';
import { presenceChanged } from '../lib/presence';
import { IS_DEMO } from '../lib/env';
import { applyChatEvent, resyncChat } from '../lib/textChat';
import type { ChatEvent } from '../lib/types';

const SSE_RETRY_BASE_MS = 5_000;
const SSE_RETRY_MAX_MS = 30_000;
const SSE_ERROR_DEBOUNCE_MS = 4_000;
// Short grace window after an explicit leave so stale GET /api/rooms snapshots (before
// LiveKit delivers participant_left) do not flash the caller back into the sidebar.
const LEAVE_GRACE_MS = 2_000;
const LEAVE_SETTLE_MS = 2_200;

function stripParticipant(room: RoomInfo, identity: string): RoomInfo {
    if (!room.participants.some(p => p.identity === identity)) return room;
    const participants = room.participants.filter(p => p.identity !== identity);
    return {
        ...room,
        participants,
        numParticipants: participants.length,
        screenSharingParticipants: room.screenSharingParticipants.filter(id => id !== identity),
        mutedParticipants: room.mutedParticipants.filter(id => id !== identity),
        deafenedParticipants: room.deafenedParticipants.filter(id => id !== identity),
        serverMutedParticipants: room.serverMutedParticipants.filter(id => id !== identity),
        voicedParticipants: room.voicedParticipants.filter(id => id !== identity),
        cannotSpeakParticipants: room.cannotSpeakParticipants.filter(id => id !== identity),
    };
}

export function useRooms() {
    const [rooms, setRooms] = useState<RoomInfo[]>(() => peekBootstrapRooms() ?? []);
    const [loading, setLoading] = useState(() => peekBootstrapRooms() === undefined);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [streamDown, setStreamDown] = useState(false);

    // A burst of room events must not become a burst of requests: while one fetch is in
    // flight, later calls share it and trigger a single refetch once it settles.
    const pending = useRef<Promise<void> | null>(null);
    const stale = useRef(false);
    const recentlyLeft = useRef(new Map<string, { identity: string; until: number }>());
    const settleTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

    const applyRecentlyLeft = useCallback((list: RoomInfo[]): RoomInfo[] => {
        const now = Date.now();
        for (const [roomId, entry] of recentlyLeft.current) {
            if (entry.until <= now) recentlyLeft.current.delete(roomId);
        }
        if (recentlyLeft.current.size === 0) return list;
        return list.map(room => {
            const entry = recentlyLeft.current.get(room.id);
            return entry ? stripParticipant(room, entry.identity) : room;
        });
    }, []);

    const fetchRooms = useCallback((): Promise<void> => {
        if (pending.current) {
            stale.current = true;
            return pending.current;
        }
        const run = async () => {
            do {
                stale.current = false;
                try {
                    setRooms(applyRecentlyLeft(await getRooms()));
                    setFetchError(null);
                } catch (err) {
                    setFetchError(err instanceof Error ? err.message : 'Failed to fetch rooms');
                }
            } while (stale.current);
            setLoading(false);
            pending.current = null;
        };
        pending.current = run();
        return pending.current;
    }, [applyRecentlyLeft]);

    const markLeft = useCallback((roomId: string, identity: string) => {
        recentlyLeft.current.set(roomId, { identity, until: Date.now() + LEAVE_GRACE_MS });
        setRooms(prev => prev.map(room => room.id === roomId ? stripParticipant(room, identity) : room));
        const prevTimer = settleTimers.current.get(roomId);
        if (prevTimer) clearTimeout(prevTimer);
        // Re-sync after the grace window in case participant_left was delayed or dropped.
        settleTimers.current.set(roomId, setTimeout(() => {
            settleTimers.current.delete(roomId);
            fetchRooms();
        }, LEAVE_SETTLE_MS));
    }, [fetchRooms]);

    const clearLeft = useCallback((roomId: string) => {
        recentlyLeft.current.delete(roomId);
        const timer = settleTimers.current.get(roomId);
        if (timer) {
            clearTimeout(timer);
            settleTimers.current.delete(roomId);
        }
    }, []);

    useEffect(() => {
        const timers = settleTimers.current;
        return () => {
            for (const timer of timers.values()) clearTimeout(timer);
            timers.clear();
        };
    }, []);

    const addRoom = useCallback(async (request: CreateRoomRequest): Promise<RoomInfo> => {
        const room = await createRoom(request);
        await fetchRooms();
        return room;
    }, [fetchRooms]);

    useEffect(() => {
        // Initial load (skip if /api/bootstrap already delivered the room list)
        if (peekBootstrapRooms() === undefined) fetchRooms();

        // The demo answers the API in the page and announces room changes the same way.
        if (IS_DEMO) {
            let unsubscribe: (() => void) | undefined;
            let active = true;
            import('../features/demo/server').then(demo => {
                if (active) unsubscribe = demo.onRoomsChanged(() => fetchRooms());
            });
            return () => { active = false; unsubscribe?.(); };
        }

        // Real-time updates via SSE — no polling. The stream opens with a presence ticket,
        // which keeps this device online while it is open; without one (a server that
        // turns this device away) it still carries room changes.
        let es: EventSource | undefined;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let downTimer: ReturnType<typeof setTimeout> | undefined;
        let retryAttempt = 0;
        let active = true;
        let connectedOnce = false;

        const clearDown = () => {
            clearTimeout(downTimer);
            downTimer = undefined;
            setStreamDown(false);
        };
        const markDownSoon = () => {
            if (downTimer !== undefined) return;
            downTimer = setTimeout(() => {
                downTimer = undefined;
                if (active) setStreamDown(true);
            }, SSE_ERROR_DEBOUNCE_MS);
        };
        const scheduleRetry = () => {
            clearTimeout(retry);
            const exp = Math.min(SSE_RETRY_MAX_MS, SSE_RETRY_BASE_MS * 2 ** retryAttempt);
            retryAttempt++;
            const delay = Math.round(exp * (1 + Math.random() * 0.2));
            retry = setTimeout(connect, delay);
        };

        const connect = async () => {
            const ticket = takeBootstrapTicket() ?? await getPresenceTicket().catch(() => undefined);
            if (!active) return;
            es = new EventSource(ticket ? `/api/events?ticket=${encodeURIComponent(ticket)}` : '/api/events');
            const stream = es;

            es.addEventListener('presence_updated', () => presenceChanged());

            // Fetch on every room change event from LiveKit webhook
            es.addEventListener('rooms_updated', () => fetchRooms());

            // Re-fetch when SSE reconnects (may have missed events while disconnected).
            // The initial `connected` event immediately follows /api/bootstrap or the
            // mount fetch, so only subsequent reconnects need to resync.
            es.addEventListener('connected', () => {
                retryAttempt = 0;
                clearDown();
                if (connectedOnce) {
                    fetchRooms();
                    presenceChanged();
                    resyncChat();
                }
                connectedOnce = true;
            });

            // EventSource retries dropped connections by itself, but a non-200 answer
            // (502 while the API restarts, 401 after the instance password changed,
            // 429/503 under load or for a ticket that expired meanwhile) closes it for
            // good. Back off before reopening with a new ticket so retries never pin the
            // endpoint at its rate limit, and make a plain request so a 401 reaches
            // AccessGate.
            es.addEventListener('error', () => {
                markDownSoon();
                if (stream.readyState === EventSource.CLOSED) {
                    fetchRooms();
                    scheduleRetry();
                }
            });

            // Text chats: each event's data is the ChatEvent itself; a reconnect reloads.
            for (const type of ['chat_message', 'chat_deleted', 'chat_reactions', 'chat_pinned'] as const) {
                es.addEventListener(type, (e) => {
                    try { applyChatEvent(JSON.parse((e as MessageEvent<string>).data) as ChatEvent); } catch { /* malformed: ignored */ }
                });
            }
        };
        connect();

        return () => {
            active = false;
            clearTimeout(retry);
            clearTimeout(downTimer);
            es?.close();
        };
    }, [fetchRooms]);

    const error = fetchError ?? (streamDown ? 'server_unavailable' : null);

    return { rooms, loading, error, addRoom, refresh: fetchRooms, markLeft, clearLeft };
}
