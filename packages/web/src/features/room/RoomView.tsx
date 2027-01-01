import { LiveKitRoom } from '@livekit/components-react';
import { DisconnectReason, ExternalE2EEKeyProvider, isE2EESupported, Room, createLocalAudioTrack, Track } from 'livekit-client';
import type { AudioCaptureOptions, LocalAudioTrack } from 'livekit-client';
import E2EEWorker from 'livekit-client/e2ee-worker?worker';
import { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { useTranslation } from '../../lib/i18n';
import { getRoom, getToken } from '../../lib/api';
import { ApiError } from '../../lib/types';
import type { TokenResponse } from '../../lib/types';
import { getPassPool, saveToPool, saveRoomPassword, getRoomPassword } from '../../lib/passwords';
import { clearActiveRoomKey, deriveRoomKeys, setActiveRoomKey } from '../../lib/roomKeys';
import type { AppSettings } from '../settings/types';
import { RoomShell } from './RoomShell';
import { MICROPHONE, canPublishSource } from './lib/permissions';
import { audioCaptureFrom, mediaOptionsFrom } from './lib/roomOptions';
import { useLiveSettings } from './hooks/useLiveSettings';
import { LockIcon } from './icons/Icons';
import { playLeaveSound } from '../../lib/sounds';
import { IS_DEMO } from '../../lib/env';
import { setCallSession } from '../../lib/roomStatusStore';
import { takeMovedMuted } from '../../lib/moving';
import './RoomView.css';

// The demo build stands in for the call; null in the regular build, which drops the import.
const DemoCall = IS_DEMO ? lazy(() => import('../demo/DemoCall')) : null;

interface RoomViewProps {
    roomName: string;  // opaque room ID
    name: string;      // display name
    hashPassword?: string | null;  // password from URL hash fragment (#pw=...)
    settings: AppSettings;
    onUpdateSettings: (patch: Partial<AppSettings>) => void;
    onLeave: () => void;
    /** A moderator moved this client to another room. */
    onMoved: (roomId: string) => void;
    onOpenSettings: () => void;
    volumes: Map<string, number>;
    onVolumeChange: (identity: string, vol: number) => void;
    /** True while a text channel covers the main area; the call stays connected. */
    hidden?: boolean;
}

/** Join failures that get their own explanation instead of the bare error code. */
const ERROR_SCREENS: Record<string, { title: string; desc: string }> = {
    room_not_found: { title: 'room.notFound', desc: 'room.notFoundDesc' },
    room_full: { title: 'room.full', desc: 'room.fullDesc' },
    banned: { title: 'room.banned', desc: 'room.bannedDesc' },
    not_allowed: { title: 'room.notAllowed', desc: 'room.notAllowedDesc' },
    e2ee_unsupported: { title: 'room.e2eeUnsupported', desc: 'room.e2eeUnsupportedDesc' },
    e2ee_failed: { title: 'room.e2eeFailed', desc: 'room.e2eeFailedDesc' },
    connection_lost: { title: 'room.connectionLost', desc: 'room.connectionLostDesc' },
};

/**
 * Drops worth getting back from: the server restarting (every deploy), the network, a join
 * that failed. Not leaving, a kick or ban, a deleted room, or this device joining elsewhere.
 */
const REJOIN_REASONS = new Set<DisconnectReason | undefined>([
    undefined, DisconnectReason.UNKNOWN_REASON, DisconnectReason.SERVER_SHUTDOWN, DisconnectReason.STATE_MISMATCH,
    DisconnectReason.JOIN_FAILURE, DisconnectReason.MIGRATION, DisconnectReason.SIGNAL_CLOSE,
]);
/** Waits before each try, then every 30 s, for up to five minutes. */
const REJOIN_DELAYS_MS = [1000, 2000, 4000, 8000, 15_000, 30_000];
const REJOIN_GIVE_UP_MS = 5 * 60_000;
/** While the API restarts too, getting a token fails like this; it is worth another try. */
const REJOIN_RETRYABLE = new Set(['server_unavailable', 'server_error']);

/** Getting back into a call after a drop, and what to restore once in. */
interface Rejoin { since: number; attempt: number; micMuted: boolean; deafened: boolean }

export function RoomView({ roomName, name, hashPassword, settings, onUpdateSettings, onLeave, onMoved, onOpenSettings, volumes, onVolumeChange, hidden = false }: RoomViewProps) {
    const { t } = useTranslation();
    const [connection, setConnection] = useState<{ token: string; url: string; canModerate: boolean } | null>(null);
    const [errorCode, setErrorCode] = useState<string | null>(null);
    const rejoinRef = useRef<Rejoin | null>(null);
    const rejoinTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [rejoining, setRejoining] = useState(false);
    // The deafened state to come back with; RoomShell takes it when it mounts.
    const [startDeafened, setStartDeafened] = useState(false);
    useEffect(() => {
        // Another room, or leaving: whatever drop came before is over.
        rejoinRef.current = null;
        setRejoining(false);
        setStartDeafened(false);
        return () => clearTimeout(rejoinTimerRef.current);
    }, [roomName]);

    const scheduleRejoin = () => {
        const rejoin = rejoinRef.current;
        if (!rejoin) return;
        if (Date.now() - rejoin.since > REJOIN_GIVE_UP_MS) {
            rejoinRef.current = null;
            setRejoining(false);
            setErrorCode('connection_lost');
            return;
        }
        const delay = REJOIN_DELAYS_MS[Math.min(rejoin.attempt, REJOIN_DELAYS_MS.length - 1)];
        rejoin.attempt++;
        setRejoining(true);
        clearTimeout(rejoinTimerRef.current);
        // The same path as joining: a new token, the saved password, a new encrypted Room.
        rejoinTimerRef.current = setTimeout(() => setRetryKey(k => k + 1), delay);
    };
    const [countdown, setCountdown] = useState(0);
    const countdownInitRef = useRef(0);
    const [retryKey, setRetryKey] = useState(0);
    const [needsPassword, setNeedsPassword] = useState(false);
    const [password, setPassword] = useState('');
    const [savePassword, setSavePassword] = useState(true);
    const [passwordError, setPasswordError] = useState<string | null>(null);
    const [passwordLoading, setPasswordLoading] = useState(false);
    const [e2eeSetup, setE2eeSetup] = useState<{ keyProvider: ExternalE2EEKeyProvider; worker: Worker } | null>(null);

    // Terminate E2EE worker on unmount
    useEffect(() => {
        return () => { e2eeSetup?.worker.terminate(); };
    }, [e2eeSetup]);

    const audioOptions: AudioCaptureOptions = useMemo(() => audioCaptureFrom(settings), [settings]);



    // Settings mirrored into a ref for code that must read the current values without
    // re-running when they change: building the Room, handleConnected's push-to-talk check.
    const settingsRef = useRef(settings);
    useEffect(() => { settingsRef.current = settings; });

    // We construct the Room ourselves (instead of letting <LiveKitRoom> do it via
    // `options`) so we can call `prepareConnection` on it as soon as the token arrives,
    // warming up DNS/TLS while the E2EE setup is still in flight. E2EE must be set at
    // construction, so a new Room comes only with it; media settings reach the live Room
    // through useLiveSettings. <LiveKitRoom> disconnects a previous Room on its own.
    const room = useMemo(
        () => new Room({
            ...mediaOptionsFrom(settingsRef.current),
            // `encryption` (not the older `e2ee`) also covers the data channel: chat and files.
            ...(e2eeSetup ? { encryption: { keyProvider: e2eeSetup.keyProvider, worker: e2eeSetup.worker } } : {}),
        }),
        [e2eeSetup],
    );
    // The key provider alone encrypts nothing: a participant publishes in the clear until
    // setE2EEEnabled(true). The call connects only after it, so no track goes out before.
    const [encryptedRoom, setEncryptedRoom] = useState<Room | null>(null);
    useEffect(() => {
        if (!e2eeSetup) return;
        let live = true;
        room.setE2EEEnabled(true).then(
            () => { if (live) setEncryptedRoom(room); },
            (err) => {
                console.error('[RoomView] Turning on encryption failed:', err instanceof Error ? err.message : err);
                if (live) setErrorCode('e2ee_failed');
            },
        );
        return () => { live = false; };
    }, [room, e2eeSetup]);
    useLiveSettings(room, settings);

    // The join attempt in progress; a password typed into the prompt belongs to it.
    const attemptRef = useRef<AbortSignal | null>(null);

    // Pre-acquired mic track for the CWAEC join-glitch mitigation (see the
    // audioOptions comment above). Populated by the join-flow effect below as
    // soon as a join attempt starts, handed to the first Room by handleConnected,
    // which empties the ref; until then the track is ours to stop.
    const micTrackRef = useRef<LocalAudioTrack | null>(null);
    // Guards against handling the same Room's Connected event twice (e.g. a
    // stray duplicate event) — only re-runs the publish/fallback logic when
    // Connected fires for a *different* Room instance than last time.
    const handledRoomRef = useRef<Room | null>(null);


    // The room's password salt, read at the start of each join attempt.
    const saltRef = useRef<string | undefined>(undefined);

    /** Asks for a token, proving the password with a key derived from it when there is one. */
    const fetchToken = async (pw?: string) => {
        const keys = pw && saltRef.current ? await deriveRoomKeys(pw, saltRef.current) : undefined;
        const data = await getToken({ room: roomName, name, passwordKey: keys?.authKey });
        return { data, e2eeKey: keys?.e2eeKey };
    };

    /** `attempt` is aborted when this join is abandoned (room switch, retry, leave). */
    const applyToken = async (attempt: AbortSignal, { token, url, canModerate }: TokenResponse, e2eeKey?: ArrayBuffer, pw?: string) => {
        if (IS_DEMO) {
            // No call to connect to: the demo shows one instead.
        } else if (e2eeKey && !isE2EESupported()) {
            // A password room is an encrypted call; joining it in the clear would break that promise.
            setErrorCode('e2ee_unsupported');
            return;
        } else if (e2eeKey) {
            // Setting up E2EE makes a new Room, so warming up this one would be wasted.
            const keyProvider = new ExternalE2EEKeyProvider();
            await keyProvider.setKey(e2eeKey);
            if (attempt.aborted) return;
            setActiveRoomKey(roomName, e2eeKey);
            setE2eeSetup({ keyProvider, worker: new E2EEWorker() });
        } else {
            room.prepareConnection(url, token).catch(err => {
                console.warn('[RoomView] prepareConnection failed:', err instanceof Error ? err.message : err);
            });
        }
        if (attempt.aborted) return;
        // Remember working password for this room (for invite links)
        if (pw) saveRoomPassword(roomName, pw);
        setConnection({ token, url, canModerate });
        // Activate power save blocker
        window.electronAPI?.setInCall?.(true);
    };

    useEffect(() => {
        const attempt = new AbortController();
        attemptRef.current = attempt.signal;
        const mounted = () => !attempt.signal.aborted;
        setConnection(null);
        setErrorCode(null);
        setNeedsPassword(false);
        setPassword('');
        setPasswordError(null);
        setE2eeSetup(null);
        setEncryptedRoom(null);
        handledRoomRef.current = null;

        // Pre-acquire the mic track for this join attempt now, in parallel with
        // the token fetch below (see the audioOptions comment above for why this
        // timing matters — CWAEC's output-mixer reroute needs to happen while
        // the app is still silent). Not awaited: acquisition races the token
        // fetch/password flow, and the track is only actually published once
        // <LiveKitRoom> reports a real connection, in handleConnected. Reads
        // `audioOptions` from the enclosing closure rather than as a dependency
        // (see the eslint-disable below) — if settings change between mount and
        // this connect, the track may end up with stale constraints, which is
        // acceptable; the existing settings-change path (the `room` useMemo
        // recreating on `roomOptions` change) fixes that up after connect.
        if (!IS_DEMO) createLocalAudioTrack(audioOptions).then(track => {
            // Too late when the Room already connected and published a microphone itself.
            if (!mounted() || handledRoomRef.current) { track.stop(); return; }
            micTrackRef.current = track;
        }).catch(err => {
            // Mic permission denied or no device — join proceeds without a
            // pre-published mic, exactly as it would if getUserMedia had
            // instead failed at LiveKitRoom's normal (later) publish time.
            console.warn('[RoomView] Pre-acquiring microphone track failed:', err instanceof Error ? err.message : err);
        });

        // Fatal (non-password) error — rate limit gets its own countdown UI.
        const handleFatalError = (err: unknown) => {
            if (rejoinRef.current && err instanceof ApiError && REJOIN_RETRYABLE.has(err.code)) {
                scheduleRejoin();
                return;
            }
            if (err instanceof ApiError && err.code === 'rate_limited') {
                const secs = err.retryAfter ?? 60;
                countdownInitRef.current = secs;
                setCountdown(secs);
                setErrorCode('rate_limited');
                return;
            }
            setErrorCode(err instanceof ApiError ? err.code : 'server_error');
        };

        const tryPassword = async (pw?: string) => {
            const { data, e2eeKey } = await fetchToken(pw);
            if (!mounted()) return;
            await applyToken(attempt.signal, data, e2eeKey, pw);
        };
        const isPasswordError = (err: unknown) =>
            err instanceof ApiError && (err.code === 'wrong_password' || err.code === 'password_required');

        const start = async () => {
            try {
                const info = await getRoom(roomName);
                if (!mounted()) return;
                saltRef.current = info.passwordSalt;
                if (!info.passwordSalt) {
                    await tryPassword();
                    return;
                }
                // The invite link's password and the one saved for this room first, then the pool.
                const candidates = new Set([hashPassword, getRoomPassword(roomName), ...getPassPool()]);
                for (const pw of candidates) {
                    if (!pw) continue;
                    try {
                        await tryPassword(pw);
                        return;
                    } catch (err) {
                        if (!mounted()) return;
                        if (!isPasswordError(err)) throw err;
                    }
                }
                if (!mounted()) return;
                // The password changed while we were away: this is a new join now.
                rejoinRef.current = null;
                setRejoining(false);
                setNeedsPassword(true);
            } catch (err) {
                if (mounted()) handleFatalError(err);
            }
        };

        start();
        return () => {
            attempt.abort();
            clearActiveRoomKey(roomName);
            // Release power save blocker on leave/unmount
            window.electronAPI?.setInCall?.(false);
            // Never leak a live capture: if this attempt's pre-acquired track
            // never made it to a real publish (attempt aborted, room switched,
            // or component unmounted/left), stop it here. Once published,
            // LiveKit's own disconnect handling owns the track's lifecycle,
            // same as it always has for a normally-published mic track.
            micTrackRef.current?.stop();
            micTrackRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [roomName, retryKey]);

    // A join failure (including a rate-limit backoff, which parks us here for
    // up to 60s) means we're not about to connect for a while — release the
    // pre-acquired, unpublished mic rather than holding a live capture with
    // nothing happening. The next attempt (new retryKey/roomName, handled by
    // the join-flow effect above) re-acquires a fresh track. `needsPassword`
    // is deliberately NOT treated the same way here: that's an interactive
    // prompt, not a failure, and the whole point is for the track acquired at
    // the start of this attempt to still be there once the password succeeds.
    useEffect(() => {
        if (!errorCode) return;
        micTrackRef.current?.stop();
        micTrackRef.current = null;
    }, [errorCode]);

    // Countdown + auto-retry for rate limiting
    useEffect(() => {
        if (errorCode !== 'rate_limited') return;
        if (countdown <= 0) {
            setErrorCode(null);
            setRetryKey(k => k + 1);
            return;
        }
        const id = setTimeout(() => setCountdown(c => c - 1), 1000);
        return () => clearTimeout(id);
    }, [errorCode, countdown]);

    // Called once <LiveKitRoom> reports a real connection (RoomEvent.Connected,
    // not just SignalConnected) — hands the pre-acquired track off to the now-
    // live Room. `audio={false}` on <LiveKitRoom> below means its own internal
    // auto-publish logic never touches the microphone, so this is the sole
    // publisher for it.
    const handleConnected = useCallback(() => {
        // Guard against a stray duplicate Connected event for the same Room.
        if (handledRoomRef.current === room) return;
        handledRoomRef.current = room;
        const participant = room.localParticipant;

        // The pre-acquired track serves the first Room only; a Room made later for new
        // settings gets a microphone of its own below.
        const preAcquired = micTrackRef.current;
        micTrackRef.current = null;
        // Back in after a drop: a muted microphone stays muted.
        const rejoin = rejoinRef.current;
        rejoinRef.current = null;
        setRejoining(false);
        const startMuted = settingsRef.current.pushToTalk || !!rejoin?.micMuted || !!rejoin?.deafened || takeMovedMuted(roomName);

        // A listener on a stage may not publish a microphone; asking would only be refused.
        if (!canPublishSource(participant.permissions, MICROPHONE)) {
            preAcquired?.stop();
            return;
        }
        if (preAcquired) {
            // Muted before it is published, so not a moment of sound goes out.
            (startMuted ? preAcquired.mute() : Promise.resolve(preAcquired))
                .then(() => participant.publishTrack(preAcquired, { source: Track.Source.Microphone }))
                .then(() => {
                    // Push-to-talk starts muted: usePushToTalk's mount-time mute may have
                    // run before this publish existed, so enforce it here too.
                    if (startMuted) preAcquired.mute().catch(() => {});
                })
                .catch(err => {
                    console.warn('[RoomView] Failed to publish pre-acquired microphone track:', err instanceof Error ? err.message : err);
                    preAcquired.stop();
                    participant.setMicrophoneEnabled(true, audioOptions).catch(() => {});
                });
            return;
        }
        // Unmuting publishes it.
        if (startMuted) return;
        participant.setMicrophoneEnabled(true, audioOptions).catch(err => {
            console.warn('[RoomView] Microphone publish failed:', err instanceof Error ? err.message : err);
        });
    }, [room, roomName, audioOptions]);

    // Every way out of a call ends here: the leave button, a kick or ban, the room's end,
    // and a drop, which tries to get back in instead.
    const handleDisconnected = (reason?: DisconnectReason) => {
        if (REJOIN_REASONS.has(reason)) {
            if (!rejoinRef.current) {
                const participant = room.localParticipant;
                let deafened = false;
                try { deafened = JSON.parse(participant.metadata || '{}').deafened === true; } catch { /* not ours */ }
                rejoinRef.current = { since: Date.now(), attempt: 0, micMuted: !participant.isMicrophoneEnabled, deafened };
                setStartDeafened(deafened);
            }
            scheduleRejoin();
            return;
        }
        // Let the browser finish tearing down the mic/WebRTC stream before playing the
        // leave chime, avoiding Firefox/cubeb crackle/hiss on simultaneous close.
        if (settingsRef.current.soundJoinLeave) window.setTimeout(playLeaveSound, 250);
        onLeave();
    };

    const handlePasswordSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!password || passwordLoading) return;
        setPasswordLoading(true);
        setPasswordError(null);
        try {
            const { data, e2eeKey } = await fetchToken(password);
            if (savePassword) saveToPool(password);
            if (attemptRef.current) await applyToken(attemptRef.current, data, e2eeKey, password);
            setNeedsPassword(false);
        } catch (err) {
            if (err instanceof ApiError && err.code === 'wrong_password') {
                setPasswordError(t('room.wrongPassword'));
            } else {
                setPasswordError(err instanceof Error ? err.message : t('room.error'));
            }
        } finally {
            setPasswordLoading(false);
        }
    };

    // Register a placeholder session while connecting or rejoining so the sidebar bar
    // shows status and lets the user leave cleanly before RoomShell mounts.
    const onLeaveRef = useRef(onLeave);
    onLeaveRef.current = onLeave;
    useEffect(() => {
        if (connection && !(e2eeSetup && encryptedRoom !== room)) return;
        if (errorCode || needsPassword || (!connection && !rejoining)) { setCallSession(null); return; }
        setCallSession({
            roomId: roomName,
            status: rejoining ? 'reconnecting' : 'connecting',
            micEnabled: false,
            micPending: true,
            mayTalk: false,
            deafened: startDeafened,
            toggleMic: () => {},
            toggleDeafen: () => {},
            leave: () => onLeaveRef.current(),
        });
    }, [roomName, connection, e2eeSetup, encryptedRoom, room, errorCode, needsPassword, rejoining, startDeafened]);

    // Password prompt
    if (needsPassword) {
        return (
            <div className="empty-state">
                <div className="empty-state-icon">
                    <LockIcon size={32} strokeWidth={1.5} />
                </div>
                <h2 className="empty-state-title">{t('room.protected')}</h2>
                <p className="empty-state-sub">{t('room.enterPassword')}</p>
                <form onSubmit={handlePasswordSubmit} style={{ width: '100%', maxWidth: '280px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <input
                        autoFocus
                        className="input"
                        type="password"
                        placeholder={t('room.passwordPlaceholder')}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="current-password"
                    />
                    {passwordError && (
                        <p style={{ fontSize: '13px', color: 'var(--color-danger)', margin: 0 }}>{passwordError}</p>
                    )}
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--text-muted)', cursor: 'pointer' }}>
                        <input type="checkbox" checked={savePassword} onChange={e => setSavePassword(e.target.checked)} />
                        {t('room.rememberPassword')}
                    </label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        <button type="button" className="btn btn-ghost" onClick={onLeave} style={{ flex: 1 }}>
                            {t('room.back')}
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={!password || passwordLoading} style={{ flex: 1 }}>
                            {passwordLoading ? '...' : t('room.enter')}
                        </button>
                    </div>
                </form>
            </div>
        );
    }

    if (errorCode === 'rate_limited') {
        const r = 28;
        const circ = 2 * Math.PI * r;
        const progress = countdownInitRef.current > 0 ? countdown / countdownInitRef.current : 0;
        return (
            <div className="empty-state">
                <div style={{ position: 'relative', width: 80, height: 80, margin: '0 auto 20px' }}>
                    <svg width="80" height="80" viewBox="0 0 80 80" style={{ transform: 'rotate(-90deg)' }}>
                        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--border-color)" strokeWidth="3" />
                        <circle
                            cx="40" cy="40" r={r} fill="none"
                            stroke="var(--accent)" strokeWidth="3" strokeLinecap="round"
                            strokeDasharray={circ}
                            strokeDashoffset={circ * (1 - progress)}
                            style={{ transition: 'stroke-dashoffset 0.9s linear' }}
                        />
                    </svg>
                    <span style={{
                        position: 'absolute', inset: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 22, fontWeight: 700, color: 'var(--accent)',
                    }}>
                        {countdown}
                    </span>
                </div>
                <h2 className="empty-state-title">{t('room.tooManyRequests')}</h2>
                <p className="empty-state-sub">{t('room.retryIn', { seconds: countdown })}</p>
            </div>
        );
    }

    const errorScreen = errorCode ? ERROR_SCREENS[errorCode] : undefined;
    if (errorScreen) {
        return (
            <div className="empty-state">
                <h2 className="empty-state-title">{t(errorScreen.title)}</h2>
                <p className="empty-state-sub">{t(errorScreen.desc)}</p>
                <button className="empty-state-cta" onClick={onLeave}>{t('room.back')}</button>
            </div>
        );
    }

    if (errorCode) {
        return (
            <div className="empty-state">
                <p style={{ color: 'var(--color-danger)' }}>{t('room.errorCode', { code: errorCode })}</p>
                <button className="empty-state-cta" onClick={onLeave}>{t('room.back')}</button>
            </div>
        );
    }

    // Until the next token: then <LiveKitRoom> has to be there to connect.
    if (rejoining && !needsPassword && !connection) {
        return (
            <div className="empty-state" role="status">
                <p style={{ color: 'var(--text-muted)' }}>{t('room.reconnecting')}</p>
                <button className="empty-state-cta" onClick={onLeave}>{t('controls.leave')}</button>
            </div>
        );
    }

    if (!connection || (e2eeSetup && encryptedRoom !== room)) {
        // ActiveCallBar already shows the calm "Connecting..." state without flashing text center-stage.
        return <div className="empty-state" aria-busy="true" />;
    }

    if (DemoCall) {
        return (
            <div className="main-content">
                <Suspense fallback={null}>
                    <DemoCall roomId={roomName} name={name} settings={settings} onLeave={onLeave} hidden={hidden} />
                </Suspense>
            </div>
        );
    }

    return (
        <div className="main-content">
            <LiveKitRoom
                room={room}
                token={connection.token}
                serverUrl={connection.url}
                connect={true}
                video={false}
                // Mic publish is handled entirely by handleConnected below (the
                // pre-acquired-track hand-off, falling back to a normal publish
                // when there's no pre-acquired track) — LiveKitRoom itself must
                // never auto-publish the microphone, hence `false` here.
                audio={false}
                onConnected={handleConnected}
                onDisconnected={handleDisconnected}
                style={{ height: '100%' }}
            >
                <RoomShell canModerate={connection.canModerate} name={name} onMoved={onMoved} startDeafened={startDeafened} hidden={hidden} onOpenSettings={onOpenSettings} settings={settings} onUpdateSettings={onUpdateSettings} volumes={volumes} onVolumeChange={onVolumeChange} />
            </LiveKitRoom>
        </div>
    );
}
