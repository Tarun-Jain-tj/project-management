import { Pool } from 'pg';
import { hashPassword } from './auth.js';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgresql://pm_app:pm_app_dev@localhost:5432/pm',
});

const email = 'demo@projectboard.local';
const password = 'DemoPassword123!';

try {
  const passwordHash = await hashPassword(password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let user = await client.query(
      `SELECT id, name, email FROM users WHERE email=$1`,
      [email],
    );

    if (!user.rows[0]) {
      user = await client.query(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, name, email`,
        ['Demo User', email, passwordHash],
      );
    }

    const userId = user.rows[0].id;
    let organization = await client.query(
      `SELECT id FROM organizations WHERE slug=$1`,
      ['demo-workspace'],
    );

    if (!organization.rows[0]) {
      organization = await client.query(
        `INSERT INTO organizations (name, slug)
         VALUES ($1, $2)
         RETURNING id`,
        ['Demo Workspace', 'demo-workspace'],
      );
    }

    const organizationId = organization.rows[0].id;
      await client.query("SELECT set_config('app.org_ids', $1, true)", [organizationId]);
    await client.query(
      `INSERT INTO memberships (organization_id, user_id, role)
       VALUES ($1, $2, 'owner')
       ON CONFLICT (organization_id, user_id) DO NOTHING`,
      [organizationId, userId],
    );

    const projects = [
      {
        key: 'DEMO',
        name: 'Product Launch',
        tasks: [
          { title: 'Define launch checklist', status: 'In Progress', priority: 'urgent', dueInDays: -2 },
          { title: 'Review onboarding copy', status: 'Todo', priority: 'medium', dueInDays: 3 },
          { title: 'Test signup flow', status: 'In Progress', priority: 'high', dueInDays: 2 },
          { title: 'Approve release notes', status: 'Done', priority: 'medium', dueInDays: -4 },
          { title: 'Verify analytics events', status: 'Done', priority: 'low', dueInDays: -1 },
        ],
      },
      {
        key: 'WEB',
        name: 'Website Refresh',
        tasks: [
          { title: 'Audit current pages', status: 'Todo', priority: 'low', dueInDays: 8 },
          { title: 'Implement responsive navigation', status: 'In Progress', priority: 'high', dueInDays: -1 },
          { title: 'Update pricing copy', status: 'In Progress', priority: 'medium', dueInDays: 4 },
          { title: 'Complete accessibility pass', status: 'Done', priority: 'urgent', dueInDays: -5 },
          { title: 'Publish refreshed homepage', status: 'Done', priority: 'high', dueInDays: -2 },
        ],
      },
      {
        key: 'OPS',
        name: 'Operations',
        tasks: [
          { title: 'Rotate staging credentials', status: 'Todo', priority: 'urgent', dueInDays: 3 },
          { title: 'Investigate queue backlog', status: 'In Progress', priority: 'urgent', dueInDays: -3 },
          { title: 'Document incident runbook', status: 'In Progress', priority: 'low', dueInDays: 7 },
          { title: 'Archive resolved alerts', status: 'Done', priority: 'medium', dueInDays: -9 },
          { title: 'Review on-call coverage', status: 'Done', priority: 'low', dueInDays: -4 },
        ],
      },
      {
        key: 'MOB',
        name: 'Mobile App',
        tasks: [
          { title: 'Prepare beta build', status: 'Todo', priority: 'high', dueInDays: 5 },
          { title: 'Fix deep-link routing', status: 'In Progress', priority: 'urgent', dueInDays: -2 },
          { title: 'Validate offline mode', status: 'In Progress', priority: 'high', dueInDays: 1 },
          { title: 'Ship crash reporting', status: 'Done', priority: 'high', dueInDays: -6 },
          { title: 'Review store metadata', status: 'Done', priority: 'medium', dueInDays: -2 },
        ],
      },
    ];

    for (const projectDefinition of projects) {
      const project = await client.query(
        `INSERT INTO projects (organization_id, key, name)
         VALUES ($1, $2, $3)
         ON CONFLICT (organization_id, key) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [organizationId, projectDefinition.key, projectDefinition.name],
      );
      const projectId = project.rows[0].id as string;

      for (const [name, category, position] of [
        ['Todo', 'todo', 0],
        ['In Progress', 'in_progress', 1],
        ['Done', 'done', 2],
      ]) {
        await client.query(
          `INSERT INTO project_statuses (organization_id, project_id, name, category, position)
           SELECT $1, $2, $3, $4::status_category, $5
           WHERE NOT EXISTS (SELECT 1 FROM project_statuses WHERE project_id=$2 AND name=$3)`,
          [organizationId, projectId, name, category, position],
        );
      }

      const statuses = await client.query(
        'SELECT id, name FROM project_statuses WHERE project_id=$1',
        [projectId],
      );
      const statusIds = new Map(statuses.rows.map((status) => [status.name as string, status.id as string]));

      for (const [index, task] of projectDefinition.tasks.entries()) {
        await client.query(
          `INSERT INTO tasks (
             organization_id, project_id, status_id, number, title, description,
             priority, assignee_id, due_date, position, is_done
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::task_priority, $8, CURRENT_DATE + $9::int, $10, $11)
           ON CONFLICT (project_id, number) DO UPDATE SET
             status_id = EXCLUDED.status_id,
             title = EXCLUDED.title,
             description = EXCLUDED.description,
             priority = EXCLUDED.priority,
             assignee_id = EXCLUDED.assignee_id,
             due_date = EXCLUDED.due_date,
             position = EXCLUDED.position,
             is_done = EXCLUDED.is_done,
             updated_at = now()`,
          [
            organizationId,
            projectId,
            statusIds.get(task.status),
            index + 1,
            task.title,
            'Seeded example task for the project board demo.',
            task.priority,
            userId,
            task.dueInDays,
            (index + 1) * 1024,
            task.status === 'Done',
          ],
        );
      }
    }

    await client.query('COMMIT');
    console.log(`Seeded login: ${email}`);
    console.log(`Seeded ${projects.length} projects and ${projects.reduce((count, project) => count + project.tasks.length, 0)} tasks.`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
