import { useMemo } from 'react';
import './startup-splash.css';

const SPIN_PERIOD_MS = 1800;
const ECHO_LAG_MS = 140;

function LalaMark() {
    return (
        <svg viewBox="0 0 512 512" aria-hidden="true">
            <circle cx="256" cy="256" r="256" fill="#1e1e1e" />
            <g fill="#ffffff">
                <rect x="96" y="192" width="48" height="128" rx="24" />
                <rect x="160" y="144" width="48" height="224" rx="24" />
                <rect x="232" y="100" width="48" height="312" rx="24" />
                <rect x="304" y="144" width="48" height="224" rx="24" />
                <rect x="368" y="192" width="48" height="128" rx="24" />
            </g>
        </svg>
    );
}

/**
 * Icon-only startup splash shared by AccessGate and App so startup transitions
 * stay on one quiet screen matching the desktop app. Phase is locked to the system
 * clock so handing off from the desktop splash window does not reset the rotation.
 */
export function StartupSplash({ label }: { label: string }) {
    const { iconDelay, echoDelay } = useMemo(() => {
        const offset = -(Date.now() % SPIN_PERIOD_MS);
        return {
            iconDelay: `${offset}ms`,
            echoDelay: `${offset - SPIN_PERIOD_MS + ECHO_LAG_MS}ms`,
        };
    }, []);

    return (
        <div className="startup-splash" role="status" aria-label={label}>
            <div className="startup-splash-mark">
                <div className="startup-splash-echo" style={{ animationDelay: echoDelay }}><LalaMark /></div>
                <div className="startup-splash-icon" style={{ animationDelay: iconDelay }}><LalaMark /></div>
            </div>
        </div>
    );
}
