-- SPEC 022 FR-002: schema history snapshots are append-only, like ovf.document_audit.
-- Restores insert only and no foreign key cascades into this table.
CREATE OR REPLACE FUNCTION ovf.forbid_custom_doctype_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'ovf.custom_doctype_history is immutable; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_custom_doctype_history_immutable ON ovf.custom_doctype_history;
CREATE TRIGGER trg_custom_doctype_history_immutable
    BEFORE UPDATE OR DELETE ON ovf.custom_doctype_history
    FOR EACH ROW
    EXECUTE FUNCTION ovf.forbid_custom_doctype_history_mutation();
