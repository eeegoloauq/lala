import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../../lib/i18n';
import { useDismiss } from '../../hooks/useDismiss';
import { avatarColorForIdentity } from '../../lib/avatarUtils';
import { isBotIdentity } from '../../lib/bots';
import { useMeContext } from '../../lib/meContext';
import { openProfile, useOpenProfile } from '../../lib/profileCard';
import { requestChatDraft, useAvatarForIdentity, useBotDetails } from '../../lib/roomStatusStore';
import { BotBadge, ListensMark } from '../../ui/BotBadge';
import { StatusDot } from '../../ui/StatusDot';
import { useBotInfo, useMyStatus, usePresence } from '../../lib/presence';
import { Avatar } from '../room/VideoGrid/Avatar';
import { CheckIcon, CrossIcon, EarIcon, EditIcon, OutIcon } from '../room/icons/Icons';
import { useImagePalette } from '../../lib/imagePalette';
import { ActivityBlock, DeviceMark, LocalTime } from './ProfileExtras';
import { removeBot } from '../../lib/api';
import { errorMessage } from '../../lib/errorMessage';
import type { RoomInfo } from '../../lib/types';
import './profile-card.css';

const WIDTH = 288;
const MARGIN = 12;
const COMMAND_PREVIEW_COUNT = 5;

/** The open profile card, if any; mounted once in App. */
export function ProfileCardHost({ rooms, onEditProfile }: { rooms: RoomInfo[]; onEditProfile: () => void }) {
    const open = useOpenProfile();
    if (!open) return null;
    // The room's creator moderates it; shown here rather than as a mark on every row.
    const room = rooms.find(r => r.participants.some(p => p.identity === open.identity));
    return <ProfileCard key={open.identity} {...open} room={room} roomAdmin={!!room && room.adminIdentity === open.identity} onEditProfile={onEditProfile} />;
}

const formatTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

interface ProfileCardProps { identity: string; name: string; x: number; y: number; room?: RoomInfo; roomAdmin: boolean; onEditProfile: () => void }

function ProfileCard({ identity, name, x, y, room, roomAdmin, onEditProfile }: ProfileCardProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement>(null);
    const me = useMeContext();
    const liveAvatar = useAvatarForIdentity(identity);
    const liveBot = useBotDetails(identity);
    const configuredBot = useBotInfo(identity);
    const isBot = isBotIdentity(identity);
    const bot = useMemo(() => liveBot ?? (isBot && configuredBot ? {
        name: configuredBot.name,
        status: configuredBot.status,
        commands: configuredBot.commands,
        speaks: configuredBot.rights.speak,
        chats: configuredBot.rights.chat,
        listens: configuredBot.rights.listen,
    } : undefined), [liveBot, isBot, configuredBot]);
    const isSelf = me?.identity === identity;
    const presence = usePresence();
    const myStatus = useMyStatus();
    const status = isBot
        ? (room ? 'online' : configuredBot ? (configuredBot.online ? 'online' : 'offline') : undefined)
        : !presence ? undefined : isSelf ? myStatus : presence.get(identity)?.status ?? (room ? 'online' : undefined);
    const color = avatarColorForIdentity(identity);
    // A picture colors the banner with its own palette; without one it keeps the identity's color.
    const palette = useImagePalette(liveAvatar);
    const profile = isBot || status === 'offline' ? undefined : presence?.get(identity)?.profile;
    const [position, setPosition] = useState({ left: x, top: y });
    const [removing, setRemoving] = useState(false);
    const [removeError, setRemoveError] = useState<string | null>(null);
    const [commandsExpanded, setCommandsExpanded] = useState(false);
    // A bot someone added: they and the room's moderators can take it out again.
    const added = isBot ? room?.addedBots?.find(b => b.identity === identity) : undefined;
    const mayRemove = !!room && !!added && (added.addedBy === me?.identity || room.canModerate);

    const close = () => openProfile(null);
    useDismiss(ref, close);

    // Kept on screen once its height is known, and when async details or window size change.
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const place = () => {
            const height = el.offsetHeight;
            const next = {
                left: Math.max(MARGIN, Math.min(x, window.innerWidth - WIDTH - MARGIN)),
                top: Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN)),
            };
            setPosition(prev => (prev.left === next.left && prev.top === next.top ? prev : next));
        };
        place();
        const observer = new ResizeObserver(place);
        observer.observe(el);
        window.addEventListener('resize', place);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', place);
        };
    }, [x, y, bot, mayRemove, profile]);

    const remove = async () => {
        if (!room) return;
        setRemoving(true);
        setRemoveError(null);
        try {
            await removeBot(room.id, identity.slice('bot-'.length));
            close();
        } catch (err) {
            setRemoveError(errorMessage(t, err));
            setRemoving(false);
        }
    };

    const pickCommand = (command: string) => {
        requestChatDraft(`${command} `);
        close();
    };

    const rights = bot && [
        { kind: bot.speaks ? 'yes' : 'no', text: t(bot.speaks ? 'profile.speaks' : 'profile.noSpeak') },
        { kind: bot.chats ? 'yes' : 'no', text: t(bot.chats ? 'profile.chats' : 'profile.noChat') },
        { kind: bot.listens ? 'warn' : 'no', text: t(bot.listens ? 'profile.listens' : 'profile.noListen') },
        { kind: 'no', text: t('profile.noModerate') },
    ];

    return (
        <div className="profile-card" ref={ref} role="dialog" aria-label={t('profile.title', { name })} style={position}>
            <div
                className={`profile-cover${palette ? ' profile-cover-palette' : ''}`}
                style={(palette
                    ? { '--profile-c1': palette[0], '--profile-c2': palette[1], '--profile-c3': palette[2] }
                    : { '--profile-color': color }) as unknown as React.CSSProperties}
            >
                {isSelf && (
                    <button className="profile-edit" onClick={() => { close(); onEditProfile(); }} title={t('profile.editProfile')} aria-label={t('profile.editProfile')}>
                        <EditIcon size={15} strokeWidth={2} />
                    </button>
                )}
            </div>
            <div className="profile-body">
                <div className="profile-avatar">
                    <Avatar name={name} identity={identity} size={64} avatarUrl={liveAvatar} />
                </div>
                <div>
                    <h3 className="profile-name">
                        <span>{name}</span>
                        {isBot && <BotBadge />}
                        {bot?.listens && <ListensMark />}
                    </h3>
                    {status && (
                        <div className="profile-presence">
                            <StatusDot status={status} labelled={false} />
                            <span>{room ? t('profile.inRoom', { room: room.displayName }) : t(`status.${status}`)}</span>
                            {profile?.device && <DeviceMark device={profile.device} />}
                        </div>
                    )}
                    {profile?.timeZone && !isSelf && <LocalTime timeZone={profile.timeZone} />}
                </div>
                {roomAdmin && <p className="profile-about">{t('profile.roomAdmin')}</p>}
                {profile?.about && (
                    <section>
                        <h4 className="profile-label">{t('profile.aboutMe')}</h4>
                        <p className="profile-bio">{profile.about}</p>
                    </section>
                )}
                {profile?.activity && <ActivityBlock activity={profile.activity} />}
                {(added || bot?.joinedAt) && (
                    <p className="profile-about">
                        {[added && t('profile.addedBy', { name: added.addedByName }), bot?.joinedAt && t('profile.joinedAt', { time: formatTime(bot.joinedAt) })].filter(Boolean).join(' · ')}
                    </p>
                )}
                {bot?.status && <p className="profile-status">{bot.status}</p>}
                {bot && bot.commands.length > 0 && (() => {
                    const hasMore = bot.commands.length > COMMAND_PREVIEW_COUNT;
                    const visible = commandsExpanded || !hasMore ? bot.commands : bot.commands.slice(0, COMMAND_PREVIEW_COUNT);
                    return (
                        <div>
                            <h4 className="profile-label">{t('profile.commands')}</h4>
                            <div className={`profile-commands${commandsExpanded ? ' profile-commands-expanded' : ''}`}>
                                {visible.map(c => (
                                    <button key={c.name} className="profile-command" onClick={() => pickCommand(c.name)}>
                                        <code>{c.name}</code>
                                        {c.description && <span className="profile-command-desc">{c.description}</span>}
                                    </button>
                                ))}
                            </div>
                            {hasMore && (
                                <button type="button" className="profile-commands-toggle" onClick={() => setCommandsExpanded(v => !v)}>
                                    {commandsExpanded
                                        ? t('profile.showLessCommands')
                                        : t('profile.showMoreCommands', { count: bot.commands.length - COMMAND_PREVIEW_COUNT })}
                                </button>
                            )}
                        </div>
                    );
                })()}
                {rights && (
                    <div className="profile-rights">
                        <h4 className="profile-label">{t('profile.canDo')}</h4>
                        {rights.map(r => (
                            <div key={r.text} className={`profile-right profile-right-${r.kind}`}>
                                {r.kind === 'yes' ? <CheckIcon size={14} strokeWidth={2.2} /> : r.kind === 'warn' ? <EarIcon size={14} strokeWidth={2} /> : <CrossIcon size={14} strokeWidth={2.2} />}
                                <span>{r.text}</span>
                            </div>
                        ))}
                    </div>
                )}
                {mayRemove && (
                    <button className="profile-remove" onClick={remove} disabled={removing}>
                        <OutIcon size={15} strokeWidth={2} />
                        {t('profile.removeBot')}
                    </button>
                )}
                {removeError && <p className="profile-error">{removeError}</p>}
            </div>
        </div>
    );
}
