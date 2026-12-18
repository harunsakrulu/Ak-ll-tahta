export type PeerRole = 'tablet' | 'board';

export type BoardBackground = 'white' | 'grid' | 'lined' | 'dotted' | 'chalkboard';

export type DrawTool =
  | 'pen'
  | 'highlighter'
  | 'laser'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'eraser'
  | 'pan';

export type StrokeTool = 'pen' | 'highlighter' | 'line' | 'arrow' | 'rect' | 'ellipse';

export interface StrokePoint {
  x: number;
  y: number;
  p?: number;
}

export interface Stroke {
  id: string;
  page: number;
  tool: StrokeTool;
  color: string;
  width: number;
  opacity: number;
  points: StrokePoint[];
  authorId: string;
}

export type DocumentKind =
  | 'whiteboard'
  | 'sample-book'
  | 'pdf'
  | 'image'
  | 'gallery'
  | 'web-zbook';

export interface RoomDocument {
  id: string;
  kind: DocumentKind;
  name: string;
  pageCount: number;
  aspectRatio: number;
  fileUrl?: string;
  pageUrls?: string[];
  webUrl?: string;
  mimeType?: string;
  pageAspectRatios?: Record<number, number>;
}

export interface ViewportState {
  zoom: number;
  panX: number;
  panY: number;
  locked: boolean;
}

export interface ConnectedPeer {
  clientId: string;
  role: PeerRole;
  deviceLabel: string;
  connectedAt: number;
}

export interface LaserPointer {
  x: number;
  y: number;
  page: number;
  color: string;
  senderId: string;
  timestamp: number;
}

export interface RoomState {
  roomCode: string;
  document: RoomDocument;
  currentPage: number;
  background: BoardBackground;
  strokesByPage: Record<number, Stroke[]>;
  viewport: ViewportState;
  boardCanDraw: boolean;
  peers: ConnectedPeer[];
  screenShareActive: boolean;
  screenShareSenderId: string | null;
  screenShareMode: 'screen' | 'camera' | null;
}

export interface RtcSignalPayload {
  type: 'offer' | 'answer' | 'ice';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export type ClientMessage =
  | {
      type: 'join';
      roomCode: string;
      role: PeerRole;
      deviceLabel: string;
      /** Id and secret the server gave this device earlier; lets it back in without approval. */
      auth?: DeviceCredentials;
      /** Owner key of the room, held by whoever created it (e.g. the board app). */
      ownerKey?: string;
      /** One-time token from the board's QR code. */
      pairToken?: string;
    }
  | { type: 'auth:decide'; requestId: string; accept: boolean }
  | { type: 'auth:revoke'; clientId: string }
  | { type: 'stroke:start'; stroke: Stroke }
  | { type: 'stroke:points'; strokeId: string; page: number; points: StrokePoint[] }
  | { type: 'stroke:end'; strokeId: string; page: number }
  | { type: 'stroke:delete'; strokeId: string; page: number }
  | { type: 'page:replace-strokes'; page: number; strokes: Stroke[] }
  | { type: 'page:change'; page: number }
  | { type: 'page:add' }
  | { type: 'bg:change'; background: BoardBackground }
  | { type: 'doc:set'; document: RoomDocument }
  | { type: 'doc:append-page'; pageUrl: string; aspectRatio?: number; name?: string }
  | { type: 'doc:aspect'; page: number; aspectRatio: number }
  /** Corrects a PDF's page count once it is known, without clearing its annotations. */
  | { type: 'doc:pagecount'; docId: string; pageCount: number }
  | { type: 'viewport:update'; viewport: ViewportState }
  | { type: 'board-draw:toggle'; enabled: boolean }
  | { type: 'laser:move'; x: number; y: number; page: number; color: string }
  | { type: 'laser:end' }
  | { type: 'rtc:status'; active: boolean; mode: 'screen' | 'camera' | null }
  | { type: 'rtc:request-offer'; targetId: string }
  | { type: 'rtc:signal'; targetId: string; signal: RtcSignalPayload }
  | { type: 'board:request-share' }
  | { type: 'ping' };

export type ServerMessage =
  | { type: 'room:state'; state: RoomState }
  | { type: 'peers:updated'; peers: ConnectedPeer[] }
  | { type: 'stroke:start'; stroke: Stroke; senderId: string }
  | { type: 'stroke:points'; strokeId: string; page: number; points: StrokePoint[]; senderId: string }
  | { type: 'stroke:end'; strokeId: string; page: number; senderId: string }
  | { type: 'stroke:delete'; strokeId: string; page: number; senderId: string }
  | { type: 'page:replace-strokes'; page: number; strokes: Stroke[]; senderId: string }
  | { type: 'page:change'; page: number; senderId: string }
  | { type: 'doc:updated'; document: RoomDocument; currentPage: number; strokesByPage: Record<number, Stroke[]>; senderId: string }
  | { type: 'doc:aspect'; page: number; aspectRatio: number; senderId: string }
  | { type: 'bg:change'; background: BoardBackground; senderId: string }
  | { type: 'viewport:update'; viewport: ViewportState; senderId: string }
  | { type: 'board-draw:toggle'; enabled: boolean; senderId: string }
  | { type: 'laser:move'; x: number; y: number; page: number; color: string; senderId: string }
  | { type: 'laser:end'; senderId: string }
  | {
      type: 'rtc:status';
      active: boolean;
      mode: 'screen' | 'camera' | null;
      senderId: string | null;
    }
  | { type: 'rtc:request-offer'; senderId: string }
  | { type: 'rtc:signal'; senderId: string; signal: RtcSignalPayload }
  | { type: 'board:request-share'; senderId: string }
  | { type: 'pong' }
  /** Sent when this device is let in. `secret` is only present when it was just issued. */
  | {
      type: 'auth:session';
      clientId: string;
      role: PeerRole;
      owner: boolean;
      secret?: string;
      snapKey: string;
      pairToken: string;
    }
  /** This device has to be approved on a device that is already in the room. */
  | { type: 'auth:pending'; requestId: string }
  | { type: 'auth:denied'; reason: AccessDeniedReason }
  /** Devices waiting for approval; sent to everyone already in the room. */
  | { type: 'auth:requests'; requests: AccessRequest[] }
  /** Devices allowed into the room (connected or not). */
  | { type: 'auth:devices'; devices: TrustedDeviceInfo[] }
  /** The QR code's one-time token changed (it was used). */
  | { type: 'auth:pairing'; pairToken: string }
  /** A device joined with the QR code, without anyone pressing "Kabul et". */
  | { type: 'auth:joined'; clientId: string; deviceLabel: string; role: PeerRole }
  | { type: 'error'; message: string; code?: 'room-not-found' | 'rate-limited' };

export interface DeviceCredentials {
  clientId: string;
  secret: string;
}

export type AccessDeniedReason = 'rejected' | 'timeout' | 'revoked' | 'busy';

export interface AccessRequest {
  requestId: string;
  deviceLabel: string;
  role: PeerRole;
  requestedAt: number;
}

export interface TrustedDeviceInfo {
  clientId: string;
  deviceLabel: string;
  role: PeerRole;
  owner: boolean;
}
