ALTER TABLE ovf.platform_record DROP CONSTRAINT platform_record_kind_check;
ALTER TABLE ovf.platform_record ADD CONSTRAINT platform_record_kind_check CHECK (kind IN ('role','schedule','activity','security_audit','share','data_scope'));
CREATE INDEX ovf_platform_recipient ON ovf.platform_record (tenant_id,kind,(payload->>'user_id')) WHERE kind IN ('share','data_scope');
