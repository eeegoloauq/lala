import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { AccessToken } from 'livekit-server-sdk';
import type { TokenResponse } from '@lala/shared';
import { getRoomService } from '../lib/livekit';
import { callerIdentity } from '../lib/identity';
import { verifyRoomKey } from '../lib/passwords';
import { attributesFor, can, grantFor, isModerator, roleOf } from '../lib/rights';
import { botOf, isBotIdentity } from '../lib/bots';
import { flagsOf, getRoom, isBanned } from '../lib/rooms';
import { isShutOut, recordIp } from '../lib/bans';
import { sanitizeDisplayText } from '../lib/sanitize';

// Wrong room passwords only, per IP and room: enough for the client to try a full
// saved-password pool (20) and a few typos, about 120 guesses an hour after that.
const passwordFailures = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}:${String(req.body?.room)}`,
    standardHeaders: true,
    legacyHeaders: false,
});

export function createTokenRouter(): Router {
    // Clients learn where LiveKit is from here, so one web image serves any deployment.
    const livekitUrl = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    if (!livekitUrl || !apiKey || !apiSecret) throw new Error('LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set');

    const router = Router();

    router.post('/', passwordFailures, async (req: Request, res: Response) => {
        const { room: roomId, name, passwordKey } = (req.body ?? {}) as Record<string, unknown>;
        if (typeof roomId !== 'string' || roomId.length > 50
            || (name !== undefined && (typeof name !== 'string' || name.length > 50))
            || (passwordKey !== undefined && (typeof passwordKey !== 'string' || passwordKey.length > 200))) {
            res.status(400).json({ error: 'invalid_input' });
            return;
        }

        // A one-off identity for a request without a device ID would walk past a room ban.
        const identity = callerIdentity(req);
        if (!identity) {
            res.status(400).json({ error: 'identity_required' });
            return;
        }
        const room = await getRoom(roomId);
        if (!room) {
            res.status(404).json({ error: 'room_not_found' });
            return;
        }
        const flags = await flagsOf(room.id, identity);
        if (!can(identity, room, 'join', flags.invited)) {
            res.status(403).json({ error: 'not_allowed' });
            return;
        }
        // Moderators share an address with whoever they ban often enough (one router at home);
        // people the config lists are known by their ID.
        const banIp = isBotIdentity(identity) || isModerator(identity, room) || roleOf(identity) ? undefined : req.ip;
        if (await isShutOut(identity, req.ip) || await isBanned(room.id, identity, banIp)) {
            res.status(403).json({ error: 'banned' });
            return;
        }
        // An invited bot joins without the room password because someone inside the room
        // invited it and sealed the room's media key to the bot's public key.
        if (room.password && !(isBotIdentity(identity) && flags.invited)) {
            if (!passwordKey) {
                res.status(401).json({ error: 'password_required' });
                return;
            }
            if (!await verifyRoomKey(passwordKey, room.password.verifier)) {
                res.status(401).json({ error: 'wrong_password' });
                return;
            }
        }
        // LiveKit enforces the limit too, but its refusal reaches the client as a bare
        // connection error. Someone already inside is reconnecting and doesn't count.
        if (room.maxParticipants > 0) {
            const participants = await getRoomService().listParticipants(room.id).catch(() => []);
            if (participants.length >= room.maxParticipants && !participants.some((p) => p.identity === identity)) {
                res.status(403).json({ error: 'room_full' });
                return;
            }
        }

        // A configured room exists in LiveKit only while someone is in it.
        if (room.permanent) {
            await getRoomService().createRoom({ name: room.id, emptyTimeout: 300, maxParticipants: room.maxParticipants });
        }

        await recordIp(identity, req.ip ?? '');
        // A bot is named by the config; its avatar, status and commands follow once it
        // joins (see the webhook), since an image would make the token too long for a URL.
        const bot = botOf(identity);
        const token = new AccessToken(apiKey, apiSecret, {
            identity,
            name: bot?.name ?? ((typeof name === 'string' && sanitizeDisplayText(name, 50)) || identity),
            attributes: attributesFor(flags),
        });
        token.addGrant(grantFor(identity, room, flags));

        const response: TokenResponse = {
            token: await token.toJwt(),
            identity,
            url: livekitUrl,
            canModerate: isModerator(identity, room),
        };
        res.json(response);
    });

    return router;
}
