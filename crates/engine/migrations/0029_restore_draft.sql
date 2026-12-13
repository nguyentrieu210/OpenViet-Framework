CREATE INDEX document_trash_by_type ON ovf.document (tenant_id, app, doctype, id)
    WHERE deleted_at IS NOT NULL;

ALTER TABLE ovf.document_outbox DROP CONSTRAINT document_outbox_event_type_check;
ALTER TABLE ovf.document_outbox ADD CONSTRAINT document_outbox_event_type_check
    CHECK (event_type IN ('document.created','document.updated','document.submitted',
        'document.cancelled','document.workflow_transitioned','document.deleted','document.restored'));
