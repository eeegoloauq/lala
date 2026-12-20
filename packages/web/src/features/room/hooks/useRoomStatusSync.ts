import { useEffect } from 'react';
import { RoomEvent } from 'livekit-client';
import type { Participant, Room } from 'livekit-client';
import { readDeafened } from '../lib/participantMeta';
import { setSpeakingUsers, setMutedInRoom, setDeafenedInRoom, setLiveParticipants, setBotsInRoom } from '../../../lib/roomStatusStore';
import { botDetailsOf, type BotDetails } from '../../../lib/bots';
import { botsArrived } from '../../../lib/pendingBots';

const MUTE_EVENTS = [
    RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
    RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
    RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
    RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected,
];
const BOT_EVENTS = [
    RoomEvent.ParticipantAttributesChanged, RoomEvent.ParticipantPermissionsChanged,
    RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected,
];
const DEAFEN_EVENTS = [RoomEvent.ParticipantMetadataChanged, RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected];

/** Runs `update` now and on each of `events`; returns the unsubscribe. */
function onEvents(room: Room, events: RoomEvent[], update: () => void) {
    update();
    for (const e of events) room.on(e, update);
    return () => { for (const e of events) room.off(e, update); };
}

export interface UseRoomStatusSyncOptions {
    room: Room;
    /** Reactive participant snapshot — only used for the live-participants map (see below). */
    participants: Participant[];
    /** Local "deafen" toggle state, folded into the deafened-identities set. */
    audioMuted: boolean;
}

/**
 * Keeps the sidebar-facing room status in sync: live participants, muted and deafened
 * identities, and active speakers, written straight into the room-status store
 * (lib/roomStatusStore.ts) so only the affected sidebar rows re-render.
 */
export function useRoomStatusSync({
    room,
    participants,
    audioMuted,
}: UseRoomStatusSyncOptions): void {
    // Keep active participants in sync for sidebar, scoped to this room so a room switch
    // never shows the previous room's roster inside the destination room.
    useEffect(() => {
        const live = new Map<string, string>();
        participants.forEach(p => {
            if (p.identity) live.set(p.identity, p.name || p.identity);
        });
        setLiveParticipants(live.size > 0 ? room.name : null, live);
    }, [room.name, participants]);

    // Track real-time mic mute state for all participants → sidebar
    // Uses room.remoteParticipants directly (live Map) to avoid stale closure from useParticipants() snapshot
    useEffect(() => {
        const buildMuted = () => {
            const s = new Set<string>();
            room.remoteParticipants.forEach(p => {
                if (!p.isMicrophoneEnabled) s.add(p.identity);
            });
            if (!room.localParticipant.isMicrophoneEnabled) s.add(room.localParticipant.identity);
            return s;
        };
        const update = () => setMutedInRoom(buildMuted());
        return onEvents(room, MUTE_EVENTS, update);
    }, [room]);

    // Deafen state: track via participant metadata (setMetadata broadcasts to all clients)
    // Local participant: use immediate audioMuted state (no async round-trip)
    // Remotes: read room.remoteParticipants directly to avoid stale snapshot from useParticipants()
    useEffect(() => {
        const buildDeafened = () => {
            const s = new Set<string>();
            if (audioMuted) s.add(room.localParticipant.identity);
            room.remoteParticipants.forEach(p => {
                if (readDeafened(p.metadata)) s.add(p.identity);
            });
            return s;
        };
        const update = () => setDeafenedInRoom(buildDeafened());
        return onEvents(room, DEAFEN_EVENTS, update);
    }, [room, audioMuted]);

    // Bots' status, commands and rights, for tiles, profiles and command suggestions.
    useEffect(() => {
        const update = () => {
            const bots = new Map<string, BotDetails>();
            room.remoteParticipants.forEach(p => {
                const details = botDetailsOf(p);
                if (details) bots.set(p.identity, details);
            });
            setBotsInRoom(bots);
            botsArrived(bots.keys());
        };
        return onEvents(room, BOT_EVENTS, update);
    }, [room]);

    useEffect(() => {
        const update = (speakers: Participant[]) => setSpeakingUsers(speakers.map((s) => s.identity));
        room.on(RoomEvent.ActiveSpeakersChanged, update);
        return () => { room.off(RoomEvent.ActiveSpeakersChanged, update); };
    }, [room]);
}
