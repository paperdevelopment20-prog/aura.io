"use strict";

const http = require("node:http");
const { randomUUID } = require("node:crypto");

const LOBBY_COUNT = 10;
const MAX_PLAYERS_PER_LOBBY = 20;
const SESSION_TIMEOUT_MS = 60_000;

function createMultiplayerServer() {
  const sessions = new Map();

  function removeExpiredSessions() {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (now - session.lastSeen > SESSION_TIMEOUT_MS) sessions.delete(id);
    }
  }

  function lobbyList() {
    const players = new Array(LOBBY_COUNT).fill(0);
    for (const session of sessions.values()) players[session.lobbyId - 1]++;
    return players.map((count, index) => ({
      id: index + 1,
      players: count,
      max: MAX_PLAYERS_PER_LOBBY
    }));
  }

  async function readJson(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 8_192) {
        const error = new Error("Request body is too large.");
        error.statusCode = 413;
        throw error;
      }
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      const error = new Error("Request body must be valid JSON.");
      error.statusCode = 400;
      throw error;
    }
  }

  function sendJson(response, status, value) {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Cache-Control", "no-store");

    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }

    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/lobbies") {
      removeExpiredSessions();
      sendJson(response, 200, { lobbies: lobbyList() });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/lobbies/join") {
      try {
        const body = await readJson(request);
        const lobbyId = body.lobbyId;
        if (!Number.isInteger(lobbyId) || lobbyId < 1 || lobbyId > LOBBY_COUNT) {
          sendJson(response, 400, { error: "Choose a valid game lobby." });
          return;
        }

        removeExpiredSessions();
        const players = [...sessions.values()].filter(session => session.lobbyId === lobbyId).length;
        if (players >= MAX_PLAYERS_PER_LOBBY) {
          sendJson(response, 409, { error: "That game lobby is full." });
          return;
        }

        const sessionId = randomUUID();
        sessions.set(sessionId, { lobbyId, lastSeen: Date.now() });
        sendJson(response, 201, { sessionId });
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
      }
      return;
    }

    if (request.method === "POST" && [
      "/api/lobbies/heartbeat",
      "/api/lobbies/leave"
    ].includes(url.pathname)) {
      try {
        const body = await readJson(request);
        const session = sessions.get(body.sessionId);
        if (!session) {
          sendJson(response, 404, { error: "Game lobby session expired." });
          return;
        }

        if (url.pathname === "/api/lobbies/leave") {
          sessions.delete(body.sessionId);
          response.writeHead(204).end();
          return;
        }

        session.lastSeen = Date.now();
        response.writeHead(204).end();
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
      }
      return;
    }

    response.writeHead(404).end();
  });

  const cleanupTimer = setInterval(removeExpiredSessions, 15_000);
  cleanupTimer.unref();
  server.on("close", () => clearInterval(cleanupTimer));
  return server;
}

if (require.main === module) {
  const server = createMultiplayerServer();
  const port = Number(process.env.PORT) || 3001;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Aura.io lobby registry listening on port ${port}`);
  });
}

module.exports = { createMultiplayerServer };
