# Features

Self-hosted voice, video and text chat built on [LiveKit](https://livekit.io/). No accounts and no database server to run: rooms are ephemeral, a
call's chat goes over data channels, and room state and text chat history live in Redis.

- Voice and video with configurable audio quality (telephone 12 kbps / speech / music / high-quality stereo / ultra stereo 192 kbps)
- End-to-end encryption for password-protected rooms in browsers that support it (AES-GCM)
- Screen sharing with quality/FPS controls; the desktop app also shares system audio
  (in Chromium on Linux with Wayland and an NVIDIA GPU the shared picture can flicker black, a Chromium capture issue; Firefox and the desktop app share cleanly)
- Chat over data channels with emoji picker and TTS
- Text chats with server rules, mentions, replies, reactions, pins and files
- Room admin: kick, ban, mute; passwords hashed with scrypt
- People list: who is online or offline, with Online, Idle, Do Not Disturb and Invisible, and what they play or listen to
- Profile cards: About me, local time, and the game or song with its picture; the desktop app sees Steam games and music players (MPRIS on Linux, the media session on Windows) after asking once, and sends only the name, the picture and the time
- 2 themes: Discord and Windows XP
- RNNoise noise suppression (AudioWorklet)
- Desktop app with auto-updates, tray, native screen share picker

<p>
  <img src="../screenshots/home.png" width="49%" alt="Home screen" />
  <img src="../screenshots/call.png" width="49%" alt="Voice call" />
</p>

## Memory

The four containers of a running server, as `docker stats` shows them:

| Container | Memory |
|---|---|
| `lala-web` | 3.8 MiB |
| `lala-api` | 43 MiB |
| `lala-livekit` | 45 MiB |
| `lala-redis` | 5.2 MiB |
| Total | ≈ 97 MiB |

Most of the API's share is the Node.js runtime itself.

## Desktop app

Lala works in the browser. There is also a desktop client:

- **Windows**: installer from [Releases](https://github.com/eeegoloauq/lala/releases), auto-updates itself.
- **Fedora**: [Copr](https://copr.fedorainfracloud.org/coprs/eeegoloauq/lala/), updated with `dnf upgrade`:

  ```bash
  sudo dnf copr enable eeegoloauq/lala
  sudo dnf install lala-desktop
  ```

- **Other Linux**: AppImage / rpm / tar.gz from [Releases](https://github.com/eeegoloauq/lala/releases).
