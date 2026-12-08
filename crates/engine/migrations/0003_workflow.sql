ALTER TABLE ovf.document ADD COLUMN workflow_state text;
ALTER TABLE ovf.document ADD COLUMN required_role text;
ALTER TABLE ovf.document ADD COLUMN workflow_rule_version integer
    CHECK (workflow_rule_version IS NULL OR workflow_rule_version > 0);

ALTER TABLE ovf.document_audit ADD COLUMN comment text
    CHECK (comment IS NULL OR length(comment) <= 500);

ALTER TABLE ovf.document_audit DROP CONSTRAINT IF EXISTS document_audit_action_check;
ALTER TABLE ovf.document_audit ADD CONSTRAINT document_audit_action_check
    CHECK (length(action) BETWEEN 1 AND 100);

ALTER TABLE ovf.document_outbox DROP CONSTRAINT IF EXISTS document_outbox_event_type_check;
ALTER TABLE ovf.document_outbox ADD CONSTRAINT document_outbox_event_type_check
    CHECK (event_type IN (
        'document.created',
        'document.updated',
        'document.submitted',
        'document.cancelled',
        'document.workflow_transitioned'
    ));
