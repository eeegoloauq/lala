import { useSyncExternalStore } from 'react';
import type { PresenceBot, PresenceChoice, PresencePerson, PresenceResponse, PresenceStatus } from './types';
import { createStore } from './store';

/**
 * Who has the app open (and the config's members who don't), from GET /api/presence.
 * Null while the server has not answered, or when it has no presence (an older API).
 */
const peopleStore = createStore<Map<string, PresencePerson> | null>(null);
/** Configured bots returned by GET /api/presence. */
const botsStore = createStore<Map<string, PresenceBot> | null>(null);
/** This device's own status as everyone else sees it, so its rows don't wait for the server. */
const myStatusStore = createStore<PresenceStatus>('online');

export function setPresence(data: PresenceResponse | null): void {
    peopleStore.set(data && new Map(data.people.map(p => [p.identity, p])));
    botsStore.set(data?.bots ? new Map(data.bots.map(b => [b.identity, b])) : null);
}
/** Bumped on each `presence_updated` server event; the sync hook refetches on it. */
const changesStore = createStore(0);
export const presenceChanged = () => changesStore.set(changesStore.get() + 1);
export const usePresenceChanges = () => useSyncExternalStore(changesStore.subscribe, changesStore.get);

export const setMyStatus = (status: PresenceStatus) => myStatusStore.set(status);

export const usePresence = () => useSyncExternalStore(peopleStore.subscribe, peopleStore.get);
export const useBots = () => useSyncExternalStore(botsStore.subscribe, botsStore.get);
export const useBotInfo = (identity: string): PresenceBot | undefined =>
    useSyncExternalStore(botsStore.subscribe, () => botsStore.get()?.get(identity));
export const useMyStatus = () => useSyncExternalStore(myStatusStore.subscribe, myStatusStore.get);

/** Current display name for a single person or configured bot; re-renders only when their name changes. */
export function useKnownName(identity: string): string | undefined {
    const person = useSyncExternalStore(peopleStore.subscribe, () => peopleStore.get()?.get(identity)?.name);
    const bot = useSyncExternalStore(botsStore.subscribe, () => botsStore.get()?.get(identity)?.name);
    return person ?? bot;
}

/** Reactive name lookup across both people and configured bots. */
export function useNameResolver(): (identity: string) => string | undefined {
    const people = usePresence();
    const bots = useBots();
    return (identity) => people?.get(identity)?.name ?? bots?.get(identity)?.name;
}

/** What others see of a chosen status: invisible is offline, and online goes idle without input. */
export function shownStatus(choice: PresenceChoice, idle: boolean): PresenceStatus {
    if (choice === 'invisible') return 'offline';
    return choice === 'online' && idle ? 'idle' : choice;
}
