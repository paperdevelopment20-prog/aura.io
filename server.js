"use strict";

const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { WebSocket, WebSocketServer } = require("ws");
const { loadGameEngine } = require("./game-engine");

const LOBBY_COUNT = 10;
const MAX_PLAYERS_PER_LOBBY = 20;
const MAX_ACCOUNT_MONEY = 4_294_967_295;
const MAX_INVENTORY_SIZE = 1_000;

function validInteger(value, min, max, fallback) {
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function normalizeAccount(source = {}, recipes = {}) {
  const validAura = value => Number.isInteger(value) && value >= 1 && value <= 25;
  const auras = Array.isArray(source.auras)
    ? source.auras.filter(validAura).slice(0, MAX_INVENTORY_SIZE)
    : [];
  const pending = source.pendingRoll;
  const pendingRoll = pending
    && Object.hasOwn(recipes, pending.recipeKind)
    && validAura(pending.aura)
    ? { recipeKind: pending.recipeKind, aura: pending.aura }
    : null;
  const username = typeof source.username === "string"
    && /^(\[[a-zA-Z0-9]{1,5}\])?[a-zA-Z0-9]{4,15}$/.test(source.username)
    ? source.username
    : "Guest";
  let potionCapacity = 10;
  const potions = [0, 1, 2, 3, 4].map(index => {
    const count = Math.min(
      potionCapacity,
      validInteger(Array.isArray(source.potions) ? source.potions[index] : 0, 0, 10, 0)
    );
    potionCapacity -= count;
    return count;
  });
  const found = Array.isArray(source.found)
    ? source.found.filter(validAura)
    : [];
  for (const aura of auras) found.push(aura);
  if (pendingRoll) found.push(pendingRoll.aura);

  return {
    found: [...new Set(found)],
    username,
    money: validInteger(source.money, 0, MAX_ACCOUNT_MONEY, 0),
    auras,
    equippedIndex: validInteger(source.equippedIndex, 0, auras.length - 1, null),
    inventorySize: validInteger(source.inventorySize, 6, MAX_INVENTORY_SIZE, 6),
    fast: source.fast === true,
    auto: source.auto === true,
    luckEnabled: source.luckEnabled !== false,
    luckResetVersion: source.luckResetVersion === 1 ? 1 : 0,
    luck2Level: validInteger(source.luck2Level, 0, 4, 0),
    lockedAuras: auras.map((_, index) =>
      Array.isArray(source.lockedAuras) && source.lockedAuras[index] === true
    ),
    numRolls: validInteger(source.numRolls, 0, MAX_ACCOUNT_MONEY, 0),
    potions,
    pendingRoll
  };
}

function createAccountStore(engine) {
  const accounts = new Map();
  let currentClient = null;

  function usernameAvailable(username, exceptId) {
    if (username === "Guest") return true;
    const normalized = username.toLowerCase();
    return ![...accounts.entries()].some(([id, record]) =>
      id !== exceptId && record.account.username.toLowerCase() === normalized
    );
  }

  function sendAccount(id) {
    const client = accounts.get(id)?.client;
    const record = accounts.get(id);
    if (!client || !record || client.socket.readyState !== WebSocket.OPEN) return;
    client.socket.send(JSON.stringify({
      type: "account",
      accountId: id,
      password: record.password,
      account: record.account
    }));
  }

  const store = {
    create() {
      const hello = currentClient?.hello || {};
      const requestedId = typeof hello.accountId === "string" ? hello.accountId : "";
      const requestedPassword = typeof hello.password === "string" ? hello.password : "";
      const restore = requestedId && requestedPassword && !accounts.has(requestedId);
      const id = restore ? requestedId : randomUUID();
      const password = restore ? requestedPassword : randomUUID();
      const account = normalizeAccount(
        requestedId && accounts.has(requestedId) ? {} : hello.account,
        engine.Ee
      );
      if (!usernameAvailable(account.username, id)) account.username = "Guest";
      const record = { password, account, client: currentClient };
      accounts.set(id, record);
      return { id, password, account };
    },
    authenticate(id, password) {
      let record = accounts.get(id);
      if (!record) {
        const hello = currentClient?.hello || {};
        if (hello.accountId !== id || hello.password !== password) return null;
        const account = normalizeAccount(hello.account, engine.Ee);
        if (!usernameAvailable(account.username, id)) account.username = "Guest";
        record = { password, account, client: currentClient };
        accounts.set(id, record);
      }
      if (record.password !== password) return null;
      record.client = currentClient;
      return record.account;
    },
    save(id, account) {
      const record = accounts.get(id);
      if (!record) return;
      const normalized = normalizeAccount(account, engine.Ee);
      Object.assign(account, normalized);
      record.account = account;
      record.client = currentClient || record.client;
      sendAccount(id);
    },
    claimName(id, account, username) {
      if (!usernameAvailable(username, id)) return false;
      account.username = username;
      return true;
    },
    setCurrentClient(client) {
      currentClient = client;
    }
  };

  return store;
}

function createMultiplayerServer() {
  const engine = loadGameEngine();
  const store = createAccountStore(engine);
  const game = new engine.Ke(store, {
    lobbies: LOBBY_COUNT,
    maxPlayers: MAX_PLAYERS_PER_LOBBY
  });
  const clients = new Set();
  const websocketServer = new WebSocketServer({ noServer: true, maxPayload: 65_536 });

  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ status: "ok" }));
      return;
    }
    response.writeHead(404).end();
  });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname !== "/game") {
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, client => {
      websocketServer.emit("connection", client, request);
    });
  });

  websocketServer.on("connection", socket => {
    let handshakeComplete = false;
    const client = {
      socket,
      hello: null,
      accountSent: false,
      alive: true
    };
    clients.add(client);

    const connection = {
      send(packet) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(packet, { binary: true });
        }
      },
      close(reason) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.close(1008, String(reason || "Disconnected").slice(0, 120));
        }
      }
    };
    const session = game.connect(connection);
    client.session = session;

    socket.on("pong", () => { client.alive = true; });
    socket.on("message", (data, isBinary) => {
      if (!handshakeComplete) {
        if (isBinary) {
          socket.close(1008, "Handshake required.");
          return;
        }
        try {
          const hello = JSON.parse(data.toString());
          if (!hello || hello.type !== "handshake") throw new Error("Invalid handshake.");
          client.hello = {
            accountId: typeof hello.accountId === "string" ? hello.accountId : "",
            password: typeof hello.password === "string" ? hello.password : "",
            account: hello.account && typeof hello.account === "object" ? hello.account : {}
          };
          handshakeComplete = true;
          socket.send(JSON.stringify({ type: "ready" }));
        } catch {
          socket.close(1008, "Invalid handshake.");
        }
        return;
      }

      if (!isBinary || data.length > 1_024) {
        socket.close(1008, "Invalid game packet.");
        return;
      }
      try {
        store.setCurrentClient(client);
        const previousLobby = session.lobby;
        game.receive(session, Buffer.from(data));
        if (session.lobby !== previousLobby) game.broadcastLobbies();
        if (session.accountId && !client.accountSent) {
          client.accountSent = true;
          store.save(session.accountId, session.account);
        }
      } catch (error) {
        console.error("Game packet processing failed:", error);
        socket.close(1011, "Game server error.");
      } finally {
        store.setCurrentClient(null);
      }
    });

    socket.on("close", () => {
      clients.delete(client);
      game.disconnect(session);
    });
    socket.on("error", error => {
      console.error("Game WebSocket error:", error.message);
    });
  });

  const tickTimer = setInterval(() => game.tick(), 33);
  const heartbeatTimer = setInterval(() => {
    for (const client of clients) {
      if (client.socket.readyState !== WebSocket.OPEN) continue;
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }, 30_000);
  tickTimer.unref();
  heartbeatTimer.unref();
  server.on("close", () => {
    clearInterval(tickTimer);
    clearInterval(heartbeatTimer);
    websocketServer.close();
  });
  server.gameEngine = game;
  server.websocketServer = websocketServer;
  return server;
}

if (require.main === module) {
  const server = createMultiplayerServer();
  const port = Number(process.env.PORT) || 3001;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Aura.io authoritative game server listening on port ${port}`);
  });
}

module.exports = { createMultiplayerServer, loadGameEngine };
