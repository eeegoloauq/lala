import { useEffect, type ReactNode } from 'react';
import './mobile-drawer.css';

interface MobileDrawerProps {
    /** Whether the drawer is slid open on narrow screens. */
    open: boolean;
    side: 'left' | 'right';
    onClose: () => void;
    /** When true on narrow screens, the content fills the viewport statically instead of sliding. */
    staticOnMobile?: boolean;
    /** Extra class on the wrapper (e.g. desktop hide hooks). */
    className?: string;
    children: ReactNode;
}

/**
 * Shared slide-over drawer for narrow screens (`max-width: 640px`), transparent on desktop.
 * Unifies backdrop fade, slide transition, Escape dismissal, and Back-button history handling
 * across left (channels) and right (people) drawers.
 */
export function MobileDrawer({ open, side, onClose, staticOnMobile = false, className, children }: MobileDrawerProps) {
    // Only bind overlay dismissal when acting as a floating drawer.
    const active = open && !staticOnMobile;

    useEffect(() => {
        if (!active) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [active, onClose]);

    // A history entry lets the mobile Back button close the drawer instead of leaving the page.
    useEffect(() => {
        if (!active) return;
        window.history.pushState({ lalaDrawer: side }, '');
        const onPop = () => onClose();
        window.addEventListener('popstate', onPop);
        return () => {
            window.removeEventListener('popstate', onPop);
            if (window.history.state?.lalaDrawer === side) window.history.back();
        };
    }, [active, side, onClose]);

    const classes = [
        'mobile-drawer',
        `mobile-drawer-${side}`,
        open ? 'mobile-drawer-open' : '',
        staticOnMobile ? 'mobile-drawer-static' : '',
        className ?? '',
    ].filter(Boolean).join(' ');

    return (
        <>
            {!staticOnMobile && (
                <div
                    className={`mobile-drawer-backdrop${open ? ' mobile-drawer-backdrop-open' : ''}`}
                    onClick={onClose}
                    aria-hidden="true"
                />
            )}
            <div className={classes}>
                {children}
            </div>
        </>
    );
}
