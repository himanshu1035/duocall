import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  ActiveCallPhase,
  AudioOutputDevice,
  CallType,
  CallUser,
  CameraFacingMode,
  ConnectionQuality,
  VideoUpgradeState,
} from '../types/calling';
import { formatLiveTimer } from '../utils/formatters';

interface ActiveCallScreenProps {
  phase: Exclude<ActiveCallPhase, 'idle'>;
  currentMode: CallType;
  partner: CallUser;
  isMuted: boolean;
  isCameraOff: boolean;
  remoteCameraOff: boolean;
  facingMode: CameraFacingMode;
  durationSeconds: number;
  connectionQuality: ConnectionQuality;
  videoUpgradeState: VideoUpgradeState;
  audioOutputs: AudioOutputDevice[];
  selectedAudioOutputId: string;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onAccept: () => void;
  onDecline: () => void;
  onHangUp: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onSelectAudioOutput: (deviceId: string) => void;
  onRequestVideoUpgrade: () => void;
  onAcceptVideoUpgrade: () => void;
  onDeclineVideoUpgrade: () => void;
  onDowngradeToAudio: () => void;
}

const QUALITY_DOT_COLORS: Record<ConnectionQuality, string> = {
  Good: 'bg-emerald-400',
  Fair: 'bg-amber-400',
  Poor: 'bg-rose-400',
  Reconnecting: 'bg-amber-400 animate-pulse',
};

export function ActiveCallScreen({
  phase,
  currentMode,
  partner,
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
  onAccept,
  onDecline,
  onHangUp,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
  onSelectAudioOutput,
  onRequestVideoUpgrade,
  onAcceptVideoUpgrade,
  onDeclineVideoUpgrade,
  onDowngradeToAudio,
}: ActiveCallScreenProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const [showAudioMenu, setShowAudioMenu] = useState(false);

  // Draggable PiP offset (relative to top-right default position)
  const [pipOffset, setPipOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, currentMode, phase, isCameraOff]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, currentMode, phase]);

  const isIncoming = phase === 'incoming_ringing';
  const isConnected = phase === 'connected';
  const isRinging = phase === 'incoming_ringing' || phase === 'outgoing_ringing';
  const isVideoUi =
    currentMode === 'video' &&
    (phase === 'connected' || phase === 'outgoing_ringing' || phase === 'connecting');

  const hasRemoteVideo = Boolean(
    remoteStream &&
      remoteStream.getVideoTracks().some((t) => t.readyState === 'live') &&
      !remoteCameraOff
  );

  const handlePipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pipOffset.x,
      origY: pipOffset.y,
    };
  };

  const handlePipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPipOffset({
      x: Math.max(-220, Math.min(24, dragRef.current.origX + dx)),
      y: Math.max(-24, Math.min(340, dragRef.current.origY + dy)),
    });
  };

  const handlePipPointerUp = () => {
    dragRef.current.active = false;
  };

  // Full-screen Video Call UI
  if (isVideoUi) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col justify-between overflow-hidden bg-zinc-950 text-white">
        {/* Main Full-Screen Remote Video (NEVER mirrored) */}
        <div className="absolute inset-0">
          {hasRemoteVideo ? (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-zinc-900">
              <div className="flex h-24 w-24 items-center justify-center rounded-full bg-zinc-800 ring-1 ring-white/10">
                <span className="text-3xl font-semibold text-zinc-200">
                  {partner.display_name.charAt(0).toUpperCase()}
                </span>
              </div>
              <p className="mt-4 text-base font-medium text-zinc-200">
                {partner.display_name}
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                {phase === 'outgoing_ringing'
                  ? 'Calling...'
                  : phase === 'connecting'
                    ? 'Connecting...'
                    : 'Camera is off'}
              </p>
            </div>
          )}
        </div>

        {/* Top Bar: Partner Name, Duration & Connection Quality */}
        <div className="relative z-10 flex items-center justify-between bg-gradient-to-b from-black/65 via-black/30 to-transparent px-5 pb-8 pt-6">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-white">
              {partner.display_name}
            </h2>
            <p className="mt-0.5 text-xs font-medium tabular-nums text-white/80">
              {isConnected
                ? formatLiveTimer(durationSeconds)
                : phase === 'outgoing_ringing'
                  ? 'Ringing...'
                  : 'Connecting...'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 backdrop-blur-md ring-1 ring-white/15">
            <span
              className={`h-2 w-2 rounded-full ${QUALITY_DOT_COLORS[connectionQuality]}`}
            />
            <span className="text-[11px] font-medium text-white/90">
              {connectionQuality}
            </span>
          </div>
        </div>

        {/* Draggable Local Camera PiP */}
        <div
          onPointerDown={handlePipPointerDown}
          onPointerMove={handlePipPointerMove}
          onPointerUp={handlePipPointerUp}
          style={{
            transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)`,
            touchAction: 'none',
          }}
          className="absolute right-4 top-20 z-20 h-40 w-28 cursor-grab overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl ring-1 ring-white/20 active:cursor-grabbing sm:h-44 sm:w-32"
        >
          {localStream && !isCameraOff ? (
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              style={{
                transform: facingMode === 'user' ? 'scaleX(-1)' : 'none',
              }}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-zinc-800 px-2 text-center">
              <VideoOff className="h-5 w-5 text-zinc-400" strokeWidth={1.75} />
              <span className="mt-1.5 text-[10px] text-zinc-400">Camera off</span>
            </div>
          )}
        </div>

        {/* Audio Output Selector Popover */}
        {showAudioMenu && audioOutputs.length > 0 && (
          <div className="relative z-30 mx-auto mb-2 w-64 rounded-2xl bg-zinc-900/95 p-2 shadow-xl ring-1 ring-white/15 backdrop-blur-md">
            <p className="px-2.5 py-1 text-[11px] font-medium text-zinc-400">
              Audio Output
            </p>
            {audioOutputs.map((dev) => (
              <button
                key={dev.deviceId}
                type="button"
                onClick={() => {
                  onSelectAudioOutput(dev.deviceId);
                  setShowAudioMenu(false);
                }}
                className={`w-full rounded-xl px-2.5 py-2 text-left text-xs transition ${
                  selectedAudioOutputId === dev.deviceId
                    ? 'bg-white/15 font-medium text-white'
                    : 'text-zinc-300 hover:bg-white/10'
                }`}
              >
                {dev.label}
              </button>
            ))}
          </div>
        )}

        {/* Bottom Dark Translucent Controls */}
        <div className="relative z-10 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-4 pb-8 pt-10">
          <div className="mx-auto flex max-w-md items-center justify-around gap-2 rounded-3xl bg-black/45 px-3 py-3 backdrop-blur-md ring-1 ring-white/10">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-12 w-12 items-center justify-center rounded-full transition active:scale-95 ${
                isMuted
                  ? 'bg-white text-zinc-900'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {isMuted ? (
                <MicOff className="h-5 w-5" strokeWidth={2} />
              ) : (
                <Mic className="h-5 w-5" strokeWidth={2} />
              )}
            </button>

            <button
              type="button"
              onClick={onToggleCamera}
              aria-label={isCameraOff ? 'Turn camera on' : 'Turn camera off'}
              className={`flex h-12 w-12 items-center justify-center rounded-full transition active:scale-95 ${
                isCameraOff
                  ? 'bg-white text-zinc-900'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {isCameraOff ? (
                <VideoOff className="h-5 w-5" strokeWidth={2} />
              ) : (
                <Video className="h-5 w-5" strokeWidth={2} />
              )}
            </button>

            <button
              type="button"
              onClick={onSwitchCamera}
              aria-label="Switch camera"
              title="Switch front/rear camera"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 active:scale-95"
            >
              <SwitchCamera className="h-5 w-5" strokeWidth={2} />
            </button>

            {audioOutputs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAudioMenu((v) => !v)}
                aria-label="Select audio output"
                title="Speaker / Bluetooth"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 active:scale-95"
              >
                <Volume2 className="h-5 w-5" strokeWidth={2} />
              </button>
            )}

            {isConnected && (
              <button
                type="button"
                onClick={onDowngradeToAudio}
                aria-label="Switch to audio only"
                title="Audio Only"
                className="flex h-12 items-center justify-center rounded-full bg-white/15 px-3 text-xs font-medium text-white transition hover:bg-white/25 active:scale-95"
              >
                Audio
              </button>
            )}

            <button
              type="button"
              onClick={onHangUp}
              aria-label="Hang up"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg shadow-rose-500/30 transition hover:bg-rose-600 active:scale-95"
            >
              <PhoneOff className="h-5 w-5" strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Incoming Call Screen (Audio or Video) + Active Audio Call UI
  const statusText =
    phase === 'incoming_ringing'
      ? currentMode === 'video'
        ? 'Incoming Video Call'
        : 'Incoming Audio Call'
      : phase === 'outgoing_ringing'
        ? 'Ringing...'
        : phase === 'connecting'
          ? 'Connecting...'
          : formatLiveTimer(durationSeconds);

  return (
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-between bg-zinc-50 px-6 py-14">
      <div className="flex flex-col items-center pt-6">
        <div className="relative flex h-24 w-24 items-center justify-center">
          {isRinging && (
            <span className="animate-call-ring absolute inset-0 rounded-full bg-emerald-500/20" />
          )}
          <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-zinc-200/80">
            <span className="text-2xl font-semibold text-zinc-800">
              {partner.display_name.charAt(0).toUpperCase()}
            </span>
          </div>
        </div>

        <h2 className="mt-6 text-xl font-semibold tracking-tight text-zinc-900">
          {partner.display_name}
        </h2>
        <p
          className={`mt-2 text-sm font-medium ${
            isConnected ? 'tabular-nums text-emerald-600' : 'text-zinc-500'
          }`}
        >
          {statusText}
        </p>

        {isConnected && (
          <div className="mt-3 flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 shadow-xs ring-1 ring-zinc-200/70">
            <span
              className={`h-2 w-2 rounded-full ${QUALITY_DOT_COLORS[connectionQuality]}`}
            />
            <span className="text-[11px] font-medium text-zinc-600">
              {connectionQuality}
            </span>
          </div>
        )}
      </div>

      {/* Incoming Video Upgrade Prompt */}
      {isConnected && videoUpgradeState === 'incoming_request' && (
        <div className="w-full max-w-xs rounded-2xl bg-white p-4 text-center shadow-lg ring-1 ring-zinc-200/80">
          <p className="text-sm font-medium text-zinc-900">
            {partner.display_name} wants to switch to video
          </p>
          <div className="mt-3.5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={onDeclineVideoUpgrade}
              className="rounded-full bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-200 active:scale-95"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={onAcceptVideoUpgrade}
              className="rounded-full bg-emerald-500 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-emerald-600 active:scale-95"
            >
              Accept Video
            </button>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="pb-6">
        {isIncoming ? (
          <div className="flex items-center gap-12">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onDecline}
                aria-label="Decline call"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/20 transition hover:bg-rose-600 active:scale-95"
              >
                <PhoneOff className="h-6 w-6" strokeWidth={2} />
              </button>
              <span className="text-xs text-zinc-500">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onAccept}
                aria-label="Accept call"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-md shadow-emerald-500/25 transition hover:bg-emerald-600 active:scale-95"
              >
                {currentMode === 'video' ? (
                  <Video className="h-6 w-6" strokeWidth={2} />
                ) : (
                  <Phone className="h-6 w-6" strokeWidth={2} />
                )}
              </button>
              <span className="text-xs text-zinc-500">Accept</span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-8">
            {isConnected && (
              <>
                <div className="flex flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                    className={`flex h-14 w-14 items-center justify-center rounded-full shadow-sm ring-1 transition active:scale-95 ${
                      isMuted
                        ? 'bg-zinc-900 text-white ring-zinc-900'
                        : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    {isMuted ? (
                      <MicOff className="h-5 w-5" strokeWidth={2} />
                    ) : (
                      <Mic className="h-5 w-5" strokeWidth={2} />
                    )}
                  </button>
                  <span className="text-xs text-zinc-500">
                    {isMuted ? 'Unmute' : 'Mute'}
                  </span>
                </div>

                <div className="flex flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={onRequestVideoUpgrade}
                    disabled={videoUpgradeState === 'outgoing_request'}
                    aria-label="Switch to video call"
                    className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-zinc-700 shadow-sm ring-1 ring-zinc-200 transition hover:bg-zinc-100 active:scale-95 disabled:opacity-50"
                  >
                    <Video className="h-5 w-5" strokeWidth={2} />
                  </button>
                  <span className="text-xs text-zinc-500">
                    {videoUpgradeState === 'outgoing_request' ? 'Waiting...' : 'Video'}
                  </span>
                </div>
              </>
            )}

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onHangUp}
                aria-label="Hang up"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/20 transition hover:bg-rose-600 active:scale-95"
              >
                <PhoneOff className="h-6 w-6" strokeWidth={2} />
              </button>
              <span className="text-xs text-zinc-500">
                {phase === 'outgoing_ringing' ? 'Cancel' : 'End'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
