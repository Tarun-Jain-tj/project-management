import { ApolloServer } from '@apollo/server';
import { startStandaloneServer } from '@apollo/server/standalone';
import { GraphQLError } from 'graphql';
import { Pool, type PoolClient } from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { hashPassword, issueToken, verifyPassword, verifyToken } from './auth.js';

type Context = { userId: string | null };
type Role = 'owner' | 'admin' | 'member' | 'viewer';
type TaskFilter = { statusIds?: string[]; assigneeIds?: string[]; unassigned?: boolean; priorities?: string[]; dueFrom?: string; dueTo?: string; search?: string };
type TaskRow = Record<string, any>;

const typeDefs = await readFile(new URL('../src/schema.graphql', import.meta.url), 'utf8');
const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? 'postgresql://pm_app:pm_app_dev@localhost:5432/pm' });
const unauthenticated = () => new GraphQLError('Sign in to continue.', { extensions: { code: 'UNAUTHENTICATED' } });
const forbidden = () => new GraphQLError('You do not have access to this organization.', { extensions: { code: 'FORBIDDEN' } });
const badInput = (message: string) => new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });

function requireUser(context: Context): string {
  if (!context.userId) throw unauthenticated();
  return context.userId;
}

function cursorFor(position: string | number, id: string): string {
  return Buffer.from(JSON.stringify([Number(position), id])).toString('base64url');
}

function decodeCursor(cursor: string): [number, string] {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'string' && Number.isFinite(value[0])) return value as [number, string];
  } catch { /* Invalid cursors are reported as client input errors. */ }
  throw badInput('Invalid task cursor.');
}

async function withTenant<T>(userId: string, organizationId: string, callback: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const membership = await client.query('SELECT 1 FROM memberships WHERE user_id = $1 AND organization_id = $2', [userId, organizationId]);
    if (!membership.rowCount) throw forbidden();
    await client.query("SELECT set_config('app.org_ids', $1, true)", [organizationId]);
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function projectForUser(userId: string, projectId: string) {
  const result = await pool.query(
    `SELECT p.id, p.organization_id AS "organizationId", p.key, p.name
     FROM projects p JOIN memberships m ON m.organization_id = p.organization_id
     WHERE p.id = $1 AND m.user_id = $2 AND p.archived_at IS NULL`, [projectId, userId]);
  if (!result.rows[0]) throw forbidden();
  return result.rows[0] as { id: string; organizationId: string; key: string; name: string };
}

function addFilters(filter: TaskFilter | undefined, values: unknown[], clauses: string[]): void {
  if (!filter) return;
  const add = (value: unknown) => { values.push(value); return `$${values.length}`; };
  if (filter.statusIds?.length) clauses.push(`t.status_id = ANY(${add(filter.statusIds)}::uuid[])`);
  if (filter.assigneeIds?.length) clauses.push(`t.assignee_id = ANY(${add(filter.assigneeIds)}::uuid[])`);
  if (filter.unassigned) clauses.push('t.assignee_id IS NULL');
  if (filter.priorities?.length) clauses.push(`t.priority = ANY(${add(filter.priorities.map((value) => value.toLowerCase()))}::task_priority[])`);
  if (filter.dueFrom) clauses.push(`t.due_date >= ${add(filter.dueFrom)}::date`);
  if (filter.dueTo) clauses.push(`t.due_date <= ${add(filter.dueTo)}::date`);
  if (filter.search?.trim()) clauses.push(`(t.title ILIKE ${add(`%${filter.search.trim()}%`)} OR (p.key || '-' || t.number::text) ILIKE $${values.length})`);
}

const taskSelect = `SELECT t.id, p.key || '-' || t.number::text AS identifier, t.title, t.description,
  json_build_object('id', s.id, 'name', s.name, 'category', upper(s.category::text), 'position', s.position) AS status,
  upper(t.priority::text) AS priority,
  CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'email', u.email) END AS assignee,
  t.due_date::text AS "dueDate", t.position::float8 AS position, t.version,
  COALESCE(NOT t.is_done AND t.due_date < CURRENT_DATE, false) AS "isOverdue"
  FROM tasks t JOIN projects p ON p.id = t.project_id JOIN project_statuses s ON s.id = t.status_id
  LEFT JOIN users u ON u.id = t.assignee_id`;

async function queryTasks(userId: string, project: { id: string; organizationId: string }, filter: TaskFilter | undefined, first: number, after?: string) {
  if (!Number.isInteger(first) || first < 1 || first > 100) throw badInput('first must be between 1 and 100.');
  return withTenant(userId, project.organizationId, async (client) => {
    const values: unknown[] = [project.id];
    const clauses = ['t.project_id = $1', 't.deleted_at IS NULL'];
    addFilters(filter, values, clauses);
    if (after) {
      const [position, id] = decodeCursor(after);
      values.push(position, id);
      clauses.push(`(t.position, t.id) > ($${values.length - 1}::numeric, $${values.length}::uuid)`);
    }
    const rowsResult = await client.query(`${taskSelect} WHERE ${clauses.join(' AND ')} ORDER BY t.position, t.id LIMIT ${first + 1}`, values);
    const pageRows = rowsResult.rows.slice(0, first) as TaskRow[];
    const countValues: unknown[] = [project.id];
    const countClauses = ['t.project_id = $1', 't.deleted_at IS NULL'];
    addFilters(filter, countValues, countClauses);
    const count = await client.query(`SELECT count(*)::int AS total FROM tasks t JOIN projects p ON p.id = t.project_id WHERE ${countClauses.join(' AND ')}`, countValues);
    const edges = pageRows.map((node) => ({ cursor: cursorFor(node.position, node.id), node }));
    return { edges, pageInfo: { hasNextPage: rowsResult.rows.length > first, endCursor: edges.at(-1)?.cursor ?? null }, totalCount: count.rows[0].total as number };
  });
}

async function taskSummary(userId: string, project: { id: string; organizationId: string }, filter: TaskFilter | undefined) {
  return withTenant(userId, project.organizationId, async (client) => {
    const values: unknown[] = [project.id];
    const clauses = ['t.project_id = $1', 't.deleted_at IS NULL'];
    addFilters(filter, values, clauses);
    const where = clauses.join(' AND ');
    const [totals, statuses, priorities, assignees] = await Promise.all([
      client.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT t.is_done AND t.due_date < CURRENT_DATE)::int AS overdue FROM tasks t JOIN projects p ON p.id=t.project_id WHERE ${where}`, values),
      client.query(`SELECT s.id, s.name, upper(s.category::text) AS category, s.position, count(*)::int AS count FROM tasks t JOIN projects p ON p.id=t.project_id JOIN project_statuses s ON s.id=t.status_id WHERE ${where} GROUP BY s.id ORDER BY s.position`, values),
      client.query(`SELECT upper(t.priority::text) AS priority, count(*)::int AS count FROM tasks t JOIN projects p ON p.id=t.project_id WHERE ${where} GROUP BY t.priority`, values),
      client.query(`SELECT u.id, u.name, u.email, count(*)::int AS count FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN users u ON u.id=t.assignee_id WHERE ${where} GROUP BY u.id, u.name, u.email`, values),
    ]);
    return {
      total: totals.rows[0].total, overdue: totals.rows[0].overdue,
      byStatus: statuses.rows.map((row) => ({ status: { id: row.id, name: row.name, category: row.category, position: row.position }, count: row.count })),
      byPriority: priorities.rows.map((row) => ({ priority: row.priority, count: row.count })),
      byAssignee: assignees.rows.map((row) => ({ assignee: row.id ? { id: row.id, name: row.name, email: row.email } : null, count: row.count })),
    };
  });
}

const resolvers = {
  Date: { serialize: (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value), parseValue: (value: unknown) => String(value) },
  DateTime: { serialize: (value: unknown) => value instanceof Date ? value.toISOString() : String(value), parseValue: (value: unknown) => String(value) },
  Query: {
    me: async (_: unknown, __: unknown, context: Context) => {
      const userId = requireUser(context);
      const result = await pool.query('SELECT id, name, email FROM users WHERE id = $1', [userId]);
      if (!result.rows[0]) throw unauthenticated();
      return result.rows[0];
    },
    organizations: async (_: unknown, __: unknown, context: Context) => {
      const userId = requireUser(context);
      const result = await pool.query(`SELECT o.id, o.name, o.slug FROM organizations o JOIN memberships m ON m.organization_id=o.id WHERE m.user_id=$1 ORDER BY o.name`, [userId]);
      return result.rows;
    },
    project: async (_: unknown, { id }: { id: string }, context: Context) => projectForUser(requireUser(context), id),
    tasks: async (_: unknown, args: { projectId: string; filter?: TaskFilter; first?: number; after?: string }, context: Context) => {
      const userId = requireUser(context);
      const project = await projectForUser(userId, args.projectId);
      return queryTasks(userId, project, args.filter, args.first ?? 20, args.after);
    },
    taskSummary: async (_: unknown, args: { projectId: string; filter?: TaskFilter }, context: Context) => {
      const userId = requireUser(context);
      return taskSummary(userId, await projectForUser(userId, args.projectId), args.filter);
    },
  },
  Organization: {
    projects: async (organization: { id: string }, _: unknown, context: Context) => {
      const userId = requireUser(context);
      const result = await pool.query(`SELECT p.id, p.organization_id AS "organizationId", p.key, p.name FROM projects p JOIN memberships m ON m.organization_id=p.organization_id WHERE p.organization_id=$1 AND m.user_id=$2 AND p.archived_at IS NULL ORDER BY p.name`, [organization.id, userId]);
      return result.rows;
    },
  },
  Project: {
    statuses: async (project: { id: string; organizationId: string }, _: unknown, context: Context) => {
      const userId = requireUser(context);
      await projectForUser(userId, project.id);
      const result = await pool.query(`SELECT id, name, upper(category::text) AS category, position FROM project_statuses WHERE project_id=$1 ORDER BY position`, [project.id]);
      return result.rows;
    },
    labels: () => [],
  },
  Mutation: {
    signUp: async (_: unknown, { input }: { input: { name: string; email: string; password: string; organizationName: string } }) => {
      const name = input.name.trim();
      const email = input.email.trim().toLowerCase();
      const organizationName = input.organizationName.trim();
      if (name.length < 2 || name.length > 100) throw badInput('Name must be between 2 and 100 characters.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badInput('Enter a valid email address.');
      if (input.password.length < 12 || input.password.length > 200) throw badInput('Password must be between 12 and 200 characters.');
      if (organizationName.length < 2 || organizationName.length > 100) throw badInput('Organization name must be between 2 and 100 characters.');
      const passwordHash = await hashPassword(input.password);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const user = await client.query('INSERT INTO users (name,email,password_hash) VALUES ($1,$2,$3) RETURNING id,name,email', [name,email,passwordHash]);
        const orgSlug = `${organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'workspace'}-${randomSuffix()}`;
        const organization = await client.query('INSERT INTO organizations (name,slug) VALUES ($1,$2) RETURNING id', [organizationName,orgSlug]);
        await client.query("INSERT INTO memberships (organization_id,user_id,role) VALUES ($1,$2,'owner')", [organization.rows[0].id,user.rows[0].id]);
        const project = await client.query('INSERT INTO projects (organization_id,key,name) VALUES ($1,$2,$3) RETURNING id', [organization.rows[0].id,'WORK','Team project']);
        await client.query(`INSERT INTO project_statuses (organization_id,project_id,name,category,position) VALUES
          ($1,$2,'Todo','todo',0),($1,$2,'In Progress','in_progress',1),($1,$2,'Done','done',2)`, [organization.rows[0].id,project.rows[0].id]);
        await client.query("SELECT set_config('app.org_ids',$1,true)", [organization.rows[0].id]);
        await client.query(`INSERT INTO tasks (organization_id,project_id,status_id,number,title,priority,position)
          SELECT $1,$2,s.id,v.number,v.title,v.priority::task_priority,v.number * 1024
          FROM (VALUES (1,'Set up your first project','medium','Todo'),(2,'Invite a teammate','low','Todo'),(3,'Track your first milestone','high','In Progress')) AS v(number,title,priority,status_name)
          JOIN project_statuses s ON s.project_id=$2 AND s.name=v.status_name`, [organization.rows[0].id,project.rows[0].id]);
        await client.query('COMMIT');
        return { token: issueToken(user.rows[0].id), user: user.rows[0] };
      } catch (error: any) {
        await client.query('ROLLBACK');
        if (error.code === '23505') throw badInput('An account with this email already exists.');
        throw error;
      } finally {
        client.release();
      }
    },
    logIn: async (_: unknown, { input }: { input: { email: string; password: string } }) => {
      const email = input.email.trim().toLowerCase();
      const result = await pool.query('SELECT id,name,email,password_hash AS "passwordHash" FROM users WHERE email=$1', [email]);
      const user = result.rows[0];
      if (!user || !(await verifyPassword(input.password, user.passwordHash))) throw new GraphQLError('Email or password is incorrect.', { extensions: { code: 'UNAUTHENTICATED' } });
      return { token: issueToken(user.id), user: { id: user.id, name: user.name, email: user.email } };
    },
    moveTask: async (_: unknown, { input }: { input: { id: string; expectedVersion: number; statusId: string } }, context: Context) => {
      const userId = requireUser(context);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const allowedOrgs = await client.query('SELECT organization_id FROM memberships WHERE user_id=$1', [userId]);
        await client.query("SELECT set_config('app.org_ids',$1,true)", [allowedOrgs.rows.map((row) => row.organization_id).join(',')]);
        const taskResult = await client.query(`SELECT t.id,t.project_id,t.organization_id,t.status_id,t.version,s.name AS status_name,m.role
          FROM tasks t JOIN project_statuses s ON s.id=t.status_id JOIN memberships m ON m.organization_id=t.organization_id
          WHERE t.id=$1 AND m.user_id=$2 AND t.deleted_at IS NULL FOR UPDATE OF t`, [input.id,userId]);
        const task = taskResult.rows[0];
        if (!task) throw forbidden();
        if (!['owner','admin','member'].includes(task.role as Role)) throw forbidden();
        if (task.version !== input.expectedVersion) throw new GraphQLError('Task changed; refresh and retry.', { extensions: { code: 'CONFLICT' } });
        const statusResult = await client.query('SELECT id,name FROM project_statuses WHERE id=$1 AND project_id=$2', [input.statusId,task.project_id]);
        if (!statusResult.rows[0]) throw badInput('Status does not belong to this project.');
        const maxPosition = await client.query('SELECT COALESCE(max(position),0)+1024 AS position FROM tasks WHERE project_id=$1 AND status_id=$2 AND deleted_at IS NULL', [task.project_id,input.statusId]);
        const updated = await client.query(`UPDATE tasks SET status_id=$1,position=$2,version=version+1,updated_at=now(),is_done=(SELECT category='done' FROM project_statuses WHERE id=$1)
          WHERE id=$3 AND version=$4 RETURNING id`, [input.statusId,maxPosition.rows[0].position,input.id,input.expectedVersion]);
        if (!updated.rowCount) throw new GraphQLError('Task changed; refresh and retry.', { extensions: { code: 'CONFLICT' } });
        await client.query('INSERT INTO activity_events (organization_id,task_id,actor_id,action,diff) VALUES ($1,$2,$3,$4,$5)', [task.organization_id,task.id,userId,'status_changed',JSON.stringify({status:{from:task.status_name,to:statusResult.rows[0].name}})]);
        const refreshed = await client.query(`${taskSelect} WHERE t.id=$1`, [input.id]);
        await client.query('COMMIT');
        return refreshed.rows[0];
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  },
};

function randomSuffix(): string {
  return randomUUID().slice(0, 8);
}

const server = new ApolloServer({ typeDefs, resolvers });
const { url } = await startStandaloneServer(server, {
  listen: { port: Number(process.env.PORT || 4000) },
  context: async ({ req }): Promise<Context> => {
    const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
    return { userId: match ? verifyToken(match[1]) : null };
  },
});
console.log(`GraphQL server ready at ${url}`);
