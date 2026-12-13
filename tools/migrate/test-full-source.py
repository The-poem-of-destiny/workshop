#!/usr/bin/env python3
"""Synthetic source reconciliation regression tests; no credentials or network access."""
import copy
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

import public_images
import taxonomy

LOADER = Path(__file__).with_name("full-load.py")
TRANSFORMER = Path(__file__).with_name("full-transform.py")
REVISION = "legacy-revision-a49ba8bb2e513b949be40d114a144ced7ad3852164005c4ad1878e10049b787a"
AUDIT_ID = "legacy-audit-7b691fac9d9d88c43eea5d75a67a9ee2ecf6b3e4c914d66ded92bbc40d681b5e"
RECOMMENDATION_ID = "legacy-recommendation-0aa5526348f04baa5d1204a6e808883018bb26a4963653984f90103cd14e6e1e"
MIGRATIONS = Path(__file__).resolve().parents[2] / "apps/worker/migrations"


def create_current_snapshot(path, migrations=MIGRATIONS):
    """Create private synthetic current-stage data, reusable by the local CLI smoke."""
    db, _ = taxonomy.canonical(migrations)
    try:
        for name, in db.execute("SELECT name FROM sqlite_schema WHERE type='trigger'").fetchall():
            db.execute("DROP TRIGGER " + taxonomy.quote(name))
        db.executescript("""
            PRAGMA foreign_keys = OFF;
            DROP VIEW project_search_short_source;
            ALTER TABLE site_settings DROP COLUMN banner_revision;
            DROP TABLE collection_projects;
            DROP TABLE collections;
            DROP TABLE project_experience_notes;
            DROP TABLE project_unversioned_notes;
            DROP TABLE users;
            CREATE TABLE users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                global_name TEXT,
                avatar TEXT,
                role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'reviewer', 'owner')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );
            CREATE TABLE project_ratings (
                project_id TEXT NOT NULL, user_id TEXT NOT NULL, rating INTEGER NOT NULL,
                comment_text TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                PRIMARY KEY(project_id,user_id));
            DROP TABLE project_versions;
            CREATE TABLE project_versions (
                id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
                version_no INTEGER NOT NULL, title TEXT NOT NULL, description TEXT,
                project_type TEXT, extension_type TEXT, project_types TEXT, author_note TEXT,
                tags TEXT NOT NULL DEFAULT '[]', manifest_hash TEXT,
                worldbook_count INTEGER NOT NULL DEFAULT 0, regex_count INTEGER NOT NULL DEFAULT 0,
                schema_version TEXT, discord_thread_url TEXT, created_by TEXT NOT NULL REFERENCES users(id),
                created_at TEXT NOT NULL, version_label TEXT, cover_position_x REAL NOT NULL DEFAULT 50,
                cover_position_y REAL NOT NULL DEFAULT 50, cover_zoom REAL NOT NULL DEFAULT 1,
                entry_index TEXT, requirements TEXT, UNIQUE(project_id,version_no), UNIQUE(project_id,id));
            INSERT INTO users (id, username, global_name, avatar, role, created_at, updated_at) VALUES
                ('author','Writer','Displayed writer',NULL,'member','2026-01-01','2026-01-02'),
                ('reviewer','Reviewer',NULL,NULL,'reviewer','2026-01-01','2026-01-02');
            INSERT INTO projects (id,author_id,visibility,working_version_id,published_version_id,
                published_at,published_updated_at,downloads_count,likes_count,subscriptions_count,
                row_version,created_at,updated_at,published_cover_asset_id)
            VALUES ('p','author','public','vw','vp','2026-01-01','2026-01-02',17,1,1,9,
                    '2026-01-01','2026-01-03','cover'),
                   ('p-new','author','private','vn',NULL,NULL,NULL,0,0,0,3,'2026-01-02','2026-01-04',NULL);
        """)
        requirements = taxonomy.stable({"schemaVersion": 1, "dependencies": [], "conflicts": [],
                                        "notes": "Requirements and precautions remain verbatim."})
        worldbook_hash = hashlib.sha256(b"synthetic worldbook reference only").hexdigest()
        manifest = hashlib.sha256(("worldbook:" + worldbook_hash).encode()).hexdigest()
        index = taxonomy.stable({"schemaVersion": 1, "entries": [{"kind": "worldbook", "entryKey": "uid:1",
            "name": "Synthetic entry", "contentHash": "a" * 64, "contentLength": 4}]})
        for identity, project, number, primary, subtype, old_types, tags in (
                ("vp", "p", 1, "系统", None, None, '["cbz","hnh","1011"]'),
                ("vw", "p", 2, "扩展", "规则", '["扩展","事件"]', '["ordinary-custom"]'),
                ("vn", "p-new", 1, "美化与优化", None, None, '[]'),
                ("vr", "p-new", 2, "角色", None, None, '[]'),
                ("vc", "p-new", 3, "系统核心", None, None, '[]'),
                ("ve", "p-new", 4, "事件", None, None, '[]'),
                ("vu", "p-new", 5, "unrecognized-historical-value", None, None, '[]')):
            db.execute("INSERT INTO project_versions (id,project_id,version_no,title,description,project_type,"
                       "extension_type,project_types,author_note,tags,manifest_hash,worldbook_count,created_by,"
                       "created_at,version_label,entry_index,requirements,discord_thread_url) "
                       "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                identity, project, number, "Synthetic " + identity,
                "Unabridged description: author prose is not an author_note field.", primary, subtype,
                old_types, "Agreed obsolete author-note field only.", tags,
                manifest if identity == "vp" else None, 1 if identity == "vp" else 0, "author",
                "2026-01-02", "revision-" + str(number), index if identity == "vp" else None,
                requirements, "https://example.invalid/thread/" + identity))
        db.execute("INSERT INTO assets VALUES ('worldbook','p','vp','worldbook',?,?,?,?,?)",
                   ("projects/existing/source-worldbook.json", worldbook_hash, 32, "application/json", "2026-01-01"))
        db.execute("INSERT INTO assets VALUES ('cover','p',NULL,'cover',?,?,?,?,?)",
                   ("covers/existing/source.webp", "b" * 64, 11, "image/webp", "2026-01-01"))
        db.execute("INSERT INTO assets VALUES ('gallery','p',NULL,'gallery_1',?,?,?,?,?)",
                   ("gallery/p/gallery_1-" + "c" * 64 + ".png", "c" * 64, 12, "image/png", "2026-01-01"))
        db.executescript("""
            INSERT INTO project_likes VALUES ('p','reviewer','2026-01-02');
            INSERT INTO project_subscriptions (project_id,user_id,created_at) VALUES ('p','reviewer','2026-01-02');
            INSERT INTO project_ratings VALUES ('p','reviewer',4,'Preserved comment','2026-01-02','2026-01-03');
            INSERT INTO project_metrics_daily VALUES ('2026-01-02','p',13,-1);
            INSERT INTO download_daily_stats VALUES ('reviewer','p','vp','2026-01-02',2,
                '2026-01-02T01:00:00Z','2026-01-02T02:00:00Z','["acq-a","acq-b"]');
            INSERT INTO submissions (id,project_id,version_id,status,submitted_by,submitted_at,
                resolved_at,base_published_version_id)
            VALUES ('approved','p','vp','approved','author','2026-01-01','2026-01-02',NULL),
                   ('pending','p','vw','pending','author','2026-01-03',NULL,'vp');
            INSERT INTO automated_reviews (submission_id,status,attempts,client_gate,report_r2_key,
                report_hash,checked_at) VALUES ('approved','done',2,'pass','reviews/existing/report.json',
                'report-hash','2026-01-02');
            INSERT INTO manual_reviews VALUES ('review','approved','reviewer','approve','Preserved reason',
                'reviewed-manifest','checker-7','2026-01-02');
            INSERT INTO project_change_signals VALUES ('p','vw','vp','old-manifest','new-manifest',1,2,'2026-01-03');
            INSERT INTO recommendation_batches VALUES ('batch','discovery','complete','2026-01-01',
                '2026-01-01','2026-01-02','2026-01-03','2025-12-01','2026-01-01',
                '{"schemaVersion":1,"scoringVersion":"four-pool-v1","items":[]}',NULL);
            INSERT INTO recommendation_batch_activations VALUES ('batch',
                '[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]','2026-01-02',NULL);
            INSERT INTO recommendation_batch_eligibility VALUES ('batch','p','vp',NULL);
            INSERT INTO recommendations (id,curator_id,project_id,project_version_id,comment,created_at,updated_at)
                VALUES ('curated','reviewer','p','vp','Keep curated history','2026-01-02','2026-01-03');
            INSERT INTO audit_events VALUES ('audit','submission.approved','submission','approved','reviewer',
                '{"kept":"verbatim old taxonomy words: 扩展 and 系统"}','2026-01-02');
            INSERT INTO sessions (token_hash, user_id, session_version, created_at, last_seen_at, expires_at, revoked_at) VALUES ('synthetic-session','author',4,'2026-01-01','2026-01-02','2027-01-01',NULL);
            INSERT INTO oauth_flows (id,state_hash,origin,mode,status,user_id,expires_at,created_at)
                VALUES ('oauth','synthetic-state','https://example.invalid','browser','authorized','author',
                        '2027-01-01','2026-01-01');
            INSERT INTO site_settings (key,value,updated_at,updated_by)
                VALUES ('synthetic-setting','unchanged value','2026-01-01','reviewer');
        """)
        db.commit()
        taxonomy.private_write(path, b"")
        destination = sqlite3.connect(path)
        try:
            db.backup(destination)
        finally:
            destination.close()
    finally:
        db.close()


def review_current_fixture(document):
    """Explicit decisions for the known synthetic fixture identities only."""
    choices = {"vp": ("系统核心", []), "vw": ("玩法机制", ["世界与事件"]), "vn": ("美化与优化", []),
               "vr": ("角色", []), "vc": ("系统核心", []), "ve": ("世界与事件", []), "vu": ("世界与事件", [])}
    if {row["id"] for row in document["records"]} != set(choices):
        raise ValueError("not the synthetic current snapshot fixture")
    for row in document["records"]:
        primary, included = choices[row["id"]]
        row.update(projectType=primary, includedTypes=included, reviewed=True, tagsAcknowledged=True)
    return document



class SourceReconciliationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE users (id TEXT, username TEXT, global_name TEXT, avatar TEXT, is_admin INTEGER, created_at TEXT, updated_at TEXT);
            INSERT INTO users VALUES ('u1', 'synthetic', NULL, NULL, 1, 't1', 't2');
            CREATE TABLE projects (id TEXT, author_id TEXT, name TEXT, description TEXT, status TEXT, is_published INTEGER, visibility INTEGER, created_at TEXT, updated_at TEXT, reviewed_at TEXT, project_type TEXT, cover_position_x REAL, cover_position_y REAL, cover_zoom REAL);
            INSERT INTO projects VALUES ('p1', 'u1', 'Example', 'Description', 'approved', 1, 1, 't1', 't2', 't1', '角色', 50, 50, 1);
            CREATE TABLE project_likes (project_id TEXT);
            CREATE TABLE project_subscribes (project_id TEXT);
            CREATE TABLE project_ratings (project_id TEXT,user_id TEXT,rating INTEGER,
                comment_text TEXT,created_at TEXT,updated_at TEXT);
            INSERT INTO project_ratings VALUES ('p1','u1',5,'Original private note','t1','t2');
            CREATE TABLE project_metric_daily (project_id TEXT);
            CREATE TABLE daily_random_draw_state (id TEXT);
            CREATE TABLE devteam_recommendations (project_id TEXT, curator_id TEXT, comment_text TEXT, reaction_label TEXT, created_at TEXT, updated_at TEXT);
            INSERT INTO devteam_recommendations VALUES ('p1', 'u1', 'recommended', 'good', 't1', 't2');
            CREATE TABLE devteam_curators (user_id TEXT, enabled INTEGER);
            INSERT INTO devteam_curators VALUES ('u1', 1);
            CREATE TABLE admins (user_id TEXT);
            CREATE TABLE super_admins (user_id TEXT);
            CREATE TABLE character_references (id TEXT, name TEXT);
            INSERT INTO character_references VALUES ('r1', 'Reference');
            CREATE TABLE character_reference_versions (id TEXT, character_reference_id TEXT);
            INSERT INTO character_reference_versions VALUES ('v1', 'r1');
            CREATE TABLE character_reference_items (id TEXT, name TEXT);
            INSERT INTO character_reference_items VALUES ('i1', 'Item');
            CREATE TABLE site_settings (id TEXT);
            CREATE TABLE admin_action_logs (id TEXT, action TEXT, actor_id TEXT, actor_name TEXT, target_type TEXT, target_id TEXT, detail TEXT, created_at TEXT);
            INSERT INTO admin_action_logs VALUES ('a1', 'admin_added', 'u1', 'synthetic', 'project', 'p1', 'details', 't1');
            CREATE TABLE project_metadata_audit_logs (id TEXT);
            CREATE TABLE discovery_feature_history (id TEXT);
        """)
        self.dump = "\n".join(db.iterdump()) + "\n"
        self.tables = {name: [] for name in (
            "users", "projects", "project_versions", "collections", "collection_projects", "project_likes", "project_subscriptions",
            "project_experience_notes", "project_unversioned_notes", "project_metrics_daily", "site_settings", "audit_events", "recommendations", "assets")}
        self.tables["users"] = [{"id": "u1", "username": "synthetic", "global_name": None, "avatar": None, "role": "member", "created_at": "t1", "updated_at": "t2"}]
        self.tables["projects"] = [{"id": "p1", "author_id": "u1", "working_version_id": REVISION, "published_version_id": REVISION, "visibility": "public", "published_at": "t1", "published_updated_at": "t1", "downloads_count": 0, "likes_count": 0, "subscriptions_count": 0, "created_at": "t1", "updated_at": "t2"}]
        self.tables["project_unversioned_notes"] = [{"project_id": "p1", "user_id": "u1", "rating": 5,
            "comment_text": "Original private note", "created_at": "t1", "updated_at": "t2"}]
        self.tables["project_versions"] = [{"id": REVISION, "project_id": "p1", "version_no": 1, "created_by": "u1", "created_at": "t1", "title": "Example", "description": "Description", "project_type": "角色", "included_types": "[]", "tags": "[]", "entry_index": taxonomy.stable({"schemaVersion": 1, "entries": []}), "worldbook_count": 0, "regex_count": 0, "manifest_hash": hashlib.sha256(b"").hexdigest(), "cover_position_x": 50, "cover_position_y": 50, "cover_zoom": 1}]
        self.tables["audit_events"] = [{"id": AUDIT_ID, "action": "legacy.admin_added", "target_type": "project", "target_id": "p1", "actor_id": "u1", "detail": '{"legacyActorId":"u1","legacyActorName":"synthetic","legacyDetail":"details","legacyTargetId":"p1","sourceTable":"admin_action_logs"}', "created_at": "t1"}]
        self.tables["recommendations"] = []
        self.data = {"format": "workshop-full-migration-preparation-v1", "tables": self.tables,
                     "diagnostics": [], "omissions": [
                         {"table": "projects", "source": {"id": "p1"},
                          "reason": "source revision has no content asset"},
                         {"table": "devteam_recommendations",
                          "source": {"project_id": "p1", "curator_id": "u1", "comment_text": "recommended",
                                     "reaction_label": "good", "created_at": "t1", "updated_at": "t2"},
                          "reason": "legacy recommendations excluded from migration; source backup retained"},
                     ], "objects": []}
        self.data["omissions"].extend({"table": table, "source": row,
            "reason": "reference baseline feature removed (R-18); source backup retained"}
            for table, row in (
                ("character_references", {"id": "r1", "name": "Reference"}),
                ("character_reference_versions", {"id": "v1", "character_reference_id": "r1"}),
                ("character_reference_items", {"id": "i1", "name": "Item"})))

    def reviewed(self, source):
        with taxonomy.snapshot(source) as (db, source_hash):
            review = taxonomy.review_document(db, source_hash, "legacy")
        for row in review["records"]:
            row.update(projectType="玩法机制" if row["id"] == "draft" else "角色",
                       includedTypes=["世界与事件"] if row["id"] == "draft" else [],
                       reviewed=True, tagsAcknowledged=True)
        return review

    def run_source(self, data=None, dump=None):
        dump = self.dump if dump is None else dump
        source = self.directory / "source.sql"
        source.write_text(dump, encoding="utf-8")
        manifest = self.directory / "manifest.json"
        manifest.write_text(json.dumps({"databases": [{"name": "creative_workshop", "sha256": hashlib.sha256(dump.encode()).hexdigest(), "table_counts": {}}], "buckets": {}}), encoding="utf-8")
        preparation = self.directory / "preparation.json"
        candidate = copy.deepcopy(data if data is not None else self.data)
        if "taxonomy_review" not in candidate:
            candidate["taxonomy_review"] = self.reviewed(source)
        preparation.write_text(json.dumps(candidate), encoding="utf-8")
        result = subprocess.run([sys.executable, str(LOADER), "source", str(preparation), str(source), str(manifest)], capture_output=True, text=True, check=False)
        return result, json.loads(result.stdout)

    def test_legacy_array_duplicates_need_explicit_target_and_reason(self):
        for field, raw_tags in (("tags", '["人类","人类"]'),
                                ("custom_tags", '["人类","人类"]'),
                                ("facets", '{"species":["人类","人类"]}')):
            with self.subTest(field=field):
                with sqlite3.connect(":memory:") as db:
                    db.executescript(self.dump)
                    db.execute("ALTER TABLE projects ADD COLUMN " + field + " TEXT")
                    db.execute("UPDATE projects SET " + field + "=? WHERE id='p1'", (raw_tags,))
                    dump = "\n".join(db.iterdump()) + "\n"
                source = self.directory / (field + "-duplicates.sql")
                source.write_text(dump, encoding="utf-8")
                original = source.read_bytes()
                review_path = self.directory / (field + "-review.json")
                taxonomy.prepare_review(source, "legacy", review_path)
                review = taxonomy.read_review(review_path)
                record, = review["records"]
                self.assertEqual(review["source"]["sha256"], hashlib.sha256(original).hexdigest())
                self.assertEqual(record["tags"]["source"], {field: raw_tags})
                self.assertEqual(record["tags"]["values"], ["人类"])
                self.assertIn("duplicate_tag_values_preserved", record["tags"]["issues"])
                self.assertFalse(record["tagsAcknowledged"])
                self.assertIsNone(record["targetTags"])
                with self.assertRaisesRegex(ValueError, "unresolved"):
                    taxonomy.load_review(source, review_path, "legacy")
                record.update(reviewed=True, tagsAcknowledged=True)
                review_path.write_text(taxonomy.stable(review), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "reviewed tags"):
                    taxonomy.load_review(source, review_path, "legacy")
                record["targetTags"] = ["人类"]
                for reason in ("", " \t\n"):
                    record["tagChangeReason"] = reason
                    review_path.write_text(taxonomy.stable(review), encoding="utf-8")
                    with self.assertRaisesRegex(ValueError, "explicit review explanation"):
                        taxonomy.load_review(source, review_path, "legacy")
                record["tagChangeReason"] = "Reviewer explicitly removes the duplicate in this source array."
                review_path.write_text(taxonomy.stable(review), encoding="utf-8")
                self.assertEqual(taxonomy.load_review(source, review_path, "legacy")["p1"]["tags"], '["人类"]')
                self.assertEqual(source.read_bytes(), original)
                data = copy.deepcopy(self.data)
                data["tables"]["project_versions"][0]["tags"] = '["人类"]'
                data["taxonomy_review"] = review
                result, report = self.run_source(data, dump)
                self.assertEqual(result.returncode, 0, (result.stderr, report))
                self.assertTrue(report["ok"])

    def test_source_unbacked_target_table_is_rejected(self):
        data = copy.deepcopy(self.data)
        data["tables"]["sessions"] = [{"user_id": "u1", "token_hash": "unbacked"}]
        result, report = self.run_source(data)
        self.assertEqual(result.returncode, 1, (result.stderr, report))
        self.assertIn({"kind": "unexpected_target_table", "table": "sessions"}, report["failures"])

    def test_deleted_candidate_cannot_hide_retained_project(self):
        data = copy.deepcopy(self.data)
        data["tables"]["projects"][0]["deleted_at"] = "t3"
        result, report = self.run_source(data)
        self.assertEqual(result.returncode, 1, (result.stderr, report))
        self.assertIn({"kind": "source_difference", "check": "projects"}, report["failures"])

    def snapshot_dump(self, published=True, visible=True):
        with sqlite3.connect(":memory:") as db:
            db.executescript(self.dump)
            db.executescript("""
                ALTER TABLE projects ADD COLUMN root_project_id TEXT;
                ALTER TABLE projects ADD COLUMN published_project_id TEXT;
                ALTER TABLE projects ADD COLUMN draft_project_id TEXT;
                ALTER TABLE projects ADD COLUMN extension_type TEXT;
                ALTER TABLE projects ADD COLUMN version_label TEXT;
                ALTER TABLE projects ADD COLUMN version TEXT;
                ALTER TABLE projects ADD COLUMN precautions TEXT;
                ALTER TABLE projects ADD COLUMN tags TEXT;
                ALTER TABLE projects ADD COLUMN custom_tags TEXT;
                ALTER TABLE projects ADD COLUMN facets TEXT;
                ALTER TABLE projects ADD COLUMN discord_thread_url TEXT;
                UPDATE projects SET name='Released title', description='Released description',
                    published_project_id='p1', draft_project_id='draft', reviewed_at='t2',
                    project_type='worldbook', extension_type='released-extension',
                    version_label='release-1', version='old-release', precautions='Released precautions',
                    cover_position_x=0.2, cover_position_y=0.3, cover_zoom=1.2,
                    tags='["released","shared"]', custom_tags='["released-custom","shared"]',
                    facets='{"theme":["released-facet"]}',
                    discord_thread_url='https://discord.com/channels/1417861565679669272/200';
                INSERT INTO projects (id, root_project_id, author_id, name, description, status,
                    is_published, visibility, created_at, updated_at, project_type, extension_type,
                    version, precautions, cover_position_x, cover_position_y, cover_zoom,
                    tags, custom_tags, facets, discord_thread_url)
                VALUES ('draft', 'p1', 'u1', 'Working title', 'Working description', 'draft',
                    0, 0, 't3', 't4', 'extension', 'working-extension', 'working-2',
                    'Working precautions', 0.7, 0.8, 2.1,
                    '["working","shared"]', '["working-custom","shared"]',
                    '{"theme":["working-facet"]}', 'https://discord.com/channels/1134557553011998840/300');
            """)
            if not published:
                db.execute("UPDATE projects SET published_project_id=NULL, is_published=0 WHERE id='p1'")
            if not visible:
                db.execute("UPDATE projects SET visibility=0 WHERE id='p1'")
            if not published or not visible:
                db.execute("DELETE FROM devteam_recommendations")
            return "\n".join(db.iterdump()) + "\n"

    def run_transform(self, dump):
        source = self.directory / "source.sql"
        source.write_text(dump, encoding="utf-8")
        manifest = self.directory / "manifest.json"
        manifest.write_text(json.dumps({"databases": [{"name": "creative_workshop",
            "sha256": hashlib.sha256(dump.encode()).hexdigest(), "table_counts": {}}],
            "buckets": {}}), encoding="utf-8")
        output = self.directory / f"transformed-{hashlib.sha256(dump.encode()).hexdigest()}.json"
        review_path = self.directory / "review.json"
        review_path.write_text(json.dumps(self.reviewed(source)), encoding="utf-8")
        result = subprocess.run([sys.executable, str(TRANSFORMER), str(source), str(manifest), str(output),
                                 "--review", str(review_path)], capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(data["diagnostics"], [])
        return data

    def assert_working_revision(self, data, project):
        working = next(row for row in data["tables"]["project_versions"]
                       if row["id"] == project["working_version_id"])
        expected = {
            "title": "Working title", "description": "Working description",
            "project_type": "玩法机制", "included_types": '["世界与事件"]',
            "version_label": "working-2", "requirements": json.dumps({"schemaVersion":1,"dependencies":[],"conflicts":[],"notes":"Working precautions"},sort_keys=True,separators=(",",":")),
            "cover_position_x": 0.7, "cover_position_y": 0.8, "cover_zoom": 2.1,
            "tags": '["working","shared","working-custom","working-facet"]',
            "discord_thread_url": None,
        }
        self.assertEqual({field: working[field] for field in expected}, expected)
        return working

    def test_published_projection_never_uses_working_metadata(self):
        for visible in (True, False):
            with self.subTest(visible=visible):
                dump = self.snapshot_dump(visible=visible)
                data = self.run_transform(dump)
                for record in data["taxonomy_review"]["records"]:
                    self.assertNotIn("duplicate_tag_values_preserved", record["tags"]["issues"])
                    self.assertEqual(record["tagChangeReason"], "")
                project, = data["tables"]["projects"]
                self.assertEqual(project["visibility"], "public" if visible else "private")
                self.assertNotEqual(project["working_version_id"], project["published_version_id"])
                working = self.assert_working_revision(data, project)
                published = next(row for row in data["tables"]["project_versions"]
                                 if row["id"] == project["published_version_id"])
                self.assertEqual(published["title"], "Released title")
                self.assertEqual(published["tags"], '["released","shared","released-custom","released-facet"]')
                self.assertEqual(published["discord_thread_url"], "https://discord.com/channels/1417861565679669272/200")
                self.assertEqual(json.loads(published["requirements"])["notes"], "Released precautions")
                self.assertEqual(len(data["tables"]["project_versions"]), 2)
                self.assertNotEqual(working["id"], published["id"])
                result, report = self.run_source(data, dump)
                self.assertEqual(result.returncode, 0, (result.stderr, report))

    def test_unpublished_projection_uses_working_snapshot_without_published_url(self):
        dump = self.snapshot_dump(published=False)
        data = self.run_transform(dump)
        project, = data["tables"]["projects"]
        working = self.assert_working_revision(data, project)
        self.assertEqual(project["visibility"], "private")
        self.assertIsNone(project["published_version_id"])
        self.assertEqual(len(data["tables"]["project_versions"]), 1)
        result, report = self.run_source(data, dump)
        self.assertEqual(result.returncode, 0, (result.stderr, report))

    def test_legacy_current_subscriptions_keep_rows_counts_and_independent_reconciliation(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript(self.snapshot_dump())
            db.executescript("""
                ALTER TABLE project_subscribes ADD COLUMN user_id TEXT;
                ALTER TABLE project_subscribes ADD COLUMN created_at TEXT;
                INSERT INTO project_subscribes VALUES ('p1','u1','t1');
            """)
            dump = "\n".join(db.iterdump()) + "\n"
            data = self.run_transform(dump)
            self.assertEqual(data["tables"]["project_subscriptions"],
                             [{"project_id": "p1", "user_id": "u1", "created_at": "t1"}])
            self.assertEqual(data["tables"]["projects"][0]["subscriptions_count"], 1)
            result, report = self.run_source(data, dump)
            self.assertEqual(result.returncode, 0, (result.stderr, report))
            self.assertEqual(report["checks"]["project_subscriptions"],
                             {"expected": 1, "actual": 1, "missing": 0, "extra": 0})
            tampered = copy.deepcopy(data)
            tampered["tables"]["project_subscriptions"][0]["created_at"] = "changed"
            result, report = self.run_source(tampered, dump)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn({"kind": "source_difference", "check": "project_subscriptions"}, report["failures"])

    def test_legacy_notes_keep_original_values_without_inventing_a_version(self):
        dump = self.snapshot_dump().replace("('p1','u1',5,'Original private note'", "('draft','u1',5,'Original private note'")
        self.assertNotEqual(dump, self.snapshot_dump())
        data = self.run_transform(dump)
        self.assertEqual(data["tables"]["project_experience_notes"], [])
        self.assertEqual(data["tables"]["project_unversioned_notes"], self.tables["project_unversioned_notes"])
        result, report = self.run_source(data, dump)
        self.assertEqual(result.returncode, 0, (result.stderr, report))
        invented = copy.deepcopy(data)
        invented["tables"]["project_experience_notes"] = [{"project_id": "p1", "user_id": "u1",
            "project_version_id": invented["tables"]["projects"][0]["published_version_id"],
            "rating": 5, "comment_text": "Original private note", "created_at": "t1", "updated_at": "t2"}]
        result, report = self.run_source(invented, dump)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn({"kind": "source_difference", "check": "project_experience_notes"}, report["failures"])

    def test_collapsing_legacy_notes_fail_instead_of_discarding_one(self):
        dump = self.snapshot_dump()
        with sqlite3.connect(":memory:") as db:
            db.executescript(dump)
            db.execute("INSERT INTO project_ratings VALUES ('draft','u1',3,'Other historical note','t3','t4')")
            dump = "\n".join(db.iterdump()) + "\n"
        source = self.directory / "conflict.sql"
        source.write_text(dump, encoding="utf-8")
        manifest = self.directory / "manifest.json"
        manifest.write_text(json.dumps({"databases": [{"name": "creative_workshop",
            "sha256": hashlib.sha256(dump.encode()).hexdigest(), "table_counts": {}}], "buckets": {}}), encoding="utf-8")
        review = self.directory / "review.json"
        review.write_text(json.dumps(self.reviewed(source)), encoding="utf-8")
        output = self.directory / "conflict.json"
        subprocess.run([sys.executable, str(TRANSFORMER), str(source), str(manifest), str(output),
                        "--review", str(review)], capture_output=True, text=True, check=False)
        data = json.loads(output.read_text(encoding="utf-8"))
        self.assertTrue(any(item["reason"] == "multiple source records collapse to the same target key"
                            for item in data["diagnostics"]))
        result, report = self.run_source(data, dump)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertFalse(report["ok"])

    def test_baseline_and_missing_or_altered_rows(self):
        result, report = self.run_source()
        self.assertEqual(result.returncode, 0, (result.stderr, report))
        self.assertTrue(report["ok"])
        for table, field in (("audit_events", "action"),
                             ("project_unversioned_notes", "comment_text")):
            for mutation in ("missing", "altered"):
                with self.subTest(table=table, mutation=mutation):
                    data = copy.deepcopy(self.data)
                    if mutation == "missing":
                        data["tables"][table].clear()
                    else:
                        data["tables"][table][0][field] = "tampered"
                    result, report = self.run_source(data)
                    self.assertEqual(result.returncode, 1, result.stderr)
                    self.assertFalse(report["ok"])
                    self.assertIn({"kind": "source_difference", "check": table}, report["failures"])
                    self.assertEqual(report["checks"][table]["missing"], 1)
                    self.assertEqual(report["checks"][table]["extra"], int(mutation == "altered"))

    def test_missing_required_target_table_even_when_empty(self):
        data = copy.deepcopy(self.data)
        del data["tables"]["assets"]
        result, report = self.run_source(data)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertFalse(report["ok"])
        self.assertIn({"kind": "missing_or_invalid_target_table", "table": "assets"}, report["failures"])

    def test_missing_required_source_table(self):
        dump = self.dump.replace('CREATE TABLE discovery_feature_history (id TEXT);\n', '')
        self.assertNotEqual(dump, self.dump)
        result, report = self.run_source(dump=dump)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(report, {"ok": False, "error": "input_or_schema_error"})


class TaxonomyReviewTest(unittest.TestCase):
    def test_generated_suggestions_never_acknowledge_any_source_kind(self):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            for kind in ("current", "legacy", "preview"):
                with self.subTest(kind=kind), sqlite3.connect(":memory:") as db:
                    if kind == "legacy":
                        db.execute("CREATE TABLE projects (id TEXT, project_type TEXT, tags TEXT)")
                    elif kind == "preview":
                        db.execute("CREATE TABLE projects (id TEXT, project_type TEXT, search_tags TEXT, published_revision_id TEXT)")
                        db.execute("CREATE TABLE project_revisions (id TEXT, project_id TEXT)")
                    else:
                        db.execute("CREATE TABLE projects (id TEXT)")
                        db.execute("CREATE TABLE project_versions (id TEXT, project_id TEXT, project_type TEXT, tags TEXT)")
                    for index, primary in enumerate(("系统", "事件", "玩法", *taxonomy.PROJECT_TYPES)):
                        identity = str(index)
                        if kind == "legacy":
                            db.execute("INSERT INTO projects VALUES (?,?,?)", (identity, primary, '["人类"]'))
                        elif kind == "preview":
                            db.execute("INSERT INTO projects VALUES (?,?,?,?)", (identity, primary, '["人类"]', identity))
                            db.execute("INSERT INTO project_revisions VALUES (?,?)", (identity, identity))
                        else:
                            db.execute("INSERT INTO projects VALUES (?)", (identity,))
                            db.execute("INSERT INTO project_versions VALUES (?,?,?,?)", (identity, identity, primary, '["人类"]'))
                    source = directory / (kind + ".sql")
                    source.write_text("\n".join(db.iterdump()) + "\n", encoding="utf-8")
                    original = source.read_bytes()
                    review_path = directory / (kind + "-review.json")
                    result = taxonomy.prepare_review(source, kind, review_path)
                    document = taxonomy.read_review(review_path)
                    self.assertEqual(result, {"ok": True, "records": 9, "unresolved": 9})
                    self.assertEqual([row["projectType"] for row in document["records"]],
                                     ["系统核心", "世界与事件", "玩法机制", *taxonomy.PROJECT_TYPES])
                    self.assertTrue(all(row["required"] == [] and row["tags"]["issues"] == []
                                        and row["reviewed"] is False and row["tagsAcknowledged"] is False
                                        for row in document["records"]))
                    with self.assertRaisesRegex(ValueError, "unresolved"):
                        taxonomy.load_review(source, review_path, kind)
                    for acknowledged in ("reviewed", "tagsAcknowledged"):
                        partial = copy.deepcopy(document)
                        for row in partial["records"]:
                            row[acknowledged] = True
                        review_path.write_text(taxonomy.stable(partial), encoding="utf-8")
                        with self.assertRaisesRegex(ValueError, "unresolved"):
                            taxonomy.load_review(source, review_path, kind)
                    for row in document["records"]:
                        row.update(reviewed=True, tagsAcknowledged=True)
                    review_path.write_text(taxonomy.stable(document), encoding="utf-8")
                    self.assertEqual(len(taxonomy.load_review(source, review_path, kind)), 9)
                    self.assertEqual(source.read_bytes(), original)


class CurrentTaxonomySnapshotTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.source = self.directory / "source.sqlite"
        create_current_snapshot(self.source)
        self.review_path = self.directory / "review.json"
        taxonomy.prepare_review(self.source, "current", self.review_path)

    def reviewed(self):
        review = review_current_fixture(taxonomy.read_review(self.review_path))
        self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
        return review

    def build(self, name="candidate"):
        output = self.directory / name
        result = taxonomy.build(self.source, self.review_path, MIGRATIONS, output)
        self.assertFalse(result["verified"])
        return output

    def test_populated_snapshot_preserves_new_rows_history_pointers_and_asset_references(self):
        original = self.source.read_bytes()
        self.reviewed()
        candidate = self.build()
        report = taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate)
        self.assertTrue(report["ok"])
        self.assertEqual(report["tables"]["project_versions"]["rows"], 7)
        self.assertEqual(report["tables"]["submissions"]["rows"], 2)
        self.assertEqual(report["tables"]["download_daily_stats"]["rows"], 1)
        self.assertEqual(report["tables"]["recommendation_batch_eligibility"]["rows"], 1)
        self.assertEqual(report["tables"]["project_unversioned_notes"]["rows"], 1)
        self.assertEqual(report["tables"]["project_experience_notes"]["rows"], 0)
        self.assertEqual(self.source.read_bytes(), original)
        with sqlite3.connect(candidate / "expected.sqlite") as db:
            self.assertEqual(db.execute("SELECT working_version_id,published_version_id,published_cover_asset_id,"
                                       "downloads_count,likes_count,row_version FROM projects WHERE id='p'").fetchone(),
                             ("vw", "vp", "cover", 17, 1, 9))
            self.assertEqual(db.execute("SELECT project_id,user_id,created_at FROM project_subscriptions").fetchall(),
                             [("p", "reviewer", "2026-01-02")])
            self.assertIsNone(db.execute("SELECT ended_at FROM recommendation_batch_eligibility").fetchone()[0])
            self.assertEqual(db.execute("SELECT project_type,included_types,tags FROM project_versions WHERE id='vp'").fetchone(),
                             ("系统核心", "[]", '["cbz","hnh","1011"]'))
            self.assertEqual(db.execute("SELECT project_type,included_types FROM project_versions WHERE id='vw'").fetchone(),
                             ("玩法机制", '["世界与事件"]'))
            self.assertEqual(db.execute("SELECT p.id FROM project_search s JOIN projects p ON p.rowid=s.rowid "
                                        "WHERE project_search MATCH '1011'").fetchall(), [("p",)])
            self.assertFalse(set(taxonomy.columns(db, "project_versions")) & taxonomy.OBSOLETE)
            self.assertEqual(db.execute("SELECT * FROM project_unversioned_notes").fetchone(),
                             ("p", "reviewer", 4, "Preserved comment", "2026-01-02", "2026-01-03"))
            self.assertEqual(db.execute("SELECT count(*) FROM project_experience_notes").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT value,banner_revision FROM site_settings WHERE key='synthetic-setting'").fetchone(),
                             ("unchanged value", None))

    def test_public_images_only_publish_verified_selected_snapshot_objects(self):
        backup = self.directory / "backup"
        bucket = "workshop-client-snapshot"
        target = "isolated-covers-synthetic"
        account = "0" * 32
        origin = "https://worker.example.invalid"
        banner_url = origin + "/api/v1/public-assets/banners/hero.png"
        cover = b"explicit cover bytes"
        gallery = b"gallery slot bytes"
        gallery_sha = hashlib.sha256(gallery).hexdigest()
        gallery_key = f"gallery/p/gallery_1-{gallery_sha}.png"
        objects = []

        def mirror(key, image, mime):
            relative = Path("r2") / bucket / key
            path = backup / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(image)
            objects.append({"key": key, "size": len(image), "sha256": hashlib.sha256(image).hexdigest(),
                            "http_metadata": {"contentType": mime}, "local_path": relative.as_posix()})

        mirror("covers/existing/source.webp", cover, "image/webp")
        mirror(gallery_key, gallery, "application/octet-stream")  # Gallery uses the D1 asset MIME.
        mirror("banners/hero.png", b"banner bytes", "image/png")
        mirror("projects/existing/source-worldbook.json", b"synthetic worldbook reference only", "application/json")
        with sqlite3.connect(self.source) as db:
            db.execute("ALTER TABLE site_settings ADD COLUMN banner_revision TEXT")
            db.execute("UPDATE assets SET sha256=?, bytes=? WHERE id='cover'", (objects[0]["sha256"], len(cover)))
            db.execute("UPDATE assets SET r2_key=?, sha256=?, bytes=? WHERE id='gallery'", (gallery_key, gallery_sha, len(gallery)))
            db.execute("INSERT INTO site_settings (key,value,banner_revision) VALUES ('discover_banner',?,'old-revision')",
                       (json.dumps({"imageUrl": banner_url}),))
            # Unselected covers are intentionally absent from this mirror.
            db.execute("INSERT INTO assets VALUES ('version-cover','p','vp','cover','covers/p/version.png',?,1,'image/png','t')",
                       ("d" * 64,))
            manifest = hashlib.sha256(("cover:" + "d" * 64 + "\nworldbook:" + objects[3]["sha256"]).encode()).hexdigest()
            db.execute("UPDATE project_versions SET manifest_hash=? WHERE id='vp'", (manifest,))
            db.execute("INSERT INTO assets VALUES ('draft-cover','p','vw','cover','covers/p/draft.png',?,1,'image/png','t')",
                       ("e" * 64,))
            db.execute("INSERT INTO assets VALUES ('private-cover','p-new',NULL,'cover','covers/p-new/private.png',?,1,'image/png','t')",
                       ("f" * 64,))
            db.executescript("""
                INSERT INTO public_cover_replicas VALUES ('p','covers/old-cover','ready','old-etag');
                INSERT INTO public_gallery_replicas VALUES ('p','gallery_1','gallery','covers/gallery/old','ready','old-etag');
            """)
            db.execute("INSERT INTO public_banner_replicas VALUES (1,?,'covers/banner/old','ready','old-etag')", (banner_url,))
        original = self.source.read_bytes()
        self.review_path.unlink()
        taxonomy.prepare_review(self.source, "current", self.review_path)
        self.reviewed()
        candidate = self.build()
        report = self.directory / "verification.json"
        taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate, report)
        base = candidate / "expected.sqlite"
        base_bytes = base.read_bytes()
        with sqlite3.connect(base) as db:
            for table in taxonomy.PUBLIC_REPLICAS:
                self.assertIsNone(db.execute("SELECT * FROM " + table).fetchone())

        # Exercise the real CLI/transport, replacing only curl's network boundary.
        curl = self.directory / "curl"
        curl.write_text(f"#!{sys.executable}\n" + '''
import hashlib, json, os, sys
from pathlib import Path

options, headers = {}, {}
for line in sys.stdin:
    if ' = ' in line:
        key, value = line.rstrip('\\n').split(' = ', 1)
        value = json.loads(value)
        if key == 'header':
            name, value = value.split(': ', 1)
            headers[name.lower()] = value
        else:
            options[key] = value
assert 'PUBLIC_IMAGE_IMPORT_R2_SECRET_ACCESS_KEY' not in os.environ
prefix = os.environ['TEST_R2_PREFIX']
assert options['url'].startswith(prefix) and headers['authorization'].startswith('AWS4-HMAC-SHA256 ')
key = options['url'][len(prefix):]
state = Path(os.environ['TEST_R2_STATE'])
objects = json.loads(state.read_text()) if state.exists() else {}
meta = {}
if 'upload-file' in options:
    assert key not in objects and headers['if-none-match'] == '*'
    payload = Path(options['upload-file']).read_bytes()
    assert hashlib.sha256(payload).hexdigest() == headers['x-amz-content-sha256']
    objects[key] = {'payload': payload.hex(), 'headers': {
        'content-type': [headers['content-type']], 'cache-control': [headers['cache-control']],
        'etag': ['"remote-' + str(len(objects)) + '"'],
    }}
    state.write_text(json.dumps(objects))
    status = '200'
elif key in objects:
    obj = objects[key]
    sys.stdout.buffer.write(bytes.fromhex(obj['payload']))
    meta = obj['headers']
    status = '200'
else:
    status = '404'
sys.stderr.write(status + (json.dumps(meta) if '%{header_json}' in options['write-out'] else ''))
''', encoding="utf-8")
        curl.chmod(0o700)
        state = self.directory / "remote.json"
        env = {**os.environ, "PATH": str(self.directory) + os.pathsep + os.environ["PATH"],
               "TEST_R2_PREFIX": f"https://{account}.r2.cloudflarestorage.com/{target}/", "TEST_R2_STATE": str(state),
               "PUBLIC_IMAGE_IMPORT_R2_ACCESS_KEY_ID": "synthetic", "PUBLIC_IMAGE_IMPORT_R2_SECRET_ACCESS_KEY": "synthetic"}
        plan_path = self.directory / "public-plan.json"
        ready = self.directory / "ready.sqlite"

        def images(mode, *extra, succeeds=True):
            command = [sys.executable, str(Path(__file__).with_name("offline.py")), "public-images", mode,
                       "--candidate", str(base), "--candidate-verification", str(report), "--backup", str(backup),
                       "--migrations", str(MIGRATIONS), "--plan", str(plan_path), *extra]
            result = subprocess.run(command, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0 if succeeds else 1, result.stdout + result.stderr)
            outcome = json.loads(result.stdout)
            self.assertIs(outcome["ok"], succeeds)
            return outcome

        prepare_args = ("--source-private-bucket", bucket, "--source-origin", origin,
                        "--target-public-bucket", target, "--target-account-id", account)
        backup_manifest = backup / "manifest.json"
        mirror_manifest = {"databases": [{"name": "current-synthetic", "sha256": "f" * 64}],
                           "buckets": {bucket: {"objects": objects}}}
        taxonomy.json_write(backup_manifest, mirror_manifest)
        outcome = images("prepare", *prepare_args, succeeds=False)
        self.assertIn("taxonomy source must match", outcome["error"])
        self.assertFalse(plan_path.exists())
        mirror_manifest["databases"][0]["sha256"] = hashlib.sha256(original).hexdigest()
        backup_manifest.write_text(taxonomy.stable(mirror_manifest), encoding="utf-8")
        self.assertEqual(images("prepare", *prepare_args)["objects"], 3)
        self.assertFalse(state.exists())
        plan = taxonomy.read_review(plan_path)
        selected = {obj["kind"]: obj for obj in plan["objects"]}
        self.assertEqual({kind: obj["sourceKey"] for kind, obj in selected.items()},
                         {"cover": "covers/existing/source.webp", "gallery": gallery_key, "banner": "banners/hero.png"})
        for kind, namespace in (("cover", "covers/"), ("gallery", "covers/gallery/"), ("banner", "covers/banner/")):
            self.assertRegex(selected[kind]["targetKey"], "^" + namespace + public_images.UUID4 + "$")
        confirmed = ("--confirm-public-target",)
        output = (*confirmed, "--output", str(ready))
        images("finalize", *output, succeeds=False)
        self.assertFalse(ready.exists())
        self.assertEqual(images("upload", *confirmed)["uploaded"], 3)
        self.assertEqual(images("upload", *confirmed)["uploaded"], 0)
        remote = json.loads(state.read_text())
        self.assertEqual(set(remote), {obj["targetKey"] for obj in selected.values()})
        self.assertEqual({key: value["payload"] for key, value in remote.items()}, {
            obj["targetKey"]: (backup / "r2" / bucket / obj["sourceKey"]).read_bytes().hex() for obj in selected.values()})
        key = selected["gallery"]["targetKey"]
        for field, value in (("payload", b"wrong gallery bytes".hex()), ("headers", {"etag": ['"remote-bogus"']})):
            with self.subTest(corrupt=field):
                corrupt = copy.deepcopy(remote)
                corrupt[key][field] = value
                state.write_text(json.dumps(corrupt))
                images("finalize", *output, succeeds=False)
                self.assertFalse(ready.exists())
        state.write_text(json.dumps(remote))
        self.assertEqual(images("finalize", *output)["readySha256"], taxonomy.file_hash(ready))
        with sqlite3.connect(ready) as db:
            def generation(kind):
                key = selected[kind]["targetKey"]
                return key, "ready", remote[key]["headers"]["etag"][0].strip('"')
            self.assertEqual(db.execute("SELECT * FROM public_cover_replicas").fetchall(), [("p", *generation("cover"))])
            self.assertEqual(db.execute("SELECT * FROM public_gallery_replicas").fetchall(),
                             [("p", "gallery_1", "gallery", *generation("gallery"))])
            self.assertEqual(db.execute("SELECT * FROM public_banner_replicas").fetchall(),
                             [(1, banner_url, *generation("banner"))])
            self.assertEqual(db.execute("SELECT json_extract(value,'$.imageUrl'),banner_revision FROM site_settings "
                                        "WHERE key='discover_banner'").fetchone(), (banner_url, "old-revision"))
            self.assertEqual(db.execute("SELECT r2_key FROM assets WHERE id='worldbook'").fetchone(),
                             ("projects/existing/source-worldbook.json",))
        self.assertEqual(self.source.read_bytes(), original)
        self.assertEqual(base.read_bytes(), base_bytes)

    def test_banner_replication_never_treats_cross_origin_or_ambiguous_paths_as_local(self):
        origin = "https://worker.example.invalid"
        route = "/api/v1/public-assets/banners/hero.png"
        for url in (route, origin + route, "/api/v1/assets/banners/hero.png"):
            self.assertEqual(public_images.banner_key(url, origin), "banners/hero.png")
        for url in ("https://offsite.example.invalid" + route, "https://worker.example.invalid@offsite.example.invalid" + route,
                    "//worker.example.invalid" + route, origin + "/ignored/.." + route, route + "?v=1", route + "#x"):
            with self.subTest(url=url):
                self.assertIsNone(public_images.banner_key(url, origin))

    def test_versioned_and_retained_notes_survive_an_already_current_snapshot(self):
        with sqlite3.connect(self.source) as db:
            db.execute("ALTER TABLE project_ratings RENAME TO project_unversioned_notes")
            db.executescript("""CREATE TABLE project_experience_notes (
                project_id TEXT NOT NULL,user_id TEXT NOT NULL,project_version_id TEXT NOT NULL,
                rating INTEGER NOT NULL,comment_text TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
                PRIMARY KEY(user_id,project_version_id));
                INSERT INTO project_experience_notes VALUES ('p','reviewer','vp',2,'Version evidence','t1','t2');""")
        self.review_path.unlink()
        taxonomy.prepare_review(self.source, "current", self.review_path)
        self.reviewed()
        candidate = self.build()
        self.assertTrue(taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate)["ok"])
        with sqlite3.connect(candidate / "expected.sqlite") as db:
            self.assertEqual(db.execute("SELECT project_version_id,rating,comment_text FROM project_experience_notes").fetchall(),
                             [("vp", 2, "Version evidence")])
            self.assertEqual(db.execute("SELECT comment_text FROM project_unversioned_notes").fetchall(), [("Preserved comment",)])

    def test_mixed_legacy_and_retained_note_sources_fail_closed(self):
        with sqlite3.connect(self.source) as db:
            db.execute("CREATE TABLE project_unversioned_notes AS SELECT * FROM project_ratings")
        self.review_path.unlink()
        taxonomy.prepare_review(self.source, "current", self.review_path)
        self.reviewed()
        with self.assertRaisesRegex(ValueError, "ambiguous legacy and retained"):
            self.build()

    def test_direct_mapping_current_candidate_requires_explicit_review_before_output(self):
        with sqlite3.connect(self.source) as db:
            db.execute("UPDATE project_versions SET project_type='系统', extension_type=NULL, project_types=NULL, tags='[\"人类\"]'")
        self.review_path.unlink()
        result = taxonomy.prepare_review(self.source, "current", self.review_path)
        self.assertEqual(result["unresolved"], 7)
        review = taxonomy.read_review(self.review_path)
        self.assertTrue(all(row["required"] == [] and row["projectType"] == "系统核心" for row in review["records"]))
        with self.assertRaisesRegex(ValueError, "unresolved"):
            self.build("unreviewed-direct-map")
        self.assertFalse((self.directory / "unreviewed-direct-map").exists())
        for row in review["records"]:
            row.update(reviewed=True, tagsAcknowledged=True)
        self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
        candidate = self.build("reviewed-direct-map")
        self.assertTrue(taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate)["ok"])


    def test_unresolved_stale_and_altered_accounting_fail_closed(self):
        with self.assertRaisesRegex(ValueError, "unresolved"):
            self.build("unresolved")
        review = self.reviewed()
        altered = copy.deepcopy(review)
        altered["records"][0]["context"]["description"] = "edited evidence"
        self.review_path.write_text(taxonomy.stable(altered), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "altered"):
            self.build("altered")
        self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
        with sqlite3.connect(self.source) as db:
            db.execute("UPDATE project_versions SET description='new source data' WHERE id='vn'")
        with self.assertRaisesRegex(ValueError, "stale"):
            self.build("stale")

    def test_independent_verifier_rejects_candidate_drift(self):
        self.reviewed()
        candidate = self.build()
        path = candidate / "expected.sqlite"
        for sql, restore in (
                ("DELETE FROM download_daily_stats", "INSERT INTO download_daily_stats SELECT * FROM original.download_daily_stats"),
                ("UPDATE projects SET working_version_id='vp' WHERE id='p'", "UPDATE projects SET working_version_id='vw' WHERE id='p'"),
                ("UPDATE project_versions SET description='lost prose' WHERE id='vn'",
                 "UPDATE project_versions SET description=(SELECT description FROM original.project_versions WHERE id='vn') WHERE id='vn'"),
                ("UPDATE project_unversioned_notes SET comment_text='lost old note'",
                 "UPDATE project_unversioned_notes SET comment_text=(SELECT comment_text FROM original.project_ratings)"),
                ("UPDATE project_versions SET project_type='世界与事件' WHERE id='vn'", "UPDATE project_versions SET project_type='美化与优化' WHERE id='vn'")):
            with self.subTest(sql=sql):
                with sqlite3.connect(path) as db:
                    db.execute(sql)
                with self.assertRaises(ValueError):
                    taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate)
                with sqlite3.connect(path) as db:
                    db.execute("ATTACH DATABASE ? AS original", (str(self.source),))
                    db.execute(restore)

    def test_unknown_source_field_is_not_silently_omitted(self):
        with sqlite3.connect(self.source) as db:
            db.execute("ALTER TABLE sessions ADD COLUMN new_stage_detail TEXT")
            db.execute("UPDATE sessions SET new_stage_detail='must survive'")
        self.review_path.unlink()
        taxonomy.prepare_review(self.source, "current", self.review_path)
        self.reviewed()
        with self.assertRaisesRegex(ValueError, "unaccounted source columns"):
            self.build()

    def test_oversized_or_blank_tags_need_explicit_valid_target_and_reason(self):
        old_tags = ["tag-" + str(index) for index in range(21)] + [""]
        with sqlite3.connect(self.source) as db:
            db.execute("UPDATE project_versions SET tags=? WHERE id='vn'", (taxonomy.stable(old_tags),))
        self.review_path.unlink()
        taxonomy.prepare_review(self.source, "current", self.review_path)
        review = self.reviewed()
        with self.assertRaisesRegex(ValueError, "reviewed tags"):
            self.build("invalid-tags")
        record = next(row for row in review["records"] if row["id"] == "vn")
        self.assertEqual(record["tags"]["values"], old_tags)
        record["targetTags"] = ["explicitly-reviewed-tag"]
        self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "explicit review explanation"):
            self.build("missing-reason")
        record["tagChangeReason"] = "Synthetic reviewer explicitly replaces invalid historic tags; originals stay pinned here."
        self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
        candidate = self.build()
        report = taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate)
        self.assertEqual(report["reviewedTagChanges"], 1)
        self.assertEqual(taxonomy.read_review(candidate / "review.json")["records"], review["records"])

    def test_unicode_codepoint_tags_preserve_canonical_raw_serialization(self):
        tags = ["😀" * 51, "😀" * 100, "\u0085", "\u0085tag\u0085", "\u001ctag\u001f",
                "nul\u0000tag", "\u0000" * 100, "a\u0000" + "😀" * 98]
        raw_tags = json.dumps(tags, ensure_ascii=True, indent=2) + "\n"
        with sqlite3.connect(self.source) as db:
            db.execute("UPDATE project_versions SET tags=? WHERE id='vn'", (raw_tags,))
        original = self.source.read_bytes()
        self.review_path.unlink()
        taxonomy.prepare_review(self.source, "current", self.review_path)
        review = self.reviewed()
        record = next(row for row in review["records"] if row["id"] == "vn")
        self.assertEqual(record["tags"]["source"]["tags"], raw_tags)
        self.assertEqual(record["tags"]["values"], tags)
        self.assertEqual(record["tags"]["issues"], [])
        candidate = self.build()
        self.assertTrue(taxonomy.verify(self.source, self.review_path, MIGRATIONS, candidate)["ok"])
        with sqlite3.connect(candidate / "expected.sqlite") as db:
            self.assertEqual(db.execute("SELECT tags FROM project_versions WHERE id='vn'").fetchone()[0], raw_tags)
        self.assertEqual(self.source.read_bytes(), original)

    def test_noncanonical_or_overlong_unicode_tags_are_not_silently_normalized(self):
        whitespace = (0x0009, 0x000A, 0x000B, 0x000C, 0x000D, 0x0020, 0x00A0, 0x1680,
                      0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007,
                      0x2008, 0x2009, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF)
        cases = [("U+" + format(codepoint, "04X"), chr(codepoint) + "tag" + chr(codepoint))
                 for codepoint in whitespace]
        cases.extend((("astral-101", "😀" * 101), ("nul-101", "\u0000" * 101),
                      ("nul-before-overlong-astral", "a\u0000" + "😀" * 100)))
        for label, value in cases:
            with self.subTest(value=label):
                raw_tags = taxonomy.stable([value])
                with sqlite3.connect(self.source) as db:
                    db.execute("UPDATE project_versions SET tags=? WHERE id='vn'", (raw_tags,))
                source_hash = taxonomy.file_hash(self.source)
                self.review_path.unlink()
                taxonomy.prepare_review(self.source, "current", self.review_path)
                review = self.reviewed()
                record = next(row for row in review["records"] if row["id"] == "vn")
                self.assertEqual(record["tags"]["source"]["tags"], raw_tags)
                self.assertEqual(record["targetTags"], [value])
                self.assertIn("historical_tags_outside_target_value_contract", record["tags"]["issues"])
                with self.assertRaisesRegex(ValueError, "reviewed tags"):
                    taxonomy.load_review(self.source, self.review_path, "current")
                record["targetTags"] = ["explicitly-reviewed-replacement"]
                self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "explicit review explanation"):
                    taxonomy.load_review(self.source, self.review_path, "current")
                record["tagChangeReason"] = "Reviewer replaces a noncanonical or overlong source tag."
                self.review_path.write_text(taxonomy.stable(review), encoding="utf-8")
                self.assertEqual(taxonomy.load_review(self.source, self.review_path, "current")["vn"]["tags"],
                                 '["explicitly-reviewed-replacement"]')
                self.assertEqual(taxonomy.file_hash(self.source), source_hash)

    def test_already_target_snapshot_and_sql_export_preserve_all_business_values(self):
        self.reviewed()
        first = self.build()
        next_source = first / "expected.sqlite"
        next_review = self.directory / "next-review.json"
        taxonomy.prepare_review(next_source, "current", next_review)
        document = taxonomy.read_review(next_review)
        for row in document["records"]:
            row.update(reviewed=True, tagsAcknowledged=True)
        next_review.write_text(taxonomy.stable(document), encoding="utf-8")
        second = self.directory / "second"
        taxonomy.build(next_source, next_review, MIGRATIONS, second)
        self.assertTrue(taxonomy.verify(next_source, next_review, MIGRATIONS, second)["ok"])
        with taxonomy.snapshot(next_source) as (source, _), taxonomy.snapshot(second / "expected.sqlite") as (target, _):
            for table in taxonomy.logical_tables(source):
                keys = taxonomy.columns(source, table)
                self.assertEqual(taxonomy.row_counts(source, table, keys), taxonomy.row_counts(target, table, keys))
        sql_source = self.directory / "snapshot.sql"
        with sqlite3.connect(self.source) as db:
            sql_source.write_text("\n".join(db.iterdump()) + "\n", encoding="utf-8")
        sql_review = self.directory / "sql-review.json"
        taxonomy.prepare_review(sql_source, "current", sql_review)
        sql_review.write_text(taxonomy.stable(review_current_fixture(taxonomy.read_review(sql_review))), encoding="utf-8")
        sql_candidate = self.directory / "sql-candidate"
        taxonomy.build(sql_source, sql_review, MIGRATIONS, sql_candidate)
        self.assertTrue(taxonomy.verify(sql_source, sql_review, MIGRATIONS, sql_candidate)["ok"])


if __name__ == "__main__":
    unittest.main()
