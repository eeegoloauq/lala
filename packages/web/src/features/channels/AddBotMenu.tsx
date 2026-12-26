import { useEffect, useState } from 'react';
import { useTranslation } from '../../lib/i18n';
import { getRoomBots } from '../../lib/api';
import { errorMessage } from '../../lib/errorMessage';
import { addBotToRoom } from '../../lib/pendingBots';
import type { RoomBot } from '../../lib/types';
import { useDismiss } from '../../hooks/useDismiss';
import { useMenuPosition } from '../../hooks/useMenuPosition';
import { ListensMark } from '../../ui/BotBadge';
import { Avatar } from '../room/VideoGrid/Avatar';
import { avatarUrl } from '../../lib/avatarUtils';
import { CheckIcon, EarIcon, LockIcon } from '../room/icons/Icons';
// The same themed menu as the room and participant menus.
import '../room/VideoGrid/participant-context-menu.css';
import './add-bot-menu.css';

interface AddBotMenuProps {
    roomId: string;
    /** Password rooms can add bots that have an X25519 publicKey configured. */
    locked: boolean;
    x: number;
    y: number;
    onClose: () => void;
}

/** The bots this room may have, from "Add bot" under the room's people. */
export function AddBotMenu({ roomId, locked, x, y, onClose }: AddBotMenuProps) {
    const { t } = useTranslation();
    const { ref, style } = useMenuPosition(x, y);
    const [bots, setBots] = useState<RoomBot[] | null>(null);
    const [confirming, setConfirming] = useState<RoomBot | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useDismiss(ref, onClose);

    useEffect(() => {
        let live = true;
        getRoomBots(roomId).then(b => live && setBots(b), err => live && setError(errorMessage(t, err)));
        return () => { live = false; };
    }, [roomId, t]);

    const add = async (bot: RoomBot) => {
        setBusy(true);
        setError(null);
        try {
            await addBotToRoom(roomId, bot);
            onClose();
        } catch (err) {
            setError(errorMessage(t, err));
            setConfirming(null);
            setBusy(false);
        }
    };

    // One that will hear the call asks first.
    const choose = (bot: RoomBot) => (bot.listens ? setConfirming(bot) : add(bot));

    if (confirming) {
        return (
            <div className="ctx-menu add-bot-menu" style={style} ref={ref} role="dialog" aria-label={t('addBot.confirmTitle', { name: confirming.name })}>
                <div className="add-bot-confirm">
                    <div className="add-bot-confirm-who">
                        <Avatar name={confirming.name} identity={confirming.identity} size={32} avatarUrl={avatarUrl(confirming.identity, confirming.avatar)} />
                        <strong>{t('addBot.confirmTitle', { name: confirming.name })}</strong>
                    </div>
                    <p className="add-bot-warn"><EarIcon size={15} strokeWidth={2} /><span>{t('addBot.confirmListens')}</span></p>
                    <div className="add-bot-actions">
                        <button className="btn btn-ghost" onClick={() => setConfirming(null)} disabled={busy}>{t('addBot.cancel')}</button>
                        <button className="btn btn-primary" onClick={() => add(confirming)} disabled={busy}>{t('addBot.add')}</button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="ctx-menu add-bot-menu" style={style} ref={ref} role="dialog" aria-label={t('addBot.title')}>
            <div className="ctx-menu-name">{t('addBot.title')}</div>
            {locked && bots !== null && bots.length > 0 && bots.every(b => !b.publicKey) && (
                <div className="add-bot-locked"><LockIcon size={13} strokeWidth={2.2} />{t('addBot.passwordRoom')}</div>
            )}
            {bots === null && !error && <div className="ctx-menu-local-note">{t('addBot.loading')}</div>}
            {bots?.length === 0 && <div className="ctx-menu-local-note">{t('addBot.none')}</div>}
            {bots?.map(bot => {
                const missingKey = locked && !bot.publicKey;
                const inCall = bot.present ?? bot.added;
                const invited = bot.added && !inCall;
                const disabled = missingKey || inCall || !bot.online || busy;
                return (
                    <button key={bot.key} className="ctx-menu-item add-bot-item" disabled={disabled} onClick={() => choose(bot)}>
                        <Avatar name={bot.name} identity={bot.identity} size={24} avatarUrl={avatarUrl(bot.identity, bot.avatar)} />
                        <span className="add-bot-meta">
                            <span className="add-bot-name">{bot.name}</span>
                            {bot.status && <span className="add-bot-status">{bot.status}</span>}
                        </span>
                        {bot.listens && <ListensMark size={12} />}
                        {inCall
                            ? <span className="add-bot-state" title={t('addBot.added')}><CheckIcon size={14} strokeWidth={2.2} /></span>
                            : missingKey
                                ? <span className="add-bot-state" title={t('addBot.passwordRoom')}><LockIcon size={12} strokeWidth={2.2} />{t('addBot.noKey')}</span>
                                : !bot.online
                                    ? <span className="add-bot-state">{t('addBot.offline')}</span>
                                    : invited && <span className="add-bot-state" title={t('addBot.invitedHint')}>{t('addBot.invited')}</span>}
                    </button>
                );
            })}
            {error && <div className="ctx-menu-error">{error}</div>}
        </div>
    );
}
