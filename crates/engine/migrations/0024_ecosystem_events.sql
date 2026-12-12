ALTER TABLE ovf.platform_record DROP CONSTRAINT platform_record_kind_check;
ALTER TABLE ovf.platform_record ADD CONSTRAINT platform_record_kind_check
 CHECK (kind IN ('role','schedule','activity','security_audit','share','data_scope','organization_profile','form_layout','ecosystem_event'));

CREATE UNIQUE INDEX ovf_ecosystem_event_resource_revision
 ON ovf.platform_record (tenant_id, scope, (payload->>'source_tenant_id'), (payload->>'resource_id'), ((payload->>'resource_version')::bigint))
 WHERE kind = 'ecosystem_event';

CREATE OR REPLACE FUNCTION ovf.forbid_platform_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.kind IN ('activity','security_audit','ecosystem_event') THEN
        RAISE EXCEPTION 'platform history records are immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
