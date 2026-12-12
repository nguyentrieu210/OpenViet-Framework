ALTER TABLE ovf.platform_record DROP CONSTRAINT platform_record_kind_check;
ALTER TABLE ovf.platform_record ADD CONSTRAINT platform_record_kind_check
 CHECK (kind IN ('role','schedule','activity','security_audit','share','data_scope','organization_profile','form_layout','ecosystem_event','org_structure'));

ALTER TABLE ovf.doctype_permission DROP CONSTRAINT doctype_permission_operations_check;
ALTER TABLE ovf.doctype_permission ADD CONSTRAINT doctype_permission_operations_check CHECK (
    operation_permissions IS NULL OR (
        jsonb_typeof(operation_permissions) = 'object'
        AND operation_permissions - ARRAY['import','export','print','report','amend','share','copy'] = '{}'::jsonb
        AND NOT jsonb_path_exists(operation_permissions, '$.* ? (@.type() != "boolean")')
    )
);
