-- Existing content retains version/publication history and tenant RLS.
ALTER TABLE ovf.site_content DROP CONSTRAINT site_content_kind_check;
ALTER TABLE ovf.site_content ADD CONSTRAINT site_content_kind_check
    CHECK (kind IN ('page','form','portal','external_app','print_format','dashboard',
                    'theme','menu','blog_post','doctype_view'));
