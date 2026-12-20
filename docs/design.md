# Design

## Maintenance

Internal work that shouldn't be done in passing. Remove an item when it ships.

Nothing open.

## Dependency overrides

Web and desktop override `minimatch` to patched v11 for
[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249); drop it once the
parents require a patched version. Desktop keeps separate `undici` v6 and v7 overrides. After
changing either, run web lint and build, desktop packaging and the call tests.

## Presence

- The people list needs to know who has the app open, not only who is in a call. Each open
  app holds the event stream, so that is where presence lives. `EventSource` can't send the
  `X-Lala-Device` header, and the device ID must not go into a URL, so the client trades it
  for a ticket (`<identity>.<expiry>.<hmac>`, 5 minutes, signed with a key from
  `LIVEKIT_API_SECRET`) that names only the public identity.
- A stream alone doesn't show that an app is gone: writes to a computer that went to sleep
  keep succeeding until TCP gives up. So the client also sends its status every 30 seconds,
  and Redis keeps online identities in a sorted set (`lala:presence:online`) scored by when
  they lapse, 2.5 minutes after the last beat. That leaves room for background tabs, which
  browsers throttle to about one timer a minute. A closed stream removes its identity after
  a 5-second grace, so a reconnect doesn't flicker, and only when no other tab of it is
  open on this instance. Several API instances agree on who is online; the
  `presence_updated` event is sent only by the instance that saw the change, like
  `rooms_updated`.
- The last name and status stay for 90 days (`lala:presence:<identity>`), so a member who is
  offline is listed under the name they used. Members come from the config, grouped by their
  key, so someone with several devices is one row. Guests appear only while online.
- Idle is the client's: 10 minutes without input, from the system's idle time in the desktop
  app (input in other programs counts) and from input in the page in a browser. Speaking in
  a call counts as input.

## Profiles

Wire types: `PresenceProfile`, `PresenceActivity` and the `…Update` forms a client sends, in
`packages/shared`; validation in `packages/api/src/lib/profile.ts`.

- **What someone shares rides on the heartbeat.** `PUT /api/presence` carries the whole
  profile every 30 seconds (about me, time zone, device kind, activity), and the client sends
  it at once when something changes. Without a profile the stored one is dropped, so an older
  client clears it. It is stored as JSON in the presence hash (`profile`).
- **The server's clock.** A client sends `elapsedMs` and `positionMs` relative to the request,
  and the server turns them into `startedAt` and `positionAt`. Viewers then share one clock,
  and a sender's wrong clock changes nothing. Viewers move a song's position on by themselves.
- **Only visible changes announce.** Heartbeats re-send fresh times; `profileChanged` ignores
  a song playing on and a game re-sent, and announces a new track, a seek (more than 3 s off),
  a pause, a new game or a restart (start moved over a minute), or any other field.
- **What others see.** Everything while they see the person around; about and time zone only
  when they see them offline or invisible; the caller always sees all of their own.
- **Detection stays on the device.** The desktop app (`packages/desktop/main/activity/`)
  sends the web app only the summary: never the process list or a player's raw metadata. It
  runs only while sharing is on or not yet decided; the first thing it sees brings one question
  (`ActivityPrompt`), and nothing leaves the computer before the answer. A game wins over
  music. It uses what the systems ship, no native modules:
  - Games, first match wins:
    1. Steam. On Linux the ID comes from the launch line of Steam's `reaper`
       (`SteamLaunch AppId=<id>`), which covers Proton and Flatpak Steam; Steam for Linux
       stopped writing `RunningAppID` to `registry.vdf` in 2023, so that file is only a
       fallback. macOS reads `registry.vdf`, Windows `HKCU\Software\Valve\Steam`. The name comes
       from the appmanifest, the icon from the library cache; a non-Steam game added to Steam
       gets its name from `shortcuts.vdf`.
    2. Games the person added (Settings, "Add game"): the desktop app shows its own menu of
       running programs (Wine `.exe`s and programs from the home folder, `/opt` or a drive;
       windowed programs on Windows; apps on macOS) and stores the pick in
       `userData/games.json`. The page gets ids and names only, never the list of programs:
       the page comes from the server.
    3. Linux launchers that list what they installed: Bottles (`bottle.yml`), Heroic (Epic
       through Legendary, GOG, added by hand) and Lutris (`pga.db` through `node:sqlite`),
       native and Flatpak, matched by executable name.
    4. A short list of process names in `main/activity/index.js`.
    No online game database: a Wine game outside these, such as one unpacked from an archive,
    is added once by hand.
  - Music on Linux from MPRIS through `busctl --json` (systemd), on Windows from the system
    media session through one long-running Windows PowerShell. macOS has no public way to read
    what plays, so it shows games only.
  - Browsers are left out unless the person turns them on: their tabs report video titles too.
  - A song is sent on a new track, a pause or a seek; a paused one stays a minute, so a pause
  between tracks doesn't blink. Spotify on Linux reports position 0, so the app counts on itself.
  - `e2e/tests/desktop.spec.ts` drives the whole path with a fake MPRIS player
    (`e2e/tests/fixtures/fake-mpris.py`); it skips without a session bus or python3-dbus. The
    Windows script needs a manual check on Windows. A link passes only as https on a known public service (Spotify, YouTube Music,
  Apple Music, SoundCloud, Tidal, Deezer, Bandcamp, the Steam store); anything else, such as a
  private Navidrome or a file, is dropped on the server and again in the web client.
- **Images come from this server.** Covers and game icons are uploaded by the person's own app
  (`POST /api/presence/images`, 48 KB) and stored by content hash (`lala:activity-image:<v>`),
  so viewers never reach Spotify, Steam or a private server. An upload no heartbeat names goes
  after 10 minutes, which bounds what a flood can hold; one in use lives an hour past the last
  heartbeat naming it. A heartbeat naming an image that is gone gets `{ missing: ['image'] }`
  and the app uploads it again.

## Text chats

Wire types are in `packages/shared` (`TextChannel`, `ServerRules`, `ChatMessage`, `ChatEvent`,
…); the API is `packages/api/src/routes/chats.ts`, and the demo's `features/demo/chat.ts`
answers the same routes inside the page.

- **A server with chats says so**: `Me.textChats`. Only then does the client ask for them, so
  an older API stays quiet.
- **Chats and rules come from the config.** `chats:` names each chat (id, name, topic, who may
  post: everyone or admins); `rules:` is Markdown text and whether agreeing is required.
  Changing the text makes a new `version` (a hash of it), and the server records when it first
  saw each version (`updatedAt`, the date the rules show), so an edit asks everyone again.
- **The rules gate is the server's.** While `required` and not agreed to, rooms, tokens,
  presence and chats answer `403 rules_required`; `GET /api/chats` still answers (with no
  chats) and `POST /api/rules/accept {version}` records the agreement per identity in Redis.
  The client shows only the rules until then and sends no presence.
- **History is a Redis stream per chat.** Stream IDs (`<ms>-<seq>`) are the message IDs and
  the paging cursor. Trimmed by count from the config (default 10,000 messages per chat,
  0 for none) and optionally by age (`days`, none by default); text is small, but Redis keeps
  it in memory. 4,000 characters per message. `GET /api/chats/:id/messages?before=<id>&limit=50`
  pages back, oldest first, with `more`. Pinned messages are copied out of the stream, so
  they outlive its trimming (at most 50 per chat, `GET /api/chats/:id/pins`).
- **Mentions are `<@identity>` in the text.** The composer shows `@Name` and swaps in the
  identity of the person picked, since names aren't unique. The server keeps each identity's
  last 50 mentions (`ChannelsResponse.mentions`); what has been read is the client's
  (`lala_chat_read`), so nothing per person is stored for unread.
- **Replies carry a preview** (`reply`: id, identity, name, first 200 characters), filled in by
  the server from the original when sent, so a reply renders without the original loaded.
  Jumping to it loads older pages until it is there.
- **Reactions**: emoji to identities, at most 20 different emoji per message, one emoji each
  (`PUT`/`DELETE /api/chats/:id/messages/:mid/reactions/:emoji`).
- **Delete** is one action for everyone: one's own message, any message for admins. Pins are
  for admins.
- **Events** ride the existing stream: `chat_message`, `chat_deleted`, `chat_reactions`,
  `chat_pinned`, each with the `ChatEvent` as its data. A reconnect makes the client reload.
  The stream is open to anyone past the server password, so events that carry messages go
  only to streams opened with a presence ticket whose person may read the chats right now
  (allowed in, not banned, agreed to required rules); room and presence events still go to all.
- **Files** upload first (`POST /api/chats/:id/files`, the file as the body, its name in
  `X-File-Name`), then the message names them with a spoiler flag each. Kept on disk, not in
  Redis: one size limit for the whole server (default 1 GB, max single file 100 MB), evicting
  unpinned files by `size × time since last view` so large stale files leave before small or
  actively viewed ones, keeping pinned messages' files longest, and removing a file with its
  message. An upload no message names
  within an hour goes. The API reads the body as a stream to disk; a refused upload is read
  to its end before the answer, or a proxy turns the answer into a 502. Files are served by a
  random 128-bit ID without the device header (an `<img>` can't send it), with
  `Content-Security-Policy: default-src 'none'; sandbox`. The server detects the type from the content: PNG, JPEG, GIF,
  WebP, AVIF, common audio and MP4/WebM video are served inline, everything else as a
  download; photos lose their location metadata (the EXIF GPS directory and XMP coordinates,
  overwritten in place) and MP4 videos their ISO 6709 location. A removed file leaves its entry without a
  `url` ("removed to make space").
- **Notifications** are the client's: per chat (`lala_chat_notify`) all messages, only
  mentions and replies (default) or nothing; Do Not Disturb silences them.
- **Not in the first version**: GIF search (Klipy needs a key per server and loads from its
  CDN), skin tones in the emoji picker, mentions from a call's chat reaching people outside
  it, editing messages.

## Bots

A bot is a separate program that joins a call through the [client API](api.md), like any
other client. Lala does not load plugins into the server or the clients, so a bot can do no
more than its token allows. Bot accounts (set up as in [self-hosting](self-hosting.md#bots)):

- The admin defines each bot in `lala.yaml` with a hashed secret. Removing the entry revokes it.
- The server gives a bot an identity starting with `bot-`. The bot cannot change it, and
  clients show a BOT badge next to it.
- Name and avatar come from the config; the bot cannot change its own.
- Rights per bot: which rooms, speak, chat and listen. A bot never moderates, creates rooms
  or gets the `hidden` grant.
- Listen is off by default. Without it LiveKit does not let the bot subscribe to anyone's
  audio or video. Clients mark a bot that can listen.
- Chat reaches every participant in the room, bots included; LiveKit has no grant to stop
  that. The chat right only controls whether the bot can send.
- The bot secret stands in for the server password. A password room still needs the room
  password, because the bot needs the media key to speak in an encrypted call.

### Adding a bot to a room

Besides the rooms listed for it in `lala.yaml`, a bot can be added to any room by the people
its config allows, including rooms they created, while the server keeps the say:

- A per-bot `invite:` setting (`everyone`, `members` or `admins`, ranked as room rights, so a
  creator counts as an admin in their own room) lets people add the bot to any room. "Add bot"
  is the last row under the room's people; it lists the bots this room may have and calls
  `POST /api/rooms/:id/bots/:key`. The server checks the setting and that the inviter is in
  the call, and records the invitation and the inviter in Redis for the room's lifetime.
- For password rooms, `bot-secret.js` generates an X25519 key pair (`publicKey:` in `lala.yaml`,
  `LALA_BOT_PRIVATE_KEY` for the bot). The inviter's client seals only that room's 32-byte
  `e2eeKey` (never the password or `authKey`) to the bot's public key with ephemeral X25519 +
  HKDF-SHA256 + AES-256-GCM, binding the AAD to the room ID and bot identity. The server keeps
  the opaque envelope in Redis alongside the invitation, relays it on `invited`, and clears it
  if the bot leaves, is removed, or the room password changes while empty. On `POST /api/token`,
  an invited bot bypasses `passwordKey` because the invitation itself proves someone inside
  the room invited it. The bot still cannot enter any room without an active invitation or
  static `rooms:` entry.
- The server keeps `publicKey` in config only; on a self-hosted instance the admin owns both
  server and bots, so client key pinning is not added.
- The bot keeps `GET /api/bot/events` open (server-sent events) with its credential and gets
  invited and removed events; a bot without the stream open shows as offline and can't be
  added. It then joins through `POST /api/token`; the token check accepts a room the bot is
  configured for or invited into. The bot dials out, so it needs no open port or webhook URL,
  as with Discord's gateway or Slack's Socket Mode. The stream lives in the API process and the
  invitation in Redis, so a restarted API re-sends invitations when the bot reconnects.
- LiveKit agent dispatch is not used: its workers need the LiveKit API secret, which gives
  full control of the media server.
- The room sees "X added Y", announced by the server. Before adding a bot with `listen`, the
  inviter confirms that it will hear everyone in the call. The inviter or a moderator removes
  the bot; it is a kick with token revocation and ends the invitation. A moderator's plain
  kick or ban of an added bot ends it too.
- A bot that drops reconnects like a person. A bot that leaves for good ends its own
  invitation with `DELETE /api/rooms/:id/bots/me`, and the room sees "Y left".
- The inviter's client shows a joining tile until the bot arrives and "didn't join" after 20
  seconds, with Try again (the server asks the bot again) and Dismiss (which ends the
  invitation, so the bot doesn't turn up later unasked).
- Status is what the bot does now: one line on its tile and profile, updated in place, with no
  running clock (the profile shows when it joined). A card is a chat reply to a command: title,
  one line and an icon from Lala's set, sent as the `lala.card` attribute beside a plain-text
  message that older clients and read-aloud use. Cards are never edited or deleted, so a music
  bot shows the current song in its status and posts a card only when someone queues one.
  Clients check the card's lengths; no remote images, which would show viewers' addresses to
  another site.
- `examples/bots/dice.mjs` is a working bot on LiveKit's Node SDK, and the e2e suite runs it.
