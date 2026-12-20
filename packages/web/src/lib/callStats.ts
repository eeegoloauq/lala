import type { Room } from 'livekit-client';

export type CallQuality = 'excellent' | 'good' | 'poor';

export interface CallStats {
    rttMs: number | null;
    lossPct: number | null;
    jitterMs: number | null;
    upKbps: number | null;
    downKbps: number | null;
}

interface StatsSample {
    at: number;
    bytesSent: number;
    bytesReceived: number;
    packetsReceived: number;
    packetsLost: number;
}

type RawStat = Record<string, unknown> & { id?: string; type?: string };

function finite(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function avg(values: number[]): number | null {
    if (values.length === 0) return null;
    return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * Collects live WebRTC metrics using only public LiveKit track APIs
 * (`getRTCStatsReport`). Call on a 1.5–2 s interval only while the stats UI is open.
 */
export function createCallStatsCollector(room: Room): () => Promise<CallStats | null> {
    let prev: StatsSample | null = null;
    let smoothedRtt: number | null = null;

    return async (): Promise<CallStats | null> => {
        const reports: Array<Promise<RTCStatsReport | undefined>> = [];
        for (const pub of room.localParticipant.trackPublications.values()) {
            if (pub.track) reports.push(pub.track.getRTCStatsReport());
        }
        for (const p of room.remoteParticipants.values()) {
            for (const pub of p.trackPublications.values()) {
                if (pub.track && pub.isSubscribed) reports.push(pub.track.getRTCStatsReport());
            }
        }
        if (reports.length === 0) {
            return { rttMs: null, lossPct: null, jitterMs: null, upKbps: null, downKbps: null };
        }

        const settled = await Promise.allSettled(reports);
        const byId = new Map<string, RawStat>();
        for (const result of settled) {
            if (result.status !== 'fulfilled' || !result.value) continue;
            result.value.forEach((raw) => {
                const stat = raw as RawStat;
                if (stat.id && !byId.has(stat.id)) byId.set(stat.id, stat);
            });
        }

        let bytesSent = 0;
        let bytesReceived = 0;
        let packetsReceived = 0;
        let packetsLost = 0;
        const pairRtts: number[] = [];
        const remoteInboundRtts: number[] = [];
        const inboundJitters: number[] = [];
        const audioInboundJitters: number[] = [];
        const remoteJitters: number[] = [];
        const remoteFractionLost: number[] = [];

        for (const stat of byId.values()) {
            if (stat.type === 'candidate-pair') {
                const rtt = finite(stat.currentRoundTripTime);
                if (rtt !== null && stat.state === 'succeeded' && (stat.nominated === true || stat.selected === true)) {
                    pairRtts.push(rtt * 1000);
                }
            } else if (stat.type === 'outbound-rtp') {
                const sent = finite(stat.bytesSent);
                if (sent !== null) bytesSent += sent;
            } else if (stat.type === 'inbound-rtp') {
                const recv = finite(stat.bytesReceived);
                if (recv !== null) bytesReceived += recv;
                const pRecv = finite(stat.packetsReceived);
                const pLost = finite(stat.packetsLost);
                if (pRecv !== null) packetsReceived += pRecv;
                if (pLost !== null) packetsLost += Math.max(0, pLost);
                const jitter = finite(stat.jitter);
                if (jitter !== null) {
                    inboundJitters.push(jitter * 1000);
                    if (stat.kind === 'audio') audioInboundJitters.push(jitter * 1000);
                }
            } else if (stat.type === 'remote-inbound-rtp') {
                const rtt = finite(stat.roundTripTime);
                if (rtt !== null) remoteInboundRtts.push(rtt * 1000);
                const jitter = finite(stat.jitter);
                if (jitter !== null) remoteJitters.push(jitter * 1000);
                const fraction = finite(stat.fractionLost);
                if (fraction !== null) remoteFractionLost.push(Math.max(0, Math.min(1, fraction)) * 100);
            }
        }

        const rawRtt = avg(pairRtts) ?? avg(remoteInboundRtts);
        if (rawRtt !== null) {
            smoothedRtt = smoothedRtt === null ? rawRtt : smoothedRtt * 0.4 + rawRtt * 0.6;
        }
        const jitterMs = avg(audioInboundJitters) ?? avg(inboundJitters) ?? avg(remoteJitters);

        const now = performance.now();
        let upKbps: number | null = null;
        let downKbps: number | null = null;
        let lossPct: number | null = avg(remoteFractionLost);

        if (prev) {
            const dtSec = (now - prev.at) / 1000;
            if (dtSec > 0.2) {
                if (bytesSent >= prev.bytesSent) {
                    upKbps = ((bytesSent - prev.bytesSent) * 8) / dtSec / 1000;
                }
                if (bytesReceived >= prev.bytesReceived) {
                    downKbps = ((bytesReceived - prev.bytesReceived) * 8) / dtSec / 1000;
                }
                const dRecv = packetsReceived - prev.packetsReceived;
                const dLost = Math.max(0, packetsLost - prev.packetsLost);
                if (dRecv >= 0 && dRecv + dLost > 0) {
                    lossPct = (dLost / (dRecv + dLost)) * 100;
                }
            }
        }

        prev = { at: now, bytesSent, bytesReceived, packetsReceived, packetsLost };
        return { rttMs: smoothedRtt, lossPct, jitterMs, upKbps, downKbps };
    };
}
