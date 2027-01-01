import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../../lib/i18n';
import type { PresenceChoice } from '../../lib/types';
import { useDismiss } from '../../hooks/useDismiss';
import { avatarColorForIdentity } from '../../lib/avatarUtils';
import { useImagePalette } from '../../lib/imagePalette';
import { useMyStatus } from '../../lib/presence';
import { StatusDot, WithStatus } from '../../ui/StatusDot';
import { Avatar } from '../room/VideoGrid/Avatar';
import { CheckIcon, EditIcon } from '../room/icons/Icons';
import { PRESENCE_CHOICES } from '../settings/types';
import '../profile/profile-card.css';
import './status-menu.css';

interface StatusMenuProps {
    identity: string;
    displayName: string;
    avatarUrl?: string;
    current: PresenceChoice;
    /** The sidebar footer rect; the card sits flush above it on the left. */
    anchor: DOMRect;
    onPick: (status: PresenceChoice) => void;
    onEditProfile: () => void;
    onClose: () => void;
}

const GAP = 6;
const SUBMENU_WIDTH = 228;

function IdCardIcon() {
    return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <circle cx="9" cy="11" r="2" />
            <path d="M6.5 16c.5-1.4 1.5-2 2.5-2s2 .6 2.5 2" />
            <line x1="15" y1="10" x2="18.5" y2="10" />
            <line x1="15" y1="14" x2="18.5" y2="14" />
        </svg>
    );
}

function ChevronRightIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" />
        </svg>
    );
}

/**
 * Self-profile popover anchored above the sidebar footer: avatar + palette banner,
 * current status row with a hover/click submenu to the right, Copy User ID, and Edit Profile.
 */
export function StatusMenu({ identity, displayName, avatarUrl, current, anchor, onPick, onEditProfile, onClose }: StatusMenuProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [statusOpen, setStatusOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const myStatus = useMyStatus();
    const color = avatarColorForIdentity(identity);
    const palette = useImagePalette(avatarUrl);
    useDismiss(ref, onClose);

    useEffect(() => () => {
        clearTimeout(closeTimer.current);
        clearTimeout(copiedTimer.current);
    }, []);

    const left = Math.max(0, anchor.left);
    const bottom = Math.max(GAP, window.innerHeight - anchor.top + GAP);
    const canShowSideSubmenu = left + 276 + SUBMENU_WIDTH + 16 <= window.innerWidth;

    const openSubmenu = () => {
        clearTimeout(closeTimer.current);
        setStatusOpen(true);
    };

    const scheduleCloseSubmenu = () => {
        clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => setStatusOpen(false), 140);
    };

    const copyId = async () => {
        try {
            await navigator.clipboard.writeText(identity);
            setCopied(true);
            clearTimeout(copiedTimer.current);
            copiedTimer.current = setTimeout(() => setCopied(false), 1600);
        } catch {
            // Clipboard unavailable (e.g. insecure context).
        }
    };

    const statusList = (
        <div className="status-submenu-list" role="menu">
            {PRESENCE_CHOICES.map(status => (
                <button
                    key={status}
                    type="button"
                    className={`status-submenu-item${status === current ? ' active' : ''}`}
                    role="menuitemradio"
                    aria-checked={status === current}
                    onClick={() => { onPick(status); setStatusOpen(false); onClose(); }}
                >
                    <StatusDot status={status === 'invisible' ? 'offline' : status} labelled={false} />
                    <span className="status-menu-text">
                        <span>{t(`status.${status}`)}</span>
                        {(status === 'dnd' || status === 'invisible' || status === 'idle') && (
                            <span className="status-menu-hint">{t(`status.${status}Hint`)}</span>
                        )}
                    </span>
                    {status === current && <CheckIcon size={14} strokeWidth={2.2} />}
                </button>
            ))}
        </div>
    );

    return createPortal(
        <div
            className="self-card"
            ref={ref}
            role="dialog"
            aria-label={displayName}
            style={{ left, bottom }}
        >
            <div
                className={`profile-cover self-card-cover${palette ? ' profile-cover-palette' : ''}`}
                style={(palette
                    ? { '--profile-c1': palette[0], '--profile-c2': palette[1], '--profile-c3': palette[2] }
                    : { '--profile-color': color }) as unknown as React.CSSProperties}
            />
            <div className="self-card-body">
                <div className="self-card-avatar">
                    <WithStatus status={myStatus}>
                        <Avatar name={displayName || '?'} identity={identity} size={60} avatarUrl={avatarUrl} />
                    </WithStatus>
                </div>

                <div className="self-card-identity">
                    <div className="self-card-name">{displayName}</div>
                    <div className="self-card-id" title={identity}>{identity.slice(0, 12)}…</div>
                </div>

                <div className="self-card-group">
                    <div
                        className="self-card-status-wrap"
                        onMouseEnter={canShowSideSubmenu ? openSubmenu : undefined}
                        onMouseLeave={canShowSideSubmenu ? scheduleCloseSubmenu : undefined}
                    >
                        <button
                            type="button"
                            className={`self-card-row${statusOpen ? ' open' : ''}`}
                            aria-haspopup="menu"
                            aria-expanded={statusOpen}
                            onClick={() => setStatusOpen(v => (canShowSideSubmenu ? true : !v))}
                        >
                            <StatusDot status={current === 'invisible' ? 'offline' : current} labelled={false} />
                            <span className="self-card-row-label">{t(`status.${current}`)}</span>
                            <span className="self-card-chevron"><ChevronRightIcon /></span>
                        </button>

                        {statusOpen && canShowSideSubmenu && (
                            <div
                                className="status-submenu"
                                onMouseEnter={openSubmenu}
                                onMouseLeave={scheduleCloseSubmenu}
                            >
                                {statusList}
                            </div>
                        )}
                    </div>

                    {statusOpen && !canShowSideSubmenu && (
                        <div className="status-submenu-inline">
                            {statusList}
                        </div>
                    )}

                    <div className="self-card-divider" />

                    <button type="button" className="self-card-row" onClick={copyId}>
                        <span className={`self-card-row-icon${copied ? ' copied' : ''}`}>
                            {copied ? <CheckIcon size={16} strokeWidth={2.2} /> : <IdCardIcon />}
                        </span>
                        <span className="self-card-row-label">
                            {copied ? t('profile.copiedId') : t('profile.copyId')}
                        </span>
                    </button>
                </div>

                <button
                    type="button"
                    className="self-card-edit"
                    onClick={() => { onClose(); onEditProfile(); }}
                >
                    <EditIcon size={15} strokeWidth={2} />
                    <span>{t('profile.editProfile')}</span>
                </button>
            </div>
        </div>,
        document.body,
    );
}
