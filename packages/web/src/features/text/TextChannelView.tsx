import { useMemo, useState } from 'react';
import { useTranslation } from '../../lib/i18n';
import { postMessage, useChannels } from '../../lib/textChat';
import { useBots, usePresence } from '../../lib/presence';
import { useMeContext } from '../../lib/meContext';
import { ChatComposer } from '../chat/ChatComposer';
import { useStagedFiles } from '../chat/useStagedFiles';
import { useFileDrop } from '../chat/useFileDrop';
import type { MentionCandidate, StagedFile } from '../chat/composerTools';
import { MessageFeed } from './MessageFeed';
import { PinsButton } from './PinsButton';
import { SearchControl } from './SearchControl';
import type { ChatMessage } from '../../lib/types';
import { HashIcon } from './icons';
import '../chat/chat-shared.css';
import './text-chat.css';

interface TextChannelViewProps {
    channel: string;
}

/** One text chat: its messages and the box to write in. */
export function TextChannelView({ channel }: TextChannelViewProps) {
    const { t } = useTranslation();
    const me = useMeContext();
    const info = useChannels()?.find(c => c.id === channel);
    const presence = usePresence();
    const configuredBots = useBots();
    const staged = useStagedFiles();
    const [sending, setSending] = useState(false);
    const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
    const canPost = !!info?.canPost;
    const { dragging, ...dropHandlers } = useFileDrop(canPost ? staged.add : undefined);

    const mentions = useMemo<MentionCandidate[]>(
        () => [...(presence?.values() ?? [])].map(p => ({ identity: p.identity, name: p.name, status: p.status })),
        [presence],
    );

    const chatBots = useMemo(
        () => (configuredBots ? [...configuredBots.values()].filter(b => b.chats.includes(channel)) : []),
        [configuredBots, channel],
    );

    const send = async (text: string, files: StagedFile[]) => {
        setSending(true);
        try {
            await postMessage(channel, text, files.map(f => ({ file: f.file, spoiler: f.spoiler })), replyTo?.id);
            setReplyTo(null);
        } finally {
            setSending(false);
        }
    };

    if (!info) return <div className="tc-view tc-view-missing">{t('chat.channelMissing')}</div>;

    return (
        <section
            className="tc-view"
            aria-label={`#${info.name}`}
            {...dropHandlers}
        >
            <header className="tc-header">
                <HashIcon size={20} className="tc-header-icon" />
                <h1 className="tc-header-name">{info.name}</h1>
                {info.topic && <span className="tc-header-topic">{info.topic}</span>}
                <span className="tc-header-tools">
                    <SearchControl channel={channel} myIdentity={me?.identity} />
                    <PinsButton channel={channel} myIdentity={me?.identity} />
                </span>
            </header>
            {dragging && <div className="cp-dropzone"><span>{t('chat.dropToAttach')}</span></div>}
            <MessageFeed channel={channel} myIdentity={me?.identity} isAdmin={me?.role === 'admin'} onReply={canPost ? setReplyTo : undefined} />
            <div className="tc-composer">
                <ChatComposer
                    key={channel}
                    send={send}
                    isSending={sending}
                    mayChat={canPost}
                    staged={canPost ? staged : undefined}
                    allowSpoiler
                    mentions={mentions}
                    botCommands={chatBots.length > 0}
                    commandBots={chatBots}
                    commandScope="chat"
                    placeholder={t('chat.placeholderChannel', { name: info.name })}
                    notAllowedText={t('chat.adminsOnly')}
                    focusOnType
                    replyingTo={replyTo ? { name: presence?.get(replyTo.identity)?.name ?? configuredBots?.get(replyTo.identity)?.name ?? replyTo.name, onCancel: () => setReplyTo(null) } : undefined}
                />
            </div>
        </section>
    );
}
