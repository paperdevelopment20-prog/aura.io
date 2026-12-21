"use strict";

const http = require("node:http");
const { randomUUID } = require("node:crypto");

const MAX_PLAYERS = 100;
const MAX_MESSAGE_LENGTH = 300;
const MESSAGE_HISTORY_LENGTH = 50;
const SESSION_TIMEOUT_MS = 60_000;
const CHAT_COOLDOWN_MS = 1_000;

function createMultiplayerServer() {
  const sessions = new Map();
  const streams = new Map();
  const messages = [];

  function writeEvent(response, event, data) {
    if (!response.destroyed) {
      response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  }

  function players() {
    return [...sessions.values()].map(({ id, name }) => ({ id, name }));
  }

  function broadcast(event, data) {
    for (const connections of streams.values()) {
      for (const response of connections) {
        writeEvent(response, event, data);
      }
    }
  }

  function broadcastPresence() {
    broadcast("presence", players());
  }

  function removeSession(id) {
    if (!sessions.delete(id)) return;
    for (const response of streams.get(id) || []) response.end();
    streams.delete(id);
    broadcastPresence();
  }

  function cleanupExpiredSessions() {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (now - session.lastSeen > SESSION_TIMEOUT_MS) removeSession(id);
    }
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
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ status: "ok" }));
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/join") {
      try {
        const body = await readJson(request);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (!/^(\[[a-zA-Z0-9]{1,5}\])?[a-zA-Z0-9]{4,15}$/.test(name) || /^(\[\w+\])?guest/i.test(name)) {
          response.writeHead(400).end(JSON.stringify({ error: "Choose a valid player name." }));
          return;
        }
        cleanupExpiredSessions();
        if (sessions.size >= MAX_PLAYERS) {
          response.writeHead(503).end(JSON.stringify({ error: "The lobby is full." }));
          return;
        }
        const id = randomUUID();
        sessions.set(id, { id, name, lastSeen: Date.now(), lastChat: 0 });
        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ sessionId: id }));
        broadcastPresence();
      } catch (error) {
        response.writeHead(error.statusCode || 400, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: error.message }));
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/events") {
      const id = url.searchParams.get("sessionId");
      const session = sessions.get(id);
      if (!session) {
        response.writeHead(404).end();
        return;
      }
      session.lastSeen = Date.now();
      response.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no"
      });
      response.write("retry: 3000\n\n");
      writeEvent(response, "state", { players: players(), messages });
      const connections = streams.get(id) || new Set();
      connections.add(response);
      streams.set(id, connections);
      const heartbeat = setInterval(() => {
        if (!response.destroyed) response.write(": keep-alive\n\n");
      }, 20_000);
      response.on("close", () => {
        clearInterval(heartbeat);
        connections.delete(response);
        if (connections.size === 0) streams.delete(id);
      });
      return;
    }

    if (request.method === "POST" && ["/api/heartbeat", "/api/chat", "/api/leave"].includes(url.pathname)) {
      try {
        const body = await readJson(request);
        const session = sessions.get(body.sessionId);
        if (!session) {
          response.writeHead(404).end(JSON.stringify({ error: "Lobby session expired." }));
          return;
        }
        session.lastSeen = Date.now();

        if (url.pathname === "/api/heartbeat") {
          response.writeHead(204).end();
          return;
        }

        if (url.pathname === "/api/leave") {
          removeSession(session.id);
          response.writeHead(204).end();
          return;
        }

        const text = typeof body.text === "string"
          ? body.text.replace(/[\u0000-\u001f\u007f]/g, "").trim()
          : "";
        if (!text || Array.from(text).length > MAX_MESSAGE_LENGTH) {
          response.writeHead(400, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: `Messages must be 1-${MAX_MESSAGE_LENGTH} characters.` }));
          return;
        }
        if (Date.now() - session.lastChat < CHAT_COOLDOWN_MS) {
          response.writeHead(429, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: "Please wait before sending another message." }));
          return;
        }
        session.lastChat = Date.now();
        const message = { name: session.name, text, at: session.lastChat };
        messages.push(message);
        if (messages.length > MESSAGE_HISTORY_LENGTH) messages.shift();
        broadcast("chat", message);
        response.writeHead(204).end();
      } catch (error) {
        response.writeHead(error.statusCode || 400, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: error.message }));
      }
      return;
    }

    response.writeHead(404).end();
  });

  const cleanupTimer = setInterval(cleanupExpiredSessions, 15_000);
  cleanupTimer.unref();
  server.on("close", () => clearInterval(cleanupTimer));
  return server;
}

if (require.main === module) {
  const server = createMultiplayerServer();
  const port = Number(process.env.PORT) || 3001;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Aura.io multiplayer API listening on port ${port}`);
  });
}

module.exports = { createMultiplayerServer };
