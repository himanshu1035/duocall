import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebRTCCall } from '../hooks/useWebRTCCall';
import { touchActiveSession } from '../services/authService';
import { fetchCallHistory } from '../services/callHistoryService';
import {
  subscribePresence,
  type PresenceSubscription,
} from '../services/presenceService';
import { isPushSupported, subscribeToWebPush } from '../services/pushService';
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
  const [showEnableNotifications, setShowEnableNotifications] = useState(
    () =>
      Boolean(import.meta.env.VITE_VAPID_PUBLIC_KEY) &&
      isPushSupported() &&
      Notification.permission === 'default'
  );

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

  useEffect(() => {
    const vapidConfigured = Boolean(import.meta.env.VITE_VAPID_PUBLIC_KEY);
    if (!vapidConfigured || !isPushSupported()) return;

    if (Notification.permission === 'granted') {
      void subscribeToWebPush(currentUser.id);
    }
  }, [currentUser.id]);

  const handleSetInCall = useCallback(async (inCall: boolean) => {
    if (presenceRef.current) {
      await presenceRef.current.setInCall(inCall);
    }
  }, []);

  const {
    phase,
    isMuted,
    durationSeconds,
    notice,
    remoteAudioRef,
    startCall,
    acceptCall,
    declineCall,
    hangUp,
    toggleMute,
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

  const handleEnableNotifications = async () => {
    const ok = await subscribeToWebPush(currentUser.id);
    if (ok || Notification.permission !== 'default') {
      setShowEnableNotifications(false);
    }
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
        showEnableNotifications={showEnableNotifications}
        onEnableNotifications={() => void handleEnableNotifications()}
        onStartCall={() => void startCall()}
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
          partner={partnerUser}
          isMuted={isMuted}
          durationSeconds={durationSeconds}
          onAccept={() => void acceptCall()}
          onDecline={() => void declineCall()}
          onHangUp={() => void hangUp()}
          onToggleMute={toggleMute}
        />
      )}
    </>
  );
}
