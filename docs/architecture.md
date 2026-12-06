# Architecture

This repository is a take-home prototype with three parts: a Vite/React/MUI board, an Apollo Server GraphQL API, and PostgreSQL 16. The browser calls the API for authentication, projects, tasks, summaries, and task status moves. The board is connected, but it does not yet expose all server capabilities or meet the visualization requirement.

## Data model

`server/sql/001-init.sql` defines organizations, users, organization memberships, projects, project statuses, tasks, and task activity events. Tasks carry an organization and project identifier, status, priority, optional assignee and due date, ordering position, and optimistic concurrency version. Composite foreign keys constrain project/status relationships. The model does not yet include task comments, labels, or workspace-level settings. Although `project_statuses` can represent project-specific statuses, the GraphQL API does not expose status-management mutations.

## API and authorization

The GraphQL API in `server/src/index.ts` provides task filtering by status, assignee, priority, due-date bounds, and text; cursor pagination; task summaries; sign-up/login; and task status moves. Pagination orders by `(position,id)` and encodes that pair in the cursor. Page size is limited to 100.

Project and organization reads check membership. Task moves check owner/admin/member roles, validate the requested status belongs to the project, and use a version check inside a transaction. Role enforcement is not yet a complete permission matrix for every operation. Assignee membership validation and broader resolver tests remain to be added.

The `withTenant` helper checks membership, starts a transaction, and sets transaction-local `app.org_ids`. PostgreSQL RLS is enabled and forced on `tasks` only. Do not describe this as RLS across all tenant data: organizations, memberships, projects, statuses, and activity events do not currently have equivalent RLS policies. Every access path must continue to apply explicit tenant and authorization checks.

## Indexing and performance

The task board index `(project_id,status_id,position,id)` supports active board ordering, and the partial assignee/due-date index supports open-task due-date lookups. The overdue predicate and summary aggregates may still scan many project tasks. Validate indexes using representative data and query plans before making performance claims. The current seed runner is a placeholder, so the repository does not yet provide a repeatable 2,000-task benchmark dataset.

## Board behavior

`web/src/App.tsx` provides sign-in/workspace creation, project selection, a GraphQL-backed Kanban board, summary cards, and optimistic task moves followed by a board reload. It has loading, error, and empty states. Search currently filters the loaded tasks in the browser; the board requests only the first 100 tasks and does not fetch later cursor pages or expose the API's status/assignee/priority/date filters. The required data visualization is not implemented. Server authorization remains authoritative; UI state is not a security boundary.

## Next design steps

Before describing the system as complete, add comments, labels, and workspace settings to the data model; expose required reads and writes; complete board cursor fetching, filters, and visualization; and cover tenant isolation, role checks, cursor boundaries, and concurrent task moves with tests. For schema changes, document an expand-migrate-contract sequence and test both old and new application versions during rollout. See [plan2.html](../plan2.html) for the assessment coverage map and remaining deliverables.
