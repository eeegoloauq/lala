import type { BotCommand } from '../../../lib/types';

export interface Suggestion extends BotCommand {
    bot: string;
}

export const SUGGESTIONS_ID = 'cp-command-suggestions';
export const suggestionId = (i: number) => `${SUGGESTIONS_ID}-${i}`;

/** Commands of the bots in the room/chat that match what is typed, while it is one `!word`. */
export function matchCommands(
    text: string,
    bots: Iterable<{ name: string; commands: BotCommand[] }>,
    scope: 'room' | 'chat' = 'room',
): Suggestion[] {
    if (!/^![^\s]*$/.test(text)) return [];
    const typed = text.toLowerCase();
    return [...bots].flatMap(b => b.commands
        .filter(c => (!c.scope || c.scope === 'all' || c.scope === scope) && c.name.startsWith(typed))
        .map(c => ({ ...c, bot: b.name })));
}
