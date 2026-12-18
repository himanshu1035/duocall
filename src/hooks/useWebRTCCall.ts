import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '../lib/supabase';
import {
  createRingingCall,
  fetchCallSignals,
  sendCallSignal,
  updateCallRecord,
} from '../services/callHistoryService';
import { triggerIncomingCallPush } from '../services/pushService';
import type {
  ActiveCallPhase,
  CallHistoryRecord,
  CallSignalRecord,
  CallUser,
} from '../types/calling';
import { tonePlayer } from '../utils/ringtone';

const NO_ANSWER_TIMEOUT_MS = 30_000;

function getIceServers(): RTCIceServer[] {
  const raw = import.meta.env.VITE_ICE_SERVERS as string | undefined;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // Fall back to default STUN servers
    }
  }
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
}

interface UseWebRTCCallOptions {
  currentUser: CallUser;
  partnerUser: CallUser;
  partnerOnline: boolean;
  onSetInCall: (inCall: boolean) => Promise<void>;
  onCallEnded: () => void;
}

export function useWebRTCCall({
  currentUser,
  partnerUser,
  partnerOnline,
  onSetInCall,
  onCallEnded,
}: UseWebRTCCallOptions) {
  const [phase, setPhase] = useState<ActiveCallPhase>('idle');
  const [activeCall, setActiveCall] = useState<CallHistoryRecord | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const phaseRef = useRef<ActiveCallPhase>('idle');
  const activeCallRef = useRef<CallHistoryRecord | null>(null);
  const connectedAtMsRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const cleanupCallResources = useCallback(() => {
    tonePlayer.stop();

    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }

    pendingIceRef.current = [];
    processedSignalIdsRef.current.clear();
    connectedAtMsRef.current = null;
    setIsMuted(false);
    setDurationSeconds(0);
    setActiveCall(null);
    setPhase('idle');
    void onSetInCall(false);
    onCallEnded();
  }, [onCallEnded, onSetInCall]);

  const startDurationTimer = useCallback((connectedIso?: string | null) => {
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
    }
    const baseMs = connectedIso ? new Date(connectedIso).getTime() : Date.now();
    connectedAtMsRef.current = baseMs;
    setDurationSeconds(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    durationTimerRef.current = window.setInterval(() => {
      if (connectedAtMsRef.current !== null) {
        setDurationSeconds(
          Math.max(0, Math.floor((Date.now() - connectedAtMsRef.current) / 1000))
        );
      }
    }, 1000);
  }, []);

  const createPeerConnection = useCallback(
    (callId: string, stream: MediaStream): RTCPeerConnection => {
      const pc = new RTCPeerConnection({ iceServers: getIceServers() });

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void sendCallSignal(
            callId,
            currentUser.id,
            partnerUser.id,
            'ice_candidate',
            event.candidate.toJSON() as Record<string, unknown>
          );
        }
      };

      pc.ontrack = (event) => {
        const [remoteStream] = event.streams;
        if (remoteStream) {
          remoteStreamRef.current = remoteStream;
          if (remoteAudioRef.current) {
            remoteAudioRef.current.srcObject = remoteStream;
            void remoteAudioRef.current.play().catch(() => {});
          }
        }
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'connected') {
          tonePlayer.stop();
          if (timeoutRef.current !== null) {
            window.clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }
          if (phaseRef.current !== 'connected') {
            setPhase('connected');
            startDurationTimer();
          }
        } else if (state === 'failed') {
          showNotice('Audio connection failed.');
          const current = activeCallRef.current;
          if (current) {
            const dur =
              connectedAtMsRef.current !== null
                ? Math.max(0, Math.round((Date.now() - connectedAtMsRef.current) / 1000))
                : 0;
            void updateCallRecord(current.id, {
              status: connectedAtMsRef.current ? 'completed' : 'missed',
              ended_at: new Date().toISOString(),
              duration_seconds: dur,
            });
          }
          cleanupCallResources();
        }
      };

      pcRef.current = pc;
      return pc;
    },
    [cleanupCallResources, currentUser.id, partnerUser.id, showNotice, startDurationTimer]
  );

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    const queued = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('Error adding queued ICE candidate:', err);
      }
    }
  }, []);

  const handleIncomingSignal = useCallback(
    async (signal: CallSignalRecord) => {
      if (processedSignalIdsRef.current.has(signal.id)) return;
      processedSignalIdsRef.current.add(signal.id);

      const current = activeCallRef.current;
      if (!current || signal.call_id !== current.id) return;
      if (signal.sender_id === currentUser.id) return;

      if (signal.signal_type === 'hangup') {
        cleanupCallResources();
        return;
      }

      const pc = pcRef.current;
      if (!pc) return;

      try {
        if (signal.signal_type === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(
              new RTCSessionDescription(signal.payload as unknown as RTCSessionDescriptionInit)
            );
            await flushPendingIce(pc);
            tonePlayer.stop();
            if (timeoutRef.current !== null) {
              window.clearTimeout(timeoutRef.current);
              timeoutRef.current = null;
            }
            setPhase('connected');
            startDurationTimer();
          }
        } else if (signal.signal_type === 'ice_candidate') {
          const candidate = signal.payload as unknown as RTCIceCandidateInit;
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } else {
            pendingIceRef.current.push(candidate);
          }
        }
      } catch (err) {
        console.error('Signal handling error:', err);
      }
    },
    [cleanupCallResources, currentUser.id, flushPendingIce, startDurationTimer]
  );

  // Subscribe to Realtime call_history and call_signals
  useEffect(() => {
    const client = getSupabaseClient();

    const historyChannel = client
      .channel(`call-history-live-${currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'call_history',
        },
        (payload) => {
          const record = payload.new as CallHistoryRecord | undefined;
          if (!record) return;
          const involvesMe =
            record.caller_id === currentUser.id || record.receiver_id === currentUser.id;
          if (!involvesMe) return;

          if (payload.eventType === 'INSERT') {
            if (
              record.receiver_id === currentUser.id &&
              record.status === 'ringing' &&
              phaseRef.current === 'idle'
            ) {
              setActiveCall(record);
              setPhase('incoming_ringing');
              tonePlayer.startIncomingRing();
            }
            return;
          }

          if (payload.eventType === 'UPDATE') {
            const current = activeCallRef.current;
            if (!current || current.id !== record.id) return;

            if (record.status === 'declined') {
              if (record.caller_id === currentUser.id) {
                showNotice(`${partnerUser.display_name} declined the call.`);
              }
              cleanupCallResources();
            } else if (record.status === 'missed') {
              if (record.caller_id === currentUser.id) {
                showNotice(`${partnerUser.display_name} did not answer.`);
              }
              cleanupCallResources();
            } else if (record.status === 'cancelled' || record.status === 'completed') {
              cleanupCallResources();
            } else if (record.status === 'connected') {
              setActiveCall(record);
            }
          }
        }
      )
      .subscribe();

    const signalsChannel = client
      .channel(`call-signals-live-${currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'call_signals',
          filter: `receiver_id=eq.${currentUser.id}`,
        },
        (payload) => {
          const signal = payload.new as CallSignalRecord | undefined;
          if (signal) {
            void handleIncomingSignal(signal);
          }
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(historyChannel);
      void client.removeChannel(signalsChannel);
    };
  }, [cleanupCallResources, currentUser.id, handleIncomingSignal, partnerUser.display_name, showNotice]);

  // STEP 1-3: Caller initiates call
  const startCall = useCallback(async () => {
    if (phaseRef.current !== 'idle') return;
    if (!navigator.onLine) {
      showNotice('You are offline. Connect to the internet to call.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch {
      showNotice('Microphone permission is required to make calls.');
      return;
    }

    try {
      localStreamRef.current = stream;
      const callRecord = await createRingingCall(currentUser.id, partnerUser.id);
      setActiveCall(callRecord);
      activeCallRef.current = callRecord;
      setPhase('outgoing_ringing');
      await onSetInCall(true);
      tonePlayer.startOutgoingRingback();

      if (!partnerOnline) {
        showNotice(`${partnerUser.display_name} is offline. Sending notification...`);
      }

      void triggerIncomingCallPush(partnerUser.id, callRecord.id, currentUser.display_name);

      const pc = createPeerConnection(callRecord.id, stream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await sendCallSignal(
        callRecord.id,
        currentUser.id,
        partnerUser.id,
        'offer',
        offer as unknown as Record<string, unknown>
      );

      // 30-second no-answer timeout
      timeoutRef.current = window.setTimeout(() => {
        const current = activeCallRef.current;
        if (current && phaseRef.current === 'outgoing_ringing') {
          void updateCallRecord(current.id, {
            status: 'missed',
            ended_at: new Date().toISOString(),
          });
          showNotice(`${partnerUser.display_name} did not answer.`);
          cleanupCallResources();
        }
      }, NO_ANSWER_TIMEOUT_MS);
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      const msg = err instanceof Error ? err.message : 'Unable to start call.';
      showNotice(msg);
      cleanupCallResources();
    }
  }, [
    cleanupCallResources,
    createPeerConnection,
    currentUser.display_name,
    currentUser.id,
    onSetInCall,
    partnerOnline,
    partnerUser.display_name,
    partnerUser.id,
    showNotice,
  ]);

  // STEP 5: Receiver accepts incoming call
  const acceptCall = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current || phaseRef.current !== 'incoming_ringing') return;

    tonePlayer.stop();
    setPhase('connecting');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch {
      showNotice('Microphone permission is required to answer.');
      await updateCallRecord(current.id, {
        status: 'declined',
        ended_at: new Date().toISOString(),
      });
      cleanupCallResources();
      return;
    }

    try {
      localStreamRef.current = stream;
      await onSetInCall(true);

      const pc = createPeerConnection(current.id, stream);
      const signals = await fetchCallSignals(current.id);

      const offerSignal = signals.find((s) => s.signal_type === 'offer');
      if (!offerSignal) {
        throw new Error('Call offer not found');
      }
      processedSignalIdsRef.current.add(offerSignal.id);

      await pc.setRemoteDescription(
        new RTCSessionDescription(
          offerSignal.payload as unknown as RTCSessionDescriptionInit
        )
      );

      for (const s of signals) {
        if (s.signal_type === 'ice_candidate' && s.sender_id !== currentUser.id) {
          processedSignalIdsRef.current.add(s.id);
          await pc.addIceCandidate(
            new RTCIceCandidate(s.payload as unknown as RTCIceCandidateInit)
          );
        }
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await sendCallSignal(
        current.id,
        currentUser.id,
        partnerUser.id,
        'answer',
        answer as unknown as Record<string, unknown>
      );

      const connectedIso = new Date().toISOString();
      await updateCallRecord(current.id, {
        status: 'connected',
        connected_at: connectedIso,
      });

      setPhase('connected');
      startDurationTimer(connectedIso);
    } catch (err) {
      console.error('Accept call failed:', err);
      showNotice('Could not connect audio call.');
      await updateCallRecord(current.id, {
        status: 'missed',
        ended_at: new Date().toISOString(),
      });
      cleanupCallResources();
    }
  }, [
    cleanupCallResources,
    createPeerConnection,
    currentUser.id,
    onSetInCall,
    partnerUser.id,
    showNotice,
    startDurationTimer,
  ]);

  // Receiver declines incoming call
  const declineCall = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;

    tonePlayer.stop();
    await updateCallRecord(current.id, {
      status: 'declined',
      ended_at: new Date().toISOString(),
    });
    cleanupCallResources();
  }, [cleanupCallResources]);

  // Caller cancels before answer OR either user hangs up during active call
  const hangUp = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;

    const wasConnected =
      phaseRef.current === 'connected' || connectedAtMsRef.current !== null;

    if (wasConnected) {
      const dur =
        connectedAtMsRef.current !== null
          ? Math.max(0, Math.round((Date.now() - connectedAtMsRef.current) / 1000))
          : 0;
      await sendCallSignal(current.id, currentUser.id, partnerUser.id, 'hangup', {});
      await updateCallRecord(current.id, {
        status: 'completed',
        ended_at: new Date().toISOString(),
        duration_seconds: dur,
      });
    } else {
      await sendCallSignal(current.id, currentUser.id, partnerUser.id, 'hangup', {});
      await updateCallRecord(current.id, {
        status: 'cancelled',
        ended_at: new Date().toISOString(),
      });
    }

    cleanupCallResources();
  }, [cleanupCallResources, currentUser.id, partnerUser.id]);

  // Mute / Unmute local microphone track
  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }, [isMuted]);

  return {
    phase,
    activeCall,
    isMuted,
    durationSeconds,
    notice,
    remoteAudioRef,
    startCall,
    acceptCall,
    declineCall,
    hangUp,
    toggleMute,
    clearNotice: () => setNotice(null),
  };
}
