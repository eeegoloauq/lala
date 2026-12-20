import { DelayedLoading } from './DelayedLoading';
import './startup-splash.css';

/**
 * Unified startup loading view shared by AccessGate and App so startup transitions
 * stay on one calm screen instead of flashing blank frames or plain "Loading..." text.
 */
export function StartupSplash({ label }: { label: string }) {
    return (
        <div className="startup-splash">
            <div className="startup-splash-mark" aria-hidden="true">
                <div className="startup-splash-ring" />
                <span className="startup-splash-word">lala</span>
            </div>
            <div className="startup-splash-status" role="status">
                <DelayedLoading>
                    <span>{label}</span>
                </DelayedLoading>
            </div>
        </div>
    );
}
