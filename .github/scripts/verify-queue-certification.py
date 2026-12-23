"""Verify whether a push to main is already certified by an identical merge_group CI run."""

from __future__ import annotations

from dataclasses import dataclass
import json
import os
import re
import subprocess
import sys
from typing import Any, Callable, Mapping

SHA_RE = re.compile(r"^[0-9a-f]{40}$")
REPO_RE = re.compile(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$")
WORKFLOW_PATH = ".github/workflows/ci.yml"
REQUIRED_JOBS = ("secrets", "check", "e2e")


@dataclass(frozen=True)
class CertificationResult:
    certified: bool
    reason: str
    run_id: int | None = None
    run_attempt: int | None = None
    is_error: bool = False


def is_positive_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 1


def is_valid_repo(repo: Any) -> bool:
    if not isinstance(repo, str) or not REPO_RE.fullmatch(repo):
        return False
    owner, name = repo.split("/", 1)
    return owner not in (".", "..") and name not in (".", "..")


def fetch_gh_api(path: str) -> str:
    return subprocess.check_output(
        ["gh", "api", "--paginate", "--slurp", path],
        text=True,
        timeout=30,
    )


def github_pages(
    path: str,
    key: str,
    api_runner: Callable[[str], str] = fetch_gh_api,
) -> list[dict[str, Any]]:
    raw = api_runner(path)
    pages = json.loads(raw)
    if not isinstance(pages, list):
        raise ValueError(f"Expected paginated list for {key}.")
    items: list[dict[str, Any]] = []
    for page in pages:
        if not isinstance(page, dict):
            raise ValueError(f"Expected object page for {key}.")
        rows = page.get(key)
        if not isinstance(rows, list):
            raise ValueError(f"Missing list field '{key}' in GitHub API response.")
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError(f"Expected object item in '{key}'.")
            items.append(row)
    return items


def is_candidate_run(run: Mapping[str, Any], repo: str, head_sha: str) -> bool:
    head_repo = run.get("head_repository")
    return (
        run.get("path") == WORKFLOW_PATH
        and run.get("event") == "merge_group"
        and run.get("status") == "completed"
        and run.get("conclusion") == "success"
        and run.get("head_sha") == head_sha
        and isinstance(head_repo, dict)
        and head_repo.get("full_name") == repo
        and is_positive_int(run.get("id"))
        and is_positive_int(run.get("run_attempt"))
    )


def verify_attempt_jobs(
    jobs: list[dict[str, Any]],
    *,
    run_id: int,
    run_attempt: int,
    head_sha: str,
) -> tuple[bool, str]:
    by_name: dict[str, list[dict[str, Any]]] = {name: [] for name in REQUIRED_JOBS}
    for job in jobs:
        name = job.get("name")
        if isinstance(name, str) and name in by_name:
            by_name[name].append(job)

    for job_name in REQUIRED_JOBS:
        matches = by_name[job_name]
        if len(matches) == 0:
            return False, f"required job '{job_name}' is missing"
        if len(matches) != 1:
            return False, f"required job '{job_name}' appeared {len(matches)} times"
        job = matches[0]
        if not is_positive_int(job.get("run_attempt")) or job.get("run_attempt") != run_attempt:
            return False, f"required job '{job_name}' run_attempt mismatch"
        if "run_id" in job and (not is_positive_int(job.get("run_id")) or job.get("run_id") != run_id):
            return False, f"required job '{job_name}' run_id mismatch"
        if "head_sha" in job and job.get("head_sha") != head_sha:
            return False, f"required job '{job_name}' head_sha mismatch"
        if job.get("status") != "completed":
            return False, f"required job '{job_name}' status is {job.get('status')!r}"
        if job.get("conclusion") != "success":
            return False, f"required job '{job_name}' conclusion is {job.get('conclusion')!r}"

    return True, "all required jobs succeeded"


def verify_certification(
    *,
    repo: str,
    head_sha: str,
    event_name: str,
    ref_name: str,
    api_runner: Callable[[str], str] = fetch_gh_api,
) -> CertificationResult:
    if event_name != "push":
        return CertificationResult(
            certified=False,
            reason=f"Event {event_name!r} is not eligible for merge_group certification",
        )
    if ref_name != "refs/heads/main":
        return CertificationResult(
            certified=False,
            reason=f"Ref {ref_name!r} is not refs/heads/main",
        )
    if not isinstance(head_sha, str) or not SHA_RE.fullmatch(head_sha):
        return CertificationResult(
            certified=False,
            reason="HEAD_SHA is missing or not a 40-character lowercase hex SHA",
        )
    if not is_valid_repo(repo):
        return CertificationResult(
            certified=False,
            reason="GH_REPO is missing or not a valid owner/name repository",
        )

    runs_path = (
        f"repos/{repo}/actions/workflows/ci.yml/runs"
        f"?event=merge_group&head_sha={head_sha}&status=completed&per_page=100"
    )
    runs = github_pages(runs_path, "workflow_runs", api_runner=api_runner)

    seen_attempts: set[tuple[int, int]] = set()
    inspected = 0
    last_rejection = ""
    for run in runs:
        if not is_candidate_run(run, repo, head_sha):
            continue
        run_id = int(run["id"])
        run_attempt = int(run["run_attempt"])
        key = (run_id, run_attempt)
        if key in seen_attempts:
            continue
        seen_attempts.add(key)
        inspected += 1

        jobs_path = f"repos/{repo}/actions/runs/{run_id}/attempts/{run_attempt}/jobs?per_page=100"
        jobs = github_pages(jobs_path, "jobs", api_runner=api_runner)
        ok, detail = verify_attempt_jobs(
            jobs,
            run_id=run_id,
            run_attempt=run_attempt,
            head_sha=head_sha,
        )
        if ok:
            return CertificationResult(
                certified=True,
                reason=(
                    f"Certified push to refs/heads/main at {head_sha} via merge_group "
                    f"CI run {run_id} (attempt {run_attempt})"
                ),
                run_id=run_id,
                run_attempt=run_attempt,
            )
        last_rejection = f"run {run_id} attempt {run_attempt}: {detail}"

    if inspected == 0:
        return CertificationResult(
            certified=False,
            reason=f"No matching completed successful merge_group CI run found for {head_sha}",
        )
    return CertificationResult(
        certified=False,
        reason=(
            f"Checked {inspected} matching merge_group CI run(s) for {head_sha}, "
            f"none passed job verification (last: {last_rejection})"
        ),
    )


def write_github_output(output_path: str | None, certified: bool) -> None:
    if not output_path:
        return
    with open(output_path, "a", encoding="utf-8") as output:
        print(f"certified={str(certified).lower()}", file=output)


def main(
    environ: Mapping[str, str] | None = None,
    api_runner: Callable[[str], str] = fetch_gh_api,
) -> int:
    env = os.environ if environ is None else environ
    output_path = env.get("GITHUB_OUTPUT")
    repo = env.get("GH_REPO", "")
    head_sha = env.get("HEAD_SHA", "")
    event_name = env.get("EVENT_NAME", "")
    ref_name = env["REF_NAME"] if "REF_NAME" in env else env.get("GITHUB_REF", "")

    try:
        result = verify_certification(
            repo=repo,
            head_sha=head_sha,
            event_name=event_name,
            ref_name=ref_name,
            api_runner=api_runner,
        )
    except (
        KeyError,
        OSError,
        TypeError,
        ValueError,
        subprocess.SubprocessError,
    ) as error:
        result = CertificationResult(
            certified=False,
            reason=f"Queue certification lookup failed closed ({error})",
            is_error=True,
        )

    try:
        write_github_output(output_path, result.certified)
    except OSError as error:
        print(
            f"::warning::Failed to write GITHUB_OUTPUT ({error}); downstream jobs will fail closed to full CI.",
            file=sys.stderr,
        )
        return 0

    if result.certified:
        print(f"::notice::{result.reason}; skipping duplicate secrets/check/e2e jobs.")
    elif result.is_error:
        print(f"::warning::{result.reason}; running full CI.")
    else:
        print(f"::notice::{result.reason}; running full CI.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
