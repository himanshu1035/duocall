import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebRTCCall } from '../hooks/useWebRTCCall';
import { touchActiveSession } from '../services/authService';
import { fetchCallHistory } from '../services/callHistoryService';
import {
  subscribePresence,
  type PresenceSubscription,
} from '../services/presenceService';
import type { CallHistoryRecord, CallUser } from '../types/calling';
import { ActiveCallScreen } from './ActiveCallScreen';
import { CallHistorySheet } from './CallHistorySheet';
import { HomeScreen } from './HomeScreen';

interface AuthenticatedSpaceProps {
  currentUser: CallUser;
  partnerUser: CallUser;
  onLogout: () => Promise<void>;
}

export function AuthenticatedSpace({
  currentUser,
  partnerUser,
  onLogout,
}: AuthenticatedSpaceProps) {
  const [partnerOnline, setPartnerOnline] = useState(false);
  const [partnerInCall, setPartnerInCall] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRecords, setHistoryRecords] = useState<CallHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const presenceRef = useRef<PresenceSubscription | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const items = await fetchCallHistory();
      setHistoryRecords(items);
    } catch {
      // Non-fatal
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const sub = subscribePresence(
      currentUser.id,
      partnerUser.id,
      (online, inCall) => {
        setPartnerOnline(online);
        setPartnerInCall(inCall);
      }
    );
    presenceRef.current = sub;

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void touchActiveSession(currentUser.id);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      sub.unsubscribe();
      presenceRef.current = null;
    };
  }, [currentUser.id, partnerUser.id]);

  const handleSetInCall = useCallback(async (inCall: boolean) => {
    if (presenceRef.current) {
      await presenceRef.current.setInCall(inCall);
    }
  }, []);

  const {
    phase,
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
  } = useWebRTCCall({
    currentUser,
    partnerUser,
    partnerOnline,
    onSetInCall: handleSetInCall,
    onCallEnded: () => {
      void loadHistory();
    },
  });

  const handleOpenHistory = () => {
    setHistoryOpen(true);
    void loadHistory();
  };

  return (
    <>
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      <HomeScreen
        currentUser={currentUser}
        partnerUser={partnerUser}
        partnerOnline={partnerOnline}
        partnerInCall={partnerInCall}
        notice={notice}
        onStartAudioCall={() => void startCall('audio')}
        onStartVideoCall={() => void startCall('video')}
        onOpenHistory={handleOpenHistory}
        onLogout={() => void onLogout()}
      />

      <CallHistorySheet
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        records={historyRecords}
        currentUserId={currentUser.id}
        isLoading={historyLoading}
      />

      {phase !== 'idle' && (
        <ActiveCallScreen
          phase={phase}
          currentMode={currentMode}
          partner={partnerUser}
          isMuted={isMuted}
          isCameraOff={isCameraOff}
          remoteCameraOff={remoteCameraOff}
          facingMode={facingMode}
          durationSeconds={durationSeconds}
          connectionQuality={connectionQuality}
          videoUpgradeState={videoUpgradeState}
          audioOutputs={audioOutputs}
          selectedAudioOutputId={selectedAudioOutputId}
          localStream={localStream}
          remoteStream={remoteStream}
          onAccept={() => void acceptCall()}
          onDecline={() => void declineCall()}
          onHangUp={() => void hangUp()}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onSwitchCamera={() => void switchCamera()}
          onSelectAudioOutput={(id) => void selectAudioOutput(id)}
          onRequestVideoUpgrade={() => void requestVideoUpgrade()}
          onAcceptVideoUpgrade={() => void acceptVideoUpgrade()}
          onDeclineVideoUpgrade={declineVideoUpgrade}
          onDowngradeToAudio={() => void downgradeToAudio()}
        />
      )}
    </>
  );
}
