"use strict";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { WebSocket } = require("ws");
const { createMultiplayerServer } = require("../server");

let server;
let socketUrl;
const peers = [];

before(async () => {
  server = createMultiplayerServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  socketUrl = `ws://127.0.0.1:${server.address().port}/game`;
});

after(async () => {
  for (const peer of peers) {
    if (peer.socket.readyState < WebSocket.CLOSING) peer.socket.close();
  }
  await Promise.all(peers.map(peer => new Promise(resolve => {
    if (peer.socket.readyState === WebSocket.CLOSED) resolve();
    else peer.socket.once("close", resolve);
  })));
  await new Promise(resolve => server.close(resolve));
});

function createPeer() {
  const socket = new WebSocket(socketUrl);
  const queue = [];
  const waiters = [];
  const peer = {
    socket,
    send(packet) {
      socket.send(Buffer.from(packet));
    },
    waitFor(predicate) {
      const index = queue.findIndex(predicate);
      if (index !== -1) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index !== -1) waiters.splice(index, 1);
          reject(new Error("Timed out waiting for game server packet."));
        }, 3_000);
        const waiter = {
          predicate,
          resolve(value) {
            clearTimeout(timer);
            resolve(value);
          }
        };
        waiters.push(waiter);
      });
    }
  };
  socket.on("message", (data, isBinary) => {
    const message = {
      isBinary,
      data: isBinary ? Buffer.from(data) : JSON.parse(data.toString())
    };
    const index = waiters.findIndex(waiter => waiter.predicate(message));
    if (index === -1) queue.push(message);
    else waiters.splice(index, 1)[0].resolve(message);
  });
  peers.push(peer);
  return peer;
}

async function connectPeer() {
  const peer = createPeer();
  await new Promise((resolve, reject) => {
    peer.socket.once("open", resolve);
    peer.socket.once("error", reject);
  });
  peer.socket.send(JSON.stringify({
    type: "handshake",
    account: { username: "Guest", auras: [], potions: [] }
  }));
  const ready = await peer.waitFor(message => !message.isBinary && message.data.type === "ready");
  assert.equal(ready.data.type, "ready");
  return peer;
}

const isPacket = kind => message => message.isBinary && message.data[0] === kind;

test("the backend runs the existing game protocol, rooms, and roll mechanics", async () => {
  const health = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.deepEqual(await health.json(), { status: "ok" });

  const first = await connectPeer();
  first.send([22]);
  const lobbyList = await first.waitFor(isPacket(23));
  assert.equal(lobbyList.data.readUInt16BE(1), 10);
  assert.equal(lobbyList.data[4], 0);

  first.send([1, 1]);
  await first.waitFor(isPacket(2));
  const firstAccount = await first.waitFor(message =>
    !message.isBinary && message.data.type === "account"
  );
  assert.equal(typeof firstAccount.data.accountId, "string");

  const watcher = await connectPeer();
  watcher.send([1, 1]);
  await watcher.waitFor(isPacket(2));
  await watcher.waitFor(message => !message.isBinary && message.data.type === "account");

  first.send([3, 1]);
  await first.waitFor(isPacket(4));
  const onePlayer = await watcher.waitFor(isPacket(23));
  assert.equal(onePlayer.data[4], 1);

  const second = await connectPeer();
  second.send([1, 1]);
  await second.waitFor(isPacket(2));
  await second.waitFor(message => !message.isBinary && message.data.type === "account");
  second.send([3, 1]);
  await second.waitFor(isPacket(4));
  const twoPlayers = await watcher.waitFor(isPacket(23));
  assert.equal(twoPlayers.data[4], 2);

  const sharedState = await first.waitFor(message =>
    isPacket(8)(message) && message.data.readUInt16BE(1) === 2
  );
  assert.equal(sharedState.data.readUInt16BE(1), 2);

  first.send([9, 1]);
  await first.waitFor(isPacket(10));
});

test("the game server serves no accidental static or lobby-registry endpoints", async () => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/lobbies`);
  assert.equal(response.status, 404);
});
