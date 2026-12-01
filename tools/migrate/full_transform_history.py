"""Map legacy audit records and recommendations without inventing history.

The caller supplies its existing target tables, diagnostic callback, project-root
mapping, accepted roots, mapped users and deterministic identifier function.
Discovery feature history has no equivalent in the current hourly exposure model;
those rows are reported rather than used to alter the live discovery feed.
"""
from collections import defaultdict
import json


def transform_history(source, tables, issue, omit, roots, accepted_roots, excluded_roots, users, identifier):
    """Append supported records and report unresolved and omitted records."""
    for table in ("admin_action_logs", "project_metadata_audit_logs"):
        for row in source.get(table, []):
            if table == "admin_action_logs" and row.get("action") in ("project_approved", "project_rejected", "public_project_counts_recounted"):
                omit(table, row, "obsolete review/count audit excluded; source backup retained")
                continue
            allowed = {"admin_added", "admin_removed", "character_reference_created", "character_reference_version_created", "editor_pick_removed", "editor_pick_saved", "compatibility_updated"}
            if table == "admin_action_logs" and row.get("action") not in allowed:
                issue(table, row, "unsupported closed audit action")
                continue
            if not all(row.get(field) for field in ("id", "action", "actor_id", "created_at")):
                issue(table, row, "audit record lacks required identity, action, actor, or timestamp")
                continue
            if table == "admin_action_logs" and not row.get("target_type"):
                issue(table, row, "audit record lacks target type")
                continue
            actor = str(row["actor_id"])
            if actor not in users:
                omit(table, {"id": row["id"], "actor_id": actor}, "missing audit actor retained in detail")
                actor = None
            target_type = row.get("target_type") if table == "admin_action_logs" else "project"
            target_id = row.get("target_id") if table == "admin_action_logs" else row.get("project_id")
            if table == "project_metadata_audit_logs" and not target_id:
                issue(table, row, "metadata audit record lacks project ID")
                continue
            if target_type in ("project", "project_draft") and target_id is not None:
                root = roots.get(str(target_id))
                if root in accepted_roots:
                    target_id = root
            detail = {"sourceTable": table, "legacyActorId": str(row["actor_id"]),
                      "legacyActorName": row.get("actor_name"),
                      "legacyTargetId": str(row.get("target_id") if table == "admin_action_logs" else row.get("project_id")) if (row.get("target_id") if table == "admin_action_logs" else row.get("project_id")) is not None else None}
            metadata = table == "project_metadata_audit_logs" or row.get("action") == "compatibility_updated"
            if metadata:
                payload = json.loads(row["detail"]) if table == "admin_action_logs" and row.get("detail") else row
                detail["beforeValue"] = payload.get("beforeValue", payload.get("before_value"))
                detail["afterValue"] = payload.get("afterValue", payload.get("after_value"))
            else:
                detail["legacyDetail"] = row.get("detail")
            tables["audit_events"].append({
                "id": identifier("legacy-audit", table, row["id"]),
                "action": "project.patch" if metadata else "legacy." + str(row["action"]),
                "target_type": target_type, "target_id": target_id, "actor_id": actor,
                "detail": json.dumps(detail, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                "created_at": row["created_at"],
            })

    for row in source.get("devteam_recommendations", []):
        omit("devteam_recommendations", row,
             "legacy recommendations excluded from migration; source backup retained")

    for row in source.get("discovery_feature_history", []):
        omit("discovery_feature_history", row,
             "legacy daily feature history excluded from snapshot")
