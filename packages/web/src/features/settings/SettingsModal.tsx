import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useTranslation } from '../../lib/i18n';
import type { AppSettings } from './types';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { IS_ELECTRON as isElectron, IS_TOUCH as isTouchDevice } from '../../lib/env';
import './settings.css';
import '../room/ScreenShareModal/screen-share-modal.css';
import { ProfileSection } from './sections/ProfileSection';
import { SecuritySection } from './sections/SecuritySection';
import { DevicesSection } from './sections/DevicesSection';
import { AudioSection } from './sections/AudioSection';
import { VideoSection } from './sections/VideoSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { ScreenShareSection } from './sections/ScreenShareSection';
import { ChatSection } from './sections/ChatSection';
import { SoundsSection } from './sections/SoundsSection';
import { KeybindsSection } from './sections/KeybindsSection';
import { DesktopSection } from './sections/DesktopSection';
import { ServerSection } from './sections/ServerSection';
import { useMeContext } from '../../lib/meContext';

type Section = 'profile' | 'security' | 'devices' | 'audio' | 'video' | 'appearance' | 'screenshare' | 'chat' | 'sounds' | 'keybinds' | 'desktop' | 'server';

interface SettingsModalProps {
  settings: AppSettings;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  displayName?: string;
  onRename?: (name: string) => void;
  myAvatar?: string | null;
  onAvatarChange?: (dataUrl: string | null) => Promise<void>;
}


export function SettingsModal({ settings, onUpdate, onClose, displayName, onRename, myAvatar, onAvatarChange }: SettingsModalProps) {
  const { t } = useTranslation();
  const serverAdmin = useMeContext()?.role === 'admin';
  const [activeSection, setActiveSection] = useState<Section>('profile');
  const [micMonitor, setMicMonitor] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const navItemRefs = useRef<Map<Section, HTMLButtonElement>>(new Map());
  const sectionRefs = useRef<Map<Section, HTMLElement>>(new Map());

  const NAV: { group: string; items: { id: Section; label: string }[] }[] = useMemo(() => [
    {
      group: t('settings.account'),
      items: [
        { id: 'profile', label: t('settings.profile') },
        { id: 'security', label: t('settings.security') },
      ],
    },
    {
      group: t('settings.voiceVideo'),
      items: [
        { id: 'devices', label: t('settings.devices') },
        { id: 'audio', label: t('settings.audio') },
        { id: 'video', label: t('settings.video') },
      ],
    },
    {
      group: t('settings.app'),
      items: [
        { id: 'appearance', label: t('settings.appearance') },
        { id: 'screenshare', label: t('settings.screenShare') },
        { id: 'chat', label: t('settings.chat') },
        { id: 'sounds', label: t('settings.sounds') },
        ...(!isTouchDevice ? [{ id: 'keybinds' as Section, label: t('settings.keybinds') }] : []),
        ...(isElectron ? [{ id: 'desktop' as Section, label: t('settings.desktop') }] : []),
        ...(serverAdmin ? [{ id: 'server' as Section, label: t('settings.server') }] : []),
      ],
    },
  ], [t, serverAdmin]);

  const handleClose = useCallback(() => {
    setMicMonitor(false);
    onClose();
  }, [onClose]);

  useEscapeKey(handleClose);

  // Update active nav item based on scroll position
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const onScroll = () => {
      const scrollTop = el.scrollTop;
      const atBottom = scrollTop + el.clientHeight >= el.scrollHeight - 4;
      let current: Section = 'profile';
      let last: Section = 'profile';
      sectionRefs.current.forEach((ref, id) => {
        if (ref.offsetTop - 60 <= scrollTop) current = id;
        last = id;
      });
      setActiveSection(atBottom ? last : current);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // Keep the active tab visible when the nav strip scrolls horizontally (mobile).
  useEffect(() => {
    const nav = navRef.current;
    const btn = navItemRefs.current.get(activeSection);
    if (!nav || !btn || nav.scrollWidth <= nav.clientWidth) return;
    const targetLeft = btn.offsetLeft - (nav.clientWidth - btn.offsetWidth) / 2;
    nav.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [activeSection]);

  const scrollTo = useCallback((id: Section) => {
    setActiveSection(id);
    const ref = sectionRefs.current.get(id);
    if (ref && contentRef.current) {
      contentRef.current.scrollTo({ top: ref.offsetTop - 16, behavior: 'smooth' });
    }
  }, []);

  const setSectionRef = (id: Section) => (el: HTMLElement | null) => {
    if (el) sectionRefs.current.set(id, el);
    else sectionRefs.current.delete(id);
  };

  const setNavItemRef = (id: Section) => (el: HTMLButtonElement | null) => {
    if (el) navItemRefs.current.set(id, el);
    else navItemRefs.current.delete(id);
  };

  return (
    <div className="settings-overlay" onClick={(e) => {
      if (e.target === e.currentTarget) handleClose();
    }}>
      <div className="settings-modal-box">

        {/* -- Sidebar -- */}
        <div className="settings-sidebar">
          <div className="settings-sidebar-header">
            <div className="settings-sidebar-title">{t('settings.title')}</div>
            <button className="settings-close-circle" onClick={handleClose} title={t('chat.close')} aria-label={t('chat.close')}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
          <div className="settings-sidebar-nav" ref={navRef}>
            {NAV.map(group => (
              <div key={group.group} className="settings-nav-group">
                <div className="settings-nav-group-label">{group.group}</div>
                {group.items.map(item => (
                  <button
                    key={item.id}
                    ref={setNavItemRef(item.id)}
                    className={`settings-nav-item${activeSection === item.id ? ' active' : ''}`}
                    onClick={() => scrollTo(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* -- Content -- */}
        <div className="settings-content-area" ref={contentRef}>
          <div className="settings-content-container">

            <ProfileSection
              headerRef={setSectionRef('profile')}
              displayName={displayName}
              onRename={onRename}
              myAvatar={myAvatar}
              onAvatarChange={onAvatarChange}
              settings={settings}
              onUpdate={onUpdate}
            />

            <SecuritySection headerRef={setSectionRef('security')} />

            <DevicesSection
              headerRef={setSectionRef('devices')}
              settings={settings}
              onUpdate={onUpdate}
              micMonitor={micMonitor}
              setMicMonitor={setMicMonitor}
            />

            <AudioSection
              headerRef={setSectionRef('audio')}
              settings={settings}
              onUpdate={onUpdate}
            />

            <VideoSection headerRef={setSectionRef('video')} settings={settings} onUpdate={onUpdate} />

            <AppearanceSection headerRef={setSectionRef('appearance')} settings={settings} onUpdate={onUpdate} />

            <ScreenShareSection headerRef={setSectionRef('screenshare')} settings={settings} onUpdate={onUpdate} />

            <ChatSection headerRef={setSectionRef('chat')} settings={settings} onUpdate={onUpdate} />

            <SoundsSection headerRef={setSectionRef('sounds')} settings={settings} onUpdate={onUpdate} />

            {!isTouchDevice && (
              <KeybindsSection
                headerRef={setSectionRef('keybinds')}
                settings={settings}
                onUpdate={onUpdate}
                />
            )}

            {isElectron && <DesktopSection headerRef={setSectionRef('desktop')} settings={settings} onUpdate={onUpdate} />}

            {serverAdmin && <ServerSection headerRef={setSectionRef('server')} />}

          {/* -- About -- */}
          <div className="settings-about">
            <span className="settings-about-name">Lala</span>
            <span className="settings-about-sep">&middot;</span>
            <a href="https://github.com/eeegoloauq/lala" target="_blank" rel="noopener noreferrer" className="settings-about-link">
              {t('settings.sourceCode')}
            </a>
          </div>

          </div>
        </div>
      </div>
    </div>
  );
}
