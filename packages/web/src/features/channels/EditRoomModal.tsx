import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { RoomInfo, UpdateRoomRequest } from '../../lib/types';
import { updateRoom } from '../../lib/api';
import { deriveRoomKeys, newRoomSalt } from '../../lib/roomKeys';
import { saveRoomPassword } from '../../lib/passwords';
import { errorMessage } from '../../lib/errorMessage';
import './create-room-modal.css';

interface Props {
    room: RoomInfo;
    onClose: () => void;
}

export function EditRoomModal({ room, onClose }: Props) {
    const { t } = useTranslation();
    const hasPassword = !!room.passwordSalt;
    const occupied = room.numParticipants > 0;

    const [name, setName] = useState(room.displayName);
    const [password, setPassword] = useState('');
    const [removePassword, setRemovePassword] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [maxParticipants, setMaxParticipants] = useState(room.maxParticipants);
    const [stage, setStage] = useState(room.stage);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const nameRef = useRef<HTMLInputElement>(null);

    useEffect(() => { nameRef.current?.focus(); }, []);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        setLoading(true);
        setError(null);
        try {
            const patch: UpdateRoomRequest = {};
            if (trimmed !== room.displayName) patch.name = trimmed;
            if (maxParticipants !== room.maxParticipants) patch.maxParticipants = maxParticipants;
            if (stage !== room.stage) patch.stage = stage;
            if (!occupied) {
                if (removePassword && hasPassword) {
                    patch.password = null;
                } else if (password) {
                    const salt = newRoomSalt();
                    const { authKey } = await deriveRoomKeys(password, salt);
                    patch.password = { salt, key: authKey };
                    saveRoomPassword(room.id, password);
                }
            }
            if (Object.keys(patch).length > 0) {
                await updateRoom(room.id, patch);
            }
            onClose();
        } catch (err) {
            setError(errorMessage(t, err));
        } finally {
            setLoading(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') onClose();
    };

    return (
        <div className="modal-overlay" onKeyDown={handleKeyDown} onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal crm-modal">
                <div className="modal-head">
                    <h3>{t('editRoom.title')}</h3>
                    <button type="button" className="modal-close" onClick={onClose} title={t('chat.close')} aria-label={t('chat.close')}>✕</button>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="input-group">
                        <label>{t('createRoom.name')}</label>
                        <input
                            ref={nameRef}
                            className="input"
                            placeholder={t('createRoom.namePlaceholder')}
                            value={name}
                            maxLength={50}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </div>

                    <div className="input-group">
                        <label>
                            {t('createRoom.password')}{' '}
                            <span className="crm-optional">
                                ({hasPassword ? t('editRoom.passwordKeep') : t('createRoom.passwordOptional')})
                            </span>
                        </label>
                        {occupied ? (
                            <div className="crm-check-hint">{t('editRoom.passwordOccupied')}</div>
                        ) : (
                            <>
                                {!removePassword && (
                                    <div className="crm-password-wrap">
                                        <input
                                            className="input"
                                            type={showPassword ? 'text' : 'password'}
                                            placeholder={hasPassword ? t('editRoom.passwordNewPlaceholder') : t('createRoom.passwordPlaceholder')}
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            autoComplete="new-password"
                                        />
                                        <button
                                            type="button"
                                            className="crm-eye-btn"
                                            onClick={() => setShowPassword((v) => !v)}
                                            tabIndex={-1}
                                        >
                                            {showPassword ? (
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                                                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                                                    <line x1="1" y1="1" x2="23" y2="23" />
                                                </svg>
                                            ) : (
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                                    <circle cx="12" cy="12" r="3" />
                                                </svg>
                                            )}
                                        </button>
                                    </div>
                                )}
                                {hasPassword && (
                                    <label className="crm-check" style={{ marginTop: 6 }}>
                                        <input
                                            type="checkbox"
                                            checked={removePassword}
                                            onChange={(e) => {
                                                setRemovePassword(e.target.checked);
                                                if (e.target.checked) setPassword('');
                                            }}
                                        />
                                        <span>{t('editRoom.removePassword')}</span>
                                    </label>
                                )}
                            </>
                        )}
                    </div>

                    <div className="input-group crm-limit-group">
                        <label>{t('createRoom.maxParticipants')} <span className="crm-optional">({maxParticipants === 0 ? t('createRoom.noLimit') : t('createRoom.maxLabel', { count: maxParticipants })})</span></label>
                        <div className="crm-limit-row">
                            <input
                                type="range"
                                className="settings-range"
                                min={0}
                                max={50}
                                step={1}
                                value={maxParticipants}
                                onChange={(e) => setMaxParticipants(Number(e.target.value))}
                            />
                            <span className="crm-limit-val">{maxParticipants === 0 ? '∞' : maxParticipants}</span>
                        </div>
                    </div>

                    <label className="crm-check">
                        <input
                            type="checkbox"
                            checked={stage}
                            onChange={(e) => setStage(e.target.checked)}
                        />
                        <span>
                            {t('createRoom.stage')}
                            <span className="crm-check-hint">{t('createRoom.stageHint')}</span>
                        </span>
                    </label>

                    {error && <div className="crm-error">{error}</div>}

                    <div className="modal-actions">
                        <button type="button" className="btn btn-ghost" onClick={onClose}>
                            {t('createRoom.cancel')}
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={!name.trim() || loading}>
                            {loading ? t('editRoom.saving') : t('editRoom.save')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
