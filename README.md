# Aura.io

A browser-based RNG game published as a static site. Multiplayer lobby presence
and chat run as a separate Node.js service, so the game itself stays static.

## Deploying

The Render Blueprint in `render.yaml` defines both services: the existing static
site and the `aura-io-multiplayer-api` web service. Deploy the Blueprint to run
both. The frontend connects to
`https://aura-io-multiplayer-api.onrender.com`; if you host the API elsewhere,
add a script setting `window.AURA_MULTIPLAYER_API` before the `multiplayer.js`
script tag in `index.html`, for example:

```html
<script>window.AURA_MULTIPLAYER_API = "https://your-api.example";</script>
```

For local development, run `npm start` in one terminal and serve the repository
root with any static file server in another. The lobby connects to
`http://localhost:3001` when the game is opened from localhost.

Lobby sessions and chat are held in memory and expire after a period of
inactivity; they are not an account or durable chat history.
