-- P1-05: True database-level immutability for ovf.document_audit
CREATE OR REPLACE FUNCTION ovf.forbid_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'ovf.document_audit is immutable; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_document_audit_immutable ON ovf.document_audit;
CREATE TRIGGER trg_document_audit_immutable
    BEFORE UPDATE OR DELETE ON ovf.document_audit
    FOR EACH ROW
    EXECUTE FUNCTION ovf.forbid_audit_mutation();

-- P1-06: Backfill custom_doctype_history for any schemas created before migration 0006
INSERT INTO ovf.custom_doctype_history (tenant_id, name, version, definition, actor_id, change_note, created_at)
SELECT tenant_id, name, version, definition, created_by, 'Backfilled initial version', created_at
FROM ovf.custom_doctype
ON CONFLICT (tenant_id, name, version) DO NOTHING;

-- P0-04: Reliable outbox lease, retry with backoff, and dead-letter states
ALTER TABLE ovf.document_outbox
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'dispatched', 'dead_letter')),
    ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0
        CHECK (attempt_count >= 0),
    ADD COLUMN IF NOT EXISTS locked_until timestamptz,
    ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_error text;

UPDATE ovf.document_outbox
SET status = 'dispatched'
WHERE dispatched_at IS NOT NULL AND status = 'pending';

CREATE INDEX IF NOT EXISTS ovf_document_outbox_lease
    ON ovf.document_outbox (tenant_id, status, next_retry_at, locked_until, created_at)
    WHERE status = 'pending';

-- P1-01: Restart-safe tenant discovery index (contains only tenant_id, zero business data)
CREATE TABLE IF NOT EXISTS ovf.tenant_index (
    tenant_id uuid PRIMARY KEY,
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
