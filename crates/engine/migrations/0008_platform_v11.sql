-- OpenViet-Framework v1.1.0 Platform Tables: Saved Reports, Notifications, Background Jobs
-- All tables enforce tenant isolation via PostgreSQL FORCE ROW LEVEL SECURITY.

CREATE TABLE ovf.saved_report (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    label text NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
    app text NOT NULL CHECK (length(app) BETWEEN 1 AND 100),
    doctype text NOT NULL CHECK (length(doctype) BETWEEN 1 AND 100),
    columns text[] NOT NULL DEFAULT '{}',
    group_by text CHECK (group_by IS NULL OR length(group_by) BETWEEN 1 AND 100),
    aggregate_field text CHECK (aggregate_field IS NULL OR length(aggregate_field) BETWEEN 1 AND 100),
    aggregate_op text CHECK (aggregate_op IS NULL OR aggregate_op IN ('count', 'sum', 'avg', 'min', 'max')),
    status_filter text CHECK (status_filter IS NULL OR status_filter IN ('draft', 'submitted', 'cancelled')),
    chart_type text NOT NULL DEFAULT 'table' CHECK (chart_type IN ('table', 'bar', 'kpi')),
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, name)
);

CREATE TABLE ovf.notification (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    recipient_user_id text NOT NULL CHECK (length(recipient_user_id) BETWEEN 1 AND 200),
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'success', 'warning', 'error')),
    app text,
    doctype text,
    document_id uuid,
    is_read boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE INDEX ovf_notification_recipient
    ON ovf.notification (tenant_id, recipient_user_id, is_read, created_at DESC);

CREATE TABLE ovf.background_job (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    job_type text NOT NULL CHECK (length(job_type) BETWEEN 1 AND 100),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
    last_error text,
    result jsonb,
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    completed_at timestamptz,
    PRIMARY KEY (tenant_id, id)
);

CREATE INDEX ovf_background_job_queue
    ON ovf.background_job (tenant_id, status, created_at ASC)
    WHERE status = 'queued';

ALTER TABLE ovf.saved_report ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.saved_report FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.notification FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.background_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.background_job FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_saved_reports ON ovf.saved_report
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_notifications ON ovf.notification
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_background_jobs ON ovf.background_job
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
