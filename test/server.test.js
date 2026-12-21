"use strict";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createMultiplayerServer } = require("../server");

let server;
let baseUrl;
const eventControllers = [];

before(async () => {
  server = createMultiplayerServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const controller of eventControllers) controller.abort();
  await new Promise(resolve => server.close(resolve));
});

function eventReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    async waitFor(eventName) {
      while (true) {
        const eventStart = buffer.indexOf(`event: ${eventName}\n`);
        if (eventStart !== -1) {
          const eventEnd = buffer.indexOf("\n\n", eventStart);
          if (eventEnd !== -1) {
            const event = buffer.slice(eventStart, eventEnd);
            buffer = buffer.slice(eventEnd + 2);
            return JSON.parse(event.split("\n").find(line => line.startsWith("data: ")).slice(6));
          }
        }
        const { done, value } = await reader.read();
        assert.equal(done, false, "event stream closed unexpectedly");
        buffer += decoder.decode(value, { stream: true });
      }
    }
  };
}

test("lobby exposes live presence and broadcasts chat safely", async () => {
  const health = await fetch(`${baseUrl}/health`);
  assert.deepEqual(await health.json(), { status: "ok" });

  const invalidJoin = await fetch(`${baseUrl}/api/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Guest" })
  });
  assert.equal(invalidJoin.status, 400);

  const firstJoin = await fetch(`${baseUrl}/api/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "AlphaPlayer" })
  });
  assert.equal(firstJoin.status, 201);
  const { sessionId } = await firstJoin.json();

  const controller = new AbortController();
  eventControllers.push(controller);
  const stream = await fetch(`${baseUrl}/api/events?sessionId=${sessionId}`, {
    signal: controller.signal
  });
  const events = eventReader(stream);
  assert.equal((await events.waitFor("state")).players[0].name, "AlphaPlayer");

  const secondJoin = await fetch(`${baseUrl}/api/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "[AURA]BetaPlayer" })
  });
  assert.equal(secondJoin.status, 201);
  const presence = await events.waitFor("presence");
  assert.deepEqual(presence.map(player => player.name).sort(), ["AlphaPlayer", "[AURA]BetaPlayer"]);

  const chat = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId, text: "<hello>" })
  });
  assert.equal(chat.status, 204);
  const message = await events.waitFor("chat");
  assert.equal(message.name, "AlphaPlayer");
  assert.equal(message.text, "<hello>");
  assert.equal(typeof message.at, "number");
});
