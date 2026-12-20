import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { addSseClient, broadcastSse, removeSseClient, sendToAllowed } from '../src/lib/sse';

function fakeRes(opts: { destroyed?: boolean; writableEnded?: boolean; throwOnWrite?: boolean } = {}) {
    const written: string[] = [];
    const res = {
        destroyed: opts.destroyed ?? false,
        writableEnded: opts.writableEnded ?? false,
        write(chunk: string) {
            if (opts.throwOnWrite) throw new Error('broken pipe');
            written.push(chunk);
            return true;
        },
    } as unknown as Response;
    return { res, written };
}

describe('sse client cleanup', () => {
    test('broadcastSse removes and notifies destroyed or failing clients without aborting others', () => {
        const dead = fakeRes({ destroyed: true });
        const broken = fakeRes({ throwOnWrite: true });
        const alive = fakeRes();
        let closedDead = 0;
        let closedBroken = 0;
        let closedAlive = 0;

        addSseClient(dead.res, 'id-dead', '127.0.0.1', () => { closedDead++; });
        addSseClient(broken.res, 'id-broken', '127.0.0.1', () => { closedBroken++; });
        addSseClient(alive.res, 'id-alive', '127.0.0.1', () => { closedAlive++; });

        broadcastSse('rooms_updated', { ok: true });
        broadcastSse('rooms_updated', { ok: true });

        assert.equal(closedDead, 1);
        assert.equal(closedBroken, 1);
        assert.equal(closedAlive, 0);
        assert.equal(alive.written.length, 2);
        removeSseClient(alive.res);
    });

    test('sendToAllowed removes ended clients on write', async () => {
        const ended = fakeRes({ writableEnded: true });
        const alive = fakeRes();
        let closedEnded = 0;

        addSseClient(ended.res, 'id-ended', '127.0.0.1', () => { closedEnded++; });
        addSseClient(alive.res, 'id-ok', '127.0.0.1');

        await sendToAllowed('chat_message', { id: '1' }, async (people) => new Set(people.map(p => p.identity)));

        assert.equal(closedEnded, 1);
        assert.equal(alive.written.length, 1);
        removeSseClient(alive.res);
    });
});
