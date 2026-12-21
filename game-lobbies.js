"use strict";

(() => {
  const apiUrl = new URL(
    window.AURA_MULTIPLAYER_API || (
      location.hostname === "localhost" || location.hostname === "127.0.0.1"
        ? "http://localhost:3001"
        : "https://aura-io-multiplayer-api.onrender.com"
    )
  ).href.replace(/\/$/, "");
  const GameSocket = window.__GameSocket;
  if (typeof GameSocket !== "function") {
    console.error("Game lobby registry could not find the game's socket.");
    return;
  }

  const prototype = GameSocket.prototype;
  const originalProbe = prototype.probe;
  const originalSend = prototype.send;
  const originalPlayHere = prototype.playHere;
  const originalPlayRemote = prototype.playRemote;
  const originalDrop = prototype.drop;
  const memberships = new WeakMap();
  const activeMemberships = new Set();
  const lobbyCount = 10;
  const maxPlayers = 20;
  const lobbyListRequest = 22;
  const lobbyListResponse = 23;

  async function request(path, body) {
    const response = await fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      let message = `Request failed (${response.status}).`;
      try {
        message = (await response.json()).error || message;
      } catch {
        // Keep the HTTP status as the visible error when no JSON response exists.
      }
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  function encodeLobbyList(lobbies) {
    const byId = new Map(lobbies.map(lobby => [lobby.id, lobby]));
    const bytes = new Uint8Array(3 + lobbyCount * 3);
    bytes[0] = lobbyListResponse;
    bytes[1] = 0;
    bytes[2] = lobbyCount;
    for (let index = 0; index < lobbyCount; index++) {
      const id = index + 1;
      const lobby = byId.get(id);
      const offset = 3 + index * 3;
      bytes[offset] = id;
      bytes[offset + 1] = lobby ? Math.min(255, lobby.players | 0) : 0;
      bytes[offset + 2] = lobby ? Math.min(255, lobby.max | 0) : maxPlayers;
    }
    return bytes.buffer;
  }

  function probeBackend(socket) {
    if (!socket.inMenu() || document.hidden) return Promise.resolve();
    if (socket.auraLobbyProbe) return socket.auraLobbyProbe;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    socket.auraLobbyProbe = fetch(`${apiUrl}/api/lobbies`, {
      cache: "no-store",
      signal: controller.signal
    }).then(response => {
      if (!response.ok) throw new Error(`Lobby list request failed (${response.status}).`);
      return response.json();
    }).then(({ lobbies }) => {
      if (!Array.isArray(lobbies) || lobbies.some(lobby =>
        !Number.isInteger(lobby.id) || !Number.isInteger(lobby.players) || !Number.isInteger(lobby.max)
      )) {
        throw new Error("Lobby service returned an invalid lobby list.");
      }
      if (socket.inMenu()) socket.deliver(encodeLobbyList(lobbies));
    }).catch(error => {
      if (error.name !== "AbortError") console.warn("Game lobby registry unavailable:", error.message);
      if (socket.inMenu()) return originalProbe.call(socket);
    }).finally(() => {
      clearTimeout(timeout);
      delete socket.auraLobbyProbe;
    });
    return socket.auraLobbyProbe;
  }

  function leaveMembership(socket) {
    const membership = memberships.get(socket);
    if (!membership || membership.left) return;
    membership.left = true;
    memberships.delete(socket);
    clearInterval(membership.heartbeat);
    activeMemberships.delete(membership);
    if (membership.sessionId) {
      request("/api/lobbies/leave", { sessionId: membership.sessionId })
        .catch(error => console.warn("Could not leave the game lobby registry:", error.message));
    }
  }

  async function syncMembership(membership) {
    if (membership.left || membership.pending) return;
    membership.pending = true;
    try {
      if (membership.sessionId) {
        try {
          await request("/api/lobbies/heartbeat", { sessionId: membership.sessionId });
          return;
        } catch (error) {
          if (error.status !== 404) throw error;
          membership.sessionId = null;
        }
      }

      const { sessionId } = await request("/api/lobbies/join", {
        lobbyId: membership.lobbyId
      });
      if (membership.left || memberships.get(membership.socket) !== membership) {
        await request("/api/lobbies/leave", { sessionId });
        return;
      }
      membership.sessionId = sessionId;
    } catch (error) {
      if (!membership.left) console.warn("Game lobby registry update failed:", error.message);
    } finally {
      membership.pending = false;
    }
  }

  function registerMembership(socket, lobbyId) {
    if (memberships.has(socket)) leaveMembership(socket);
    const membership = {
      socket,
      lobbyId,
      sessionId: null,
      heartbeat: null,
      pending: false,
      left: false
    };
    memberships.set(socket, membership);
    activeMemberships.add(membership);
    membership.heartbeat = setInterval(() => void syncMembership(membership), 20_000);
    void syncMembership(membership);
  }

  prototype.probe = function () {
    return probeBackend(this);
  };

  prototype.send = function (packet) {
    const bytes = ArrayBuffer.isView(packet)
      ? new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength)
      : new Uint8Array(packet);
    if (bytes[0] === lobbyListRequest && this.inMenu()) {
      void probeBackend(this);
      return;
    }
    return originalSend.call(this, packet);
  };

  prototype.playHere = function (lobbyId) {
    const result = originalPlayHere.call(this, lobbyId);
    if (this.session.lobby) void registerMembership(this, lobbyId);
    return result;
  };

  prototype.playRemote = function (lobbyId, connection) {
    const result = originalPlayRemote.call(this, lobbyId, connection);
    connection.on("data", data => {
      if (this.remote === connection && !memberships.has(this) && typeof data !== "string") {
        void registerMembership(this, lobbyId);
      }
    });
    return result;
  };

  prototype.drop = function () {
    leaveMembership(this);
    return originalDrop.apply(this, arguments);
  };

  addEventListener("pagehide", () => {
    for (const membership of activeMemberships) {
      membership.left = true;
      clearInterval(membership.heartbeat);
      if (membership.sessionId) {
        navigator.sendBeacon(
          `${apiUrl}/api/lobbies/leave`,
          new Blob([JSON.stringify({ sessionId: membership.sessionId })], { type: "text/plain" })
        );
      }
    }
    activeMemberships.clear();
  });
})();
