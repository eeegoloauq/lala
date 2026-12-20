# Roadmap

## Next

In this order; each builds on the one before.

1. **The call on a phone.** While someone shares: the call's chat in the space under the
   people, a landscape layout where the share fills the screen, and one scale for overlay
   layers. Then emoji reactions over a share.
2. **An AFK room.** From the config: people idle for a set time are moved there with their
   microphone off, using the move moderators already have.
3. **Pinned rooms.** An admin pins a room someone created so it stays when empty, with its
   bans, stored like the rooms from the config.

## Later

- Drawing on a screen share, seen by the sharer too
- Timed bans and handing over a room
- An identity that isn't lost with the browser's storage: export it, or link a second device
- Rewrite `packages/api` in Rust (`livekit/rust-sdks`) to cut API idle memory (~39 MiB → ~5–10 MiB) and ship a single binary

Maintenance work is in the [design notes](docs/design.md#maintenance).
