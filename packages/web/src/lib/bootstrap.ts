import type { BootstrapResponse, ChannelsResponse, Me, PresenceResponse, RoomInfo } from './types';
import { getBootstrap } from './api';
import { IS_DEMO } from './env';

/**
 * Single-flight startup payload fetched once by AccessGate and consumed synchronously
 * by useMe, useRooms, and useTextChatSync so initial launch takes one round trip.
 * Falls back cleanly to null on older APIs (404) or network errors so callers use
 * their individual endpoints as before.
 */
let cached: BootstrapResponse | null = null;
let pending: Promise<BootstrapResponse | null> | null = null;

export function loadBootstrap(): Promise<BootstrapResponse | null> {
    if (IS_DEMO) return Promise.resolve(null);
    if (pending) return pending;
    pending = getBootstrap()
        .then((data) => {
            cached = data;
            return data;
        })
        .catch(() => null);
    return pending;
}

export function peekBootstrapMe(): Me | undefined {
    return cached?.me;
}

export function peekBootstrapRooms(): RoomInfo[] | undefined {
    return cached?.rooms;
}

export function peekBootstrapChats(): ChannelsResponse | undefined {
    return cached?.chats;
}

export function peekBootstrapPresence(): PresenceResponse | undefined {
    return cached?.presence;
}

/** Consumes the one-shot SSE ticket delivered with /api/bootstrap (subsequent reconnects fetch a fresh one). */
export function takeBootstrapTicket(): string | undefined {
    const ticket = cached?.ticket;
    if (cached && ticket !== undefined) cached = { ...cached, ticket: undefined };
    return ticket;
}

/** Drop the startup snapshot after use so retries always hit the network. */
export function clearBootstrap(): void {
    cached = null;
}
