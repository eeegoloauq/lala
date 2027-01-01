import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from '../../lib/i18n';
import type { TFunction } from '../../lib/i18n';
import { getAccess, submitAccessPassword, submitAccessInvite, ACCESS_REQUIRED_EVENT } from '../../lib/api';
import { loadBootstrap } from '../../lib/bootstrap';
import { hasPendingClaim } from '../../lib/adminClaim';
import { ApiError } from '../../lib/types';
import { AccessRequiredContext } from './accessContext';
import { StartupSplash } from '../../ui/StartupSplash';
import './access-gate.css';

function errorText(err: unknown, t: TFunction): string {
    const code = err instanceof ApiError ? err.code : 'server_error';
    if (code === 'wrong_password') return t('access.wrongPassword');
    if (code === 'invalid_invite') return t('access.inviteExpired');
    if (code === 'rate_limited') {
        return t('access.tooManyAttempts', { minutes: Math.ceil(((err as ApiError).retryAfter ?? 60) / 60) });
    }
    return t('access.serverError');
}

/**
 * Shows the instance password screen when the server has LALA_ACCESS_PASSWORD set.
 * `invite` comes from the link the app was opened with and lets its holder in instead.
 */
export function AccessGate({ invite, children }: { invite: string | null; children: ReactNode }) {
    const { t } = useTranslation();
    const [state, setState] = useState<'checking' | 'locked' | 'open'>('checking');
    const [required, setRequired] = useState(false);
    const [password, setPassword] = useState('');
    const [error, setError] = useState<unknown>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        let active = true;
        const check = async () => {
            const bootstrap = !invite && !hasPendingClaim() ? await loadBootstrap() : null;
            const status = bootstrap ? bootstrap.access : await getAccess();
            if (!active) return;
            setRequired(status.required);
            if (status.granted || !invite) {
                setState(status.granted ? 'open' : 'locked');
                return;
            }
            try {
                await submitAccessInvite(invite);
                if (active) setState('open');
            } catch (err) {
                if (!active) return;
                setError(err);
                setState('locked');
            }
        };
        // If the check itself fails, let the app render its own "server unavailable" state.
        check().catch(() => active && setState('open'));
        const lock = () => setState('locked');
        window.addEventListener(ACCESS_REQUIRED_EVENT, lock);
        return () => {
            active = false;
            window.removeEventListener(ACCESS_REQUIRED_EVENT, lock);
        };
    }, [invite]);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!password || submitting) return;
        setSubmitting(true);
        setError(null);
        try {
            await submitAccessPassword(password);
            setPassword('');
            setState('open');
        } catch (err) {
            setError(err);
        } finally {
            setSubmitting(false);
        }
    };

    if (state === 'checking') {
        return <StartupSplash label={t('chat.loading')} />;
    }
    if (state === 'open') return <AccessRequiredContext.Provider value={required}>{children}</AccessRequiredContext.Provider>;

    return (
        <div className="app-layout" style={{ justifyContent: 'center', alignItems: 'center' }}>
            <form className="home-card" onSubmit={handleSubmit}>
                <div className="sidebar-header panel-header" style={{ border: 'none', justifyContent: 'center', marginBottom: '16px' }}>
                    <span className="logo" style={{ fontSize: '32px' }}>lala</span>
                </div>
                <p>{t('access.prompt')}</p>
                <div className="input-group">
                    <input
                        className="input"
                        type="password"
                        autoComplete="current-password"
                        placeholder={t('access.placeholder')}
                        aria-label={t('access.placeholder')}
                        autoFocus
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                    />
                </div>
                {error != null && <div className="access-error" role="alert">{errorText(error, t)}</div>}
                <button className="btn btn-primary" type="submit" disabled={!password || submitting}>
                    {t('access.submit')}
                </button>
            </form>
        </div>
    );
}
