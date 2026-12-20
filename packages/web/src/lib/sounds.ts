/** Tactile system sounds synthesized with Web Audio — zero dependencies, zero noise floor. */

let ctx: AudioContext | null = null;

function getCtx(): AudioContext {
    if (ctx) return ctx;
    ctx = new AudioContext();
    return ctx;
}

function play(build: (ac: AudioContext) => void) {
    try {
        const ac = getCtx();
        if (ac.state === 'running') return build(ac);
        // On gesture-less page load the context starts 'suspended' and
        // currentTime is frozen at 0 — anything scheduled now would queue up
        // and all fire at once the moment the context resumes (first click).
        // Inside a click (the settings preview) resuming first is safe.
        const resumed = ac.resume();
        if (navigator.userActivation?.isActive) resumed.then(() => build(ac)).catch(() => {});
        else resumed.catch(() => {});
    } catch {
        // AudioContext blocked or unavailable — silently ignore
    }
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

/**
 * Routes a note dry plus two short feedforward stereo echo taps (no feedback loop,
 * no persistent nodes left wired to destination — avoids Firefox/Gecko DelayNode and
 * BiquadFilter denormal hiss/crackle).
 */
function route(ac: AudioContext, node: AudioNode, rev: number, cleanupMs: number) {
    const dry = ac.createGain();
    dry.gain.value = 1 - rev * 0.3;
    node.connect(dry).connect(ac.destination);
    let merger: ChannelMergerNode | undefined;
    const taps: AudioNode[] = [];
    if (rev > 0) {
        merger = ac.createChannelMerger(2);
        const addTap = (delayS: number, gain: number, ch: number) => {
            const delay = ac.createDelay(0.15);
            delay.delayTime.value = delayS;
            const wet = ac.createGain();
            wet.gain.value = rev * gain;
            node.connect(delay).connect(wet).connect(merger!, 0, ch);
            taps.push(delay, wet);
        };
        addTap(0.031, 0.72, 0);
        addTap(0.043, 0.58, 1);
        addTap(0.071, 0.28, 0);
        addTap(0.089, 0.22, 1);
        merger.connect(ac.destination);
    }
    window.setTimeout(() => {
        try {
            dry.disconnect();
            merger?.disconnect();
            for (const tap of taps) tap.disconnect();
            node.disconnect();
        } catch { /* already disconnected */ }
    }, cleanupMs);
}

interface Tone {
    f: number;
    at?: number;
    dur: number;
    gain: number;
    attack: number;
    rev: number;
    /** [frequency ratio, amplitude, decay as a fraction of dur] */
    partials?: [number, number, number?][];
    glide?: number;
    glideTime?: number;
    lp?: number;
}

function tone(ac: AudioContext, o: Tone) {
    const t0 = ac.currentTime + 0.02 + (o.at ?? 0);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(o.gain, t0 + o.attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    let out: AudioNode = env;
    if (o.lp) {
        const fl = ac.createBiquadFilter();
        fl.type = 'lowpass';
        fl.Q.value = 1;
        fl.frequency.value = o.lp;
        out = env.connect(fl);
    }
    const cleanupMs = Math.ceil(((o.at ?? 0) + o.dur + 0.2) * 1000);
    route(ac, out, o.rev, cleanupMs);
    for (const [ratio, amp, decay = 1] of o.partials ?? [[1, 1]]) {
        const osc = ac.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(o.f * ratio, t0);
        if (o.glide) osc.frequency.exponentialRampToValueAtTime(o.glide * ratio, t0 + (o.glideTime ?? 0.06));
        const pg = ac.createGain();
        pg.gain.setValueAtTime(amp, t0);
        pg.gain.exponentialRampToValueAtTime(amp * 0.0001, t0 + o.dur * decay);
        osc.connect(pg).connect(env);
        osc.start(t0);
        osc.stop(t0 + o.dur + 0.05);
    }
}

/** Soft low-register sine note (D4–A4 range), pure fundamental so it never pierces. */
const softNote = (ac: AudioContext, n: number, at: number, dur: number, attack: number, gain: number, lp: number, rev: number) =>
    tone(ac, { f: midi(n), at, dur, gain, attack, lp, rev });

/** Water drop: a short sine gliding between two pitches */
const drop = (ac: AudioContext, from: number, to: number, { at = 0, dur = 0.2, gain = 0.12, glideTime = 0.06, rev = 0.22 } = {}) =>
    tone(ac, { f: from, glide: to, glideTime, at, dur, gain, attack: 0.002, rev });

/** Two soft low notes rising (D4 -> A4) — someone joined */
export function playJoinSound() {
    play(ac => {
        softNote(ac, 62, 0, 0.55, 0.016, 0.13, 1100, 0.16);
        softNote(ac, 69, 0.12, 0.65, 0.018, 0.12, 1100, 0.16);
    });
}

/** Two soft low notes falling (A4 -> D4) — someone left */
export function playLeaveSound() {
    play(ac => {
        softNote(ac, 69, 0, 0.55, 0.016, 0.13, 1100, 0.16);
        softNote(ac, 62, 0.12, 0.65, 0.018, 0.12, 1100, 0.16);
    });
}

/** Twin micro-drops — new chat message received */
export function playChatSound() {
    play(ac => {
        drop(ac, midi(74), midi(78), { at: 0, dur: 0.11, gain: 0.095, glideTime: 0.032, rev: 0.16 });
        drop(ac, midi(81), midi(83), { at: 0.068, dur: 0.16, gain: 0.115, glideTime: 0.036, rev: 0.16 });
    });
}

/** Falling drop — local mic muted (also used for deafen) */
export function playMuteSound() {
    play(ac => drop(ac, 700, 420));
}

/** Rising drop — local mic unmuted (also used for undeafen) */
export function playUnmuteSound() {
    play(ac => drop(ac, 420, 700));
}

/** Two soft woody pulses — speaking into muted mic */
export function playTalkingWhileMutedSound() {
    play(ac => [0, 0.17].forEach(at =>
        tone(ac, { f: midi(64), at, dur: 0.14, gain: 0.1, attack: 0.006, lp: 1800, rev: 0.12, partials: [[1, 1], [2, 0.1, 0.3]] })));
}

/** Soft low three-note step rising (B3–E4–B4) — remote participant started screen share */
export function playScreenShareStartSound() {
    play(ac => [59, 64, 71].forEach((n, i) =>
        softNote(ac, n, i * 0.055, 0.22, 0.008, 0.095, 1150, 0.14)));
}

/** Soft low three-note step falling (B4–E4–B3) — remote participant stopped screen share */
export function playScreenShareStopSound() {
    play(ac => [71, 64, 59].forEach((n, i) =>
        softNote(ac, n, i * 0.055, 0.22, 0.008, 0.095, 1150, 0.14)));
}
