import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

const { selectAfkMoves } = await import('../src/lib/afk');

describe('selectAfkMoves', () => {
    test('moves a user only after they remain idle past afterMs and respects cooldown', () => {
        const since = new Map<string, number>();
        const cooldown = new Map<string, number>();
        const users = [
            { identity: 'user-1', name: 'Alex', roomId: 'room-a' },
            { identity: 'bot-radio', name: 'Radio', roomId: 'room-a' },
        ];
        const idle = new Set(['user-1', 'bot-radio']);

        assert.deepEqual(selectAfkMoves(users, idle, 60_000, 1_000, since, cooldown), []);
        assert.equal(since.get('user-1'), 1_000);
        assert.equal(since.has('bot-radio'), false);

        assert.deepEqual(selectAfkMoves(users, idle, 60_000, 60_999, since, cooldown), []);
        const moved = selectAfkMoves(users, idle, 60_000, 61_000, since, cooldown);
        assert.equal(moved.length, 1);
        assert.equal(moved[0].identity, 'user-1');

        // Still inside 60s cooldown right after moving.
        assert.deepEqual(selectAfkMoves(users, idle, 0, 65_000, since, cooldown), []);
    });

    test('resets idle timer when user becomes active again', () => {
        const since = new Map<string, number>();
        const cooldown = new Map<string, number>();
        const users = [{ identity: 'user-1', name: 'Alex', roomId: 'room-a' }];

        assert.deepEqual(selectAfkMoves(users, new Set(['user-1']), 60_000, 1_000, since, cooldown), []);
        assert.deepEqual(selectAfkMoves(users, new Set(), 60_000, 30_000, since, cooldown), []);
        assert.equal(since.size, 0);

        assert.deepEqual(selectAfkMoves(users, new Set(['user-1']), 60_000, 40_000, since, cooldown), []);
        assert.equal(since.get('user-1'), 40_000);
    });
});
