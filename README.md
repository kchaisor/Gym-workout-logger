# Gym Workout Logger

Fast workout logging for iPhone. Workouts live on a private server with a Postgres database, and Liftwright (the coaching bot) hears about each one and sends back targets for the next.

- [SPEC.md](SPEC.md): what it does, the API and the Liftwright protocol.
- [CLAUDE.md](CLAUDE.md): commands and working rules.

## Run locally

```bash
npm install
npm run dev:server   # the API, on port 3000
npm run dev          # the screens, in a second terminal
```

Open http://localhost:5173/Gym-workout-logger/. Without `DATABASE_URL`, workouts are kept in memory and lost when the server stops.

To run it as one process, as it is published:

```bash
npm run build
npm start
```

## Moving from v1

v1 kept everything in the phone's browser. In v1, open **Settings** and export a backup. In v2, open **Settings → Import old history** and choose that file. Importing twice is safe.

## On the iPhone

Open the app in Safari, then Share → **Add to Home Screen**. The app opens without signal, but logging a set needs the server.

## GitHub Pages

A push to `main` runs `.github/workflows/pages.yml`, which publishes `dist/` to https://vinboy88.github.io/Gym-workout-logger/. Pages has no server, so the v2 screens cannot load or save anything there. Export the v1 backup from that address before merging v2 to `main`.
