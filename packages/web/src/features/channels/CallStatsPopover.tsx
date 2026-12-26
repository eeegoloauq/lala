import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../../lib/i18n';
import { useDismiss } from '../../hooks/useDismiss';
import type { CallQuality, CallStats } from '../../lib/callStats';
import { LockIcon } from '../room/icons/Icons';

const POLL_MS = 1500;
const GAP = 6;
const POPOVER_WIDTH = 248;

interface CallStatsPopoverProps {
    roomName: string;
    status: 'connecting' | 'connected' | 'reconnecting';
    quality: CallQuality | null;
    encrypted: boolean;
    getStats?: () => Promise<CallStats | null>;
    anchor: DOMRect;
    onClose: () => void;
}

type Tone = 'good' | 'warn' | 'bad' | 'muted';

function rttTone(ms: number | null): Tone {
    if (ms === null) return 'muted';
    return ms < 50 ? 'good' : ms <= 150 ? 'warn' : 'bad';
}

function lossTone(pct: number | null): Tone {
    if (pct === null) return 'muted';
    return pct < 1 ? 'good' : pct <= 5 ? 'warn' : 'bad';
}

function jitterTone(ms: number | null): Tone {
    if (ms === null) return 'muted';
    return ms < 15 ? 'good' : ms <= 35 ? 'warn' : 'bad';
}

function formatMs(ms: number | null): string {
    return ms === null ? '—' : `${Math.round(ms)} ms`;
}

function formatLoss(pct: number | null): string {
    if (pct === null) return '—';
    const fixed = pct > 0 && pct < 1 ? pct.toFixed(1) : Math.round(pct).toString();
    return `${fixed}%`;
}

function formatRate(kbps: number | null): string {
    if (kbps === null) return '—';
    if (kbps < 1000) return `${Math.round(kbps)} kbps`;
    return `${(kbps / 1000).toFixed(1)} Mbps`;
}

/** Compact voice connection diagnostics popover anchored above the active call bar. */
export function CallStatsPopover({ roomName, status, quality, encrypted, getStats, anchor, onClose }: CallStatsPopoverProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement>(null);
    const [stats, setStats] = useState<CallStats | null>(null);
    useDismiss(ref, onClose);

    useEffect(() => {
        if (status !== 'connected' || !getStats) {
            setStats(null);
            return;
        }
        let active = true;
        const poll = () => {
            getStats().then((next) => {
                if (active && next) setStats(next);
            }).catch(() => {});
        };
        poll();
        const id = setInterval(poll, POLL_MS);
        return () => {
            active = false;
            clearInterval(id);
        };
    }, [status, getStats]);

    const maxLeft = Math.max(8, window.innerWidth - POPOVER_WIDTH - 8);
    const left = Math.min(maxLeft, Math.max(8, anchor.left));
    const bottom = Math.max(GAP, window.innerHeight - anchor.top + GAP);

    const statusLabel = status === 'connected'
        ? t('activeCall.connected')
        : status === 'reconnecting'
            ? t('room.reconnecting')
            : t('room.connecting');

    const qualityTone: Tone = status !== 'connected'
        ? 'warn'
        : quality === 'poor'
            ? 'bad'
            : quality === 'good'
                ? 'warn'
                : 'good';

    return createPortal(
        <div
            ref={ref}
            className="call-stats-popover"
            role="dialog"
            aria-label={t('activeCall.statsTitle')}
            style={{ left, bottom, width: POPOVER_WIDTH }}
        >
            <div className="call-stats-header">
                <div className="call-stats-title-row">
                    <span className={`call-stats-status tone-${qualityTone}`}>{statusLabel}</span>
                    {encrypted && (
                        <span className="call-stats-e2ee" title={t('sidebar.passwordProtected')}>
                            <LockIcon size={11} strokeWidth={2.4} />
                            E2EE
                        </span>
                    )}
                </div>
                <div className="call-stats-room">{roomName}</div>
            </div>

            {status === 'connected' && getStats && (
                <div className="call-stats-grid">
                    <div className="call-stats-row">
                        <span className="call-stats-label">{t('activeCall.ping')}</span>
                        <span className={`call-stats-value tone-${rttTone(stats?.rttMs ?? null)}`}>
                            {formatMs(stats?.rttMs ?? null)}
                        </span>
                    </div>
                    <div className="call-stats-row">
                        <span className="call-stats-label">{t('activeCall.loss')}</span>
                        <span className={`call-stats-value tone-${lossTone(stats?.lossPct ?? null)}`}>
                            {formatLoss(stats?.lossPct ?? null)}
                        </span>
                    </div>
                    <div className="call-stats-row">
                        <span className="call-stats-label">{t('activeCall.jitter')}</span>
                        <span className={`call-stats-value tone-${jitterTone(stats?.jitterMs ?? null)}`}>
                            {formatMs(stats?.jitterMs ?? null)}
                        </span>
                    </div>
                    <div className="call-stats-divider" />
                    <div className="call-stats-row">
                        <span className="call-stats-label">{t('activeCall.upload')}</span>
                        <span className="call-stats-value">{formatRate(stats?.upKbps ?? null)}</span>
                    </div>
                    <div className="call-stats-row">
                        <span className="call-stats-label">{t('activeCall.download')}</span>
                        <span className="call-stats-value">{formatRate(stats?.downKbps ?? null)}</span>
                    </div>
                </div>
            )}
        </div>,
        document.body,
    );
}
