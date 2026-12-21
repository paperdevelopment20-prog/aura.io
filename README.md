# Aura.io

A browser-based RNG game published as a static site. A separate Node.js service
keeps occupancy for the game's existing numbered lobbies, so players see shared
lobby counts in the game's dropdown. The selected game's existing browser-hosted
gameplay and mechanics remain unchanged.

## Deploying

The Render Blueprint in `render.yaml` defines both services: the existing static
site and the `aura-io-multiplayer-api` lobby registry. Deploy the Blueprint to
run both. The frontend connects to
`https://aura-io-multiplayer-api.onrender.com`; if you host the API elsewhere,
add a script setting `window.AURA_MULTIPLAYER_API` before the `game-lobbies.js`
script tag in `index.html`, for example:

```html
<script>window.AURA_MULTIPLAYER_API = "https://your-api.example";</script>
```

For local development, run `npm start` in one terminal and serve the repository
root with any static file server in another. The lobby connects to
`http://localhost:3001` when the game is opened from localhost.

Lobby occupancy is held in memory and expires after inactivity. Players still
connect to the selected game using the existing browser-hosted PeerJS flow.
