import { createClient } from '@supabase/supabase-js';

const CHANNEL_PREFIX = 'pw-room-';
const CONNECT_TIMEOUT_MS = 10000;
const MAX_GUESTS = 7;
const GUEST_RATE_WINDOW_MS = 1500;
const GUEST_RATE_MAX_MSGS = 14;
// Unambiguous Crockford-like alphabet (no 0/O/1/I) -> 32^6 = 1,073,741,824 room codes!
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let sharedClient = null;

function getSupabaseClient() {
  if (sharedClient) return sharedClient;
  const url = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) return null;
  sharedClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 20 } },
  });
  return sharedClient;
}

function generateRoomCode() {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `PW-${suffix}`;
}

function generateClientId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Accepts "K7M9X2", "pw-k7m9x2", OR a full pasted invite URL like ".../?room=PW-K7M9X2"
export function normalizeRoomCode(raw) {
  let str = String(raw || '').trim();
  const urlMatch = str.match(/[?&]room=([^&#]+)/i);
  if (urlMatch) str = decodeURIComponent(urlMatch[1]);
  const cleaned = str
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^PW/, '');
  return cleaned.length >= 4 ? `PW-${cleaned}` : '';
}

// Zero-IP-Exposure Cloud WebSocket Relay Manager via Supabase Realtime (Broadcast + Presence).
// All traffic routes through Supabase WSS edge servers — NO WebRTC P2P, NO peer IP exposure,
// 100% firewall/4G/5G compatible, supports 2 to 8 players with Host-Authoritative Star logic!
export class MultiplayerManager {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.role = null; // 'host' | 'guest'
    this.roomCode = '';
    this.localSide = 'player';
    this.clientId = generateClientId();
    this.channel = null;
    this.guestSeats = new Map(); // Host: clientId -> sideId
    this.guestRateBuckets = new Map(); // Host: clientId -> timestamp[]
    this.hostClientId = null; // Guest: Presence-verified Host clientId (anti-spoofing)
    this.hostConnected = false;
    this.connectTimer = null;
    this.helloTimer = null;
    this.intentionalDisconnect = false;
  }

  get connected() {
    if (this.role === 'host') return this.guestSeats.size > 0;
    return this.hostConnected;
  }

  getConnectedSides() {
    if (this.role !== 'host') return [];
    return [...this.guestSeats.values()];
  }

  isValidClientId(id) {
    return typeof id === 'string' && id.length >= 4 && id.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(id);
  }

  allowGuestRate(guestId) {
    const now = Date.now();
    const bucket = (this.guestRateBuckets.get(guestId) || []).filter(
      (ts) => now - ts < GUEST_RATE_WINDOW_MS
    );
    if (bucket.length >= GUEST_RATE_MAX_MSGS) {
      this.guestRateBuckets.set(guestId, bucket);
      return false;
    }
    bucket.push(now);
    this.guestRateBuckets.set(guestId, bucket);
    return true;
  }

  resolvePresenceHostId(ch) {
    if (!ch || typeof ch.presenceState !== 'function') return null;
    const state = ch.presenceState() || {};
    for (const [key, presences] of Object.entries(state)) {
      if (Array.isArray(presences) && presences.some((p) => p?.role === 'host')) {
        return key;
      }
    }
    return null;
  }

  clearTimers() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.helloTimer) {
      clearInterval(this.helloTimer);
      this.helloTimer = null;
    }
  }

  createRoom() {
    const supabase = getSupabaseClient();
    if (!supabase) {
      if (this.cb.onError) this.cb.onError({ type: 'not-configured' });
      return;
    }

    this.disconnect();
    this.intentionalDisconnect = false;
    this.role = 'host';
    this.localSide = 'player';
    this.roomCode = generateRoomCode();
    this.clientId = generateClientId();

    const ch = supabase.channel(`${CHANNEL_PREFIX}${this.roomCode}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.clientId },
      },
    });
    this.channel = ch;

    // Guest requests a seat in the lobby
    ch.on('broadcast', { event: 'guest_hello' }, ({ payload }) => {
      if (this.channel !== ch || this.role !== 'host') return;
      const guestId = payload?.from;
      if (!this.isValidClientId(guestId) || guestId === this.clientId) return;
      if (!this.allowGuestRate(guestId)) return;

      // Re-send welcome if same guest retried hello before receiving first reply
      if (this.guestSeats.has(guestId)) {
        const existingSide = this.guestSeats.get(guestId);
        this.sendRawHostMsg(guestId, { type: 'lobby_welcome', assignedSide: existingSide });
        if (this.cb.onGuestJoined) this.cb.onGuestJoined(existingSide, guestId);
        return;
      }

      if (this.guestSeats.size >= MAX_GUESTS) {
        this.sendRawHostMsg(guestId, { type: 'room_full' });
        return;
      }

      const assignedSide = this.cb.onGuestRequestSeat ? this.cb.onGuestRequestSeat(guestId) : null;
      if (!assignedSide) {
        this.sendRawHostMsg(guestId, { type: 'room_full' });
        return;
      }

      this.guestSeats.set(guestId, assignedSide);
      this.sendRawHostMsg(guestId, { type: 'lobby_welcome', assignedSide });
      if (this.cb.onGuestJoined) this.cb.onGuestJoined(assignedSide, guestId);
    });

    // Guest sends lobby update or in-game command
    ch.on('broadcast', { event: 'guest_msg' }, ({ payload }) => {
      if (this.channel !== ch || this.role !== 'host') return;
      const guestId = payload?.from;
      const msg = payload?.msg;
      if (!this.isValidClientId(guestId) || !msg || typeof msg !== 'object') return;
      if (typeof msg.type !== 'string' || msg.type.length > 32) return;
      const sideId = this.guestSeats.get(guestId);
      if (!sideId) return;
      if (!this.allowGuestRate(guestId)) return;
      if (this.cb.onHostReceive) this.cb.onHostReceive(sideId, msg, guestId);
    });

    // Presence leave detects disconnected Guests cleanly (triggers AI Bot Takeover mid-match!)
    ch.on('presence', { event: 'leave' }, ({ key }) => {
      if (this.channel !== ch || this.role !== 'host') return;
      if (!key || !this.guestSeats.has(key)) return;
      const leftSide = this.guestSeats.get(key);
      this.guestSeats.delete(key);
      this.guestRateBuckets.delete(key);
      if (this.cb.onGuestLeft) this.cb.onGuestLeft(leftSide, key);
    });

    ch.subscribe(async (status) => {
      if (this.channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        await ch.track({ role: 'host', joinedAt: Date.now() });
        const url = new URL(window.location.href);
        url.searchParams.set('room', this.roomCode);
        if (this.cb.onRoomReady) this.cb.onRoomReady(this.roomCode, url.toString());
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        this.disconnect();
        if (this.cb.onError) this.cb.onError({ type: 'channel-error' });
      }
    });
  }

  joinRoom(rawCode) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      if (this.cb.onError) this.cb.onError({ type: 'not-configured' });
      return;
    }

    const code = normalizeRoomCode(rawCode);
    if (!code) {
      if (this.cb.onError) this.cb.onError({ type: 'invalid-code' });
      return;
    }

    this.disconnect();
    this.intentionalDisconnect = false;
    this.role = 'guest';
    this.roomCode = code;
    this.clientId = generateClientId();
    this.hostConnected = false;

    const ch = supabase.channel(`${CHANNEL_PREFIX}${this.roomCode}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.clientId },
      },
    });
    this.channel = ch;

    // Timeout if room does not exist or Host is offline
    this.connectTimer = setTimeout(() => {
      if (this.channel === ch && !this.hostConnected) {
        this.disconnect();
        if (this.cb.onError) this.cb.onError({ type: 'peer-unavailable' });
      }
    }, CONNECT_TIMEOUT_MS);

    // Lock verified Host clientId from Presence sync (prevents another Guest spoofing host_msg!)
    ch.on('presence', { event: 'sync' }, () => {
      if (this.channel !== ch || this.role !== 'guest') return;
      const presenceHost = this.resolvePresenceHostId(ch);
      if (presenceHost && !this.hostClientId) {
        this.hostClientId = presenceHost;
      }
    });

    // Receive targeted or broadcast messages from Host (strictly verified against hostClientId!)
    ch.on('broadcast', { event: 'host_msg' }, ({ payload }) => {
      if (this.channel !== ch || this.role !== 'guest') return;
      if (!payload || (payload.to !== '*' && payload.to !== this.clientId)) return;
      const senderId = payload.from;
      if (!this.isValidClientId(senderId)) return;

      const presenceHost = this.resolvePresenceHostId(ch);
      if (presenceHost && !this.hostClientId) {
        this.hostClientId = presenceHost;
      }
      if (this.hostClientId) {
        // Drop any spoofed host_msg not sent by the Presence-verified Host
        if (senderId !== this.hostClientId) return;
      } else {
        // Presence sync hasn't arrived yet: only accept lobby_welcome/room_full temporarily if no host locked
        if (payload.msg?.type === 'lobby_welcome') {
          this.hostClientId = senderId;
        } else if (payload.msg?.type !== 'room_full') {
          return;
        }
      }

      const msg = payload.msg;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      if (msg.type === 'room_full') {
        this.disconnect();
        if (this.cb.onError) this.cb.onError({ type: 'room-full' });
        return;
      }

      if (msg.type === 'kicked') {
        this.disconnect();
        if (this.cb.onHostDisconnected) this.cb.onHostDisconnected();
        return;
      }

      if (msg.type === 'lobby_welcome' && msg.assignedSide) {
        this.localSide = msg.assignedSide;
        if (!this.hostConnected) {
          this.hostConnected = true;
          this.clearTimers();
          if (this.cb.onConnectedToHost) this.cb.onConnectedToHost();
        }
      }

      if (this.cb.onGuestReceive) this.cb.onGuestReceive(msg);
    });

    // Detect if Host disconnects or closes tab
    ch.on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
      if (this.channel !== ch || this.role !== 'guest' || !this.hostConnected) return;
      const hostLeft =
        (this.hostClientId && key === this.hostClientId) ||
        (leftPresences || []).some((p) => p?.role === 'host');
      if (hostLeft && !this.intentionalDisconnect) {
        this.disconnect();
        if (this.cb.onHostDisconnected) this.cb.onHostDisconnected();
      }
    });

    ch.subscribe(async (status) => {
      if (this.channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        await ch.track({ role: 'guest', joinedAt: Date.now() });
        const sendHello = () => {
          if (this.channel === ch && !this.hostConnected) {
            ch.send({
              type: 'broadcast',
              event: 'guest_hello',
              payload: { from: this.clientId },
            });
          }
        };
        sendHello();
        // Retry hello every 1.6s until Host welcomes us (handles brief network jitter)
        this.helloTimer = setInterval(sendHello, 1600);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        this.disconnect();
        if (this.cb.onError) this.cb.onError({ type: 'channel-error' });
      }
    });
  }

  sendRawHostMsg(targetClientId, msg) {
    if (!this.channel || this.role !== 'host') return;
    this.channel.send({
      type: 'broadcast',
      event: 'host_msg',
      payload: { from: this.clientId, to: targetClientId, msg },
    });
  }

  // Host -> send to one specific Guest by sideId
  sendToSide(sideId, msg) {
    if (this.role !== 'host' || !this.channel) return;
    for (const [cid, sId] of this.guestSeats.entries()) {
      if (sId === sideId) {
        this.sendRawHostMsg(cid, msg);
      }
    }
  }

  // Host -> broadcast to ALL connected Guests
  broadcast(msg) {
    if (this.role !== 'host' || !this.channel) return;
    this.sendRawHostMsg('*', msg);
  }

  // Guest -> send command to Host
  sendToHost(msg) {
    if (this.role !== 'guest' || !this.channel || !this.hostConnected) return;
    this.channel.send({
      type: 'broadcast',
      event: 'guest_msg',
      payload: { from: this.clientId, msg },
    });
  }

  // Host -> reclaim a seat if room size shrinks in lobby
  closeSeat(sideId) {
    if (this.role !== 'host') return;
    for (const [cid, sId] of this.guestSeats.entries()) {
      if (sId === sideId) {
        this.sendRawHostMsg(cid, { type: 'kicked' });
        this.guestSeats.delete(cid);
      }
    }
  }

  disconnect() {
    this.intentionalDisconnect = true;
    this.clearTimers();
    this.guestSeats.clear();
    this.guestRateBuckets.clear();
    this.hostClientId = null;
    this.hostConnected = false;

    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      const supabase = getSupabaseClient();
      try {
        ch.untrack();
      } catch {
        // ignore
      }
      if (supabase) {
        try {
          supabase.removeChannel(ch);
        } catch {
          // ignore
        }
      }
    }

    this.role = null;
    this.roomCode = '';
    this.localSide = 'player';
  }
}
