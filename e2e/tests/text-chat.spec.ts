import { crc32, deflateSync } from 'node:zlib';
import { test, expect, type Page } from '@playwright/test';
import { createRoom, enter } from './helpers';

test.afterEach(async ({ browser }) => {
    await Promise.all(browser.contexts().map(c => c.close()));
});

/** A real PNG of one color, so the browser can draw it. */
function png(width: number, height: number): Buffer {
    const chunk = (type: string, data: Buffer) => {
        const head = Buffer.alloc(8);
        head.writeUInt32BE(data.length, 0);
        head.write(type, 4, 'latin1');
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
        return Buffer.concat([head, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
    const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

/** An API request from the page as a device; answers without a body (204) give none. */
const api = (page: Page, deviceId: string, method: string, path: string, body?: object) =>
    page.evaluate(async ({ deviceId, method, path, body }) => {
        const res = await fetch(`/api${path}`, {
            method,
            headers: { 'X-Lala-Device': deviceId, 'Content-Type': 'application/json' },
            body: body && JSON.stringify(body),
        });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : undefined };
    }, { deviceId, method, path, body });

/** A file as the browser gets it, with the access cookie: its status and headers. */
const fetchFile = (page: Page, url: string) =>
    page.evaluate(async (url) => {
        const res = await fetch(url);
        return { status: res.status, headers: Object.fromEntries(res.headers) };
    }, url);

const device = (page: Page) => page.evaluate(() => localStorage.getItem('lala-device-id') ?? '');

/** Uploads a file the way the client does; the answer's attachment. */
const upload = (page: Page, deviceId: string, name: string, type: string, body: string) =>
    page.evaluate(async ({ deviceId, name, type, body }) => {
        const res = await fetch('/api/chats/general/files', {
            method: 'POST',
            headers: { 'X-Lala-Device': deviceId, 'Content-Type': type, 'X-File-Name': encodeURIComponent(name) },
            body,
        });
        return (await res.json()).attachment as { id: string; type: string; url: string };
    }, { deviceId, name, type, body });

test('text chats: a message with a picture reaches others, admins pin, deletes reach everyone', async ({ browser }) => {
    const alice = await enter(browser, 'Alice');
    const admin = await enter(browser, 'Admin', undefined, 'e2e-admin-device');

    // The rules from the config are listed, and the chats under them.
    await expect(alice.page.getByRole('button', { name: 'general' })).toBeVisible();
    await alice.page.getByRole('button', { name: 'general' }).click();
    await admin.page.getByRole('button', { name: 'general' }).click();

    const box = alice.page.getByPlaceholder('Message #general');
    await alice.page.locator('input[type="file"]').setInputFiles({ name: 'square.png', mimeType: 'image/png', buffer: png(48, 32) });
    await box.fill('hello from alice in #general');
    await box.press('Enter');

    // The admin's page gets it from the event stream, with the sender's name and the picture.
    const message = admin.page.locator('.tc-msg', { hasText: 'hello from alice in #general' });
    await expect(message).toBeVisible({ timeout: 10_000 });
    await expect(message).toContainText('Alice');
    const picture = message.locator('img[alt="square.png"]');
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => `${img.naturalWidth}x${img.naturalHeight}`), { timeout: 10_000 }).toBe('48x32');

    // After a click on a message, typing still goes into the box.
    await message.locator('.tc-msg-text').click();
    await admin.page.keyboard.type('typed after a click');
    await expect(admin.page.getByPlaceholder('Message #general')).toHaveValue('typed after a click');
    await admin.page.getByPlaceholder('Message #general').fill('');

    // Only admins post in #announcements.
    await alice.page.getByRole('button', { name: 'announcements' }).click();
    await expect(alice.page.getByPlaceholder('Message #announcements')).toBeHidden();
    await alice.page.getByRole('button', { name: 'general' }).click();

    // The requests below fail on purpose, and the browser logs each failure.
    expect(alice.errors).toEqual([]);
    const aliceDevice = await device(alice.page);
    const { body: page } = await api(alice.page, aliceDevice, 'GET', '/chats/general/messages');
    const sent = page.messages.find((m: { text: string }) => m.text === 'hello from alice in #general');
    expect(sent.attachments[0]).toMatchObject({ name: 'square.png', type: 'image/png', width: 48, height: 32 });

    // Pins are for admins.
    expect((await api(alice.page, aliceDevice, 'PUT', `/chats/general/pins/${sent.id}`)).status).toBe(403);
    expect((await api(admin.page, 'e2e-admin-device', 'PUT', `/chats/general/pins/${sent.id}`)).status).toBe(204);
    const pins = await api(alice.page, aliceDevice, 'GET', '/chats/general/pins');
    expect(pins.body.messages.map((m: { id: string }) => m.id)).toEqual([sent.id]);

    // Anyone deletes their own message, and it goes for everyone, file and all.
    expect((await api(alice.page, aliceDevice, 'DELETE', `/chats/general/messages/${sent.id}`)).status).toBe(204);
    await expect(message).toBeHidden({ timeout: 10_000 });
    expect((await fetchFile(alice.page, sent.attachments[0].url)).status).toBe(404);

    expect(admin.errors).toEqual([]);
});

test('a mention of someone the server no longer knows is plain text, with no empty profile', async ({ browser }) => {
    const alice = await enter(browser, 'Alice');
    await alice.page.getByRole('button', { name: 'general' }).click();
    const box = alice.page.getByPlaceholder('Message #general');
    await box.fill('mystery <@1a340f9b738e73b92a6e2be2df636973ec5e>');
    await box.press('Enter');

    const message = alice.page.locator('.tc-msg', { hasText: 'mystery' });
    const mention = message.locator('.md-mention-unknown');
    await expect(mention).toHaveText('@unknown', { timeout: 10_000 });
    await expect(message.locator('button.md-mention')).toHaveCount(0);
    // There is no profile to open: clicking does not show a card with the raw identity.
    await mention.click();
    await expect(alice.page.locator('.profile-card')).toHaveCount(0);
    expect(alice.errors).toEqual([]);
});

test('text chat files: the server names the type, and only pictures and media show inline', async ({ browser }) => {
    const alice = await enter(browser, 'Alice');
    const deviceId = await device(alice.page);

    // An SVG can carry script: whatever the sender claims, it is a download.
    const svg = await upload(alice.page, deviceId, 'pic.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(svg.type).toBe('application/octet-stream');
    const served = await fetchFile(alice.page, svg.url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('application/octet-stream');
    expect(served.headers['content-disposition']).toMatch(/^attachment; filename="pic\.svg"/);
    expect(served.headers['content-security-policy']).toContain("default-src 'none'");

    // Bigger than all the server's file space (2MB in lala-e2e.yaml).
    const big = await alice.page.evaluate(async (deviceId) => {
        const res = await fetch('/api/chats/general/files', {
            method: 'POST',
            headers: { 'X-Lala-Device': deviceId, 'Content-Type': 'application/octet-stream' },
            body: new Uint8Array(3 * 1024 * 1024),
        });
        return res.status;
    }, deviceId);
    expect(big).toBe(413);

    // An upload is the uploader's own: nobody else can send it.
    const other = await enter(browser, 'Other');
    const stolen = await api(other.page, await device(other.page), 'POST', '/chats/general/messages', { text: 'mine now', attachments: [{ id: svg.id }] });
    expect(stolen.status).toBe(400);
});

test('a chat read in one tab is read in the other tabs too', async ({ browser }) => {
    const alice = await enter(browser, 'Alice');
    const bob = await enter(browser, 'Bob');
    const other = await alice.page.context().newPage();
    await other.goto('/');
    const general = (page: Page) => page.locator('.text-item', { hasText: 'general' });
    await expect(general(other)).toBeVisible();

    await general(alice.page).click();
    const box = bob.page.getByPlaceholder('Message #general');
    await general(bob.page).click();
    await box.fill('read me in one tab');
    await box.press('Enter');

    // The tab showing the chat reads it; the other one follows instead of staying unread.
    await expect(alice.page.locator('.tc-msg', { hasText: 'read me in one tab' })).toBeVisible({ timeout: 10_000 });
    await expect(general(other)).not.toHaveClass(/text-item-unread/, { timeout: 5_000 });
    expect(alice.errors).toEqual([]);
});

test('search finds messages and opening a text chat during a call keeps the call connected', async ({ browser }) => {
    const run = Date.now().toString(36);
    const needle = `beacon-${run}`;
    const roomName = `ChatCall ${run}`;
    const alice = await enter(browser, `Alice ${run}`);
    const bob = await enter(browser, `Bob ${run}`);

    // Both join the same call; Alice switches to #general while staying connected.
    await createRoom(alice.page, roomName);
    await alice.page.locator('.active-call-bar').waitFor({ timeout: 20_000 });
    await expect(alice.page.locator('.active-call-bar')).toHaveClass(/active-call-connected/, { timeout: 20_000 });
    await bob.page.locator('.channel-item', { hasText: roomName }).click();
    await expect(alice.page.locator('.p-tile', { hasText: `Bob ${run}` })).toBeVisible({ timeout: 20_000 });

    const general = (page: Page) => page.locator('.text-item', { hasText: 'general' });
    await general(alice.page).click();
    await expect(alice.page.locator('.tc-header')).toBeVisible();
    await expect(alice.page.locator('.call-host')).toBeHidden();
    await expect(alice.page.locator('.active-call-bar')).toHaveClass(/active-call-connected/);

    // Bob posts a unique message; Alice searches for it and jumps straight to it.
    await general(bob.page).click();
    const box = bob.page.getByPlaceholder('Message #general');
    await box.fill(`Signal ${needle} received`);
    await box.press('Enter');
    await expect(alice.page.locator('.tc-msg', { hasText: needle })).toBeVisible({ timeout: 10_000 });

    const search = alice.page.locator('.tc-search-input');
    await search.fill(needle);
    await search.press('Enter');
    const result = alice.page.locator('.tc-search-pop .tc-pin', { hasText: needle });
    await expect(result).toBeVisible({ timeout: 10_000 });
    await result.click();
    await expect(alice.page.locator('.tc-search-pop')).toBeHidden();

    // Returning via the active call bar restores the live call without reconnecting.
    await alice.page.locator('.active-call-info').click();
    await expect(alice.page.locator('.call-host')).toBeVisible();
    await expect(alice.page.locator('.p-tile', { hasText: `Bob ${run}` })).toBeVisible();

    // Leaving from the active call bar while reading #general keeps #general open.
    await general(alice.page).click();
    await expect(alice.page.locator('.tc-header')).toBeVisible();
    await alice.page.locator('.active-call-leave').click();
    await expect(alice.page.locator('.active-call-bar')).toBeHidden({ timeout: 10_000 });
    await expect(alice.page.locator('.tc-header')).toBeVisible();
    await expect(bob.page.locator('.channel-user-card', { hasText: `Alice ${run}` })).toHaveCount(0, { timeout: 15_000 });

    expect(alice.errors).toEqual([]);
    expect(bob.errors).toEqual([]);
});
