-- A legacy release has no Workshop-issued regex identities. Keep these out of
-- entry_index, whose existing 512000-byte budget belongs to the source entries.
ALTER TABLE project_versions ADD COLUMN regex_keys TEXT
  CHECK (regex_keys IS NULL OR (
    json_valid(regex_keys)
    AND json_type(regex_keys) = 'array'
    AND regex_count BETWEEN 1 AND 2000
    AND json_array_length(regex_keys) = regex_count
    AND length(CAST(regex_keys AS BLOB)) <= 70001
  ));
