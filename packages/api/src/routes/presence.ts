import express, { Router, type Request, type Response } from 'express';
import type { ActivityImageResponse, PresenceBot, PresenceChoice, PresenceResponse, PresenceTicketResponse, PresenceUpdateResponse } from '@lala/shared';
import { callerIdentity } from '../lib/identity';
import { isBotIdentity } from '../lib/bots';
import { isBotOnline } from '../lib/botEvents';
import { getProfile } from '../lib/botProfile';
import { mayEnter } from '../lib/rights';
import { isShutOut, serverBannedIdentities } from '../lib/bans';
import { config } from '../lib/config';
import { avatarVersions, botAvatarVersion } from '../lib/avatars';
import { sanitizeDisplayText } from '../lib/sanitize';
import { PRESENCE_CHOICES, beat, buildPresenceList, issueTicket, loadPresence, presenceRevision } from '../lib/presence';
import { parseProfile } from '../lib/profile';
import { MAX_ACTIVITY_IMAGE_BYTES, getActivityImage, putActivityImage, touchActivityImage } from '../lib/activityImages';

const IMAGE_VERSION = /^[0-9a-f]{16}$/;

/**
 * Share the list data for up to a second. A presence event invalidates the previous
 * snapshot so clients refetching in response see the change that triggered it.
 */
const CACHE_MS = 1000;
let cached: { at: number; revision: number; data: Promise<Awaited<ReturnType<typeof loadListData>>> } | undefined;

async function loadListData() {
    const users = config().users;
    const configuredBots = [...config().bots.values()];
    const [{ online, states }, banned, botProfiles] = await Promise.all([
        loadPresence(users.keys()),
        serverBannedIdentities(),
        Promise.all(configuredBots.map((bot) => getProfile(bot.identity))),
    ]);
    const avatars = await avatarVersions([...new Set([...online, ...users.keys()])]);
    const bots: PresenceBot[] = configuredBots.map((bot, i) => ({
        identity: bot.identity,
        name: bot.name,
        avatar: botAvatarVersion(bot.identity),
        online: isBotOnline(bot.identity),
        status: botProfiles[i].status,
        commands: botProfiles[i].commands,
        rights: bot.rights,
        chats: [...bot.chats],
    }));
    return { users, online, states, banned, avatars, bots };
}

function listData() {
    const revision = presenceRevision();
    if (!cached || cached.revision !== revision || Date.now() - cached.at > CACHE_MS) {
        const data = loadListData();
        cached = { at: Date.now(), revision, data };
        data.catch(() => { if (cached?.data === data) cached = undefined; });
    }
    return cached.data;
}

/** The caller, when they are a person allowed on the server; answers the request otherwise. */
async function allowedCaller(req: Request, res: Response): Promise<string | undefined> {
    const identity = callerIdentity(req);
    if (!identity || isBotIdentity(identity)) {
        res.status(400).json({ error: 'identity_required' });
        return undefined;
    }
    if (!mayEnter(identity) || await isShutOut(identity, req.ip)) {
        res.status(403).json({ error: 'forbidden' });
        return undefined;
    }
    return identity;
}

export async function listPresenceForIdentity(identity: string): Promise<PresenceResponse> {
    const { users, online, states, banned, avatars, bots } = await listData();
    const people = buildPresenceList({ online, states, users, banned, caller: identity });
    return {
        people: people.map(p => ({ ...p, avatar: avatars.get(p.identity) })),
        bots,
    };
}

/**
 * GET /api/presence: everyone online and the config's members who aren't (PresenceResponse).
 * PUT /api/presence: the caller's status, name and profile; also the heartbeat that keeps them online.
 * POST /api/presence/images: uploads a cover or game icon of an activity.
 * POST /api/presence/ticket: a ticket for the event stream, which can't send the device header.
 */
export function createPresenceRouter(): Router {
    const router = Router();

    router.post('/ticket', async (req, res) => {
        const identity = await allowedCaller(req, res);
        if (!identity) return;
        const response: PresenceTicketResponse = { ticket: issueTicket(identity) };
        res.json(response);
    });

    router.get('/', async (req, res) => {
        const identity = await allowedCaller(req, res);
        if (!identity) return;
        res.json(await listPresenceForIdentity(identity));
    });

    router.put('/', async (req, res) => {
        const { status, idle, name, profile: sent } = (req.body ?? {}) as Record<string, unknown>;
        const clean = typeof name === 'string' ? sanitizeDisplayText(name, 50) : '';
        if (!PRESENCE_CHOICES.includes(status as PresenceChoice) || typeof idle !== 'boolean' || !clean) {
            res.status(400).json({ error: 'invalid_input' });
            return;
        }
        const identity = await allowedCaller(req, res);
        if (!identity) return;
        const profile = parseProfile(sent);
        // An image that expired (or never came) is left out, and the app is told to send it again.
        const image = profile?.activity?.image;
        const missing = image && !await touchActivityImage(image);
        if (missing && profile?.activity) delete profile.activity.image;
        await beat(identity, { status: status as PresenceChoice, idle, name: clean, profile });
        if (missing) {
            const response: PresenceUpdateResponse = { missing: ['image'] };
            res.json(response);
            return;
        }
        res.status(204).end();
    });

    router.post('/images', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_ACTIVITY_IMAGE_BYTES }), async (req, res) => {
        const identity = await allowedCaller(req, res);
        if (!identity) return;
        const version = Buffer.isBuffer(req.body) ? await putActivityImage(req.body) : undefined;
        if (!version) {
            res.status(400).json({ error: 'invalid_image' });
            return;
        }
        const response: ActivityImageResponse = { image: version };
        res.json(response);
    });

    return router;
}

/**
 * GET /api/presence/images/:version: a cover or game icon. An <img> can't send the device
 * header, so like avatars this sits behind the instance password only, not the rules.
 */
export function createActivityImagesRouter(): Router {
    const router = Router();

    // Like an avatar: the version is the content's hash, so the URL is cached for good.
    router.get('/:version', async (req, res) => {
        const image = IMAGE_VERSION.test(req.params.version) ? await getActivityImage(req.params.version) : undefined;
        if (!image) {
            res.status(404).json({ error: 'not_found' });
            return;
        }
        res.set({
            'Content-Type': `image/${image.type}`,
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'",
            'Cross-Origin-Resource-Policy': 'same-origin',
            'Cache-Control': 'private, max-age=31536000, immutable',
        });
        res.send(image.data);
    });

    return router;
}
