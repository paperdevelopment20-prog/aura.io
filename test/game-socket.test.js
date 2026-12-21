"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

test("static game socket uses backend handshake and preserves the selected lobby on reconnect", () => {
  const sockets = [];
  const values = new Map([
    ["accountId", "saved-account"],
    ["password", "saved-password"],
    ["rr8:account", JSON.stringify({ username: "AuraPlayer" })]
  ]);
  class FakeWebSocket extends EventTarget {
    static OPEN = 1;
    static CLOSED = 3;

    constructor(url) {
      super();
      this.url = String(url);
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }

    send(packet) {
      this.sent.push(packet);
    }

    open() {
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event("open"));
    }

    deliver(data) {
      this.dispatchEvent(new MessageEvent("message", { data }));
    }

    close() {
      this.readyState = FakeWebSocket.CLOSED;
      const event = new Event("close");
      Object.defineProperties(event, {
        code: { value: 1000 },
        reason: { value: "" }
      });
      this.dispatchEvent(event);
    }
  }

  const localStorage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  const context = {
    window: { AURA_MULTIPLAYER_API: "https://game.example" },
    location: { hostname: "game.example" },
    localStorage,
    WebSocket: FakeWebSocket,
    EventTarget,
    Event,
    MessageEvent,
    URL,
    Uint8Array,
    ArrayBuffer,
    setTimeout,
    clearTimeout,
    console: { error() {}, warn() {} }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve("../game-socket.js"), "utf8"), context);

  const transport = new context.window.__GameSocket();
  const received = [];
  transport.addEventListener("open", () => received.push("open"));
  transport.addEventListener("message", event => received.push(event.data));
  const socket = sockets[0];
  assert.equal(socket.url, "wss://game.example/game");

  socket.open();
  assert.deepEqual(JSON.parse(socket.sent[0]), {
    type: "handshake",
    accountId: "saved-account",
    password: "saved-password",
    account: { username: "AuraPlayer" }
  });
  socket.deliver(JSON.stringify({ type: "ready" }));
  assert.deepEqual(received, ["open"]);

  transport.send(Uint8Array.from([3, 5]));
  socket.deliver(Uint8Array.from([2]).buffer);
  assert.deepEqual([...new Uint8Array(socket.sent[1])], [3, 5]);
  assert.deepEqual([...new Uint8Array(socket.sent[2])], [3, 5]);

  socket.deliver(JSON.stringify({
    type: "account",
    accountId: "saved-account",
    password: "saved-password",
    account: { username: "AuraPlayer", money: 500 }
  }));
  assert.deepEqual(JSON.parse(values.get("rr8:account")), {
    username: "AuraPlayer",
    money: 500
  });
  transport.close();
});
