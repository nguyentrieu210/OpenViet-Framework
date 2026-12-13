-- Run with psql against a disposable restore, using a tenant-scoped role.
-- psql -X -v tenant=... -v source_app=qa -v source_type=Payment -v field=invoice \
--   -v target_app=qa -v target_type=Invoice -f scripts/audit-unique-link.sql
-- Report document IDs only. No changes to documents, locks or reservations.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL app.tenant_id TO :'tenant';
WITH targets AS (
    SELECT tenant_id, id, doc_no
    FROM ovf.live_document
    WHERE tenant_id = :'tenant'::uuid AND app = :'target_app'
      AND doctype = :'target_type' AND status <> 'cancelled'
), aliases AS (
    SELECT id, id::text AS value FROM targets
    UNION SELECT id, doc_no FROM targets WHERE doc_no IS NOT NULL
    UNION SELECT t.id, u.field_value FROM targets t
        JOIN ovf.document_unique u ON u.tenant_id = t.tenant_id AND u.document_id = t.id
        WHERE u.field_name NOT LIKE '@%'
), links AS (
    SELECT id, btrim(data ->> :'field') AS value FROM ovf.live_document
    WHERE tenant_id = :'tenant'::uuid AND app = :'source_app'
      AND doctype = :'source_type' AND status <> 'cancelled'
      AND nullif(btrim(data ->> :'field'), '') IS NOT NULL
), resolved AS (
    SELECT l.id AS source_id, count(a.id) AS matches,
        CASE WHEN count(a.id) = 1 THEN min(a.id::text)::uuid END AS target_id
    FROM links l LEFT JOIN aliases a USING (value)
    GROUP BY l.id
), issues AS (
    SELECT source_id, target_id,
        CASE WHEN matches = 0 THEN 'unresolved'
             WHEN matches > 1 THEN 'ambiguous'
             WHEN count(*) OVER (PARTITION BY target_id) > 1 THEN 'duplicate'
        END AS issue
    FROM resolved
)
SELECT issue, target_id, source_id FROM issues
WHERE issue IS NOT NULL ORDER BY issue, target_id, source_id;
ROLLBACK;
