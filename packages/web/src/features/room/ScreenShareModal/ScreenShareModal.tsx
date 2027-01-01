import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { getScreenShareQuality, type ScreenShareQuality } from '../hooks/useScreenShare';
import type { AppSettings } from '../../settings/types';
import type { DesktopSource } from '../../../types/electron';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { Select } from '../../../ui/Select';
import { SCREEN_SHARE_FPS_STEPS, SCREEN_SHARE_BITRATE_STEPS, screenShareBitrateLabel } from '../../../lib/constants';
import { SpeakerIcon } from '../icons/Icons';
import './screen-share-modal.css';
import { IS_ELECTRON as isElectron, IS_LINUX, SCREEN_AUDIO_SUPPORTED } from '../../../lib/env';

interface ScreenShareModalProps {
    settings: AppSettings;
    onUpdateSettings: (patch: Partial<AppSettings>) => void;
    onConfirm: (quality: ScreenShareQuality, sourceId?: string, audio?: boolean) => void;
    onCancel: () => void;
    /** When true, skip the desktop source picker (e.g. Wayland — portal handles selection) */
    skipSourcePicker?: boolean;
}

const REFRESH_INTERVAL = 8000;
const SKELETON_COUNT = 4;

const QUALITY_OPTIONS = SCREEN_SHARE_BITRATE_STEPS.map((v, i) => ({
    value: String(i),
    label: screenShareBitrateLabel(v),
}));

const FPS_OPTIONS = SCREEN_SHARE_FPS_STEPS.map((v, i) => ({
    value: String(i),
    label: `${v} FPS`,
}));

export function ScreenShareModal({ settings, onUpdateSettings, onConfirm, onCancel, skipSourcePicker }: ScreenShareModalProps) {
    const { t } = useTranslation();
    useEscapeKey(onCancel);
    const [fpsIdx, setFpsIdx] = useState(settings.screenShareFpsIdx);
    const [brIdx, setBrIdx] = useState(settings.screenShareBrIdx);
    const [skipDialog, setSkipDialog] = useState(settings.screenShareSkipDialog);
    const [audio, setAudio] = useState(settings.screenShareAudio);

    // On Wayland (skipSourcePicker), show settings-only mode like browser — portal handles source selection.
    const showSourcePicker = isElectron && !skipSourcePicker;
    const [sources, setSources] = useState<DesktopSource[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedSourceId, setSelectedSourceId] = useState<string | undefined>();
    const [activeTab, setActiveTab] = useState<'window' | 'screen'>('window');

    const mountedRef = useRef(true);

    const fetchSources = useCallback(() => {
        if (!window.electronAPI) return;
        window.electronAPI.getDesktopSources().then(fetched => {
            if (!mountedRef.current) return;
            setSources(fetched);
            setLoading(false);
        }).catch(() => { if (mountedRef.current) setLoading(false); });
    }, []);

    useEffect(() => {
        if (!showSourcePicker) return; // Wayland / browser — no source fetching needed
        mountedRef.current = true;
        fetchSources();
        const timer = setInterval(fetchSources, REFRESH_INTERVAL);
        return () => { mountedRef.current = false; clearInterval(timer); };
    }, [fetchSources, showSourcePicker]);

    // Keep selected source in sync with the active tab: if current selection isn't in
    // the active tab (or disappeared on refresh), pick the first source from that tab.
    useEffect(() => {
        if (!showSourcePicker || loading) return;
        const expectedPrefix = activeTab === 'screen' ? 'screen:' : 'window:';
        setSelectedSourceId(prev => {
            if (prev && prev.startsWith(expectedPrefix) && sources.some(s => s.id === prev)) return prev;
            const first = sources.find(s => s.id.startsWith(expectedPrefix));
            return first?.id;
        });
    }, [activeTab, sources, loading, showSourcePicker]);


    const handleConfirm = () => {
        onUpdateSettings({
            screenShareFpsIdx: fpsIdx,
            screenShareBrIdx: brIdx,
            screenShareSkipDialog: skipDialog,
            screenShareAudio: audio,
        });
        onConfirm(getScreenShareQuality(fpsIdx, brIdx), showSourcePicker ? selectedSourceId : undefined, audio);
    };

    const screens = useMemo(() => sources.filter(s => s.id.startsWith('screen:')), [sources]);
    const windows = useMemo(() => sources.filter(s => s.id.startsWith('window:')), [sources]);
    const visibleSources = activeTab === 'screen' ? screens : windows;

    const audioToggle = (
        <button
            className={`ss-audio-toggle ${audio ? 'active' : ''}`}
            onClick={() => setAudio(a => !a)}
            title={audio ? t('screenShare.audioOn') : t('screenShare.audioOff')}
        >
            {audio ? (
                <SpeakerIcon size={16} strokeWidth={2} />
            ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
            )}
        </button>
    );

    return (
        <div className="ss-backdrop" onClick={onCancel}>
            <div className={`ss-modal ${showSourcePicker ? 'ss-modal-large' : ''}`} onClick={(e) => e.stopPropagation()}>
                <div className="modal-head">
                    <h3 className="ss-title">{t('screenShare.title')}</h3>
                    <button type="button" className="modal-close" onClick={onCancel} title={t('chat.close')} aria-label={t('chat.close')}>✕</button>
                </div>
                {isElectron && IS_LINUX && audio && (
                    <div className="ss-audio-warning">{t('screenShare.linuxAudioWarning')}</div>
                )}

                {showSourcePicker ? (
                    <>
                        <div className="ss-desktop-picker">
                            <div className="ss-tabs">
                                <button
                                    className={`ss-tab ${activeTab === 'window' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('window')}
                                >
                                    {t('screenShare.windowsTab')} ({loading ? '—' : windows.length})
                                </button>
                                <button
                                    className={`ss-tab ${activeTab === 'screen' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('screen')}
                                >
                                    {t('screenShare.screensTab')} ({loading ? '—' : screens.length})
                                </button>
                            </div>

                            <div className="ss-source-grid">
                                {loading ? (
                                    Array.from({ length: SKELETON_COUNT }, (_, i) => (
                                        <div key={i} className="ss-source-tile ss-skeleton">
                                            <div className="ss-source-thumbnail ss-skeleton-thumb" />
                                            <div className="ss-source-name">
                                                <div className="ss-skeleton-text" />
                                            </div>
                                        </div>
                                    ))
                                ) : visibleSources.length > 0 ? (
                                    visibleSources.map(source => (
                                        <div
                                            key={source.id}
                                            className={`ss-source-tile ${selectedSourceId === source.id ? 'selected' : ''}`}
                                            onClick={() => setSelectedSourceId(source.id)}
                                        >
                                            <div className="ss-source-thumbnail">
                                                <img src={source.thumbnail} alt={source.name} />
                                            </div>
                                            <div className="ss-source-name" title={source.name}>
                                                {source.appIcon && (
                                                    <img src={source.appIcon} alt="" className="ss-source-icon" />
                                                )}
                                                <span>{source.name}</span>
                                            </div>
                                        </div>
                                    ))
                                ) : (
                                    <div className="ss-no-sources">
                                        {t('screenShare.noSources', { type: t(activeTab === 'screen' ? 'screenShare.noScreens' : 'screenShare.noWindows') })}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="ss-bottom-bar">
                            <div className="ss-controls">
                                <Select
                                    label={t('screenShare.quality')}
                                    value={String(brIdx)}
                                    onChange={(v) => setBrIdx(Number(v))}
                                    options={QUALITY_OPTIONS}
                                    className="ss-select-compact"
                                />
                                <Select
                                    label={t('screenShare.frameRate')}
                                    value={String(fpsIdx)}
                                    onChange={(v) => setFpsIdx(Number(v))}
                                    options={FPS_OPTIONS}
                                    className="ss-select-compact"
                                />
                                {audioToggle}
                            </div>
                            <div className="ss-actions">
                                <button className="ss-btn-cancel" onClick={onCancel}>{t('screenShare.cancel')}</button>
                                <button
                                    className="ss-btn-confirm"
                                    onClick={handleConfirm}
                                    disabled={!selectedSourceId}
                                >
                                    {t('screenShare.start')}
                                </button>
                            </div>
                        </div>
                    </>
                ) : (
                    /* Browser mode — no source picker, centered controls */
                    <>
                        <div className="ss-browser-hint">
                            {t('screenShare.browserHint')}
                        </div>
                        <div className="ss-browser-controls">
                            <div className="ss-browser-row">
                                <label className="ss-browser-label">{t('screenShare.quality')}</label>
                                <Select
                                    label={t('screenShare.quality')}
                                    value={String(brIdx)}
                                    onChange={(v) => setBrIdx(Number(v))}
                                    options={QUALITY_OPTIONS}
                                />
                            </div>
                            <div className="ss-browser-row">
                                <label className="ss-browser-label">{t('screenShare.frameRate')}</label>
                                <Select
                                    label={t('screenShare.frameRate')}
                                    value={String(fpsIdx)}
                                    onChange={(v) => setFpsIdx(Number(v))}
                                    options={FPS_OPTIONS}
                                />
                            </div>
                            {SCREEN_AUDIO_SUPPORTED ? (
                                <div className="ss-browser-row">
                                    <label className="ss-browser-label">{t('screenShare.audio')}</label>
                                    {audioToggle}
                                </div>
                            ) : (
                                <div className="ss-browser-hint">{t('screenShare.noAudio')}</div>
                            )}
                        </div>
                        <div className="ss-bottom-bar">
                            <label className="ss-skip">
                                <input
                                    type="checkbox"
                                    checked={skipDialog}
                                    onChange={(e) => setSkipDialog(e.target.checked)}
                                />
                                {t('screenShare.dontAsk')}
                            </label>
                            <div className="ss-actions">
                                <button className="ss-btn-cancel" onClick={onCancel}>{t('screenShare.cancel')}</button>
                                <button className="ss-btn-confirm" onClick={handleConfirm}>
                                    {t('screenShare.start')}
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
