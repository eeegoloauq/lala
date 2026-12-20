import { useTranslation } from 'react-i18next';
import type { RoomInfo } from '../../lib/types';
import { useCallSession } from '../../lib/roomStatusStore';
import { LockIcon, MicIcon, MicOffIcon, PhoneOffIcon, SpeakerIcon, SpeakerOffIcon } from '../room/icons/Icons';

interface ActiveCallBarProps {
    roomId: string;
    room: RoomInfo | undefined;
    onReturnToCall: () => void;
}

/** Compact call bar above the sidebar profile footer while connected to a room. */
export function ActiveCallBar({ roomId, room, onReturnToCall }: ActiveCallBarProps) {
    const { t } = useTranslation();
    const session = useCallSession();
    const active = session?.roomId === roomId ? session : null;
    const status = active?.status ?? 'connecting';
    const statusLabel = status === 'connected'
        ? t('activeCall.connected')
        : status === 'reconnecting'
            ? t('room.reconnecting')
            : t('room.connecting');
    const roomName = room?.displayName ?? roomId;

    return (
        <div className={`active-call-bar active-call-${status}`} role="region" aria-label={t('activeCall.label', { name: roomName })}>
            <button
                type="button"
                className="active-call-info"
                onClick={onReturnToCall}
                title={t('activeCall.return')}
            >
                <span className="active-call-status">
                    <span className="active-call-dot" aria-hidden />
                    <span className="active-call-status-text">{statusLabel}</span>
                    {room?.passwordSalt && <LockIcon size={11} strokeWidth={2.4} className="active-call-lock" />}
                </span>
                <span className="active-call-name">{roomName}</span>
            </button>
            <div className="active-call-actions">
                {active && (
                    <>
                        <button
                            type="button"
                            className={`active-call-btn${!active.micEnabled ? ' is-off' : ''}`}
                            onClick={active.toggleMic}
                            disabled={active.micPending || !active.mayTalk}
                            title={!active.mayTalk ? t('controls.notAllowed') : active.micEnabled ? t('controls.mute') : t('controls.unmute')}
                            aria-label={!active.mayTalk ? t('controls.notAllowed') : active.micEnabled ? t('controls.mute') : t('controls.unmute')}
                            aria-pressed={!active.micEnabled}
                        >
                            {active.micEnabled ? <MicIcon size={16} /> : <MicOffIcon size={16} />}
                        </button>
                        <button
                            type="button"
                            className={`active-call-btn${active.deafened ? ' is-off' : ''}`}
                            onClick={active.toggleDeafen}
                            title={active.deafened ? t('controls.undeafen') : t('controls.deafen')}
                            aria-label={active.deafened ? t('controls.undeafen') : t('controls.deafen')}
                            aria-pressed={active.deafened}
                        >
                            {active.deafened ? <SpeakerOffIcon size={16} /> : <SpeakerIcon size={16} />}
                        </button>
                    </>
                )}
                {active && (
                    <button
                        type="button"
                        className="active-call-btn active-call-leave"
                        onClick={active.leave}
                        title={t('controls.leave')}
                        aria-label={t('controls.leave')}
                    >
                        <PhoneOffIcon size={16} />
                    </button>
                )}
            </div>
        </div>
    );
}
