CREATE EXTENSION IF NOT EXISTS citext;
CREATE TYPE member_role AS ENUM ('owner','admin','member','viewer');
CREATE TYPE task_priority AS ENUM ('urgent','high','medium','low','none');
CREATE TYPE status_category AS ENUM ('todo','in_progress','done');

CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug citext NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email citext NOT NULL UNIQUE, name text NOT NULL, password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE memberships (organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, role member_role NOT NULL, PRIMARY KEY(organization_id,user_id));
CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, key text NOT NULL, name text NOT NULL, task_seq int NOT NULL DEFAULT 0, archived_at timestamptz, UNIQUE(organization_id,key), UNIQUE(organization_id,id));
CREATE TABLE project_statuses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, project_id uuid NOT NULL, name text NOT NULL, category status_category NOT NULL, position int NOT NULL, FOREIGN KEY(organization_id,project_id) REFERENCES projects(organization_id,id) ON DELETE CASCADE, UNIQUE(project_id,id));
CREATE TABLE tasks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, project_id uuid NOT NULL, status_id uuid NOT NULL, number int NOT NULL, title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500), description text, priority task_priority NOT NULL DEFAULT 'none', assignee_id uuid REFERENCES users(id) ON DELETE SET NULL, due_date date, position numeric NOT NULL, version int NOT NULL DEFAULT 1, is_done boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, FOREIGN KEY(organization_id,project_id) REFERENCES projects(organization_id,id), FOREIGN KEY(project_id,status_id) REFERENCES project_statuses(project_id,id), UNIQUE(project_id,number));
CREATE TABLE activity_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, actor_id uuid NOT NULL REFERENCES users(id), action text NOT NULL, diff jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());

CREATE INDEX tasks_board_idx ON tasks(project_id,status_id,position,id) WHERE deleted_at IS NULL;
CREATE INDEX tasks_my_open_due_idx ON tasks(assignee_id,due_date,id) WHERE deleted_at IS NULL AND is_done=false AND due_date IS NOT NULL;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tasks USING (organization_id::text = ANY(string_to_array(current_setting('app.org_ids',true),','))) WITH CHECK (organization_id::text = ANY(string_to_array(current_setting('app.org_ids',true),',')));

DO $$ BEGIN
	IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_app') THEN
		CREATE ROLE pm_app LOGIN PASSWORD 'pm_app_dev';
	END IF;
END $$;
GRANT USAGE ON SCHEMA public TO pm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO pm_app;
