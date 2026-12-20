import { useSyncExternalStore } from 'react';
import type { BotDetails } from './bots';
import type { CallQuality, CallStats } from './callStats';
import { createStore } from './store';
import { clearPendingBots } from './pendingBots';
import { floorAction } from './floor';
import type { RoomInfo } from './types';
import { IS_DEMO } from './env';
import { avatarUrl } from './avatarUtils';

/**
 * External store for volatile, high-frequency room status: speaking, muted and deafened
 * identities, live participants, and everyone's avatar URL. Room-lifetime hooks deep in
 * RoomShell (useRoomStatusSync) write the call's slices and App the avatars (usePublishAvatars);
 * ChannelSidebar rows, tiles and profile cards read it.
 *
 * Not React state passed down: an active-speaker change would re-render App and
 * everything under it for one avatar dot. With useSyncExternalStore and a per-identity
 * selector, only the row whose value changed re-renders. Selectors return primitives or
 * references that stay the same until written, so Object.is comparison is enough.
 */

export interface LiveParticipants {
    roomId: string | null;
    participants: Map<string, string>;
}

const EMPTY_LIVE: LiveParticipants = { roomId: null, participants: new Map() };

const speakingStore = createStore<Set<string>>(new Set());
const mutedStore = createStore<Set<string>>(new Set());
const deafenedStore = createStore<Set<string>>(new Set());
const liveParticipantsStore = createStore<LiveParticipants>(EMPTY_LIVE);
// Avatar URL by identity, for everyone in any listed room; not room-scoped.
const avatarStore = createStore<Map<string, string>>(new Map());
// Who a moderator muted in the active room, from the server's room list: the one source,
// for the sidebar, the tiles and the menus alike. A participant can rewrite its own
// attributes, so the `lala.server-muted` attribute is not trusted for this.
const serverMutedStore = createStore<Set<string>>(new Set());
// Who has the floor, and who may not speak by right, in the active room; from the same list.
const voicedStore = createStore<Set<string>>(new Set());
const cannotSpeakStore = createStore<Set<string>>(new Set());
// Bots in the active room, by identity.
const botsStore = createStore<Map<string, BotDetails>>(new Map());
// Text a profile card asks the chat composer to take (a bot command); the composer clears it.
const chatDraftStore = createStore<string | null>(null);

/** Live state and controls of the active call, for the sidebar's active-call bar. */
export interface CallSession {
    roomId: string;
    status: 'connecting' | 'connected' | 'reconnecting';
    quality?: CallQuality | null;
    getStats?: () => Promise<CallStats | null>;
    micEnabled: boolean;
    micPending: boolean;
    mayTalk: boolean;
    deafened: boolean;
    toggleMic: () => void;
    toggleDeafen: () => void;
    leave: () => void;
}
const callSessionStore = createStore<CallSession | null>(null);

// ---- Writers — called from room-lifetime hooks (RoomShell subtree) ----

export function setSpeakingUsers(identities: string[]): void {
    speakingStore.set(new Set(identities));
}

export function setMutedInRoom(ids: Set<string>): void {
    mutedStore.set(ids);
}

export function setDeafenedInRoom(ids: Set<string>): void {
    deafenedStore.set(ids);
}

export function setLiveParticipants(roomId: string | null, participants: Map<string, string>): void {
    if (!roomId || participants.size === 0) {
        if (liveParticipantsStore.get().roomId !== null) liveParticipantsStore.set(EMPTY_LIVE);
        return;
    }
    liveParticipantsStore.set({ roomId, participants });
}

/** Replaces a set unless it already holds exactly these ids, so nothing re-renders for nothing. */
function setIds(store: typeof serverMutedStore, ids: string[]): void {
    const current = store.get();
    if (current.size === ids.length && ids.every((id) => current.has(id))) return;
    store.set(new Set(ids));
}

/** The active room's moderation state, from the server's room list (App). */
export function setModerationInRoom(room: Pick<RoomInfo, 'serverMutedParticipants' | 'voicedParticipants' | 'cannotSpeakParticipants'> | undefined): void {
    setIds(serverMutedStore, room?.serverMutedParticipants ?? []);
    setIds(voicedStore, room?.voicedParticipants ?? []);
    setIds(cannotSpeakStore, room?.cannotSpeakParticipants ?? []);
}

export const isServerMutedInRoom = (identity: string) => serverMutedStore.get().has(identity);

/** What a moderator's menu offers for the floor in the active room. */
export const floorActionInRoom = (identity: string) => floorAction(identity, {
    serverMutedParticipants: [...serverMutedStore.get()],
    voicedParticipants: [...voicedStore.get()],
    cannotSpeakParticipants: [...cannotSpeakStore.get()],
});

export function setBotsInRoom(bots: Map<string, BotDetails>): void {
    botsStore.set(bots);
}

/** Puts text in the chat box without sending it. */
export function requestChatDraft(text: string | null): void {
    chatDraftStore.set(text);
}

/** Publishes the active call's state and controls for the sidebar bar. */
export function setCallSession(session: CallSession | null): void {
    callSessionStore.set(session);
}

/** Replaces the avatar map; a map with the same entries keeps the old one, so nothing re-renders. */
export function setAvatars(next: Map<string, string>): void {
    const current = avatarStore.get();
    if (current.size === next.size && [...next].every(([id, url]) => current.get(id) === url)) return;
    avatarStore.set(next);
}

/** Resets every room-scoped slice — mirrors the previous App.handleLeave resets
 *  (speakingUsers/mutedInRoom/deafenedInRoom/liveParticipants all
 *  cleared together when the user explicitly leaves a room). */
export function resetRoomSession(): void {
    speakingStore.set(new Set());
    mutedStore.set(new Set());
    deafenedStore.set(new Set());
    liveParticipantsStore.set(EMPTY_LIVE);
    botsStore.set(new Map());
    chatDraftStore.set(null);
    callSessionStore.set(null);
    clearPendingBots();
}

// ---- Reader hooks ----

export function useIsSpeaking(identity: string): boolean {
    return useSyncExternalStore(speakingStore.subscribe, () => speakingStore.get().has(identity));
}

export function useIsMutedInRoom(identity: string): boolean {
    return useSyncExternalStore(mutedStore.subscribe, () => mutedStore.get().has(identity));
}

export function useIsDeafenedInRoom(identity: string): boolean {
    return useSyncExternalStore(deafenedStore.subscribe, () => deafenedStore.get().has(identity));
}

export function useLiveRoomParticipants(): LiveParticipants {
    return useSyncExternalStore(liveParticipantsStore.subscribe, liveParticipantsStore.get);
}

export function useLiveParticipants(): Map<string, string> {
    return useSyncExternalStore(liveParticipantsStore.subscribe, () => liveParticipantsStore.get().participants);
}

export function useIsServerMutedInRoom(identity: string): boolean {
    return useSyncExternalStore(serverMutedStore.subscribe, () => serverMutedStore.get().has(identity));
}

export function useAvatarMap(): Map<string, string> {
    return useSyncExternalStore(avatarStore.subscribe, avatarStore.get);
}

/**
 * Someone's avatar URL. The lists fill the store; in the demo, someone no list names (Lala,
 * who posts in #announcements) still gets the picture the demo has for them.
 */
export function useAvatarForIdentity(identity: string): string | undefined {
    const listed = useSyncExternalStore(avatarStore.subscribe, () => avatarStore.get().get(identity));
    return listed ?? (IS_DEMO ? avatarUrl(identity, undefined) : undefined);
}

export function useBotsInRoom(): Map<string, BotDetails> {
    return useSyncExternalStore(botsStore.subscribe, botsStore.get);
}

export function useBotDetails(identity: string): BotDetails | undefined {
    return useSyncExternalStore(botsStore.subscribe, () => botsStore.get().get(identity));
}

export function useChatDraft(): string | null {
    return useSyncExternalStore(chatDraftStore.subscribe, chatDraftStore.get);
}

export function useCallSession(): CallSession | null {
    return useSyncExternalStore(callSessionStore.subscribe, callSessionStore.get);
}
