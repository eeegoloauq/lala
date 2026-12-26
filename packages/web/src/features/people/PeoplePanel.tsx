import { memo, useMemo } from 'react';
import { useTranslation } from '../../lib/i18n';
import type { PresenceActivity, PresenceStatus, RoomInfo } from '../../lib/types';
import { avatarColorForIdentity } from '../../lib/avatarUtils';
import { isBotIdentity } from '../../lib/bots';
import { openProfile } from '../../lib/profileCard';
import { useBots, useMyStatus, usePresence } from '../../lib/presence';
import { useAvatarForIdentity } from '../../lib/roomStatusStore';
import { useMeContext } from '../../lib/meContext';
import { BotBadge } from '../../ui/BotBadge';
import { WithStatus } from '../../ui/StatusDot';
import { GamepadIcon, MusicIcon, ScreenShareStatusIcon } from '../room/icons/Icons';
import '../../ui/panel.css';
import './people-panel.css';

interface Person {
    identity: string;
    name: string;
    /** Absent for bots, which have no presence of their own. */
    status?: PresenceStatus;
    activity?: PresenceActivity;
    sharing?: boolean;
}

interface PeoplePanelProps {
    rooms: RoomInfo[];
    displayName: string;
    /** Narrow screens show the panel over the page, with a close button. */
    onClose?: () => void;
}

const byName = (a: Person, b: Person) => a.name.localeCompare(b.name);

/**
 * Everyone on the server, on the right: who has the app open and the config's members who
 * don't. Who is in which call is the room list's job; here a row says what the person is
 * doing (playing, listening) and marks a screen share. One person appears once.
 */
export const PeoplePanel = memo(function PeoplePanel({ rooms, displayName, onClose }: PeoplePanelProps) {
    const { t } = useTranslation();
    const me = useMeContext();
    const presence = usePresence();
    const bots = useBots();
    const myStatus = useMyStatus();
    const myIdentity = me?.identity;

    const groups = useMemo(() => {
        const nameOf = (identity: string, fallback: string) => identity === myIdentity ? displayName : fallback;
        const sharing = new Set(rooms.flatMap(r => r.screenSharingParticipants));
        const people = new Map<string, Person>();
        const add = (identity: string, name: string, inCall: boolean) => {
            if (people.has(identity)) return;
            const listed = presence?.get(identity);
            const isBot = isBotIdentity(identity);
            const status = identity === myIdentity ? myStatus : isBot ? 'online' : listed?.status ?? 'online';
            // Someone in a call is around even when their status says otherwise (invisible).
            const shown = inCall && status === 'offline' ? undefined : status;
            people.set(identity, {
                identity,
                name: nameOf(identity, name),
                status: shown,
                // Nothing for people others see offline, even if their last state had something.
                activity: status === 'offline' ? undefined : listed?.profile?.activity,
                sharing: sharing.has(identity),
            });
        };
        for (const room of rooms) for (const p of room.participants) add(p.identity, p.name, true);
        for (const p of presence?.values() ?? []) add(p.identity, p.name, false);
        for (const bot of bots?.values() ?? []) {
            if (people.has(bot.identity)) continue;
            people.set(bot.identity, {
                identity: bot.identity,
                name: bot.name,
                status: bot.online ? 'online' : 'offline',
            });
        }
        const online: Person[] = [];
        const offline: Person[] = [];
        for (const p of people.values()) (p.status === 'offline' ? offline : online).push(p);
        return { online: online.sort(byName), offline: offline.sort(byName) };
    }, [rooms, presence, bots, myIdentity, myStatus, displayName]);

    return (
        <aside className={`people-panel${onClose ? ' people-overlay' : ''}`} aria-label={t('people.title')}>
            <div className="panel-header people-header">
                <span className="people-title">{t('people.title')}</span>
                {onClose && (
                    <button className="panel-close people-close" onClick={onClose} title={t('sidebar.close')} aria-label={t('sidebar.close')}>✕</button>
                )}
            </div>
            <div className="people-list">
                <Group title={t('people.online')} people={groups.online} />
                <Group title={t('people.offline')} people={groups.offline} />
            </div>
        </aside>
    );
});

function Group({ title, people }: { title: string; people: Person[] }) {
    if (people.length === 0) return null;
    return (
        <section className="people-group" aria-label={title}>
            <h2 className="section-title people-group-title">{title} — {people.length}</h2>
            {people.map(p => <PersonRow key={p.identity} person={p} />)}
        </section>
    );
}

const PersonRow = memo(function PersonRow({ person }: { person: Person }) {
    const { t } = useTranslation();
    const avatar = useAvatarForIdentity(person.identity);
    const isBot = isBotIdentity(person.identity);
    const offline = person.status === 'offline';
    // The card opens to the left of the panel with an 8px gap past its border.
    const open = (e: React.MouseEvent) => {
        const rect = e.currentTarget.getBoundingClientRect();
        openProfile({ identity: person.identity, name: person.name, x: rect.left - 304, y: rect.top });
    };
    return (
        <button className={`person-row people-row${offline ? ' people-row-offline' : ''}`} onClick={open} data-person={person.identity}>
            <WithStatus status={person.status}>
                <span className="person-avatar" style={{ background: avatar ? 'transparent' : avatarColorForIdentity(person.identity) }}>
                    {avatar
                        ? <img src={avatar} alt="" draggable={false} />
                        : person.name[0]?.toUpperCase() ?? '?'}
                </span>
            </WithStatus>
            <span className="people-row-text">
                <span className="people-row-name">
                    <span className="person-name">{person.name}</span>
                    {isBot && <BotBadge />}
                </span>
                {person.activity && (
                    <span className="people-row-activity" title={person.activity.kind === 'playing'
                        ? t('people.playing', { name: person.activity.name })
                        : t('people.listening', { title: person.activity.title })}>
                        {person.activity.kind === 'playing' ? <GamepadIcon size={16} strokeWidth={2} /> : <MusicIcon size={15} strokeWidth={2} />}
                        <span>{person.activity.kind === 'playing' ? person.activity.name : person.activity.title}</span>
                    </span>
                )}
            </span>
            {person.sharing && (
                <span className="people-row-marks" title={t('people.sharing')}><ScreenShareStatusIcon size={16} /></span>
            )}
        </button>
    );
});
