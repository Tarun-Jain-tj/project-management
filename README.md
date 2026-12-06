# Project Management Platform

Take-home assessment workspace for a multi-tenant project management API and task board. The GraphQL API has task filtering, cursor pagination, summaries, membership checks, and task moves. The React app signs users in, loads projects/tasks/summaries from GraphQL, and persists task status moves. See [plan2.html](plan2.html) for a requirement-by-requirement implementation and submission status.

## Prerequisites

- Node.js 20 or later and npm
- Docker Desktop with Docker Compose, for PostgreSQL or the full container setup

## Run locally

Start PostgreSQL first. The SQL initialization script creates the development database objects and application role.

```powershell
docker compose up -d db
npm install
npm run seed -w server
npm run dev
```

- Web: http://localhost:5173
- GraphQL: http://localhost:4000/
- PostgreSQL: localhost:5432

### Demo login

- Email: `demo@projectboard.local`
- Password: `DemoPassword123!`

The seed creates a Demo Workspace with four projects and twenty tasks. Each project has Todo, In Progress, and Done tasks, including overdue and upcoming due dates. It is safe to run repeatedly; due dates are relative to the day the seed runs.

![Task board showing seeded tasks across Todo, In Progress, and Done, including an overdue task](docs/task-board-screenshot.png)

Stop the database with `docker compose down`. To remove the local database volume as well, use `docker compose down -v` (this deletes local database data).

## Run with Docker Compose

```powershell
docker compose up --build
```

- Web: http://localhost:5173
- GraphQL: http://localhost:4000/

In another terminal, populate the demo workspace:

```powershell
docker compose exec server npm run seed
```

## Checks

```powershell
npm run typecheck
npm run build
npm test
```

The server test script uses Vitest. `server/test/auth.test.ts` covers password hashing and JWT signature validation; database-backed signup, membership isolation, and board flows still need integration tests against PostgreSQL.

## Current scope and known gaps

- The web board is connected to GraphQL and persists status moves. Its search is client-side over the currently loaded tasks; it requests only the first 100 tasks and does not fetch subsequent cursor pages or expose the API's other filters. It has loading/error/empty states and summary cards, but does not include the required chart.
- PostgreSQL row-level security is enabled for the `tasks` table only. Resolver membership checks also exist, but all tenant-owned tables are not protected by RLS.
- Comments, labels, and workspace settings are not fully modeled or exposed. The activity table currently records task status changes.
- `server/src/seed.ts` creates the local demo owner, workspace, four projects, default statuses, and twenty upserted tasks with varied priorities and due dates.
- Development credentials in Compose and the SQL initialization script are local-only. Replace them and set a secure `JWT_SECRET` before any non-local deployment.
- Signup creates the first owner membership for a new organization; login issues an HS256 JWT with a one-hour expiry. The web client sends it as a bearer token, and project/task resolvers validate current memberships server-side.
- Required assessment artifacts still need completion, including the architecture critique and personal analysis, RFC, implementation explanations, and complete unedited AI transcript. See [plan2.html](plan2.html).
