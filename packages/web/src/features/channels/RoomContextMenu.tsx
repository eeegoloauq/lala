import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../lib/errorMessage';
import { deleteRoom } from '../../lib/api';
import { useDismiss } from '../../hooks/useDismiss';
import { useMenuPosition } from '../../hooks/useMenuPosition';
import { useCopyInvite } from './useCopyInvite';
import { LinkIcon } from '../room/icons/Icons';
// Reuses the same themed .ctx-menu / .ctx-menu-item classes as the participant
// right-click menu (winxp has hand-tuned overrides for these selectors already —
// see globals.css `[data-theme="winxp"] .ctx-menu*`), so this menu is themed for
// free across all 5 themes without any new CSS.
import '../room/VideoGrid/participant-context-menu.css';

export interface RoomContextMenuProps {
    roomId: string;
    roomName: string;
    hasPassword: boolean;
    /** Bans and delete; the server checks the right again. */
    canModerate: boolean;
    /** Configured rooms can't be deleted from the app. */
    permanent: boolean;
    streamerMode?: boolean;
    x: number;
    y: number;
    onEdit?: (roomId: string) => void;
    onOpenBans: (roomId: string) => void;
    onClose: () => void;
}

/** Right-click (long press on touch) menu on a room row: the invite link for everyone, edit, bans and delete for its moderators. */
export function RoomContextMenu({ roomId, roomName, hasPassword, canModerate, permanent, streamerMode = false, x, y, onEdit, onOpenBans, onClose }: RoomContextMenuProps) {
    const { t } = useTranslation();
    const { ref, style } = useMenuPosition(x, y);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const { copy, copied } = useCopyInvite();

    useDismiss(ref, onClose);

    // Close a moment after the link is copied, so "Link copied" is seen.
    const justCopied = copied === roomId;
    useEffect(() => {
        if (!justCopied) return;
        const timer = setTimeout(onClose, 700);
        return () => clearTimeout(timer);
    }, [justCopied, onClose]);

    const handleDeleteClick = async () => {
        if (!confirmDelete) {
            setConfirmDelete(true);
            return;
        }
        setDeleting(true);
        setError(null);
        try {
            await deleteRoom(roomId);
            // No optimistic removal needed — the SSE `rooms_updated` stream
            // triggers useRooms' fetchRooms(), which drops the deleted room.
            onClose();
        } catch (err) {
            setError(errorMessage(t, err));
            setDeleting(false);
        }
    };

    return (
        <div className="ctx-menu" style={style} ref={ref}>
            <div className="ctx-menu-name">{roomName}</div>

            {!streamerMode && (
                <button className="ctx-menu-item" onClick={() => copy(roomId, hasPassword)}>
                    <LinkIcon size={14} strokeWidth={2} />
                    {justCopied ? t('roomHeader.copied') : t('roomHeader.copyInvite')}
                </button>
            )}

            {canModerate && !permanent && onEdit && <button
                className="ctx-menu-item"
                onClick={() => { onEdit(roomId); onClose(); }}
            >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                {t('editRoom.menuItem')}
            </button>}

            {canModerate && <button
                className="ctx-menu-item"
                onClick={() => { onOpenBans(roomId); onClose(); }}
            >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                </svg>
                {t('roomAdmin.bannedUsers')}
            </button>}

            {canModerate && !permanent && <div className="ctx-menu-admin">
                <button
                    className="ctx-menu-item ctx-menu-item--danger"
                    onClick={handleDeleteClick}
                    disabled={deleting}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6M14 11v6" />
                        <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                    {confirmDelete ? t('roomAdmin.deleteConfirm') : t('roomAdmin.deleteRoom')}
                </button>
                {error && <div className="ctx-menu-local-note" style={{ color: 'var(--color-danger)', fontStyle: 'normal' }}>{error}</div>}
            </div>}
        </div>
    );
}
