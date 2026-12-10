import Peer from 'peerjs';

const PEER_PREFIX = 'peaceful-war-3d-room-';
const CONNECT_TIMEOUT_MS = 12000;

// Multi-region STUN pool for faster NAT traversal across ISPs (add TURN here for 99.9% 4G/5G Symmetric NAT)
const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
  ],
};

function generateRoomCode() {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `PW-${num}`;
}

// Accepts "1122", "pw-1122", "PW1122", OR a full pasted invite URL like ".../?room=PW-1122"
export function normalizeRoomCode(raw) {
  let str = String(raw || '').trim();
  const urlMatch = str.match(/[?&]room=([^&#]+)/i);
  if (urlMatch) str = decodeURIComponent(urlMatch[1]);
  const digits = str
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^PW/, '');
  return digits ? `PW-${digits}` : '';
}

function codeToPeerId(code) {
  return `${PEER_PREFIX}${code.replace(/^PW-/, '').toLowerCase()}`;
}

// Host-Authoritative Star-Topology P2P Manager (supports 2 to 8 players!)
// Host holds up to 7 WebRTC DataChannels (1 per guest); each Guest connects only to Host.
export class MultiplayerManager {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.peer = null;
    this.role = null; // 'host' | 'guest'
    this.roomCode = '';
    this.localSide = 'player';
    this.hostConn = null;        // Guest -> Host connection
    this.guestConns = new Map(); // Host: peerId -> { conn, sideId }
    this.connectTimer = null;
    this.intentionalDisconnect = false;
  }

  get connected() {
    if (this.role === 'host') return this.guestConns.size > 0;
    return Boolean(this.hostConn && this.hostConn.open);
  }

  clearConnectTimer() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  createRoom() {
    this.disconnect();
    this.intentionalDisconnect = false;
    this.role = 'host';
    this.localSide = 'player';
    this.roomCode = generateRoomCode();
    const peerId = codeToPeerId(this.roomCode);

    const peer = new Peer(peerId, {
      debug: 0,
      config: ICE_CONFIG,
    });
    this.peer = peer;

    peer.on('open', () => {
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.roomCode);
      if (this.cb.onRoomReady) this.cb.onRoomReady(this.roomCode, url.toString());
    });

    // Keep room alive if Host switches apps / mobile screen sleeps briefly
    peer.on('disconnected', () => {
      if (!this.intentionalDisconnect && this.peer === peer && !peer.destroyed) {
        setTimeout(() => {
          if (!this.intentionalDisconnect && this.peer === peer && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch {
              // ignore reconnect error
            }
          }
        }, 1000);
      }
    });

    peer.on('connection', (conn) => {
      const assignedSide = this.cb.onGuestRequestSeat ? this.cb.onGuestRequestSeat(conn.peer) : null;
      if (!assignedSide) {
        conn.on('open', () => {
          conn.send({ type: 'room_full' });
          setTimeout(() => conn.close(), 150);
        });
        return;
      }

      const entry = { conn, sideId: assignedSide };
      this.guestConns.set(conn.peer, entry);

      conn.on('open', () => {
        if (this.cb.onGuestJoined) this.cb.onGuestJoined(assignedSide, conn.peer);
      });

      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (this.cb.onHostReceive) this.cb.onHostReceive(entry.sideId, msg, conn.peer);
      });

      conn.on('close', () => {
        if (!this.guestConns.has(conn.peer)) return;
        const leftSide = this.guestConns.get(conn.peer).sideId;
        this.guestConns.delete(conn.peer);
        if (this.cb.onGuestLeft) this.cb.onGuestLeft(leftSide, conn.peer);
      });

      conn.on('error', () => {
        // handled by close
      });
    });

    peer.on('error', (err) => {
      if (err && err.type === 'unavailable-id') {
        this.createRoom();
        return;
      }
      if (this.cb.onError) this.cb.onError(err);
    });
  }

  joinRoom(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (!code) {
      if (this.cb.onError) this.cb.onError({ type: 'invalid-code', message: 'Invalid room code' });
      return;
    }
    this.disconnect();
    this.intentionalDisconnect = false;
    this.role = 'guest';
    this.roomCode = code;

    const peer = new Peer({
      debug: 0,
      config: ICE_CONFIG,
    });
    this.peer = peer;

    // Timeout guard so Guest never hangs silently on "Connecting..." when NAT/firewall blocks ICE
    this.connectTimer = setTimeout(() => {
      if (this.peer === peer && (!this.hostConn || !this.hostConn.open)) {
        this.disconnect();
        if (this.cb.onError) {
          this.cb.onError({ type: 'nat-timeout', message: 'WebRTC ICE connection timed out' });
        }
      }
    }, CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      const conn = peer.connect(codeToPeerId(code), { reliable: true });
      this.hostConn = conn;

      // Detect ICE failure immediately instead of waiting forever
      if (conn.peerConnection) {
        conn.peerConnection.addEventListener('iceconnectionstatechange', () => {
          const st = conn.peerConnection?.iceConnectionState;
          if (st === 'failed' && !conn.open) {
            this.clearConnectTimer();
            this.disconnect();
            if (this.cb.onError) {
              this.cb.onError({ type: 'ice-failed', message: 'WebRTC ICE failed (Symmetric NAT / Firewall)' });
            }
          }
        });
      }

      conn.on('open', () => {
        this.clearConnectTimer();
        if (this.cb.onConnectedToHost) this.cb.onConnectedToHost();
      });

      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'room_full') {
          this.disconnect();
          if (this.cb.onError) this.cb.onError({ type: 'room-full', message: 'Room full' });
          return;
        }
        if (msg.type === 'lobby_welcome' && msg.assignedSide) {
          this.localSide = msg.assignedSide;
        }
        if (this.cb.onGuestReceive) this.cb.onGuestReceive(msg);
      });

      conn.on('close', () => {
        this.clearConnectTimer();
        const wasHost = this.hostConn === conn;
        this.hostConn = null;
        if (wasHost && !this.intentionalDisconnect && this.cb.onHostDisconnected) {
          this.cb.onHostDisconnected();
        }
      });

      conn.on('error', (err) => {
        this.clearConnectTimer();
        if (this.cb.onError) this.cb.onError(err);
      });
    });

    peer.on('error', (err) => {
      this.clearConnectTimer();
      this.disconnect();
      if (this.cb.onError) this.cb.onError(err);
    });
  }

  // Host -> send to one specific Guest by sideId
  sendToSide(sideId, msg) {
    if (this.role !== 'host') return;
    for (const entry of this.guestConns.values()) {
      if (entry.sideId === sideId && entry.conn.open) {
        entry.conn.send(msg);
      }
    }
  }

  // Host -> broadcast to ALL connected Guests
  broadcast(msg) {
    if (this.role !== 'host') return;
    for (const entry of this.guestConns.values()) {
      if (entry.conn.open) {
        entry.conn.send(msg);
      }
    }
  }

  // Guest -> send command to Host
  sendToHost(msg) {
    if (this.role === 'guest' && this.hostConn && this.hostConn.open) {
      this.hostConn.send(msg);
    }
  }

  // Host -> kick/reclaim a seat if room size shrinks in lobby
  closeSeat(sideId) {
    if (this.role !== 'host') return;
    for (const [peerId, entry] of this.guestConns.entries()) {
      if (entry.sideId === sideId) {
        try {
          entry.conn.close();
        } catch {
          // ignore
        }
        this.guestConns.delete(peerId);
      }
    }
  }

  disconnect() {
    this.intentionalDisconnect = true;
    this.clearConnectTimer();

    for (const entry of this.guestConns.values()) {
      try {
        entry.conn.close();
      } catch {
        // ignore
      }
    }
    this.guestConns.clear();

    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // ignore
      }
      this.hostConn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    this.role = null;
    this.roomCode = '';
    this.localSide = 'player';
  }
}
