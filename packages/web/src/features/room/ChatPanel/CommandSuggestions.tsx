import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { BotBadge } from '../../../ui/BotBadge';
import { SUGGESTIONS_ID, suggestionId, type Suggestion } from './commandSuggestions';

/**
 * The list above the chat box. The textarea keeps focus and drives it as a combobox
 * (arrows, Enter, Tab, Escape in ChatComposer); a native <datalist> can't attach to a
 * textarea or show descriptions, so this one is ours.
 */
export function CommandSuggestions({ items, active, onPick, onHover }: {
    items: Suggestion[];
    active: number;
    onPick: (s: Suggestion) => void;
    onHover: (index: number) => void;
}) {
    const { t } = useTranslation();
    const listRef = useRef<HTMLDivElement>(null);

    const groups = useMemo(() => {
        const result: Array<{ bot: string; entries: Array<{ s: Suggestion; index: number }> }> = [];
        const byBot = new Map<string, Array<{ s: Suggestion; index: number }>>();
        items.forEach((s, index) => {
            let entries = byBot.get(s.bot);
            if (!entries) {
                entries = [];
                byBot.set(s.bot, entries);
                result.push({ bot: s.bot, entries });
            }
            entries.push({ s, index });
        });
        return result;
    }, [items]);

    useEffect(() => {
        const el = listRef.current?.querySelector(`#${CSS.escape(suggestionId(active))}`);
        el?.scrollIntoView({ block: 'nearest' });
    }, [active]);

    const singleBot = groups.length === 1;

    return (
        <div className="cp-suggest">
            {singleBot && (
                <div className="cp-suggest-head">
                    <BotBadge />
                    {groups[0].bot}
                </div>
            )}
            <div ref={listRef} id={SUGGESTIONS_ID} className="cp-suggest-list" role="listbox" aria-label={t('chat.botCommands')}>
                {groups.map((g) => (
                    <div key={g.bot} className="cp-suggest-group" role="group" aria-label={g.bot}>
                        {!singleBot && <div className="cp-suggest-group-title">{g.bot}</div>}
                        {g.entries.map(({ s, index }) => (
                            <div
                                key={`${s.bot}-${s.name}-${index}`}
                                id={suggestionId(index)}
                                role="option"
                                aria-selected={index === active}
                                className={`cp-suggest-item${index === active ? ' active' : ''}`}
                                onMouseEnter={() => onHover(index)}
                                // mousedown keeps the textarea focused.
                                onMouseDown={(e) => { e.preventDefault(); onPick(s); }}
                            >
                                <code>{s.name}</code>
                                <span className="cp-suggest-desc">{s.description}</span>
                            </div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
}
