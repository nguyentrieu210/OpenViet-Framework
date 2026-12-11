ALTER TABLE ovf.doctype_permission ADD COLUMN operation_permissions jsonb;
ALTER TABLE ovf.doctype_permission ADD CONSTRAINT doctype_permission_operations_check CHECK (
    operation_permissions IS NULL OR (
        jsonb_typeof(operation_permissions) = 'object'
        AND operation_permissions - ARRAY['import', 'export', 'print', 'report'] = '{}'::jsonb
        AND COALESCE(jsonb_typeof(operation_permissions->'import'), 'boolean') = 'boolean'
        AND COALESCE(jsonb_typeof(operation_permissions->'export'), 'boolean') = 'boolean'
        AND COALESCE(jsonb_typeof(operation_permissions->'print'), 'boolean') = 'boolean'
        AND COALESCE(jsonb_typeof(operation_permissions->'report'), 'boolean') = 'boolean'
    )
);
