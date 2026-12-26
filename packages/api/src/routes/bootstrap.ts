import { Router } from 'express';
import type { BootstrapResponse } from '@lala/shared';
import { accessStatus } from './access';
import { buildMe } from './me';
import { listRoomsForCaller } from './rooms';
import { listChatsForIdentity } from './chats';
import { listPresenceForIdentity } from './presence';
import { issueTicket } from '../lib/presence';
import { isBotIdentity } from '../lib/bots';
import { rulesPending } from '../lib/rules';

/**
 * GET /api/bootstrap — returns the initial startup payload (`access`, `me`, `rooms`, `chats`, `presence`)
 * in a single round trip. If the instance password is required and not granted, returns only
 * `{ access }` so nothing else leaks.
 */
export function createBootstrapRouter(): Router {
    const router = Router();
    router.get('/', async (req, res) => {
        const access = accessStatus(req, res);
        if (!access.granted) {
            const body: BootstrapResponse = { access };
            res.json(body);
            return;
        }

        const me = await buildMe(req);
        if (!me) {
            const body: BootstrapResponse = { access };
            res.json(body);
            return;
        }

        if (!me.allowed || isBotIdentity(me.identity)) {
            const body: BootstrapResponse = { access, me, rooms: [] };
            res.json(body);
            return;
        }

        const pending = await rulesPending(me.identity);
        const [rooms, chats, presence] = await Promise.all([
            pending ? Promise.resolve([]) : listRoomsForCaller(req),
            me.textChats ? listChatsForIdentity(me.identity) : Promise.resolve(undefined),
            pending ? Promise.resolve(undefined) : listPresenceForIdentity(me.identity),
        ]);

        const body: BootstrapResponse = {
            access,
            me,
            rooms,
            ...(chats ? { chats } : {}),
            ...(presence ? { presence } : {}),
            ...(!pending ? { ticket: issueTicket(me.identity) } : {}),
        };
        res.json(body);
    });
    return router;
}
