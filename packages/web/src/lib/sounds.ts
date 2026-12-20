/**
 * Tactile system sounds pre-rendered into stereo AudioBuffers — zero dependencies,
 * zero noise floor, and no persistent Web Audio graph (a single AudioBufferSourceNode
 * straight to destination avoids Firefox/Gecko BiquadFilter and DelayNode hiss/crackle).
 */

type SoundName =
    | 'join'
    | 'leave'
    | 'chat'
    | 'mute'
    | 'unmute'
    | 'talkingWhileMuted'
    | 'screenShareStart'
    | 'screenShareStop';

let ctx: AudioContext | null = null;
const cache = new Map<SoundName, AudioBuffer>();

function getCtx(): AudioContext {
    if (ctx) return ctx;
    ctx = new AudioContext();
    return ctx;
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

interface SynthTone {
    f: number;
    at?: number;
    dur: number;
    gain: number;
    attack: number;
    rev: number;
    glide?: number;
    glideTime?: number;
    /** [frequency ratio, amplitude, decay as a fraction of dur] */
    partials?: Array<[number, number, number?]>;
}

const ECHO_TAPS_L: ReadonlyArray<[number, number]> = [[0.031, 0.72], [0.071, 0.28]];
const ECHO_TAPS_R: ReadonlyArray<[number, number]> = [[0.043, 0.58], [0.089, 0.22]];
const MAX_ECHO_S = 0.095;

function renderTones(ac: AudioContext, tones: SynthTone[]): AudioBuffer {
    const sr = ac.sampleRate;
    const totalS = Math.max(...tones.map(t => (t.at ?? 0) + t.dur)) + MAX_ECHO_S + 0.02;
    const len = Math.ceil(totalS * sr);
    const buffer = ac.createBuffer(2, len, sr);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    const decayRate = Math.log(10000);

    for (const o of tones) {
        const partials = o.partials ?? [[1, 1, 1]];
        const phases = partials.map(() => 0);
        const start = Math.floor((o.at ?? 0) * sr);
        const n = Math.min(Math.floor(o.dur * sr), len - start);
        const atk = Math.max(1, Math.floor(o.attack * sr));
        const glideTime = o.glideTime ?? 0.06;
        const dryGain = 1 - o.rev * 0.3;

        for (let i = 0; i < n; i++) {
            const t = i / sr;
            const env = i < atk
                ? 0.5 * (1 - Math.cos((Math.PI * i) / atk))
                : Math.exp(-decayRate * ((t - o.attack) / Math.max(1e-6, o.dur - o.attack)));
            const fBase = o.glide && t < glideTime
                ? o.f * Math.pow(o.glide / o.f, t / glideTime)
                : (o.glide ?? o.f);

            let s = 0;
            for (let p = 0; p < partials.length; p++) {
                const [ratio, amp, pDecay = 1] = partials[p];
                phases[p] += (2 * Math.PI * fBase * ratio) / sr;
                const pEnv = Math.exp(-decayRate * (t / Math.max(1e-6, o.dur * pDecay)));
                s += Math.sin(phases[p]) * amp * pEnv;
            }
            const sample = s * env * o.gain;
            const idx = start + i;
            left[idx] += sample * dryGain;
            right[idx] += sample * dryGain;

            if (o.rev > 0) {
                for (const [delayS, tapGain] of ECHO_TAPS_L) {
                    const j = idx + Math.floor(delayS * sr);
                    if (j < len) left[j] += sample * o.rev * tapGain;
                }
                for (const [delayS, tapGain] of ECHO_TAPS_R) {
                    const j = idx + Math.floor(delayS * sr);
                    if (j < len) right[j] += sample * o.rev * tapGain;
                }
            }
        }
    }

    // Clamp and fade the last 10 ms to exact zero so playback never clicks.
    const fade = Math.min(Math.floor(sr * 0.01), len);
    for (let i = 0; i < len; i++) {
        const k = i >= len - fade ? (len - 1 - i) / fade : 1;
        left[i] = Math.max(-1, Math.min(1, left[i] * k));
        right[i] = Math.max(-1, Math.min(1, right[i] * k));
    }
    return buffer;
}

const softNote = (n: number, at: number, dur: number, attack: number, gain: number, rev: number): SynthTone =>
    ({ f: midi(n), at, dur, gain, attack, rev });

const dropTone = (from: number, to: number, { at = 0, dur = 0.2, gain = 0.12, glideTime = 0.06, rev = 0.22 } = {}): SynthTone =>
    ({ f: from, glide: to, glideTime, at, dur, gain, attack: 0.002, rev });

const RECIPES: Record<SoundName, () => SynthTone[]> = {
    join: () => [
        softNote(62, 0, 0.55, 0.016, 0.13, 0.16),
        softNote(69, 0.12, 0.65, 0.018, 0.12, 0.16),
    ],
    leave: () => [
        softNote(69, 0, 0.55, 0.016, 0.13, 0.16),
        softNote(62, 0.12, 0.65, 0.018, 0.12, 0.16),
    ],
    chat: () => [
        dropTone(midi(74), midi(78), { at: 0, dur: 0.11, gain: 0.095, glideTime: 0.032, rev: 0.16 }),
        dropTone(midi(81), midi(83), { at: 0.068, dur: 0.16, gain: 0.115, glideTime: 0.036, rev: 0.16 }),
    ],
    mute: () => [dropTone(700, 420)],
    unmute: () => [dropTone(420, 700)],
    talkingWhileMuted: () => [0, 0.17].map(at => ({
        f: midi(64), at, dur: 0.14, gain: 0.1, attack: 0.006, rev: 0.12, partials: [[1, 1], [2, 0.1, 0.3]],
    })),
    screenShareStart: () => [59, 64, 71].map((n, i) => softNote(n, i * 0.055, 0.22, 0.008, 0.095, 0.14)),
    screenShareStop: () => [71, 64, 59].map((n, i) => softNote(n, i * 0.055, 0.22, 0.008, 0.095, 0.14)),
};

function play(name: SoundName) {
    try {
        const ac = getCtx();
        const trigger = () => {
            let buffer = cache.get(name);
            if (!buffer) {
                buffer = renderTones(ac, RECIPES[name]());
                cache.set(name, buffer);
            }
            const src = ac.createBufferSource();
            src.buffer = buffer;
            src.connect(ac.destination);
            src.start();
        };
        if (ac.state === 'running') return trigger();
        // On gesture-less page load the context starts 'suspended' and
        // currentTime is frozen at 0 — anything scheduled now would queue up
        // and all fire at once the moment the context resumes (first click).
        // Inside a click (the settings preview) resuming first is safe.
        const resumed = ac.resume();
        if (navigator.userActivation?.isActive) resumed.then(trigger).catch(() => {});
        else resumed.catch(() => {});
    } catch {
        // AudioContext blocked or unavailable — silently ignore
    }
}

/** Two soft low notes rising (D4 -> A4) — someone joined */
export const playJoinSound = () => play('join');

/** Two soft low notes falling (A4 -> D4) — someone left */
export const playLeaveSound = () => play('leave');

/** Twin micro-drops — new chat message received */
export const playChatSound = () => play('chat');

/** Falling drop — local mic muted (also used for deafen) */
export const playMuteSound = () => play('mute');

/** Rising drop — local mic unmuted (also used for undeafen) */
export const playUnmuteSound = () => play('unmute');

/** Two soft woody pulses — speaking into muted mic */
export const playTalkingWhileMutedSound = () => play('talkingWhileMuted');

/** Soft low three-note step rising (B3–E4–B4) — remote participant started screen share */
export const playScreenShareStartSound = () => play('screenShareStart');

/** Soft low three-note step falling (B4–E4–B3) — remote participant stopped screen share */
export const playScreenShareStopSound = () => play('screenShareStop');
