import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, ConnectedPeer, RtcSignalPayload } from '../types/sync';
import type { ConnectionStatus } from './useRoomSync';

function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  // Optional TURN relay for school networks that block direct device-to-device traffic.
  const turnUrl = import.meta.env.VITE_TURN_URL as string | undefined;
  if (turnUrl) {
    servers.push({
      urls: turnUrl.split(',').map((u) => u.trim()).filter(Boolean),
      username: import.meta.env.VITE_TURN_USERNAME as string | undefined,
      credential: import.meta.env.VITE_TURN_CREDENTIAL as string | undefined,
    });
  }
  return servers;
}

const ICE_SERVERS: RTCIceServer[] = buildIceServers();

interface UseWebRtcMirrorOptions {
  role: 'tablet' | 'board';
  clientId: string;
  peers: ConnectedPeer[];
  screenShareActive: boolean;
  screenShareSenderId: string | null;
  sendMessage: (msg: ClientMessage) => void;
  connectionStatus?: ConnectionStatus;
}

export function useWebRtcMirror({
  role,
  clientId,
  screenShareActive,
  screenShareSenderId,
  sendMessage,
  connectionStatus,
}: UseWebRtcMirrorOptions) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [activeMode, setActiveMode] = useState<'screen' | 'camera' | null>(null);
  const [rtcError, setRtcError] = useState<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  const closeConnection = useCallback((peerId: string) => {
    const pc = peerConnectionsRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      peerConnectionsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
  }, []);

  const closeAllConnections = useCallback(() => {
    for (const peerId of Array.from(peerConnectionsRef.current.keys())) {
      closeConnection(peerId);
    }
  }, [closeConnection]);

  const stopLocalShare = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setActiveMode(null);
    closeAllConnections();
    sendMessageRef.current({ type: 'rtc:status', active: false, mode: null });
  }, [closeAllConnections]);

  const createOfferForPeer = useCallback(
    async (targetPeerId: string) => {
      const stream = localStreamRef.current;
      if (!stream) return;

      closeConnection(targetPeerId);

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      peerConnectionsRef.current.set(targetPeerId, pc);

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendMessageRef.current({
            type: 'rtc:signal',
            targetId: targetPeerId,
            signal: { type: 'ice', candidate: event.candidate.toJSON() },
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendMessageRef.current({
        type: 'rtc:signal',
        targetId: targetPeerId,
        signal: { type: 'offer', sdp: offer },
      });
    },
    [closeConnection]
  );

  const startScreenShare = useCallback(async () => {
    setRtcError(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setRtcError(
        'iPad Safari tarayıcısı sistem ekranı paylaşımına izin vermemektedir. Bunun yerine PDF/Kitap açabilir veya Belge Kamerası ile fiziksel kitabınızı canlı yansıtabilirsiniz.'
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: false,
      });

      stopLocalShare();
      localStreamRef.current = stream;
      setLocalStream(stream);
      setActiveMode('screen');

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopLocalShare();
        };
      }

      // Viewers receive the status broadcast and request their own offer
      // (rtc:request-offer). Sending offers here as well produced two competing
      // offers per viewer and broke the connection.
      sendMessageRef.current({ type: 'rtc:status', active: true, mode: 'screen' });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setRtcError('Ekran paylaşımı iptal edildi.');
      } else {
        setRtcError('Ekran paylaşımı başlatılamadı. Belge kamerasını veya PDF yüklemeyi deneyebilirsiniz.');
      }
      return false;
    }
  }, [stopLocalShare]);

  const startCameraShare = useCallback(async () => {
    setRtcError(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setRtcError(
        window.isSecureContext
          ? 'Bu cihazda kamera erişimi desteklenmiyor.'
          : 'Canlı kamera yalnızca güvenli adreste açılır. Tahtadaki "QR Göster" penceresinde yazan https adresini açın ya da "Sayfa Çek" ile fotoğraf gönderin.'
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      stopLocalShare();
      localStreamRef.current = stream;
      setLocalStream(stream);
      setActiveMode('camera');

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopLocalShare();
        };
      }

      sendMessageRef.current({ type: 'rtc:status', active: true, mode: 'camera' });
      return true;
    } catch {
      setRtcError('Kamera izni alınamadı. Lütfen tarayıcı ayarlarından kamera erişimine izin verin.');
      return false;
    }
  }, [stopLocalShare]);

  const handleRtcRequestOffer = useCallback(
    (requesterId: string) => {
      if (localStreamRef.current) {
        createOfferForPeer(requesterId).catch((err) => {
          console.warn('WebRTC offer failed:', err);
        });
      }
    },
    [createOfferForPeer]
  );

  const handleRtcSignal = useCallback(
    async (senderId: string, signal: RtcSignalPayload) => {
      if (signal.type === 'offer' && signal.sdp) {
        closeConnection(senderId);
        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        peerConnectionsRef.current.set(senderId, pc);

        pc.ontrack = (event) => {
          const [stream] = event.streams;
          if (stream) {
            setRemoteStream(stream);
          }
        };

        // If the link dies, drop the frozen picture so a fresh offer is requested.
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            if (peerConnectionsRef.current.get(senderId) === pc) {
              closeConnection(senderId);
              setRemoteStream(null);
            }
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendMessageRef.current({
              type: 'rtc:signal',
              targetId: senderId,
              signal: { type: 'ice', candidate: event.candidate.toJSON() },
            });
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        const queued = pendingIceRef.current.get(senderId) || [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        pendingIceRef.current.delete(senderId);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendMessageRef.current({
          type: 'rtc:signal',
          targetId: senderId,
          signal: { type: 'answer', sdp: answer },
        });
      } else if (signal.type === 'answer' && signal.sdp) {
        const pc = peerConnectionsRef.current.get(senderId);
        // Ignore stale answers for an offer that was already replaced or answered.
        if (pc && pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          const queued = pendingIceRef.current.get(senderId) || [];
          for (const cand of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          pendingIceRef.current.delete(senderId);
        }
      } else if (signal.type === 'ice' && signal.candidate) {
        const pc = peerConnectionsRef.current.get(senderId);
        if (pc && pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
        } else {
          const list = pendingIceRef.current.get(senderId) || [];
          list.push(signal.candidate);
          pendingIceRef.current.set(senderId, list);
        }
      }
    },
    [closeConnection]
  );

  // If viewer joins while someone is already sharing screen/camera, request an offer
  useEffect(() => {
    if (!screenShareActive) {
      setRemoteStream(null);
      if (!localStreamRef.current) {
        closeAllConnections();
      }
      return;
    }

    if (screenShareSenderId && screenShareSenderId !== clientId && !remoteStream) {
      sendMessageRef.current({ type: 'rtc:request-offer', targetId: screenShareSenderId });
    }
  }, [screenShareActive, screenShareSenderId, clientId, remoteStream, closeAllConnections]);

  // After the room connection comes back, the server may have ended our share when the
  // old connection dropped. Announce it again; viewers whose video still plays keep it,
  // the others ask for a fresh offer.
  const previousStatusRef = useRef(connectionStatus);
  useEffect(() => {
    const previous = previousStatusRef.current;
    previousStatusRef.current = connectionStatus;
    if (connectionStatus !== 'connected' || previous !== 'reconnecting') return;
    if (localStreamRef.current && activeMode) {
      sendMessageRef.current({ type: 'rtc:status', active: true, mode: activeMode });
    }
  }, [connectionStatus, activeMode]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      closeAllConnections();
    };
  }, [closeAllConnections]);

  return {
    localStream,
    remoteStream,
    activeMode,
    rtcError,
    clearRtcError: () => setRtcError(null),
    startScreenShare,
    startCameraShare,
    stopLocalShare,
    handleRtcSignal,
    handleRtcRequestOffer,
  };
}
