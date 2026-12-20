import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { PresenceChoice } from '../../lib/types';
import { useDismiss } from '../../hooks/useDismiss';
import { StatusDot } from '../../ui/StatusDot';
import { CheckIcon } from '../room/icons/Icons';
import { PRESENCE_CHOICES } from '../settings/types';
import '../room/VideoGrid/participant-context-menu.css';
import './status-menu.css';

interface StatusMenuProps {
    current: PresenceChoice;
    /** The element it opens from; the menu sits above it, or below when there is no room. */
    anchor: DOMRect;
    onPick: (status: PresenceChoice) => void;
    onClose: () => void;
}

const GAP = 8;

/** Picks the status others see, from the avatar in the room list's footer. */
export function StatusMenu({ current, anchor, onPick, onClose }: StatusMenuProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState({ left: anchor.left, top: anchor.top });
    useDismiss(ref, onClose);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const place = () => {
            const { width, height } = el.getBoundingClientRect();
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const left = Math.max(GAP, Math.min(anchor.left - 4, vw - width - GAP));
            // Above the avatar by default; below it if the top edge would be cut off.
            const above = anchor.top - height - GAP;
            const top = above >= GAP ? above : Math.min(anchor.bottom + GAP, vh - height - GAP);
            const next = { left, top: Math.max(GAP, Math.min(top, vh - height - GAP)) };
            setPos(prev => (prev.left === next.left && prev.top === next.top ? prev : next));
        };
        place();
        const observer = new ResizeObserver(place);
        observer.observe(el);
        window.addEventListener('resize', place);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', place);
        };
    }, [anchor.left, anchor.top, anchor.bottom]);

    return createPortal(
        <div className="ctx-menu status-menu" ref={ref} role="menu" style={{ position: 'fixed', ...pos }}>
            {PRESENCE_CHOICES.map(status => (
                <button
                    key={status}
                    className="ctx-menu-item status-menu-item"
                    role="menuitemradio"
                    aria-checked={status === current}
                    onClick={() => { onPick(status); onClose(); }}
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
        </div>,
        document.body,
    );
}
