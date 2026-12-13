-- Preserve audit, outbox, source keys and backup history. Reads must use caller RLS.
ALTER TABLE ovf.document ADD COLUMN deleted_at timestamptz
    CHECK (deleted_at IS NULL OR status = 'draft');
CREATE VIEW ovf.live_document WITH (security_invoker = true) AS
    SELECT * FROM ovf.document WHERE deleted_at IS NULL;

ALTER TABLE ovf.document_outbox DROP CONSTRAINT document_outbox_event_type_check;
ALTER TABLE ovf.document_outbox ADD CONSTRAINT document_outbox_event_type_check
    CHECK (event_type IN ('document.created','document.updated','document.submitted',
        'document.cancelled','document.workflow_transitioned','document.deleted'));
