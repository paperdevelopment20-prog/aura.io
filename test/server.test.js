"use strict";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createMultiplayerServer } = require("../server");

let server;
let baseUrl;

before(async () => {
  server = createMultiplayerServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
});

async function post(path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("game lobby registry reports shared occupancy and releases departed players", async () => {
  const health = await fetch(`${baseUrl}/health`);
  assert.deepEqual(await health.json(), { status: "ok" });

  const initial = await fetch(`${baseUrl}/api/lobbies`);
  const initialLobbies = (await initial.json()).lobbies;
  assert.equal(initialLobbies.length, 10);
  assert.deepEqual(initialLobbies[2], { id: 3, players: 0, max: 20 });

  const firstJoin = await post("/api/lobbies/join", { lobbyId: 3 });
  assert.equal(firstJoin.status, 201);
  const { sessionId } = await firstJoin.json();
  const secondJoin = await post("/api/lobbies/join", { lobbyId: 3 });
  assert.equal(secondJoin.status, 201);

  const occupied = await fetch(`${baseUrl}/api/lobbies`);
  assert.equal((await occupied.json()).lobbies[2].players, 2);

  const heartbeat = await post("/api/lobbies/heartbeat", { sessionId });
  assert.equal(heartbeat.status, 204);
  const leave = await post("/api/lobbies/leave", { sessionId });
  assert.equal(leave.status, 204);

  const remaining = await fetch(`${baseUrl}/api/lobbies`);
  assert.equal((await remaining.json()).lobbies[2].players, 1);
});

test("game lobby registry rejects invalid lobby IDs", async () => {
  const response = await post("/api/lobbies/join", { lobbyId: 11 });
  assert.equal(response.status, 400);
});
