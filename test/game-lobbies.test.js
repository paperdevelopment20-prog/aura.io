"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

test("game dropdown uses shared lobby data and game joins update occupancy", async () => {
  const calls = [];
  const delivered = [];
  const pageListeners = {};
  class GameSocket {
    constructor() {
      this.session = { lobby: null };
      this.remote = null;
      this.delivered = delivered;
    }

    inMenu() {
      return !this.session.lobby && !this.remote;
    }

    deliver(packet) {
      this.delivered.push([...new Uint8Array(packet)]);
    }

    probe() {
      throw new Error("local lobby probing should be replaced");
    }

    send(packet) {
      return packet;
    }

    playHere(lobbyId) {
      this.session.lobby = { id: lobbyId };
    }

    playRemote(_lobbyId, connection) {
      this.remote = connection;
    }

    drop() {
      this.remote = null;
      this.session.lobby = null;
    }
  }

  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    calls.push({ path, body: options.body && JSON.parse(options.body) });
    if (path === "/api/lobbies") {
      return {
        ok: true,
        json: async () => ({
          lobbies: Array.from({ length: 10 }, (_, index) => ({
            id: index + 1,
            players: index === 1 ? 4 : 0,
            max: 20
          }))
        })
      };
    }
    if (path === "/api/lobbies/join") {
      return { ok: true, status: 201, json: async () => ({ sessionId: "session" }) };
    }
    return { ok: true, status: 204 };
  };

  vm.runInNewContext(fs.readFileSync(require.resolve("../game-lobbies.js"), "utf8"), {
    window: { __GameSocket: GameSocket },
    location: { hostname: "localhost" },
    document: { hidden: false },
    fetch,
    addEventListener: (type, listener) => { pageListeners[type] = listener; },
    navigator: { sendBeacon: () => true },
    AbortController,
    Blob,
    URL,
    console: { warn() {}, error() {} },
    setInterval: () => 1,
    clearInterval() {},
    setTimeout,
    clearTimeout
  });

  const socket = new GameSocket();
  await socket.probe();
  assert.deepEqual(delivered[0].slice(0, 9), [23, 0, 10, 1, 0, 20, 2, 4, 20]);

  socket.send(Uint8Array.from([22]));
  await socket.auraLobbyProbe;
  assert.equal(delivered.length, 2);

  socket.playHere(2);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(calls.some(call => call.path === "/api/lobbies/join" && call.body.lobbyId === 2));
  socket.drop();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(calls.some(call => call.path === "/api/lobbies/leave"));

  const connectionListeners = {};
  const connection = {
    on(event, listener) {
      connectionListeners[event] = listener;
    }
  };
  socket.playRemote(4, connection);
  connectionListeners.data(Uint8Array.from([4]).buffer);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(calls.some(call => call.path === "/api/lobbies/join" && call.body.lobbyId === 4));
  socket.drop();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof pageListeners.pagehide, "function");
});
