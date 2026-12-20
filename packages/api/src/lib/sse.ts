import type { Response } from 'express';

interface SseClient {
    identity?: string;
    ip?: string;
    onClose?: () => void;
}

/** Each open event stream, with the person its ticket names (none without a ticket). */
const clients = new Map<Response, SseClient>();

export function addSseClient(res: Response, identity?: string, ip?: string, onClose?: () => void): void {
    clients.set(res, { identity, ip, onClose });
}

export function removeSseClient(res: Response): void {
    clients.delete(res);
}

const format = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function writeToClient(res: Response, client: SseClient, msg: string): void {
    if (res.writableEnded || res.destroyed) {
        clients.delete(res);
        client.onClose?.();
        return;
    }
    try {
        res.write(msg);
    } catch {
        clients.delete(res);
        client.onClose?.();
    }
}

/** To every stream: events that say only that something changed. */
export function broadcastSse(event: string, data: unknown = {}): void {
    const msg = format(event, data);
    for (const [res, client] of [...clients]) writeToClient(res, client, msg);
}

/**
 * To the streams of people `allowed` picks: events that carry content (a chat message)
 * reach no stream without a ticket, so no one who may not read it.
 */
export async function sendToAllowed(
    event: string, data: unknown,
    allowed: (people: Array<{ identity: string; ip?: string }>) => Promise<Set<string>>,
): Promise<void> {
    const named = [...clients.values()].filter((c): c is { identity: string; ip?: string } => c.identity !== undefined);
    if (named.length === 0) return;
    const ok = await allowed(named);
    const msg = format(event, data);
    for (const [res, client] of [...clients]) {
        if (client.identity !== undefined && ok.has(client.identity)) writeToClient(res, client, msg);
    }
}
