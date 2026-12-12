ALTER TABLE ovf.platform_record DROP CONSTRAINT platform_record_kind_check;
ALTER TABLE ovf.platform_record ADD CONSTRAINT platform_record_kind_check
 CHECK (kind IN ('role','schedule','activity','security_audit','share','data_scope','organization_profile','form_layout','ecosystem_event','org_structure','document_batch'));
