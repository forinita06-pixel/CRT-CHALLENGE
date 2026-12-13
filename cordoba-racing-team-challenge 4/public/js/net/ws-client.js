(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const SESSION_STORAGE_KEY = 'crt_online_session_v1';

  class WsClient {
    constructor(handlers = {}) {
      this.handlers = handlers;
      this.ws = null;
      this.intentionalClose = false;
      this.reconnectAttempts = 0;
      this.reconnectTimer = null;
      this.pingTimer = null;
      this.lastPongAt = 0;
      this.lastRttMs = 0;
      this.connected = false;
      this.unstable = false;
      this.pendingQueue = [];
    }

    getWsUrl() {
      const proto = global.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${global.location.host}/ws`;
    }

    saveSession(session) {
      try {
        global.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      } catch (_) {
        // Ignorar si está restringido
      }
    }

    loadSession() {
      try {
        const raw = global.sessionStorage.getItem(SESSION_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (_) {
        return null;
      }
    }

    clearSession() {
      try {
        global.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch (_) {
        // Ignorar
      }
    }

    connect() {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      this.intentionalClose = false;

      try {
        this.ws = new WebSocket(this.getWsUrl());
      } catch (err) {
        this.scheduleReconnect();
        return;
      }

      this.ws.onopen = () => {
        this.connected = true;
        this.reconnectAttempts = 0;
        this.lastPongAt = performance.now();
        this.updateUnstableFlag(false);
        this.startHeartbeat();

        while (this.pendingQueue.length > 0 && this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify(this.pendingQueue.shift()));
        }

        if (this.handlers.onOpen) this.handlers.onOpen();
      };

      this.ws.onmessage = (event) => {
        this.lastPongAt = performance.now();
        let data;
        try {
          data = JSON.parse(event.data);
        } catch (_) {
          return;
        }
        if (data.type === 'pong') {
          if (typeof data.clientTime === 'number') {
            this.lastRttMs = Math.max(0, performance.now() - data.clientTime);
            this.updateUnstableFlag(this.lastRttMs > 450);
          }
          return;
        }
        if (this.handlers.onMessage) this.handlers.onMessage(data);
      };

      this.ws.onclose = () => {
        this.connected = false;
        this.stopHeartbeat();
        if (this.handlers.onClose) this.handlers.onClose();
        if (!this.intentionalClose) {
          this.updateUnstableFlag(true);
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = () => {
        this.updateUnstableFlag(true);
      };
    }

    disconnect() {
      this.intentionalClose = true;
      if (this.reconnectTimer) {
        global.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.stopHeartbeat();
      if (this.ws) {
        try {
          this.ws.close(1000, 'Desconexión voluntaria');
        } catch (_) {
          // Ignorar
        }
        this.ws = null;
      }
      this.connected = false;
      this.updateUnstableFlag(false);
    }

    send(payload) {
      const staleSocket = this.ws &&
        this.ws.readyState === WebSocket.OPEN &&
        this.lastPongAt > 0 &&
        (performance.now() - this.lastPongAt) > 5000 &&
        (payload.type === 'create_room' || payload.type === 'join_room');

      if (staleSocket) {
        try {
          this.ws.close();
        } catch (_) {
          // Ignorar
        }
        this.ws = null;
        this.connected = false;
      }

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(payload));
        return true;
      }
      if (!this.intentionalClose) {
        this.pendingQueue.push(payload);
        if (this.pendingQueue.length > 20) this.pendingQueue.shift();
        this.connect();
      }
      return false;
    }

    startHeartbeat() {
      this.stopHeartbeat();
      this.pingTimer = global.setInterval(() => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const now = performance.now();
        if (this.lastPongAt > 0 && (now - this.lastPongAt) > 3200) {
          this.updateUnstableFlag(true);
        }
        this.send({ type: 'ping', clientTime: now });
      }, 1500);
    }

    stopHeartbeat() {
      if (this.pingTimer) {
        global.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    }

    scheduleReconnect() {
      if (this.reconnectTimer || this.intentionalClose) return;
      const delay = Math.min(5000, 600 * Math.pow(1.5, this.reconnectAttempts));
      this.reconnectAttempts++;
      this.reconnectTimer = global.setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    }

    updateUnstableFlag(flag) {
      if (this.unstable === flag) return;
      this.unstable = flag;
      if (this.handlers.onConnectionQualityChange) {
        this.handlers.onConnectionQualityChange(flag, this.lastRttMs);
      }
    }
  }

  CRT.WsClient = WsClient;
})(typeof window !== 'undefined' ? window : globalThis);
