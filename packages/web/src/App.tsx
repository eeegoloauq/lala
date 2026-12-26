import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import './lib/i18n';
import { ChannelSidebar } from './features/channels';
import { RoomView } from './features/room';
import { WaveformWelcome } from './features/welcome/WaveformWelcome';
import { RoomHeader } from './features/room/RoomHeader';
import { ProfileCardHost } from './features/profile/ProfileCard';
import { useSettings } from './features/settings';
import { useTheme } from './features/settings/ThemeProvider';
import { useRooms } from './hooks/useRooms';
import { useMe } from './hooks/useMe';
import { MeContext } from './lib/meContext';
import { useRoute } from './hooks/useRoute';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useVisualViewport } from './hooks/useVisualViewport';
import { useSidebarShortcut } from './hooks/useSidebarShortcut';
import { PeopleIcon, SidebarIcon } from './features/room/icons/Icons';
import { PeoplePanel } from './features/people/PeoplePanel';
import { usePresenceSync } from './hooks/usePresenceSync';
import { useBots, usePresence } from './lib/presence';
import { useDisplayName } from './hooks/useDisplayName';
import { usePersistedVolumes } from './hooks/usePersistedVolumes';
import type { NewRoom } from './lib/types';
import { deriveRoomKeys, newRoomSalt } from './lib/roomKeys';
import { MAX_NAME_LENGTH } from './lib/constants';
import { getMyAvatar, saveMyAvatar, clearMyAvatar, dropLegacyAvatarCache } from './lib/avatarUtils';
import { deleteAvatar, uploadAvatar } from './lib/api';
import { usePublishAvatars } from './hooks/usePublishAvatars';
import { saveRoomPassword, getRoomPassword } from './lib/passwords';
import { getTemplates, saveTemplate } from './lib/roomTemplates';
import { resetRoomSession, setModerationInRoom } from './lib/roomStatusStore';
import { setListedRooms } from './lib/moving';
import { useTextChatSync } from './hooks/useTextChatSync';
import { loadChannels, useChannels, useChannelsFailed, useRulesPending } from './lib/textChat';
import { setNotifyContext } from './lib/chatNotify';
import { useMyStatus } from './lib/presence';
import { presenceChanged } from './lib/presence';
import { RULES_REQUIRED_EVENT } from './lib/api';
import { TextChannelView } from './features/text/TextChannelView';
import { RulesView } from './features/text/RulesView';
import type { TextTarget } from './features/text/TextChannelList';
import { StartupSplash } from './ui/StartupSplash';
import { MobileDrawer } from './ui/MobileDrawer';
import './App.css';

const SettingsModal = lazy(() => import('./features/settings/SettingsModal').then(m => ({ default: m.SettingsModal })));

export default function App() {
    const { t } = useTranslation();
    useVisualViewport();
    const { rooms, loading: roomsLoading, error: roomsError, addRoom, refresh: refreshRooms, markLeft, clearLeft } = useRooms();
    const { displayName, setDisplayName } = useDisplayName();
    const { me, failed: meFailed, retry: retryMe } = useMe();
    const { settings, updateSettings } = useSettings();
    const route = useRoute();
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [nameDraft, setNameDraft] = useState('');
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const closeSidebar = useCallback(() => setSidebarOpen(false), []);
    // Phones open the room list as a drawer over the call; wider screens dock it and may hide it.
    const isPhone = useMediaQuery('(max-width: 640px)');
    const sidebarHidden = settings.sidebarHidden && !isPhone;
    const toggleSidebar = useCallback(() => {
        if (isPhone) setSidebarOpen(open => !open);
        else updateSettings({ sidebarHidden: !settings.sidebarHidden });
    }, [isPhone, settings.sidebarHidden, updateSettings]);
    useSidebarShortcut(settings, toggleSidebar);
    const { volumes, handleVolumeChange } = usePersistedVolumes();
    const [myAvatar, setMyAvatar] = useState(getMyAvatar);
    // The server is where others get the avatar from; this device's copy is the original.
    // Rejected (offline, too large) means nothing changed, and the caller shows the error.
    const handleAvatarChange = useCallback(async (dataUrl: string | null) => {
        if (dataUrl) await uploadAvatar(dataUrl);
        else await deleteAvatar();
        if (dataUrl) saveMyAvatar(dataUrl);
        else clearMyAvatar();
        setMyAvatar(dataUrl);
    }, []);
    // The server drops an avatar unused for 90 days (or loses Redis); this device then
    // uploads its copy again. Also moves avatars set before they were kept on the server.
    const avatarChecked = useRef(false);
    useEffect(() => {
        if (!me || avatarChecked.current) return;
        avatarChecked.current = true;
        dropLegacyAvatarCache();
        const local = getMyAvatar();
        if (local && !me.avatar) uploadAvatar(local).catch(err => console.warn('[App] Uploading the avatar failed:', err));
    }, [me]);
    usePublishAvatars(rooms, me?.identity, myAvatar);
    useTextChatSync(me?.identity, !!me?.textChats);
    const channels = useChannels();
    const channelsFailed = useChannelsFailed();
    // Wait for the server to say whether it requires agreement before showing the lobby.
    const checkingRules = !me || (!!me.textChats && channels === null);
    const rulesPending = useRulesPending();
    const gated = checkingRules || rulesPending;
    usePresenceSync(me?.identity, displayName, settings.presenceStatus, gated, {
        about: settings.profileAbout,
        shareLocalTime: settings.shareLocalTime,
        shareActivity: settings.shareActivity,
        shareBrowserMedia: settings.shareBrowserMedia,
    });
    useEffect(() => {
        // Only a server with text chats has rules to ask for.
        const onRequired = () => loadChannels();
        window.addEventListener(RULES_REQUIRED_EVENT, onRequired);
        return () => window.removeEventListener(RULES_REQUIRED_EVENT, onRequired);
    }, []);
    const handleRulesAgreed = useCallback(() => {
        loadChannels();
        refreshRooms();
        presenceChanged();
    }, [refreshRooms]);
    // The people list sits beside the call. Wide screens show it unless hidden (remembered);
    // narrower ones start without it, and phones open it as a drawer over the page.
    // A server without presence has no list and no button for it.
    const presenceList = usePresence();
    const botsList = useBots();
    const hasPresence = !gated && presenceList !== null;
    const isWide = useMediaQuery('(min-width: 1100px)');
    const [peopleOpen, setPeopleOpen] = useState(false);
    const peopleDocked = hasPresence && !isPhone && (isWide ? !settings.peopleHidden : peopleOpen);
    const peopleOverlay = hasPresence && isPhone && peopleOpen;
    const togglePeople = () => {
        if (isWide) updateSettings({ peopleHidden: !settings.peopleHidden });
        else setPeopleOpen(open => !open);
    };
    const closePeople = useCallback(() => setPeopleOpen(false), []);
    // The call we are connected to; stays mounted when switching to a full-screen text chat.
    const [callRoomId, setCallRoomId] = useState<string | null>(null);
    useEffect(() => {
        if (!gated && route.roomId) setCallRoomId(route.roomId);
    }, [gated, route.roomId]);
    const activeRoom = gated ? null : (callRoomId ?? route.roomId);

    // The call's tiles and menus read server mutes, the floor and the rooms to move people
    // to from the same list as the sidebar.
    useEffect(() => {
        setModerationInRoom(rooms.find(r => r.id === activeRoom));
        setListedRooms(rooms);
    }, [rooms, activeRoom]);


    // The server's default theme and the user's accent reach the theme from here.
    const { setInputs: setThemeInputs } = useTheme();
    // Until /api/me answers, the theme the server sent last time stays.
    useEffect(() => {
        if (me) setThemeInputs({ serverTheme: me.theme });
    }, [setThemeInputs, me]);
    useEffect(() => {
        setThemeInputs({ accent: settings.accentColor });
    }, [setThemeInputs, settings.accentColor]);

    // Text chats and rules always take the full main area; an active call stays connected underneath.
    const textView = rulesPending ? { kind: 'rules' as const } : route.text;
    const textKey = textView?.kind === 'chat' ? textView.id : textView?.kind;
    const showCall = !!activeRoom && !textView;

    // Keep a ref to rooms so the auto-save timer can read latest data
    const roomsRef = useRef(rooms);
    roomsRef.current = rooms;

    // Auto-save room as template after 30s of being in the room
    useEffect(() => {
        if (!activeRoom) return;
        const timer = setTimeout(() => {
            const room = roomsRef.current.find(r => r.id === activeRoom);
            if (!room) return;
            const password = getRoomPassword(room.id) || undefined;
            saveTemplate({
                name: room.displayName,
                password,
                maxParticipants: room.maxParticipants || undefined,
            });
        }, 30_000);
        return () => clearTimeout(timer);
    }, [activeRoom]);

    const handleJoinRoom = (id: string) => {
        if (id !== callRoomId) {
            if (callRoomId && me?.identity) markLeft(callRoomId, me.identity);
            resetRoomSession();
        }
        clearLeft(id);
        setCallRoomId(id);
        route.navigate('/room/' + id);
        setSidebarOpen(false);
    };

    const handleReturnToCall = useCallback(() => {
        if (!activeRoom) return;
        route.navigate('/room/' + activeRoom);
        setSidebarOpen(false);
    }, [activeRoom, route]);

    const handleOpenText = useCallback((target: TextTarget) => {
        setSidebarOpen(false);
        route.navigate(target.kind === 'rules' ? '/rules' : `/chat/${target.id}`);
    }, [route]);

    // What chat notifications need from here: settings, Do Not Disturb, names, and a way to open a chat.
    const myStatus = useMyStatus();
    useEffect(() => {
        setNotifyContext({
            me: me?.identity,
            sound: settings.soundChat,
            desktop: settings.chatNotifications,
            doNotDisturb: myStatus === 'dnd',
            open: (id) => handleOpenText({ kind: 'chat', id }),
            channelName: (id) => channels?.find(c => c.id === id)?.name,
            personName: (id) => presenceList?.get(id)?.name ?? botsList?.get(id)?.name,
        });
    }, [me?.identity, settings.soundChat, settings.chatNotifications, myStatus, handleOpenText, channels, presenceList, botsList]);

    const handleLeave = useCallback(() => {
        const leaving = callRoomId ?? route.roomId;
        if (leaving && me?.identity) markLeft(leaving, me.identity);
        setCallRoomId(null);
        resetRoomSession();
        if (route.roomId) route.navigate('/');
    }, [callRoomId, route, me?.identity, markLeft]);

    const { navigate } = route;
    const handleCreateRoom = useCallback(async (req: NewRoom) => {
        const salt = req.password ? newRoomSalt() : undefined;
        const password = req.password && salt
            ? { salt, key: (await deriveRoomKeys(req.password, salt)).authKey }
            : undefined;
        const room = await addRoom({ name: req.name, maxParticipants: req.maxParticipants, stage: req.stage, password });
        if (req.password) {
            saveRoomPassword(room.id, req.password);
        }
        saveTemplate({
            name: req.name,
            password: req.password || undefined,
            maxParticipants: req.maxParticipants || undefined,
            stage: req.stage || undefined,
        });
        setCallRoomId(room.id);
        navigate('/room/' + room.id);
        setSidebarOpen(false);
    }, [addRoom, navigate]);

    // Desktop option: on launch, go into the most recent room, created again if it has
    // ended. Creating by name returns the live room, so friends launching together meet
    // in one room. Once per launch, and a room link opened at launch wins.
    const autoJoinTried = useRef(false);
    useEffect(() => {
        if (autoJoinTried.current || !displayName || gated) return;
        autoJoinTried.current = true;
        const last = getTemplates()[0];
        if (!settings.autoJoinLastRoom || route.roomId || !last) return;
        handleCreateRoom(last).catch(err => console.warn('[App] Joining the last room failed:', err));
    }, [displayName, gated, settings.autoJoinLastRoom, route.roomId, handleCreateRoom]);

    // On launch (desktop/tablet), if nobody is in any voice room and text chats exist, open
    // the first text chat instead of an empty welcome screen. If someone is already in a room,
    // keep WaveformWelcome so the "Join …" CTA stays front and center.
    const defaultChatTried = useRef(false);
    useEffect(() => {
        if (defaultChatTried.current || !displayName || gated || roomsLoading || !channels) return;
        defaultChatTried.current = true;
        if (isPhone || settings.autoJoinLastRoom || route.roomId || route.text || callRoomId) return;
        if (channels.length === 0 || rooms.some(r => r.numParticipants > 0)) return;
        navigate(`/chat/${channels[0].id}`);
    }, [displayName, gated, roomsLoading, channels, isPhone, settings.autoJoinLastRoom, route.roomId, route.text, callRoomId, rooms, navigate]);

    if (!displayName) {
        return (
            <div className="app-layout" style={{ justifyContent: 'center', alignItems: 'center' }}>
                <form
                    className="home-card"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (nameDraft.trim()) setDisplayName(nameDraft.trim());
                    }}
                >
                    <div className="sidebar-header panel-header" style={{ border: 'none', justifyContent: 'center', marginBottom: '16px' }}>
                        <span className="logo" style={{ fontSize: '32px' }}>lala</span>
                    </div>
                    <p>{t('welcome.enterName')}</p>
                    <div className="input-group">
                        <input
                            className="input"
                            placeholder={t('welcome.namePlaceholder')}
                            aria-label={t('welcome.namePlaceholder')}
                            autoFocus
                            maxLength={MAX_NAME_LENGTH}
                            value={nameDraft}
                            onChange={e => setNameDraft(e.target.value)}
                        />
                    </div>
                    <button className="btn btn-primary" type="submit" disabled={!nameDraft.trim()}>
                        {t('welcome.continue')}
                    </button>
                </form>
            </div>
        );
    }
    // Wait until rooms arrive (and through the frame where the redirect effect runs) before
    // showing WaveformWelcome, so "Back to General" never flashes before opening the text chat.
    const canAutoOpenChat = !isPhone
        && !settings.autoJoinLastRoom
        && !route.roomId
        && !route.text
        && !callRoomId
        && !!channels?.length;
    const waitingDefaultRoute = canAutoOpenChat && roomsLoading;
    const openingDefaultChat = !gated
        && !defaultChatTried.current
        && canAutoOpenChat
        && !roomsLoading
        && !rooms.some(r => r.numParticipants > 0);

    if (checkingRules || waitingDefaultRoute || openingDefaultChat) {
        const failed = me ? channelsFailed : meFailed;
        return failed ? (
            <div className="app-layout" style={{ justifyContent: 'center', alignItems: 'center' }}>
                <div className="home-card">
                    <p role="alert">{t('errors.server_unavailable')}</p>
                    <button className="btn btn-primary" type="button" onClick={me ? loadChannels : retryMe}>{t('chat.retry')}</button>
                </div>
            </div>
        ) : (
            <StartupSplash label={t('chat.loading')} />
        );
    }

    return (
        <MeContext.Provider value={me}>
            <div className={`app-layout${!showCall && !textView ? ' no-room' : ''}${sidebarHidden ? ' sidebar-hidden' : ''}`}>
                <MobileDrawer
                    open={sidebarOpen}
                    side="left"
                    onClose={closeSidebar}
                    staticOnMobile={!showCall && !textView}
                    className="sidebar-wrapper"
                >
                    <ChannelSidebar
                        rooms={rooms}
                        roomsError={roomsError}
                        activeRoom={activeRoom}
                        onReturnToCall={handleReturnToCall}
                        displayName={displayName}
                        myAvatarUrl={myAvatar}
                        onRename={setDisplayName}
                        onJoinRoom={handleJoinRoom}
                        onCreateRoom={handleCreateRoom}
                        onOpenSettings={() => { setSettingsOpen(true); setSidebarOpen(false); }}
                        onClose={showCall || textView ? closeSidebar : undefined}
                        onHide={() => updateSettings({ sidebarHidden: true })}
                        volumes={volumes}
                        onVolumeChange={handleVolumeChange}
                        presenceStatus={hasPresence ? settings.presenceStatus : undefined}
                        onPresenceStatusChange={(presenceStatus) => updateSettings({ presenceStatus })}
                        textView={textView}
                        onOpenText={handleOpenText}
                        gated={rulesPending}
                    />
                </MobileDrawer>

                <main className={`main-content${hasPresence ? ' has-people-toggle' : ''}`}>
                    {hasPresence && (
                        <button
                            className={`people-toggle${peopleDocked || peopleOverlay ? ' active' : ''}`}
                            onClick={togglePeople}
                            title={peopleDocked || peopleOverlay ? t('people.hide') : t('people.show')}
                            aria-label={peopleDocked || peopleOverlay ? t('people.hide') : t('people.show')}
                            aria-pressed={peopleDocked || peopleOverlay}
                        >
                            <PeopleIcon size={18} />
                        </button>
                    )}
                    <button
                        className="sidebar-hamburger"
                        onClick={isPhone ? () => setSidebarOpen(true) : toggleSidebar}
                        title={t('app.openSidebar')}
                        aria-label={t('app.openSidebar')}
                    >
                        {isPhone ? (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                                <line x1="3" y1="6" x2="21" y2="6" />
                                <line x1="3" y1="12" x2="21" y2="12" />
                                <line x1="3" y1="18" x2="21" y2="18" />
                            </svg>
                        ) : <SidebarIcon size={18} />}
                    </button>

                    {showCall && <RoomHeader room={rooms.find(r => r.id === activeRoom)} />}
                    {activeRoom && (
                        <div className="call-host" hidden={!showCall}>
                            <RoomView
                                key={activeRoom}
                                roomName={activeRoom}
                                name={displayName}
                                hashPassword={route.hashPassword}
                                settings={settings}
                                onUpdateSettings={updateSettings}
                                onLeave={handleLeave}
                                onMoved={handleJoinRoom}
                                onOpenSettings={() => setSettingsOpen(true)}
                                volumes={volumes}
                                onVolumeChange={handleVolumeChange}
                                hidden={!showCall}
                            />
                        </div>
                    )}
                    {textView?.kind === 'rules' ? (
                        <RulesView onAgreed={handleRulesAgreed} />
                    ) : textView?.kind === 'chat' ? (
                        <TextChannelView key={textKey} channel={textView.id} />
                    ) : !activeRoom ? (
                        <WaveformWelcome rooms={rooms} onJoinRoom={handleJoinRoom} onCreateRoom={handleCreateRoom} />
                    ) : null}
                </main>

                {peopleDocked && <PeoplePanel rooms={rooms} displayName={displayName} />}
                {hasPresence && isPhone && (
                    <MobileDrawer open={peopleOpen} side="right" onClose={closePeople}>
                        <PeoplePanel rooms={rooms} displayName={displayName} onClose={closePeople} />
                    </MobileDrawer>
                )}

                <ProfileCardHost rooms={rooms} onEditProfile={() => setSettingsOpen(true)} />

                {settingsOpen && (
                    <Suspense fallback={null}>
                        <SettingsModal
                            settings={settings}
                            onUpdate={updateSettings}
                            onClose={() => setSettingsOpen(false)}
                            displayName={displayName}
                            onRename={setDisplayName}
                            myAvatar={myAvatar}
                            onAvatarChange={handleAvatarChange}
                        />
                    </Suspense>
                )}
            </div>
        </MeContext.Provider>
    );
}
