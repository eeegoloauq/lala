import './startup-splash.css';

/**
 * Icon-only startup splash shared by AccessGate and App so startup transitions
 * stay on one quiet screen matching the desktop app.
 */
export function StartupSplash({ label }: { label: string }) {
    return (
        <div className="startup-splash" role="status" aria-label={label}>
            <svg className="startup-splash-icon" viewBox="0 0 512 512" aria-hidden="true">
                <circle cx="256" cy="256" r="256" fill="#1e1e1e" />
                <g fill="#ffffff">
                    <rect x="96" y="192" width="48" height="128" rx="24" />
                    <rect x="160" y="144" width="48" height="224" rx="24" />
                    <rect x="232" y="100" width="48" height="312" rx="24" />
                    <rect x="304" y="144" width="48" height="224" rx="24" />
                    <rect x="368" y="192" width="48" height="128" rx="24" />
                </g>
            </svg>
        </div>
    );
}
