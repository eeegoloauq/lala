import { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from 'react';
import type { TransitionEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useTracks, RoomAudioRenderer, useLocalParticipant, useLocalParticipantPermissions, useRoomContext, useParticipants, useConnectionState, useConnectionQualityIndicator } from '@livekit/components-react';
import { isTrackReference } from '@livekit/components-react';
import { ConnectionQuality, ConnectionState, Track } from 'livekit-client';
import { VideoGrid } from './VideoGrid/VideoGrid';
import { FocusLayout } from './FocusLayout/FocusLayout';
import { ControlBar } from './ControlBar/ControlBar';
import { ChatPanel, CHAT_BELOW_QUERY, DESKTOP_CHAT_QUERY } from './ChatPanel/ChatPanel';
import type { ChatPlacement } from './ChatPanel/ChatPanel';
import type { MentionCandidate } from './ChatPanel/composerTools';
import { useMicSound, useTalkingWhileMuted } from './hooks/useMicSounds';
import { playMuteSound, playUnmuteSound } from '../../lib/sounds';
import { useIosAudioKeepAlive } from './hooks/useIosAudioKeepAlive';
import { useRoomChat } from './hooks/useRoomChat';
import { useFileTransfers } from './hooks/useFileTransfers';
import { usePushToTalk } from './hooks/usePushToTalk';
import { useAudioProcessor } from './hooks/useAudioProcessor';
import { useCameraProcessor } from './hooks/useCameraProcessor';
import { usePersistedVolumes } from '../../hooks/usePersistedVolumes';
import { useRoomKeyboard } from '../../hooks/useRoomKeyboard';
import { useLocalControls } from './hooks/useLocalControls';
import { useScreenShare, getScreenShareQuality, screenShareFailure } from './hooks/useScreenShare';
import type { ScreenShareQuality, ScreenShareFailure } from './hooks/useScreenShare';
import { setCallSession, useAvatarMap } from '../../lib/roomStatusStore';
import { createCallStatsCollector } from '../../lib/callStats';
import type { CallQuality } from '../../lib/callStats';
import { useRoomStatusSync } from './hooks/useRoomStatusSync';
import { useChatEntries } from './hooks/useChatEntries';
import { useRoomAnnouncements } from './hooks/useRoomAnnouncements';
import { useAdminActions } from './hooks/useAdminActions';
import { useParticipantVolumeSync } from './hooks/useParticipantVolumeSync';
import { useChatNotifications } from './hooks/useChatNotifications';
import { useReconnectingBanner } from './hooks/useReconnectingBanner';
import { useListeningBotsNotice } from './hooks/useListeningBots';
import { useChatDraft } from '../../lib/roomStatusStore';
import { EarIcon } from './icons/Icons';
import { MICROPHONE, canPublishSource } from './lib/permissions';
import { RoomUIProvider } from './RoomUIContext';
import type { AppSettings } from '../settings/types';
import { IS_ELECTRON as isElectron } from '../../lib/env';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useTimedValue } from '../../hooks/useTimedValue';

const ScreenShareModal = lazy(() => import('./ScreenShareModal/ScreenShareModal').then(m => ({ default: m.ScreenShareModal })));
const SCREEN_SHARE_TRACKS = [Track.Source.ScreenShare];
const EMPTY_PARTICIPANTS: never[] = [];

interface RoomShellProps {
    canModerate: boolean;
    name: string;  // display name — used to call setName on join/change
    /** Back in after a dropped connection that was deafened: stays deafened. */
    startDeafened?: boolean;
    /** True while the user is viewing a text channel with the call running in the background. */
    hidden?: boolean;
    onOpenSettings?: () => void;
    onMoved: (roomId: string) => void;
    settings: AppSettings;
    onUpdateSettings: (patch: Partial<AppSettings>) => void;
    volumes: Map<string, number>;
    onVolumeChange: (identity: string, vol: number) => void;
}

export function RoomShell({ canModerate, name, startDeafened = false, hidden = false, onOpenSettings, onMoved, settings, onUpdateSettings, volumes, onVolumeChange }: RoomShellProps) {
    const { t } = useTranslation();
    const [chatOpen, setChatOpen] = useState(false);
    const [audioMuted, setAudioMuted] = useState(startDeafened);
    const [screenShareModalOpen, setScreenShareModalOpen] = useState(false);
    const [focusedIdentity, setFocusedIdentity] = useState<string | null>(null);
    const [screenShareError, showScreenShareError, clearScreenShareError] = useTimedValue<ScreenShareFailure>(8000);
    const onScreenShareError = useCallback((err: unknown) => {
        const failure = screenShareFailure(err);
        if (failure) showScreenShareError(failure);
        else clearScreenShareError();
    }, [showScreenShareError, clearScreenShareError]);
    const micWasEnabledRef = useRef(false);

    // Desktop: chat docks as a reflowing column (animated width). Mobile/narrow: existing overlay.
    const isDesktopChat = useMediaQuery(DESKTOP_CHAT_QUERY);
    const chatBelowFits = useMediaQuery(CHAT_BELOW_QUERY);

    // Keep the docked ChatPanel mounted through its ~200ms close animation so the slide-out
    // shows real content sliding away, rather than the box shrinking around empty space.
    const [chatMounted, setChatMounted] = useState(false);
    useEffect(() => { if (chatOpen) setChatMounted(true); }, [chatOpen]);
    const handleDockTransitionEnd = useCallback((e: TransitionEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget || e.propertyName !== 'width') return;
        if (!chatOpen) setChatMounted(false);
    }, [chatOpen]);

    // Screen share volumes persisted separately
    const { volumes: screenVolumes, handleVolumeChange: handleScreenVolumeChange } =
        usePersistedVolumes('lala_screen_volumes');

    const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
    // The room may not let us chat (the server config sets who may).
    const mayChat = useLocalParticipantPermissions()?.canPublishData ?? true;
    const participants = useParticipants();
    const room = useRoomContext();
    const connectionState = useConnectionState();
    const { quality: rawQuality } = useConnectionQualityIndicator({ participant: localParticipant });
    // Wait for Connected before showing the stage or updating the sidebar participant
    // list so joining a populated room renders everyone at once with no 1 -> N jump.
    // Stays true through brief mid-call reconnects so existing tiles stay put.
    const [connectedRoom, setConnectedRoom] = useState<string | null>(
        connectionState === ConnectionState.Connected ? room.name : null,
    );
    useEffect(() => {
        if (connectionState === ConnectionState.Connected) setConnectedRoom(room.name);
    }, [connectionState, room.name]);
    const hasConnected = connectedRoom === room.name;
    const statsCollector = useMemo(() => createCallStatsCollector(room), [room]);
    const callQuality: CallQuality | null =
        rawQuality === ConnectionQuality.Excellent ? 'excellent' :
            rawQuality === ConnectionQuality.Good ? 'good' :
                rawQuality === ConnectionQuality.Poor ? 'poor' : null;
    // Others see deafened through the metadata, which the new connection doesn't carry yet.
    useEffect(() => {
        if (startDeafened && connectionState === ConnectionState.Connected) {
            localParticipant.setMetadata(JSON.stringify({ deafened: true })).catch(console.warn);
        }
        // Once per connection; a later toggle sets the metadata itself.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connectionState]);

    // Keep LiveKit display name in sync with app display name
    useEffect(() => {
        localParticipant.setName(name);
    }, [name, localParticipant]);

    const avatarCache = useAvatarMap();

    useRoomStatusSync({
        room,
        participants: hasConnected ? participants : EMPTY_PARTICIPANTS,
        audioMuted,
    });

    const { messages, send, isSending } = useRoomChat();
    const { fileTransfers, sendFile, cancelSend } = useFileTransfers(room, localParticipant);

    const { chatEntries, addSystem } = useChatEntries(messages, fileTransfers);
    useRoomAnnouncements(room, settings, addSystem, onMoved);

    const adminProps = useAdminActions(room.name, canModerate);

    usePushToTalk(settings.pushToTalk, settings.pushToTalkKey, audioMuted);
    useAudioProcessor({ noiseSuppressionMode: settings.noiseSuppressionMode, silenceGate: settings.silenceGate });
    useCameraProcessor(settings.cameraEffect);

    const { mic, cam } = useLocalControls();
    const { enabled: screenEnabled, pending: screenPending, start: startScreen, stop: stopScreen } = useScreenShare();

    useMicSound(settings.soundMicFeedback);
    useTalkingWhileMuted(settings.audioInputDeviceId || undefined, settings.soundTalkingWhileMuted);
    useIosAudioKeepAlive(true);

    useParticipantVolumeSync({ participants, volumes, onVolumeChange, screenVolumes });

    const screenTracks = useTracks(SCREEN_SHARE_TRACKS);
    const isScreenSharing = screenTracks.some(
        (t) => isTrackReference(t) && t.publication.isSubscribed && !t.publication.isMuted,
    );
    const focusOn = isScreenSharing || !!focusedIdentity;
    // A phone held upright has room under the people in the focus layout: the chat goes
    // there, and the chat button still opens it fullscreen.
    const chatBelow = chatBelowFits && focusOn && !chatOpen;

    const openCallChat = useCallback(() => {
        setChatOpen(true);
    }, []);

    const { unreadCount, resetUnread } = useChatNotifications(
        settings,
        messages,
        !hidden && (chatOpen || chatBelow),
        localParticipant.identity,
        fileTransfers,
        openCallChat,
    );

    const callMentions = useMemo<MentionCandidate[]>(
        () => participants
            .filter(p => p.identity !== localParticipant.identity)
            .map(p => ({ identity: p.identity, name: p.name || p.identity })),
        [participants, localParticipant.identity],
    );

    const handleOpenChat = useCallback(() => {
        setChatOpen((v) => {
            if (!v) resetUnread();
            return !v;
        });
    }, [resetUnread]);

    const handleFullscreen = useCallback(() => {
        if (!document.fullscreenEnabled) return;
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else {
            document.documentElement.requestFullscreen().catch(() => {});
        }
    }, []);


    // Wayland detection: on Wayland, the XDG portal handles source selection natively,
    // so we skip our custom source picker and don't call setScreenShareSource IPC.
    const [isWayland, setIsWayland] = useState(false);
    useEffect(() => {
        if (!isElectron) return;
        window.electronAPI!.getAppInfo().then(info => {
            if (info.isWayland) setIsWayland(true);
        }).catch(() => {});
        // isElectron is a module-level constant — intentionally not a dependency
    }, []);

    const handleScreenShareToggle = useCallback(() => {
        if (screenEnabled) {
            stopScreen();
        } else if (settings.screenShareSkipDialog && (!isElectron || isWayland)) {
            startScreen(getScreenShareQuality(settings.screenShareFpsIdx, settings.screenShareBrIdx), undefined, settings.screenShareAudio).catch(onScreenShareError);
        } else {
            setScreenShareModalOpen(true);
        }
        // isElectron is a module-level constant — intentionally not a dependency
    }, [screenEnabled, startScreen, stopScreen, isWayland, settings.screenShareSkipDialog, settings.screenShareFpsIdx, settings.screenShareBrIdx, settings.screenShareAudio, onScreenShareError]);

    const handleScreenShareModalConfirm = useCallback((quality: ScreenShareQuality, sourceId?: string, audio?: boolean) => {
        setScreenShareModalOpen(false);
        startScreen(quality, sourceId, audio).catch(onScreenShareError);
    }, [startScreen, onScreenShareError]);

    // Single owner of the deafen mute/unmute sound: when deafening also toggles
    // the mic, useMicSound already plays a sound for that mic state transition —
    // playing one here too would double up. Only play it directly here when the
    // mic doesn't change (already off while deafening, or was never re-enabled
    // while undeafening), since nothing else will provide that feedback.
    const handleToggleAudio = useCallback(() => {
        const deafened = !audioMuted;
        setAudioMuted(deafened);
        if (deafened) {
            micWasEnabledRef.current = isMicrophoneEnabled;
            if (isMicrophoneEnabled) localParticipant.setMicrophoneEnabled(false);
            else playMuteSound();
        } else {
            if (micWasEnabledRef.current) localParticipant.setMicrophoneEnabled(true);
            else playUnmuteSound();
        }
        // Others see the deafened state through the metadata; one retry covers an update
        // refused while the connection is still settling.
        const meta = JSON.stringify({ deafened });
        localParticipant.setMetadata(meta).catch(() => {
            setTimeout(() => localParticipant.setMetadata(meta).catch(console.warn), 1500);
        });
    }, [audioMuted, isMicrophoneEnabled, localParticipant]);

    const mayTalk = canPublishSource(useLocalParticipantPermissions(), MICROPHONE);
    const micToggleRef = useRef(mic.toggle);
    micToggleRef.current = mic.toggle;
    const deafenToggleRef = useRef(handleToggleAudio);
    deafenToggleRef.current = handleToggleAudio;
    const leaveCallRef = useRef(() => { void room.disconnect(); });
    leaveCallRef.current = () => { void room.disconnect(); };

    const callStatus = connectionState === ConnectionState.Connected
        ? 'connected'
        : connectionState === ConnectionState.Reconnecting
            ? 'reconnecting'
            : 'connecting';

    useEffect(() => {
        setCallSession({
            roomId: room.name,
            status: callStatus,
            quality: callQuality,
            getStats: statsCollector,
            micEnabled: mic.enabled,
            micPending: mic.pending,
            mayTalk,
            deafened: audioMuted,
            toggleMic: () => micToggleRef.current(),
            toggleDeafen: () => deafenToggleRef.current(),
            leave: () => leaveCallRef.current(),
        });
    }, [room.name, callStatus, callQuality, statsCollector, mic.enabled, mic.pending, mayTalk, audioMuted]);

    useRoomKeyboard({
        onMicToggle: mic.toggle,
        onCamToggle: cam.toggle,
        onDeafen: handleToggleAudio,
        onChat: handleOpenChat,
        onFullscreen: handleFullscreen,
        onScreenShare: handleScreenShareToggle,
        onEscape: () => { if (!hidden) setChatOpen(false); },
        pttKey: settings.pushToTalk ? settings.pushToTalkKey : undefined,
        enabled: settings.shortcutsEnabled && !hidden,
        keyMic: settings.keyMic,
        keyCam: settings.keyCam,
        keyDeafen: settings.keyDeafen,
        keyChat: settings.keyChat,
        keyFullscreen: settings.keyFullscreen,
        keyScreenShare: settings.keyScreenShare,
    });

    const roomUIValue = useMemo(() => ({
        audioMuted,
        avatarCache,
        volumes,
        onVolumeChange,
        screenVolumes,
        onScreenVolumeChange: handleScreenVolumeChange,
        admin: adminProps,
        settings,
        onOpenSettings,
    }), [audioMuted, avatarCache, volumes, onVolumeChange, screenVolumes, handleScreenVolumeChange, adminProps, settings, onOpenSettings]);

    const showReconnecting = useReconnectingBanner(connectionState);
    const listeningNotice = useListeningBotsNotice();

    // A command picked on a bot's profile opens the chat, where the composer takes it.
    const chatDraft = useChatDraft();
    useEffect(() => {
        if (chatDraft === null) return;
        setChatOpen(true);
        resetUnread();
    }, [chatDraft, resetUnread]);

    const chatPanel = (placement: ChatPlacement) => (
        <ChatPanel
            entries={chatEntries}
            send={send}
            isSending={isSending}
            localIdentity={localParticipant.identity}
            mayChat={mayChat}
            onClose={placement === 'inline' ? undefined : () => setChatOpen(false)}
            onSendFile={sendFile}
            onCancelFile={cancelSend}
            placement={placement}
            mentions={callMentions}
        />
    );

    return (
        <div className="call-shell">
            <RoomAudioRenderer muted={audioMuted} />

            {showReconnecting && (
                <div className="reconnecting-banner">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="reconnecting-spinner">
                        <path d="M21 12a9 9 0 1 1-6.22-8.56" />
                    </svg>
                    {t('room.reconnecting')}
                </div>
            )}

            <div className="cp-stage-row">
                <div className="cp-stage">
                    <RoomUIProvider value={roomUIValue}>
                        {hasConnected && (focusOn
                            ? <FocusLayout
                                below={chatBelow && chatPanel('inline')}
                                initialIdentity={focusedIdentity}
                                onExit={focusedIdentity && !isScreenSharing ? () => setFocusedIdentity(null) : undefined}
                                onStopShare={handleScreenShareToggle}
                            />
                            : <VideoGrid onFocusTile={setFocusedIdentity} onCamEnabled={setFocusedIdentity} />
                        )}
                    </RoomUIProvider>
                </div>
                {isDesktopChat && (
                    <div
                        className={`cp-dock${chatOpen ? ' cp-dock-open' : ''}`}
                        onTransitionEnd={handleDockTransitionEnd}
                    >
                        {chatMounted && chatPanel('dock')}
                    </div>
                )}
            </div>

            {!isDesktopChat && chatOpen && chatPanel('overlay')}

            {screenShareModalOpen && (
                <Suspense fallback={null}>
                    <ScreenShareModal
                        settings={settings}
                        onUpdateSettings={onUpdateSettings}
                        onConfirm={handleScreenShareModalConfirm}
                        onCancel={() => setScreenShareModalOpen(false)}
                        skipSourcePicker={isWayland}
                    />
                </Suspense>
            )}

            {screenShareError && (
                <div className="screen-share-error-toast" role="alert">
                    <span>{t(`room.screenShareFailed.${screenShareError}`)}</span>
                    <button
                        className="screen-share-error-toast-close"
                        onClick={clearScreenShareError}
                        title={t('room.dismiss')}
                    >
                        ✕
                    </button>
                </div>
            )}

            {listeningNotice.names.length > 0 && (
                <div className="bot-listen-toast" role="status">
                    <EarIcon size={16} strokeWidth={2} />
                    <span>{t('bot.toast', { names: listeningNotice.names.join(', '), count: listeningNotice.names.length })}</span>
                    <button className="bot-listen-toast-close" onClick={listeningNotice.dismiss} title={t('bot.dismiss')} aria-label={t('bot.dismiss')}>✕</button>
                </div>
            )}

            <div className="call-controls">
                <ControlBar
                    mic={mic}
                    cam={cam}
                    screen={{ enabled: screenEnabled, pending: screenPending }}
                    audioMuted={audioMuted}
                    onToggleAudio={handleToggleAudio}
                    chatOpen={chatOpen}
                    onToggleChat={handleOpenChat}
                    unreadCount={unreadCount}
                    onScreenShareClick={handleScreenShareToggle}
                />
            </div>
        </div>
    );
}
