import type { ConnectionQuality } from '../types/calling';

export interface QualityMetrics {
  quality: ConnectionQuality;
  packetLossPct: number;
  jitterMs: number;
  rttMs: number;
  fps: number | null;
  resolution: string | null;
}

export async function measureConnectionQuality(
  pc: RTCPeerConnection
): Promise<QualityMetrics> {
  if (
    pc.iceConnectionState === 'disconnected' ||
    pc.iceConnectionState === 'failed' ||
    pc.connectionState === 'connecting'
  ) {
    return {
      quality: 'Reconnecting',
      packetLossPct: 0,
      jitterMs: 0,
      rttMs: 0,
      fps: null,
      resolution: null,
    };
  }

  let packetLossPct = 0;
  let jitterMs = 0;
  let rttMs = 0;
  let fps: number | null = null;
  let resolution: string | null = null;

  try {
    const stats = await pc.getStats();
    let totalLost = 0;
    let totalReceived = 0;

    stats.forEach((report) => {
      if (report.type === 'inbound-rtp') {
        const lost = typeof report.packetsLost === 'number' ? Math.max(0, report.packetsLost) : 0;
        const recv = typeof report.packetsReceived === 'number' ? report.packetsReceived : 0;
        totalLost += lost;
        totalReceived += recv;

        if (typeof report.jitter === 'number') {
          jitterMs = Math.max(jitterMs, report.jitter * 1000);
        }
        if (report.kind === 'video') {
          if (typeof report.framesPerSecond === 'number') {
            fps = Math.round(report.framesPerSecond);
          }
          if (typeof report.frameWidth === 'number' && typeof report.frameHeight === 'number') {
            resolution = `${report.frameWidth}x${report.frameHeight}`;
          }
        }
      } else if (report.type === 'candidate-pair' && report.state === 'succeeded') {
        if (typeof report.currentRoundTripTime === 'number') {
          rttMs = Math.round(report.currentRoundTripTime * 1000);
        }
      }
    });

    const totalPackets = totalLost + totalReceived;
    if (totalPackets > 0) {
      packetLossPct = (totalLost / totalPackets) * 100;
    }
  } catch {
    // getStats may fail transiently during negotiation
  }

  let quality: ConnectionQuality = 'Good';
  if (packetLossPct > 8 || rttMs > 400 || jitterMs > 60) {
    quality = 'Poor';
  } else if (packetLossPct > 2.5 || rttMs > 200 || jitterMs > 30) {
    quality = 'Fair';
  }

  return {
    quality,
    packetLossPct,
    jitterMs,
    rttMs,
    fps,
    resolution,
  };
}

export async function adaptVideoBitrate(
  pc: RTCPeerConnection,
  quality: ConnectionQuality
): Promise<void> {
  try {
    const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!videoSender) return;

    const params = videoSender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }

    if (quality === 'Poor' || quality === 'Reconnecting') {
      params.encodings[0].maxBitrate = 250_000;
      params.encodings[0].scaleResolutionDownBy = 2.0;
    } else if (quality === 'Fair') {
      params.encodings[0].maxBitrate = 600_000;
      params.encodings[0].scaleResolutionDownBy = 1.5;
    } else {
      params.encodings[0].maxBitrate = 1_500_000;
      params.encodings[0].scaleResolutionDownBy = 1.0;
    }

    await videoSender.setParameters(params);
  } catch {
    // Some browsers restrict setParameters during renegotiation
  }
}
