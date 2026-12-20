import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getPassPool, removeFromPool, clearAllPasswords } from '../../../lib/passwords';
import type { AppSettings } from '../types';

interface SecuritySectionProps {
  headerRef: (el: HTMLElement | null) => void;
  settings: AppSettings;
  onUpdate: (patch: Partial<AppSettings>) => void;
}

export function SecuritySection({ headerRef, settings, onUpdate }: SecuritySectionProps) {
  const { t } = useTranslation();
  const [savedPasswords, setSavedPasswords] = useState<string[]>(getPassPool);

  const removePassword = (idx: number) => {
    setSavedPasswords(removeFromPool(idx));
  };

  const clearPasswords = () => {
    setSavedPasswords([]);
    clearAllPasswords();
  };

  return (
    <>
      <h2 className="settings-header" ref={headerRef}>{t('settings.security')}</h2>
      <div className="settings-section">
        <div className="settings-section-title">{t('streamerMode.title')}</div>
        <div className="settings-row">
          <div>
            <div className="settings-row-label">{t('streamerMode.enable')}</div>
            <div className="settings-row-desc">{t('streamerMode.enableHint')}</div>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              className="toggle-input"
              checked={settings.streamerMode}
              onChange={(e) => onUpdate({ streamerMode: e.target.checked })}
              aria-label={t('streamerMode.enable')}
            />
            <span className="toggle-slider" />
          </label>
        </div>
        {settings.streamerMode && (<>
          <div className="settings-row">
            <div>
              <div className="settings-row-label">{t('streamerMode.muteSounds')}</div>
              <div className="settings-row-desc">{t('streamerMode.muteSoundsHint')}</div>
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                className="toggle-input"
                checked={settings.streamerModeMuteSounds}
                onChange={(e) => onUpdate({ streamerModeMuteSounds: e.target.checked })}
                aria-label={t('streamerMode.muteSounds')}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <div className="settings-row">
            <div>
              <div className="settings-row-label">{t('streamerMode.hideNotifications')}</div>
              <div className="settings-row-desc">{t('streamerMode.hideNotificationsHint')}</div>
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                className="toggle-input"
                checked={settings.streamerModeHideNotifications}
                onChange={(e) => onUpdate({ streamerModeHideNotifications: e.target.checked })}
                aria-label={t('streamerMode.hideNotifications')}
              />
              <span className="toggle-slider" />
            </label>
          </div>
        </>)}
      </div>
      <div className="settings-section">
        <div className="settings-section-title">{t('settings.savedPasswords')}</div>
        {settings.streamerMode ? (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{t('streamerMode.hidden')}</p>
        ) : savedPasswords.length === 0 ? (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{t('settings.noPasswords')}</p>
        ) : (<>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
            {savedPasswords.map((pw, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ width: '120px', fontFamily: 'monospace', fontSize: '13px', letterSpacing: '0.15em', color: 'var(--text-secondary)', flexShrink: 0 }}>
                  {'•'.repeat(Math.min(pw.length, 12))}
                </span>
                <button className="accent-reset-btn" onClick={() => removePassword(i)}>{t('settings.remove')}</button>
              </div>
            ))}
          </div>
          <button className="btn btn-ghost" style={{ fontSize: '12px' }} onClick={clearPasswords}>{t('settings.clearAll')}</button>
        </>)}
      </div>
    </>
  );
}
