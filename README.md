# Aura.io

A browser-based RNG game published as a static site. A separate Node.js service
runs the authoritative game engine and all ten lobbies. Players connect to the
same backend from the existing lobby dropdown; no player's browser hosts a game.

## Deploying

The Render Blueprint in `render.yaml` defines both services: the existing static
site and the `aura-io-multiplayer-api` game server. Deploy the Blueprint to
run both. The frontend connects to
`https://aura-io-multiplayer-api.onrender.com`; if you host the API elsewhere,
add a script setting `window.AURA_MULTIPLAYER_API` before the `game-socket.js`
script tag in `index.html`, for example:

```html
<script>window.AURA_MULTIPLAYER_API = "https://your-api.example";</script>
```

For local development, run `npm install` and `npm start` in one terminal, then
serve the repository root with any static file server in another. The game
connects to `ws://localhost:3001/game` when opened from localhost.

Live game state is held by the backend. Account snapshots are mirrored to the
player's browser storage, so a reconnect can restore progress after a server
restart. The static frontend remains deployable independently of the server.
