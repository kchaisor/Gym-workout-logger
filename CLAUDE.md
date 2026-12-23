# Gym Workout Logger: working rules

Read `SPEC.md` first: it is the source of truth for the data model, API and Liftwright protocol.
Change it in the same commit as any behaviour it describes.

## Commands

| Command | Does |
| --- | --- |
| `npm run typecheck` | Strict TypeScript over the frontend, server and tests |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm test` | All tests, on the in-memory database |
| `TEST_DATABASE_URL=… npm test` | Also runs the server tests on a scratch Postgres |
| `npm run build` | Frontend to `dist/`, server to `dist-server/` |
| `npm start` | Runs the built server |
| `npm run audit:iphone` | After a build: drives the screens in a phone-sized browser, then stops |

All four checks must pass before work is done. Changes to `src/server/db/` or `db/migrations/` must
also pass with `TEST_DATABASE_URL` set, because the default run never touches Postgres.

## Layout

- `src/` is the React frontend; `src/server/` is the Node server. The server imports only types from
  the frontend. The frontend imports only types from the server, plus `names.ts`.
- `src/server/db/repository.ts` is the storage contract. The Postgres and in-memory versions must
  behave the same, and the shared tests check that they do.
- `db/migrations/NNN_name.sql` runs in order on start. Never edit one that has shipped; add another.
- `specs/GymOutbox.tla` models completion, delivery and import. Change it together with
  `stateMachine.test.ts`. The command to check it is at the top of `GymOutbox.cfg`.

## Coding bar

- TypeScript strict. No `any` outside the test helpers.
- Thin dependencies: the server uses Node's own HTTP server and `pg`. Ask before adding a package.
- Every bug fix adds a test or lint rule that would have caught it.
- All data access goes through `repo.transaction`. No network calls inside one.
- Server imports end in `.js`, because the build runs directly in Node.
- Secrets come from environment variables and never appear in logs, errors or the database.

## Never

- Import `cursor/identity.ts` from browser code. The server reads the signed-in viewer; the
  screens never do. Lint and a test both enforce this.
- Leave a dev server running in the background. Tests listen on port 0 and close in `afterEach`.
- Push, merge or touch `main` without Kelvin's go. `main` publishes to GitHub Pages.
