import type { Buffer } from 'node:buffer';

export interface IceServer { urls: string | string[]; username?: string; credential?: string }
export type NativeIceServer = { hostname: string; port: number } | {
  hostname: string; port: number; username: string; password: string; relayType: 'TurnUdp';
};
export interface PeerConfiguration {
  iceServers?: IceServer[];
  /** Accepted but ignored by this native adapter. */
  iceTransportPolicy?: 'all' | 'relay';
  /** Accepted but ignored by this data-only adapter. */
  bundlePolicy?: 'balanced' | 'max-compat' | 'max-bundle';
}
export interface DataChannelOptions {
  negotiated?: boolean;
  id?: number;
  ordered?: boolean;
  maxRetransmits?: number;
  maxPacketLifeTime?: number;
  protocol?: string;
}
export interface NativeDataChannelOptions {
  negotiated?: true;
  id?: number;
  unordered?: true;
  maxRetransmits?: number;
  maxPacketLifeTime?: number;
  protocol?: string;
}
/** Only the native binding methods that the adapter calls are required. */
export interface NativeDataChannel {
  onOpen(callback: () => void): void;
  onClosed(callback: () => void): void;
  onError(callback: (message: string) => void): void;
  onMessage(callback: (message: string | Buffer) => void): void;
  isOpen(): boolean;
  bufferedAmount(): number;
  sendMessage(message: string): unknown;
  sendMessageBinary(message: Buffer): unknown;
  close(): void;
  getLabel?(): string;
  getId?(): number;
}
export interface NativeCandidate { type: string; address: string; port: number; transportType?: string }
export interface NativePeerConnection {
  onLocalDescription(callback: (sdp: string, type: string) => void): void;
  onLocalCandidate(callback: (candidate: string, mid: string) => void): void;
  onStateChange(callback: (state: string) => void): void;
  onIceStateChange(callback: (state: string) => void): void;
  onGatheringStateChange(callback: (state: string) => void): void;
  onSignalingStateChange?(callback: (state: string) => void): void;
  onDataChannel?(callback: (channel: NativeDataChannel) => void): void;
  createDataChannel(label: string, options: NativeDataChannelOptions): NativeDataChannel;
  setLocalDescription(type: string): void;
  setRemoteDescription(sdp: string, type: 'offer' | 'answer'): void;
  addRemoteCandidate(candidate: string, mid: string): void;
  getSelectedCandidatePair(): { local?: NativeCandidate; remote?: NativeCandidate } | null;
  rtt(): number;
  bytesSent(): number;
  bytesReceived(): number;
  close(): void;
}
export interface NodeDataChannelBinding {
  PeerConnection: new (name: string, config: { iceServers: NativeIceServer[]; disableAutoNegotiation: true }) => NativePeerConnection;
  initLogger?(level: string): void;
  cleanup?(): void;
}
export type ChannelData = string | ArrayBuffer | ArrayBufferView;
/** Callback properties only; this is not a browser EventTarget. */
export interface NodeDataChannel {
  native: NativeDataChannel;
  label: string;
  id: number | null;
  negotiated: boolean;
  ordered: boolean;
  /** Binary messages become ArrayBuffer only while this is 'arraybuffer'. */
  binaryType: string;
  readyState: 'connecting' | 'open' | 'closing' | 'closed';
  readonly bufferedAmount: number;
  onopen: ((event: { type: 'open' }) => void) | null;
  onclose: ((event: { type: 'close' }) => void) | null;
  onerror: ((event: { type: 'error'; error: Error }) => void) | null;
  onmessage: ((event: { type: 'message'; data: string | ArrayBuffer | Buffer }) => void) | null;
  send(data: ChannelData): void;
  close(): void;
}
export interface PeerDescription { type: 'offer' | 'answer'; sdp: string }
export interface IceCandidate { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null }
export type PeerStat =
  | { id: 'T'; type: 'transport'; selectedCandidatePairId: 'CP' }
  | { id: 'CP'; type: 'candidate-pair'; localCandidateId: 'L'; remoteCandidateId: 'R'; state: 'succeeded'; nominated: true; selected: true; currentRoundTripTime?: number; bytesSent: number | null; bytesReceived: number | null }
  | { id: 'L' | 'R'; type: 'local-candidate' | 'remote-candidate'; candidateType: string; address: string; port: number; protocol: 'tcp' | 'udp'; relayProtocol?: 'udp' };
export interface NodePeerConnection {
  native: NativePeerConnection;
  localDescription: { type: string; sdp: string } | null;
  remoteDescription: PeerDescription | null;
  /** Native state strings are forwarded unchanged. */
  connectionState: string;
  iceConnectionState: string;
  iceGatheringState: string;
  signalingState: string;
  closed: boolean;
  onicecandidate: ((event: { type: 'icecandidate'; candidate: (IceCandidate & { candidate: string; sdpMid: string; sdpMLineIndex: 0 }) | null }) => void) | null;
  onconnectionstatechange: ((event: { type: 'connectionstatechange' }) => void) | null;
  oniceconnectionstatechange: ((event: { type: 'iceconnectionstatechange' }) => void) | null;
  onicegatheringstatechange: ((event: { type: 'icegatheringstatechange' }) => void) | null;
  onsignalingstatechange: ((event: { type: 'signalingstatechange' }) => void) | null;
  ondatachannel: ((event: { type: 'datachannel'; channel: NodeDataChannel }) => void) | null;
  createDataChannel(label: string, init?: DataChannelOptions): NodeDataChannel;
  createOffer(): Promise<{ type: 'offer'; sdp: '' }>;
  createAnswer(): Promise<{ type: 'answer'; sdp: '' }>;
  setLocalDescription(description?: Partial<PeerDescription>): Promise<void>;
  setRemoteDescription(description: PeerDescription): Promise<void>;
  addIceCandidate(candidate?: string | IceCandidate | null): Promise<void>;
  /** No-op. It does not change ICE servers or enable ICE restart. */
  setConfiguration(config?: PeerConfiguration): void;
  getStats(): Promise<Map<string, PeerStat>>;
  close(): void;
}
export interface NodePeerConnectionConstructor {
  new (config?: PeerConfiguration): NodePeerConnection;
  cleanup(): void;
}
export function nativeIceServers(list?: readonly IceServer[]): NativeIceServer[];
export function nodePeerConnection(binding: NodeDataChannelBinding, options?: { log?: string | false | null | 0 }): NodePeerConnectionConstructor;
