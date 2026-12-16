import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, ConnectedPeer, RtcSignalPayload } from '../types/sync';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

interface UseWebRtcMirrorOptions {
  role: 'tablet' | 'board';
  clientId: string;
  peers: ConnectedPeer[];
  screenShareActive: boolean;
  screenShareSenderId: string | null;
  sendMessage: (msg: ClientMessage) => void;
}

export function useWebRtcMirror({
  role,
  clientId,
  peers,
  screenShareActive,
  screenShareSenderId,
  sendMessage,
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

      sendMessageRef.current({ type: 'rtc:status', active: true, mode: 'screen' });

      // Offer to all currently connected viewers
      for (const peer of peers) {
        if (peer.clientId !== clientId) {
          void createOfferForPeer(peer.clientId);
        }
      }
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setRtcError('Ekran paylaşımı iptal edildi.');
      } else {
        setRtcError('Ekran paylaşımı başlatılamadı. Belge kamerasını veya PDF yüklemeyi deneyebilirsiniz.');
      }
      return false;
    }
  }, [clientId, createOfferForPeer, peers, stopLocalShare]);

  const startCameraShare = useCallback(async () => {
    setRtcError(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setRtcError('Bu cihazda kamera erişimi desteklenmiyor.');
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

      for (const peer of peers) {
        if (peer.clientId !== clientId) {
          void createOfferForPeer(peer.clientId);
        }
      }
      return true;
    } catch {
      setRtcError('Kamera izni alınamadı. Lütfen tarayıcı ayarlarından kamera erişimine izin verin.');
      return false;
    }
  }, [clientId, createOfferForPeer, peers, stopLocalShare]);

  const handleRtcRequestOffer = useCallback(
    (requesterId: string) => {
      if (localStreamRef.current) {
        void createOfferForPeer(requesterId);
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
        if (pc) {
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
