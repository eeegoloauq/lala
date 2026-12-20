import { useCallback, useEffect, useRef } from 'react';
import { useTracks, useParticipants, useLocalParticipant, useRoomContext, isTrackReference } from '@livekit/components-react';
import type { TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { Track } from 'livekit-client';
import type { Participant } from 'livekit-client';
import { ParticipantTile } from './ParticipantTile';
import { ParticipantContextMenu } from './ParticipantContextMenu';
import { useParticipantContextMenu } from '../hooks/useParticipantContextMenu';
import { useCameraFlip } from '../hooks/useCameraFlip';
import { setScreenShareSubscribed } from '../lib/screenShare';
import { useRoomUIContext } from '../RoomUIContext';
import { TileGrid } from './TileGrid';
import { PendingBotTile } from './PendingBotTile';
import { usePendingBots } from '../../../lib/pendingBots';
import './video-grid.css';
import { IS_TOUCH as isTouchDevice } from '../../../lib/env';


interface VideoGridProps {
    onFocusTile?: (identity: string) => void;
    onCamEnabled?: (identity: string) => void;
}

const CAMERA_TRACKS = [Track.Source.Camera];

export function VideoGrid({ onFocusTile, onCamEnabled }: VideoGridProps) {
    const { audioMuted, avatarCache } = useRoomUIContext();
    const rawParticipants = useParticipants();
    // Filter out participants that don't have an identity yet (e.g. local participant right before full connection)
    // This prevents the flickering "?" avatar entirely.
    const participants = rawParticipants.filter(p => p.identity);
    const roomId = useRoomContext().name;
    const allPending = usePendingBots();
    const pending = allPending.filter(b => b.roomId === roomId && !participants.some(p => p.identity === b.identity));

    const cameraTracks = useTracks(CAMERA_TRACKS);
    const { localParticipant, isCameraEnabled } = useLocalParticipant();
    const { contextMenuProps, openContextMenu, closeContextMenu } = useParticipantContextMenu();
    const prevCamEnabled = useRef(isCameraEnabled);

    // Auto-focus self when camera is turned on
    useEffect(() => {
        if (isCameraEnabled && !prevCamEnabled.current && onCamEnabled) {
            onCamEnabled(localParticipant.identity);
        }
        prevCamEnabled.current = isCameraEnabled;
    }, [isCameraEnabled, localParticipant.identity, onCamEnabled]);

    const handleFlip = useCameraFlip(localParticipant);

    const openMenu = useCallback((participant: Participant, e: React.MouseEvent) => {
        e.preventDefault();
        openContextMenu(participant, e.clientX, e.clientY);
    }, [openContextMenu]);

    const focusTile = useCallback((participant: Participant) => {
        // A screen share hidden from the menu comes back when its owner is focused.
        setScreenShareSubscribed(participant, true);
        onFocusTile?.(participant.identity);
    }, [onFocusTile]);

    const trackMap = new Map<string, TrackReferenceOrPlaceholder>();
    for (const t of cameraTracks) {
        trackMap.set(t.participant.identity, t);
    }

    return (
        <>
            <TileGrid count={participants.length + pending.length}>
                {participants.map((p) => {
                    const trackRef = trackMap.get(p.identity);
                    const hasActiveVideo =
                        trackRef &&
                        isTrackReference(trackRef) &&
                        trackRef.publication.isSubscribed &&
                        !trackRef.publication.isMuted;
                    const isLocal = p.identity === localParticipant.identity;
                    const canFocus = onFocusTile && (hasActiveVideo || p.isScreenShareEnabled);

                    return (
                        <ParticipantTile
                            key={p.identity}
                            participant={p}
                            trackRef={trackRef}
                            audioMuted={isLocal ? audioMuted : undefined}
                            avatarUrl={avatarCache?.get(p.identity)}
                            // Tapping active video/screen focuses it on touch too; audio-only tiles open the menu.
                            onClick={canFocus ? focusTile : isTouchDevice ? openMenu : undefined}
                            onFlip={isLocal && isTouchDevice ? handleFlip : undefined}
                            onContextMenu={openMenu}
                        />
                    );
                })}
                {pending.map(b => <PendingBotTile key={b.identity} bot={b} />)}
            </TileGrid>

            {contextMenuProps && (
                <ParticipantContextMenu {...contextMenuProps} onClose={closeContextMenu} />
            )}
        </>
    );
}
