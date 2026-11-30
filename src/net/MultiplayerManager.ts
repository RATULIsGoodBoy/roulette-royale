import type { GameEngine } from '../core/GameEngine.ts';
import type { BotReactionMood, GameStateDTO } from '../core/Types.ts';

export type NetRole = 'OFFLINE' | 'HOST' | 'GUEST';

export interface PeerInfo {
  peerId: string;
  playerId: string;
  name: string;
}

type NetMessage =
  | { type: 'HELLO_JOIN'; peerId: string; name: string }
  | { type: 'WELCOME'; hostId: string; assignedPlayerId: string; peers: PeerInfo[]; state: GameStateDTO | null }
  | { type: 'PEERS_UPDATED'; peers: PeerInfo[] }
  | { type: 'STATE_SYNC'; state: GameStateDTO }
  | { type: 'ACTION_HIT'; playerId: string }
  | { type: 'ACTION_STAND'; playerId: string }
  | { type: 'ACTION_ITEM'; playerId: string; itemIndex: number; targetId?: string }
  | { type: 'ACTION_TARGET'; playerId: string; targetId: string }
  | { type: 'PLAYER_TALK'; playerId: string; text: string; mood: BotReactionMood }
  | { type: 'WEBRTC_OFFER'; from: string; sdp: RTCSessionDescriptionInit }
  | { type: 'WEBRTC_ANSWER'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { type: 'WEBRTC_ICE'; from: string; to?: string; candidate: RTCIceCandidateInit };

export interface MultiplayerCallbacks {
  onStatusChange: (status: string, role: NetRole, roomCode: string | null, peers: PeerInfo[]) => void;
  onRemoteState: (state: GameStateDTO) => void;
  onRemoteTalk: (playerId: string, text: string, mood: BotReactionMood) => void;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeRoomCode(): string {
  let out = 'BR-';
  for (let i = 0; i < 4; i += 1) {
    out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return out;
}

/**
 * Dual-transport Room Code P2P Multiplayer Manager.
 * Uses BroadcastChannel for instant zero-config cross-tab/local multiplayer AND
 * WebRTC DataChannel (RTCPeerConnection with public STUN) for direct P2P sync.
 */
export class MultiplayerManager {
  private engine: GameEngine;
  private callbacks: MultiplayerCallbacks;
  private peerId = `peer-${Math.random().toString(36).slice(2, 9)}`;
  private role: NetRole = 'OFFLINE';
  private roomCode: string | null = null;
  private localPlayerId = 'human';
  private peers: PeerInfo[] = [];

  private channel: BroadcastChannel | null = null;
  private rtcPeers = new Map<string, { pc: RTCPeerConnection; dc: RTCDataChannel | null }>();
  private unsubs: (() => void)[] = [];

  constructor(engine: GameEngine, callbacks: MultiplayerCallbacks) {
    this.engine = engine;
    this.callbacks = callbacks;
    this.bindEngineEvents();
  }

  getRole(): NetRole {
    return this.role;
  }

  getRoomCode(): string | null {
    return this.roomCode;
  }

  getLocalPlayerId(): string {
    return this.localPlayerId;
  }

  getConnectedHumanCount(): number {
    return Math.max(1, this.peers.length);
  }

  private bindEngineEvents(): void {
    this.unsubs.push(
      this.engine.events.on('STATE_UPDATED', ({ state }) => {
        if (this.role === 'HOST') {
          this.broadcast({ type: 'STATE_SYNC', state });
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('BOT_DIALOGUE', ({ playerId, text, mood, isHuman }) => {
        if (!isHuman || this.role === 'OFFLINE') return;
        // Host rebroadcasts human speech so all peers see 3D bubbles + voice
        if (this.role === 'HOST') {
          this.broadcast({ type: 'PLAYER_TALK', playerId, text, mood });
        }
      }),
    );
  }

  hostRoom(hostName = 'YOU'): string {
    this.disconnect();
    const code = makeRoomCode();
    this.role = 'HOST';
    this.roomCode = code;
    this.localPlayerId = 'human';
    this.peers = [{ peerId: this.peerId, playerId: 'human', name: hostName }];

    this.openChannel(code);
    this.updateUrlHash(code);
    this.emitStatus(`HOSTING ROOM ${code} (1 connected)`);
    return code;
  }

  joinRoom(rawCode: string, guestName = 'OPERATIVE'): boolean {
    const code = rawCode.trim().toUpperCase();
    if (!code || code.length < 4) return false;

    this.disconnect();
    this.role = 'GUEST';
    this.roomCode = code;
    this.localPlayerId = 'human-2';
    this.peers = [];

    this.openChannel(code);
    this.updateUrlHash(code);
    this.emitStatus(`JOINING ROOM ${code}...`);

    this.sendSignal({ type: 'HELLO_JOIN', peerId: this.peerId, name: guestName });
    void this.initiateWebRtcOffer();
    return true;
  }

  disconnect(): void {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    for (const entry of this.rtcPeers.values()) {
      entry.dc?.close();
      entry.pc.close();
    }
    this.rtcPeers.clear();
    this.role = 'OFFLINE';
    this.roomCode = null;
    this.localPlayerId = 'human';
    this.peers = [];
    this.emitStatus('OFFLINE (LOCAL TABLE)');
  }

  sendHit(playerId: string): void {
    if (this.role === 'GUEST') {
      this.broadcast({ type: 'ACTION_HIT', playerId });
    } else {
      this.engine.playerHit(playerId);
    }
  }

  sendStand(playerId: string): void {
    if (this.role === 'GUEST') {
      this.broadcast({ type: 'ACTION_STAND', playerId });
    } else {
      this.engine.playerStand(playerId);
    }
  }

  sendUseItem(playerId: string, itemIndex: number, targetId?: string): void {
    if (this.role === 'GUEST') {
      this.broadcast({ type: 'ACTION_ITEM', playerId, itemIndex, targetId });
    } else {
      this.engine.useItem(playerId, itemIndex, targetId);
    }
  }

  sendSelectTarget(playerId: string, targetId: string): void {
    if (this.role === 'GUEST') {
      this.broadcast({ type: 'ACTION_TARGET', playerId, targetId });
    } else {
      this.engine.selectTarget(targetId);
    }
  }

  sendTalk(playerId: string, text: string, mood: BotReactionMood = 'taunt'): void {
    if (this.role === 'GUEST') {
      this.broadcast({ type: 'PLAYER_TALK', playerId, text, mood });
      this.callbacks.onRemoteTalk(playerId, text, mood);
    } else {
      this.engine.playerSay(playerId, text, mood);
    }
  }

  private openChannel(code: string): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.channel = new BroadcastChannel(`blackroom_p2p_${code}`);
    this.channel.onmessage = (ev: MessageEvent<NetMessage>) => {
      if (ev.data) this.handleMessage(ev.data);
    };
  }

  private async initiateWebRtcOffer(): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      const dc = pc.createDataChannel('blackroom');
      this.bindDataChannel('host', pc, dc);
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          this.sendSignal({ type: 'WEBRTC_ICE', from: this.peerId, candidate: e.candidate.toJSON() });
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal({ type: 'WEBRTC_OFFER', from: this.peerId, sdp: offer });
    } catch {
      // BroadcastChannel fallback remains active
    }
  }

  private bindDataChannel(remoteId: string, pc: RTCPeerConnection, dc: RTCDataChannel): void {
    this.rtcPeers.set(remoteId, { pc, dc });
    dc.onmessage = (ev: MessageEvent<string>) => {
      try {
        const msg = JSON.parse(ev.data) as NetMessage;
        this.handleMessage(msg);
      } catch {
        // Ignore malformed packets
      }
    };
  }

  private sendSignal(msg: NetMessage): void {
    this.channel?.postMessage(msg);
  }

  private broadcast(msg: NetMessage): void {
    let sentOverRtc = false;
    const serialized = JSON.stringify(msg);
    for (const entry of this.rtcPeers.values()) {
      if (entry.dc && entry.dc.readyState === 'open') {
        entry.dc.send(serialized);
        sentOverRtc = true;
      }
    }
    if (!sentOverRtc) {
      this.channel?.postMessage(msg);
    }
  }

  private handleMessage(msg: NetMessage): void {
    if (this.role === 'HOST') {
      if (msg.type === 'HELLO_JOIN') {
        const existing = this.peers.find((p) => p.peerId === msg.peerId);
        let assignedId = existing?.playerId;
        if (!assignedId) {
          const seatNum = Math.min(6, this.peers.length + 1);
          assignedId = `human-${seatNum}`;
          this.peers.push({ peerId: msg.peerId, playerId: assignedId, name: msg.name });
        }
        const currentState = this.engine.phase !== 'LOBBY' ? this.engine.getSerializableState() : null;
        this.sendSignal({
          type: 'WELCOME',
          hostId: this.peerId,
          assignedPlayerId: assignedId,
          peers: this.peers,
          state: currentState,
        });
        this.broadcast({ type: 'PEERS_UPDATED', peers: this.peers });
        this.emitStatus(`HOSTING ROOM ${this.roomCode} (${this.peers.length} connected)`);
        return;
      }

      if (msg.type === 'WEBRTC_OFFER' && typeof RTCPeerConnection !== 'undefined') {
        void (async () => {
          try {
            const pc = new RTCPeerConnection({
              iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
            });
            pc.ondatachannel = (ev) => this.bindDataChannel(msg.from, pc, ev.channel);
            pc.onicecandidate = (e) => {
              if (e.candidate) {
                this.sendSignal({
                  type: 'WEBRTC_ICE',
                  from: this.peerId,
                  to: msg.from,
                  candidate: e.candidate.toJSON(),
                });
              }
            };
            await pc.setRemoteDescription(msg.sdp);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            this.rtcPeers.set(msg.from, { pc, dc: null });
            this.sendSignal({ type: 'WEBRTC_ANSWER', from: this.peerId, to: msg.from, sdp: answer });
          } catch {
            // Fallback BroadcastChannel continues cleanly
          }
        })();
        return;
      }

      if (msg.type === 'WEBRTC_ICE') {
        const entry = this.rtcPeers.get(msg.from);
        if (entry) void entry.pc.addIceCandidate(msg.candidate).catch(() => {});
        return;
      }

      if (msg.type === 'ACTION_HIT') {
        this.engine.playerHit(msg.playerId);
      } else if (msg.type === 'ACTION_STAND') {
        this.engine.playerStand(msg.playerId);
      } else if (msg.type === 'ACTION_ITEM') {
        this.engine.useItem(msg.playerId, msg.itemIndex, msg.targetId);
      } else if (msg.type === 'ACTION_TARGET') {
        this.engine.selectTarget(msg.targetId);
      } else if (msg.type === 'PLAYER_TALK') {
        this.engine.playerSay(msg.playerId, msg.text, msg.mood);
      }
      return;
    }

    if (this.role === 'GUEST') {
      if (msg.type === 'WELCOME') {
        this.localPlayerId = msg.assignedPlayerId;
        this.peers = msg.peers;
        this.emitStatus(`CONNECTED TO ${this.roomCode} AS ${this.localPlayerId.toUpperCase()}`);
        if (msg.state) this.callbacks.onRemoteState(msg.state);
      } else if (msg.type === 'PEERS_UPDATED') {
        this.peers = msg.peers;
        this.emitStatus(`ROOM ${this.roomCode} (${this.peers.length} players)`);
      } else if (msg.type === 'STATE_SYNC') {
        this.callbacks.onRemoteState(msg.state);
      } else if (msg.type === 'PLAYER_TALK') {
        this.callbacks.onRemoteTalk(msg.playerId, msg.text, msg.mood);
      } else if (msg.type === 'WEBRTC_ANSWER' && msg.to === this.peerId) {
        const entry = this.rtcPeers.get('host');
        if (entry) void entry.pc.setRemoteDescription(msg.sdp).catch(() => {});
      } else if (msg.type === 'WEBRTC_ICE' && msg.to === this.peerId) {
        const entry = this.rtcPeers.get('host');
        if (entry) void entry.pc.addIceCandidate(msg.candidate).catch(() => {});
      }
    }
  }

  private updateUrlHash(code: string): void {
    try {
      if (typeof window !== 'undefined' && window.history) {
        window.history.replaceState(null, '', `#room=${code}`);
      }
    } catch {
      // Ignore in restricted contexts
    }
  }

  private emitStatus(status: string): void {
    this.callbacks.onStatusChange(status, this.role, this.roomCode, [...this.peers]);
  }

  destroy(): void {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.disconnect();
  }
}
