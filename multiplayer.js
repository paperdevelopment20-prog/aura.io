"use strict";

(() => {
  const apiUrl = new URL(
    window.AURA_MULTIPLAYER_API || (
      location.hostname === "localhost" || location.hostname === "127.0.0.1"
        ? "http://localhost:3001"
        : "https://aura-io-multiplayer-api.onrender.com"
    )
  ).href.replace(/\/$/, "");
  const namePattern = /^(\[[a-zA-Z0-9]{1,5}\])?[a-zA-Z0-9]{4,15}$/;
  let sessionId = null;
  let eventSource = null;
  let heartbeatTimer = null;

  const style = document.createElement("style");
  style.textContent = `
    #aura-online-toggle{position:fixed;right:20px;bottom:76px;z-index:10001;border:1px solid #ffffff3a;border-radius:22px;padding:10px 16px;background:#28213a;color:#fff;font:600 14px system-ui;cursor:pointer;box-shadow:0 4px 18px #0006}
    #aura-online-panel{position:fixed;right:20px;bottom:126px;z-index:10001;width:min(340px,calc(100vw - 32px));height:min(440px,calc(100vh - 150px));display:none;flex-direction:column;border:1px solid #ffffff30;border-radius:14px;background:#171421;color:#f5f2ff;font:14px system-ui;box-shadow:0 12px 40px #0009;overflow:hidden}
    #aura-online-panel.open{display:flex}
    #aura-online-head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#241e32}
    #aura-online-status{font-size:12px;color:#b8adca}
    #aura-online-actions{display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid #ffffff18}
    #aura-online-actions button,#aura-online-form button{border:0;border-radius:8px;padding:8px 12px;background:#7560d8;color:#fff;font:600 13px system-ui;cursor:pointer}
    #aura-online-actions button.secondary{background:#393348}
    #aura-online-players{max-height:92px;overflow:auto;padding:8px 12px;border-bottom:1px solid #ffffff18;color:#d9d2e8;font-size:12px}
    #aura-online-feed{flex:1;overflow:auto;padding:10px 12px}
    .aura-online-message{margin:0 0 8px;overflow-wrap:anywhere}
    .aura-online-message strong{color:#c6b7ff}
    #aura-online-form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #ffffff18}
    #aura-online-input{min-width:0;flex:1;border:1px solid #ffffff30;border-radius:8px;padding:8px;background:#100e16;color:#fff;font:14px system-ui}
  `;
  document.head.append(style);

  const toggle = document.createElement("button");
  toggle.id = "aura-online-toggle";
  toggle.type = "button";
  toggle.textContent = "Online";
  toggle.setAttribute("aria-expanded", "false");

  const panel = document.createElement("section");
  panel.id = "aura-online-panel";
  panel.setAttribute("aria-label", "Online lobby");

  const header = document.createElement("div");
  header.id = "aura-online-head";
  const title = document.createElement("strong");
  title.textContent = "Live lobby";
  const status = document.createElement("span");
  status.id = "aura-online-status";
  status.textContent = "Not connected";
  header.append(title, status);

  const actions = document.createElement("div");
  actions.id = "aura-online-actions";
  const joinButton = document.createElement("button");
  joinButton.type = "button";
  joinButton.textContent = "Join lobby";
  actions.append(joinButton);

  const playerList = document.createElement("div");
  playerList.id = "aura-online-players";
  playerList.textContent = "Players appear here when connected.";
  const feed = document.createElement("div");
  feed.id = "aura-online-feed";
  feed.setAttribute("aria-live", "polite");
  const form = document.createElement("form");
  form.id = "aura-online-form";
  const input = document.createElement("input");
  input.id = "aura-online-input";
  input.maxLength = 300;
  input.placeholder = "Say something...";
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Lobby message");
  const sendButton = document.createElement("button");
  sendButton.type = "submit";
  sendButton.textContent = "Send";
  form.append(input, sendButton);
  panel.append(header, actions, playerList, feed, form);

  function getName() {
    const inputName = document.querySelector("#namebar input")?.value.trim();
    if (inputName && namePattern.test(inputName) && !/^(\[\w+\])?guest/i.test(inputName)) {
      return inputName;
    }
    try {
      const account = JSON.parse(localStorage.getItem("rr8:account") || "{}");
      if (typeof account.username === "string"
        && namePattern.test(account.username)
        && !/^(\[\w+\])?guest/i.test(account.username)) {
        return account.username;
      }
    } catch {
      // The game can still use a generated lobby name if its save is malformed.
    }
    return `Player${Math.floor(1000 + Math.random() * 9000)}`;
  }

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
      throw new Error(message);
    }
    return response.status === 204 ? null : response.json();
  }

  function setStatus(message) {
    status.textContent = message;
  }

  function appendMessage(message) {
    const row = document.createElement("p");
    row.className = "aura-online-message";
    const sender = document.createElement("strong");
    sender.textContent = `${message.name}: `;
    row.append(sender, document.createTextNode(message.text));
    feed.append(row);
    while (feed.children.length > 100) feed.firstElementChild.remove();
    feed.scrollTop = feed.scrollHeight;
  }

  function renderPlayers(players) {
    playerList.replaceChildren();
    const count = document.createElement("strong");
    count.textContent = `${players.length} online`;
    playerList.append(count);
    if (players.length) {
      playerList.append(document.createTextNode(` - ${players.map(player => player.name).join(", ")}`));
    }
  }

  async function leaveLobby() {
    const previousSession = sessionId;
    sessionId = null;
    eventSource?.close();
    eventSource = null;
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    joinButton.textContent = "Join lobby";
    playerList.textContent = "Players appear here when connected.";
    setStatus("Not connected");
    if (previousSession) {
      try {
        await request("/api/leave", { sessionId: previousSession });
      } catch {
        // The server may already have expired this session.
      }
    }
  }

  async function joinLobby() {
    joinButton.disabled = true;
    setStatus("Connecting...");
    try {
      const result = await request("/api/join", { name: getName() });
      sessionId = result.sessionId;
      eventSource = new EventSource(`${apiUrl}/api/events?sessionId=${encodeURIComponent(sessionId)}`);
      eventSource.addEventListener("state", event => {
        const state = JSON.parse(event.data);
        renderPlayers(state.players);
        feed.replaceChildren();
        state.messages.forEach(appendMessage);
        setStatus("Connected");
      });
      eventSource.addEventListener("presence", event => renderPlayers(JSON.parse(event.data)));
      eventSource.addEventListener("chat", event => appendMessage(JSON.parse(event.data)));
      eventSource.onopen = () => setStatus("Connected");
      eventSource.onerror = () => setStatus("Reconnecting...");
      heartbeatTimer = setInterval(async () => {
        if (!sessionId) return;
        try {
          await request("/api/heartbeat", { sessionId });
        } catch {
          setStatus("Connection lost - rejoin");
          eventSource?.close();
          eventSource = null;
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
          sessionId = null;
          joinButton.textContent = "Join lobby";
        }
      }, 20_000);
      joinButton.textContent = "Leave lobby";
    } catch (error) {
      setStatus(error.message);
    } finally {
      joinButton.disabled = false;
    }
  }

  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
    if (open && !sessionId) joinLobby();
  });

  joinButton.addEventListener("click", () => {
    if (sessionId) leaveLobby();
    else joinLobby();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!sessionId || !text) return;
    sendButton.disabled = true;
    try {
      await request("/api/chat", { sessionId, text });
      input.value = "";
    } catch (error) {
      setStatus(error.message);
    } finally {
      sendButton.disabled = false;
      input.focus();
    }
  });

  document.body.append(toggle, panel);
})();
