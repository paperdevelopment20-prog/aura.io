"use strict";

(() => {
  const apiUrl = new URL(
    window.AURA_MULTIPLAYER_API || (
      location.hostname === "localhost" || location.hostname === "127.0.0.1"
        ? "http://localhost:3001"
        : "https://aura-io-multiplayer-api.onrender.com"
    )
  );
  const socketUrl = new URL(apiUrl);
  socketUrl.protocol = apiUrl.protocol === "https:" ? "wss:" : "ws:";
  socketUrl.pathname = `${apiUrl.pathname.replace(/\/+$/, "")}/game`;
  socketUrl.search = "";

  function loadAccountSnapshot() {
    try {
      return JSON.parse(localStorage.getItem("rr8:account") || "{}");
    } catch {
      return {};
    }
  }

  function getStoredValue(key) {
    try {
      return localStorage.getItem(key) || "";
    } catch {
      return "";
    }
  }

  function storeAccount(message) {
    try {
      localStorage.setItem("accountId", message.accountId);
      localStorage.setItem("password", message.password);
      localStorage.setItem("rr8:account", JSON.stringify(message.account));
    } catch (error) {
      console.warn("Could not save the game account snapshot:", error);
    }
  }

  class GameSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor() {
      super();
      this.readyState = GameSocket.CONNECTING;
      this.binaryType = "arraybuffer";
      this.socket = null;
      this.reconnectDelay = 1_000;
      this.reconnectTimer = null;
      this.closedByGame = false;
      this.lastLobbyId = null;
      this.connect();
    }

    connect() {
      if (this.closedByGame) return;
      let socket;
      try {
        socket = new WebSocket(socketUrl);
      } catch (error) {
        console.error("Could not open the Aura.io game server:", error);
        this.scheduleReconnect();
        return;
      }
      this.socket = socket;
      socket.binaryType = this.binaryType;
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({
          type: "handshake",
          accountId: getStoredValue("accountId"),
          password: getStoredValue("password"),
          account: loadAccountSnapshot()
        }));
      });
      socket.addEventListener("message", event => this.receive(event));
      socket.addEventListener("close", event => {
        if (event.code === 1008) {
          this.closedByGame = true;
          this.readyState = GameSocket.CLOSED;
          console.warn("Disconnected by the Aura.io game server:", event.reason);
          this.dispatchEvent(new Event("close"));
          return;
        }
        this.readyState = GameSocket.CONNECTING;
        if (this.closedByGame) {
          this.readyState = GameSocket.CLOSED;
          this.dispatchEvent(new Event("close"));
        } else {
          this.scheduleReconnect();
        }
      });
      socket.addEventListener("error", error => {
        console.error("Aura.io game server connection failed:", error);
      });
    }

    receive(event) {
      if (typeof event.data !== "string") {
        const packetType = new Uint8Array(event.data)[0];
        this.dispatchEvent(new MessageEvent("message", { data: event.data }));
        if (packetType === 2 && this.lastLobbyId !== null) {
          this.send(Uint8Array.from([3, this.lastLobbyId]));
        }
        return;
      }

      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        console.error("Aura.io server sent an invalid control message.");
        return;
      }
      if (message.type === "ready") {
        this.readyState = GameSocket.OPEN;
        this.reconnectDelay = 1_000;
        this.dispatchEvent(new Event("open"));
      } else if (message.type === "account") {
        storeAccount(message);
      } else if (message.type === "error") {
        console.error("Aura.io game server error:", message.error);
      }
    }

    send(packet) {
      if (this.readyState !== GameSocket.OPEN || this.socket?.readyState !== WebSocket.OPEN) return;
      const bytes = ArrayBuffer.isView(packet)
        ? new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength)
        : new Uint8Array(packet);
      if (bytes[0] === 3 && bytes.length > 1) this.lastLobbyId = bytes[1];
      if (bytes[0] === 5) this.lastLobbyId = null;
      this.socket.send(packet);
    }

    scheduleReconnect() {
      if (this.closedByGame || this.reconnectTimer !== null) return;
      const delay = this.reconnectDelay;
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 15_000);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    }

    close() {
      this.closedByGame = true;
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.readyState = GameSocket.CLOSING;
      this.socket?.close();
    }
  }

  window.__GameSocket = GameSocket;
})();
