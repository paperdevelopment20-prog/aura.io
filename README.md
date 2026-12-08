# Aura.io — Render deployment

This repository is packaged as a **Render Static Site**. The game is a single-file browser build (`index.html`); its multiplayer bridge is included in that file, so this package does not require a separate Node/WebSocket game server.

## Deploy to Render

1. Create a GitHub repository (for example, `aura-io`).
2. Upload the contents of this folder to the repository root. Make sure `index.html` is at the root, not inside another nested folder.
3. In Render, choose **New → Blueprint** and connect the GitHub repository. Render will read `render.yaml` and create the static site.
4. Wait for the deploy to finish, then open the `.onrender.com` URL.

You can also create a **Static Site** manually with the repository connected, no build command, and `.` as the publish directory.

## Multiplayer notes

- The game uses browser-hosted lobbies and peer-to-peer data connections. PeerJS's public signaling service is used to help browsers find one another.
- The player who hosts a lobby must keep that game tab open. If the host closes the tab or loses connection, that lobby will end.
- The bundled lobby setup is configured for 10 lobby IDs and up to 20 players per lobby.
- Players need a modern browser with WebRTC support. Some school/work networks or strict firewalls may block peer-to-peer connections.
- This is peer-hosted multiplayer, not a dedicated always-on server. Player/account progress is stored in each browser's local storage, not in a shared database.

## Project files

- `index.html` — complete game client, visuals, game logic, and browser-hosted multiplayer bridge.
- `render.yaml` — Render Static Site blueprint.

No build step or Node.js package installation is required for this static deployment.
