import type { RealtimeChannel } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '../lib/supabase';
import {
  createRingingCall,
  fetchCallSignals,
  sendCallSignal,
  updateCallRecord,
} from '../services/callHistoryService';
import type {
  ActiveCallPhase,
  AudioOutputDevice,
  CallHistoryRecord,
  CallSignalRecord,
  CallType,
  CallUser,
  CameraFacingMode,
  ConnectionQuality,
  VideoUpgradeState,
} from '../types/calling';
import {
  adaptVideoBitrate,
  measureConnectionQuality,
} from '../utils/connectionQuality';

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

function getMediaErrorMessage(err: unknown, needsVideo: boolean): string {
  const name = (err as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return needsVideo
      ? 'Camera and microphone permissions are required.'
      : 'Microphone permission is required to make calls.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return needsVideo
      ? 'Camera or microphone not found on this device.'
      : 'Microphone not found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera or microphone is already in use by another app.';
  }
  return needsVideo
    ? 'Could not access camera or microphone.'
    : 'Could not access microphone.';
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
  const [currentMode, setCurrentMode] = useState<CallType>('audio');
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [remoteCameraOff, setRemoteCameraOff] = useState(false);
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('user');
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('Good');
  const [videoUpgradeState, setVideoUpgradeState] = useState<VideoUpgradeState>('idle');
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputDevice[]>([]);
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState<string>('default');
  const [notice, setNotice] = useState<string | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const roomChannelRef = useRef<RealtimeChannel | null>(null);

  const phaseRef = useRef<ActiveCallPhase>('idle');
  const activeCallRef = useRef<CallHistoryRecord | null>(null);
  const currentModeRef = useRef<CallType>('audio');
  const connectedAtMsRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const qualityTimerRef = useRef<number | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());

  // Perfect negotiation refs
  const isPolite = currentUser.role === 'user_2';
  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);

  const onSetInCallRef = useRef(onSetInCall);
  const onCallEndedRef = useRef(onCallEnded);

  useEffect(() => {
    onSetInCallRef.current = onSetInCall;
    onCallEndedRef.current = onCallEnded;
  }, [onSetInCall, onCallEnded]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    currentModeRef.current = currentMode;
  }, [currentMode]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const refreshAudioOutputs = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || (idx === 0 ? 'Default Speaker' : `Audio Output ${idx + 1}`),
        }));
      setAudioOutputs(outputs);
    } catch {
      // enumerateDevices may be restricted
    }
  }, []);

  const cleanupCallResources = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (qualityTimerRef.current !== null) {
      window.clearInterval(qualityTimerRef.current);
      qualityTimerRef.current = null;
    }

    if (roomChannelRef.current) {
      const client = getSupabaseClient();
      void client.removeChannel(roomChannelRef.current);
      roomChannelRef.current = null;
    }

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onnegotiationneeded = null;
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
    makingOfferRef.current = false;
    ignoreOfferRef.current = false;

    setLocalStream(null);
    setRemoteStream(null);
    setIsMuted(false);
    setIsCameraOff(false);
    setRemoteCameraOff(false);
    setFacingMode('user');
    setConnectionQuality('Good');
    setVideoUpgradeState('idle');
    setDurationSeconds(0);
    setCurrentMode('audio');
    setActiveCall(null);
    setPhase('idle');
    void onSetInCallRef.current(false);
    onCallEndedRef.current();
  }, []);

  const broadcastEvent = useCallback((event: string, payload: Record<string, unknown> = {}) => {
    const ch = roomChannelRef.current;
    if (!ch) return;
    void ch.send({
      type: 'broadcast',
      event,
      payload: { senderId: currentUser.id, ...payload },
    });
  }, [currentUser.id]);

  const stopLocalVideoTracks = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    stream.getVideoTracks().forEach((track) => {
      track.stop();
      stream.removeTrack(track);
    });
    setLocalStream(new MediaStream(stream.getTracks()));
    setIsCameraOff(false);
    setFacingMode('user');
  }, []);

  const startDurationAndQualityTimers = useCallback((connectedIso?: string | null) => {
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

    if (qualityTimerRef.current !== null) {
      window.clearInterval(qualityTimerRef.current);
    }
    qualityTimerRef.current = window.setInterval(() => {
      const pc = pcRef.current;
      if (!pc) return;
      void measureConnectionQuality(pc).then((metrics) => {
        setConnectionQuality(metrics.quality);
        if (currentModeRef.current === 'video') {
          void adaptVideoBitrate(pc, metrics.quality);
        }
      });
    }, 2500);
  }, []);

  const addVideoTrackToConnection = useCallback(async (facing: CameraFacingMode = 'user') => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream) return;

    const camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    const videoTrack = camStream.getVideoTracks()[0];
    if (!videoTrack) throw new Error('No video track available');

    stream.addTrack(videoTrack);
    setLocalStream(new MediaStream(stream.getTracks()));
    setFacingMode(facing);
    setIsCameraOff(false);

    const existingVideoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (existingVideoSender) {
      await existingVideoSender.replaceTrack(videoTrack);
    } else {
      pc.addTrack(videoTrack, stream);
    }
  }, []);

  const joinCallRoomChannel = useCallback(
    (callId: string) => {
      const client = getSupabaseClient();
      if (roomChannelRef.current) {
        void client.removeChannel(roomChannelRef.current);
      }

      const ch = client.channel(`call-room-${callId}`, {
        config: { broadcast: { self: false } },
      });

      ch.on('broadcast', { event: 'video_upgrade_request' }, () => {
        if (phaseRef.current === 'connected' && currentModeRef.current === 'audio') {
          setVideoUpgradeState('incoming_request');
        }
      })
        .on('broadcast', { event: 'video_upgrade_accept' }, async () => {
          setVideoUpgradeState('idle');
          try {
            const stream = localStreamRef.current;
            const hasVideo = Boolean(stream && stream.getVideoTracks().length > 0);
            if (!hasVideo) {
              await addVideoTrackToConnection('user');
            }
            setCurrentMode('video');
            setRemoteCameraOff(false);
            const current = activeCallRef.current;
            if (current) {
              await updateCallRecord(current.id, {
                call_type: 'video',
                current_mode: 'video',
              });
            }
          } catch (err) {
            showNotice(getMediaErrorMessage(err, true));
          }
        })
        .on('broadcast', { event: 'video_upgrade_decline' }, () => {
          setVideoUpgradeState('idle');
          stopLocalVideoTracks();
          showNotice(`${partnerUser.display_name} declined video.`);
        })
        .on('broadcast', { event: 'video_downgrade' }, () => {
          stopLocalVideoTracks();
          setCurrentMode('audio');
          setVideoUpgradeState('idle');
          setRemoteCameraOff(false);
          if (remoteStreamRef.current) {
            remoteStreamRef.current.getVideoTracks().forEach((t) => {
              t.stop();
              remoteStreamRef.current?.removeTrack(t);
            });
            setRemoteStream(new MediaStream(remoteStreamRef.current.getTracks()));
          }
        })
        .on('broadcast', { event: 'camera_state' }, ({ payload }) => {
          if (payload && typeof payload.enabled === 'boolean') {
            setRemoteCameraOff(!payload.enabled);
          }
        })
        .on('broadcast', { event: 'call_hangup' }, () => {
          cleanupCallResources();
        })
        .subscribe();

      roomChannelRef.current = ch;
    },
    [
      addVideoTrackToConnection,
      cleanupCallResources,
      partnerUser.display_name,
      showNotice,
      stopLocalVideoTracks,
    ]
  );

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
        const track = event.track;
        let rStream = remoteStreamRef.current;
        if (!rStream) {
          rStream = new MediaStream();
          remoteStreamRef.current = rStream;
        }
        if (!rStream.getTracks().some((t) => t.id === track.id)) {
          rStream.addTrack(track);
        }
        setRemoteStream(new MediaStream(rStream.getTracks()));

        if (track.kind === 'audio' && remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = rStream;
          void remoteAudioRef.current.play().catch(() => {});
        }
      };

      // Perfect negotiation for live audio <-> video renegotiation
      pc.onnegotiationneeded = async () => {
        if (phaseRef.current !== 'connected') return;
        try {
          makingOfferRef.current = true;
          await pc.setLocalDescription();
          if (pc.localDescription) {
            await sendCallSignal(
              callId,
              currentUser.id,
              partnerUser.id,
              'offer',
              pc.localDescription.toJSON() as unknown as Record<string, unknown>
            );
          }
        } catch (err) {
          console.warn('Renegotiation error:', err);
        } finally {
          makingOfferRef.current = false;
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (
          pc.iceConnectionState === 'disconnected' ||
          pc.iceConnectionState === 'checking'
        ) {
          setConnectionQuality('Reconnecting');
        } else if (
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed'
        ) {
          setConnectionQuality('Good');
        }
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'connected') {
          if (timeoutRef.current !== null) {
            window.clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }
          if (phaseRef.current !== 'connected') {
            setPhase('connected');
            startDurationAndQualityTimers();
          }
        } else if (state === 'failed') {
          showNotice('Connection failed.');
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
    [
      cleanupCallResources,
      currentUser.id,
      partnerUser.id,
      showNotice,
      startDurationAndQualityTimers,
    ]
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
        if (signal.signal_type === 'offer') {
          const offerDesc = signal.payload as unknown as RTCSessionDescriptionInit;
          const offerCollision =
            makingOfferRef.current || pc.signalingState !== 'stable';
          ignoreOfferRef.current = !isPolite && offerCollision;
          if (ignoreOfferRef.current) return;

          await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));
          await flushPendingIce(pc);
          await pc.setLocalDescription();
          if (pc.localDescription) {
            await sendCallSignal(
              current.id,
              currentUser.id,
              partnerUser.id,
              'answer',
              pc.localDescription.toJSON() as unknown as Record<string, unknown>
            );
          }
        } else if (signal.signal_type === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(
              new RTCSessionDescription(
                signal.payload as unknown as RTCSessionDescriptionInit
              )
            );
            await flushPendingIce(pc);
            if (timeoutRef.current !== null) {
              window.clearTimeout(timeoutRef.current);
              timeoutRef.current = null;
            }
            if (phaseRef.current !== 'connected') {
              setPhase('connected');
              startDurationAndQualityTimers();
            }
          }
        } else if (signal.signal_type === 'ice_candidate') {
          const candidate = signal.payload as unknown as RTCIceCandidateInit;
          try {
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(candidate));
            } else {
              pendingIceRef.current.push(candidate);
            }
          } catch (err) {
            if (!ignoreOfferRef.current) throw err;
          }
        }
      } catch (err) {
        console.error('Signal handling error:', err);
      }
    },
    [
      cleanupCallResources,
      currentUser.id,
      flushPendingIce,
      isPolite,
      partnerUser.id,
      startDurationAndQualityTimers,
    ]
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
              setCurrentMode(record.call_type || 'audio');
              setPhase('incoming_ringing');
              joinCallRoomChannel(record.id);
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
  }, [
    cleanupCallResources,
    currentUser.id,
    handleIncomingSignal,
    joinCallRoomChannel,
    partnerUser.display_name,
    showNotice,
  ]);

  // Initiate Audio or Video Call
  const startCall = useCallback(
    async (callType: CallType = 'audio') => {
      if (phaseRef.current !== 'idle') return;
      if (!navigator.onLine) {
        showNotice('You are offline. Connect to the internet to call.');
        return;
      }

      const needsVideo = callType === 'video';
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: needsVideo
            ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
        });
      } catch (err) {
        showNotice(getMediaErrorMessage(err, needsVideo));
        return;
      }

      try {
        localStreamRef.current = stream;
        setLocalStream(stream);
        setCurrentMode(callType);
        setFacingMode('user');
        setIsCameraOff(false);
        void refreshAudioOutputs();

        const callRecord = await createRingingCall(
          currentUser.id,
          partnerUser.id,
          callType
        );
        setActiveCall(callRecord);
        activeCallRef.current = callRecord;
        setPhase('outgoing_ringing');
        await onSetInCallRef.current(true);
        joinCallRoomChannel(callRecord.id);

        if (!partnerOnline) {
          showNotice(`${partnerUser.display_name} is offline.`);
        }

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
    },
    [
      cleanupCallResources,
      createPeerConnection,
      currentUser.id,
      joinCallRoomChannel,
      partnerOnline,
      partnerUser.display_name,
      partnerUser.id,
      refreshAudioOutputs,
      showNotice,
    ]
  );

  // Accept Incoming Audio or Video Call
  const acceptCall = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current || phaseRef.current !== 'incoming_ringing') return;

    const needsVideo = current.call_type === 'video';
    setPhase('connecting');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: needsVideo
          ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
          : false,
      });
    } catch (err) {
      showNotice(getMediaErrorMessage(err, needsVideo));
      await updateCallRecord(current.id, {
        status: 'declined',
        ended_at: new Date().toISOString(),
      });
      cleanupCallResources();
      return;
    }

    try {
      localStreamRef.current = stream;
      setLocalStream(stream);
      setCurrentMode(current.call_type || 'audio');
      setFacingMode('user');
      setIsCameraOff(false);
      void refreshAudioOutputs();
      await onSetInCallRef.current(true);

      const pc = createPeerConnection(current.id, stream);

      let signals = await fetchCallSignals(current.id);
      let offerSignal = signals.find((s) => s.signal_type === 'offer');
      if (!offerSignal) {
        for (let attempt = 0; attempt < 20; attempt++) {
          await new Promise((r) => setTimeout(r, 150));
          signals = await fetchCallSignals(current.id);
          offerSignal = signals.find((s) => s.signal_type === 'offer');
          if (offerSignal) break;
        }
      }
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
      startDurationAndQualityTimers(connectedIso);
    } catch (err) {
      console.error('Accept call failed:', err);
      showNotice('Could not connect call.');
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
    partnerUser.id,
    refreshAudioOutputs,
    showNotice,
    startDurationAndQualityTimers,
  ]);

  const declineCall = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;

    await updateCallRecord(current.id, {
      status: 'declined',
      ended_at: new Date().toISOString(),
    });
    cleanupCallResources();
  }, [cleanupCallResources]);

  const hangUp = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;

    const wasConnected =
      phaseRef.current === 'connected' || connectedAtMsRef.current !== null;

    broadcastEvent('call_hangup');
    await sendCallSignal(current.id, currentUser.id, partnerUser.id, 'hangup', {});

    if (wasConnected) {
      const dur =
        connectedAtMsRef.current !== null
          ? Math.max(0, Math.round((Date.now() - connectedAtMsRef.current) / 1000))
          : 0;
      await updateCallRecord(current.id, {
        status: 'completed',
        ended_at: new Date().toISOString(),
        duration_seconds: dur,
      });
    } else {
      await updateCallRecord(current.id, {
        status: 'cancelled',
        ended_at: new Date().toISOString(),
      });
    }

    cleanupCallResources();
  }, [broadcastEvent, cleanupCallResources, currentUser.id, partnerUser.id]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }, [isMuted]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !isCameraOff;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !nextOff;
    });
    setIsCameraOff(nextOff);
    broadcastEvent('camera_state', { enabled: !nextOff });
  }, [broadcastEvent, isCameraOff]);

  const switchCamera = useCallback(async () => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream || currentModeRef.current !== 'video') return;

    const nextFacing: CameraFacingMode = facingMode === 'user' ? 'environment' : 'user';
    const currentVideoTracks = stream.getVideoTracks();

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      }).catch(() =>
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextFacing },
          audio: false,
        })
      );

      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) throw new Error('Could not switch camera');

      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(newTrack);
      } else {
        pc.addTrack(newTrack, stream);
      }

      currentVideoTracks.forEach((t) => {
        t.stop();
        stream.removeTrack(t);
      });
      stream.addTrack(newTrack);
      newTrack.enabled = !isCameraOff;
      setLocalStream(new MediaStream(stream.getTracks()));
      setFacingMode(nextFacing);
    } catch {
      showNotice('Could not switch camera on this device.');
    }
  }, [facingMode, isCameraOff, showNotice]);

  const selectAudioOutput = useCallback(
    async (deviceId: string) => {
      const audioEl = remoteAudioRef.current as
        | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
        | null;
      if (audioEl && typeof audioEl.setSinkId === 'function') {
        try {
          await audioEl.setSinkId(deviceId);
          setSelectedAudioOutputId(deviceId);
        } catch {
          showNotice('Could not switch audio output.');
        }
      }
    },
    [showNotice]
  );

  // Audio -> Video Upgrade
  const requestVideoUpgrade = useCallback(async () => {
    if (phaseRef.current !== 'connected' || currentModeRef.current !== 'audio') return;
    try {
      // Pre-check camera permission so requester is ready
      const testCam = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      testCam.getTracks().forEach((t) => t.stop());

      setVideoUpgradeState('outgoing_request');
      broadcastEvent('video_upgrade_request');
    } catch (err) {
      showNotice(getMediaErrorMessage(err, true));
    }
  }, [broadcastEvent, showNotice]);

  const acceptVideoUpgrade = useCallback(async () => {
    if (phaseRef.current !== 'connected') return;
    try {
      await addVideoTrackToConnection('user');
      setVideoUpgradeState('idle');
      setCurrentMode('video');
      setRemoteCameraOff(false);
      broadcastEvent('video_upgrade_accept');

      const current = activeCallRef.current;
      if (current) {
        await updateCallRecord(current.id, {
          call_type: 'video',
          current_mode: 'video',
        });
      }
    } catch (err) {
      setVideoUpgradeState('idle');
      broadcastEvent('video_upgrade_decline');
      showNotice(getMediaErrorMessage(err, true));
    }
  }, [addVideoTrackToConnection, broadcastEvent, showNotice]);

  const declineVideoUpgrade = useCallback(() => {
    setVideoUpgradeState('idle');
    broadcastEvent('video_upgrade_decline');
  }, [broadcastEvent]);

  // Video -> Audio Downgrade
  const downgradeToAudio = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || phaseRef.current !== 'connected' || currentModeRef.current !== 'video') {
      return;
    }

    const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (videoSender) {
      pc.removeTrack(videoSender);
    }

    stopLocalVideoTracks();
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getVideoTracks().forEach((t) => {
        t.stop();
        remoteStreamRef.current?.removeTrack(t);
      });
      setRemoteStream(new MediaStream(remoteStreamRef.current.getTracks()));
    }

    setCurrentMode('audio');
    setRemoteCameraOff(false);
    broadcastEvent('video_downgrade');

    const current = activeCallRef.current;
    if (current) {
      await updateCallRecord(current.id, { current_mode: 'audio' });
    }
  }, [broadcastEvent, stopLocalVideoTracks]);

  return {
    phase,
    activeCall,
    currentMode,
    isMuted,
    isCameraOff,
    remoteCameraOff,
    facingMode,
    durationSeconds,
    connectionQuality,
    videoUpgradeState,
    audioOutputs,
    selectedAudioOutputId,
    localStream,
    remoteStream,
    notice,
    remoteAudioRef,
    startCall,
    acceptCall,
    declineCall,
    hangUp,
    toggleMute,
    toggleCamera,
    switchCamera,
    selectAudioOutput,
    requestVideoUpgrade,
    acceptVideoUpgrade,
    declineVideoUpgrade,
    downgradeToAudio,
    clearNotice: () => setNotice(null),
  };
}
