-- Precomputed external links summary for published versions. Historical rows
-- may remain NULL until backfilled; the preview endpoint falls back gracefully.
ALTER TABLE project_versions ADD COLUMN external_links_summary TEXT
  CHECK (external_links_summary IS NULL OR (
    json_valid(external_links_summary)
    AND json_type(external_links_summary) IS 'object'
    AND json_extract(external_links_summary, '$.schemaVersion') IS 1
    AND json_type(external_links_summary, '$.totalLinks') IS 'integer'
    AND COALESCE(json_extract(external_links_summary, '$.totalLinks'), -1) >= 0
    AND json_type(external_links_summary, '$.hostCount') IS 'integer'
    AND COALESCE(json_extract(external_links_summary, '$.hostCount'), -1) >= 0
    AND json_type(external_links_summary, '$.untrustedCount') IS 'integer'
    AND COALESCE(json_extract(external_links_summary, '$.untrustedCount'), -1) >= 0
    AND (
      json_type(external_links_summary, '$.hasScriptLinks') IS 'true'
      OR json_type(external_links_summary, '$.hasScriptLinks') IS 'false'
    )
    AND (
      json_extract(external_links_summary, '$.highestRisk') IS 'high'
      OR json_extract(external_links_summary, '$.highestRisk') IS 'medium'
      OR json_extract(external_links_summary, '$.highestRisk') IS 'none'
    )
    AND (
      json_type(external_links_summary, '$.truncated') IS NULL
      OR json_type(external_links_summary, '$.truncated') IS 'true'
      OR json_type(external_links_summary, '$.truncated') IS 'false'
    )
    AND json_type(external_links_summary, '$.hostGroups') IS 'array'
    AND length(CAST(external_links_summary AS BLOB)) <= 262144
  ));
