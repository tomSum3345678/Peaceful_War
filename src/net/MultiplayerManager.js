import Peer from 'peerjs';

const PEER_PREFIX = 'peaceful-war-3d-room-';

function generateRoomCode() {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `PW-${num}`;
}

function normalizeCode(raw) {
  const digits = String(raw || '')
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
  }

  get connected() {
    if (this.role === 'host') return this.guestConns.size > 0;
    return Boolean(this.hostConn && this.hostConn.open);
  }

  createRoom() {
    this.disconnect();
    this.role = 'host';
    this.localSide = 'player';
    this.roomCode = generateRoomCode();
    const peerId = codeToPeerId(this.roomCode);

    const peer = new Peer(peerId, { debug: 0 });
    this.peer = peer;

    peer.on('open', () => {
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.roomCode);
      if (this.cb.onRoomReady) this.cb.onRoomReady(this.roomCode, url.toString());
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
    const code = normalizeCode(rawCode);
    if (!code) {
      if (this.cb.onError) this.cb.onError(new Error('Invalid room code'));
      return;
    }
    this.disconnect();
    this.role = 'guest';
    this.roomCode = code;

    const peer = new Peer({ debug: 0 });
    this.peer = peer;

    peer.on('open', () => {
      const conn = peer.connect(codeToPeerId(code), { reliable: true });
      this.hostConn = conn;

      conn.on('open', () => {
        if (this.cb.onConnectedToHost) this.cb.onConnectedToHost();
      });

      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'room_full') {
          this.disconnect();
          if (this.cb.onError) this.cb.onError(new Error('Room full'));
          return;
        }
        if (msg.type === 'lobby_welcome' && msg.assignedSide) {
          this.localSide = msg.assignedSide;
        }
        if (this.cb.onGuestReceive) this.cb.onGuestReceive(msg);
      });

      conn.on('close', () => {
        const wasHost = this.hostConn === conn;
        this.hostConn = null;
        if (wasHost && this.cb.onHostDisconnected) this.cb.onHostDisconnected();
      });

      conn.on('error', (err) => {
        if (this.cb.onError) this.cb.onError(err);
      });
    });

    peer.on('error', (err) => {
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
