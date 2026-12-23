#!/usr/bin/env python3
"""Unit tests for .github/scripts/verify-queue-certification.py."""

from __future__ import annotations

from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent


def load_module(filename: str):
    spec = importlib.util.spec_from_file_location("verify_queue_certification", HERE / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


vqc = load_module("verify-queue-certification.py")

REPO = "The-poem-of-destiny/workshop"
SHA = "d075cc224e13fe7af6d19ff20123456789abcdef"
OTHER_SHA = "4e13fe7af6d19ff2d075cc220123456789abcdef"


def make_run(
    *,
    run_id: int = 1001,
    run_attempt: int = 1,
    path: str = ".github/workflows/ci.yml",
    event: str = "merge_group",
    status: str = "completed",
    conclusion: str | None = "success",
    head_sha: str = SHA,
    head_repo: str | None = REPO,
):
    return {
        "id": run_id,
        "run_attempt": run_attempt,
        "path": path,
        "event": event,
        "status": status,
        "conclusion": conclusion,
        "head_sha": head_sha,
        "head_repository": {"full_name": head_repo} if head_repo is not None else None,
    }


def make_job(
    name: str,
    *,
    run_attempt: int = 1,
    status: str = "completed",
    conclusion: str | None = "success",
    run_id: int | None = None,
    head_sha: str | None = None,
):
    job = {
        "name": name,
        "run_attempt": run_attempt,
        "status": status,
        "conclusion": conclusion,
    }
    if run_id is not None:
        job["run_id"] = run_id
    if head_sha is not None:
        job["head_sha"] = head_sha
    return job


def make_all_jobs(run_attempt: int = 1, *, include_verify_queue: bool = True, run_id: int | None = None):
    jobs = [
        make_job("secrets", run_attempt=run_attempt, run_id=run_id, head_sha=SHA),
        make_job("check", run_attempt=run_attempt, run_id=run_id, head_sha=SHA),
        make_job("e2e", run_attempt=run_attempt, run_id=run_id, head_sha=SHA),
    ]
    if include_verify_queue:
        jobs.insert(0, make_job("verify-queue", run_attempt=run_attempt, run_id=run_id, head_sha=SHA))
    return jobs


def make_api(runs_pages, jobs_by_key):
    runs_url = (
        f"repos/{REPO}/actions/workflows/ci.yml/runs"
        f"?event=merge_group&head_sha={SHA}&status=completed&per_page=100"
    )
    calls = []

    def runner(path: str) -> str:
        calls.append(path)
        if path == runs_url:
            return json.dumps(runs_pages)
        for (run_id, run_attempt), pages in jobs_by_key.items():
            expected = f"repos/{REPO}/actions/runs/{run_id}/attempts/{run_attempt}/jobs?per_page=100"
            if path == expected:
                return json.dumps(pages)
        raise AssertionError(f"Unexpected API path: {path}")

    return runner, calls


class VerifyQueueCertificationTests(unittest.TestCase):
    def test_happy_path_certifies_matching_merge_group_run(self):
        runner, calls = make_api(
            [{"workflow_runs": [make_run(run_id=501, run_attempt=2)]}],
            {(501, 2): [{"jobs": make_all_jobs(run_attempt=2, run_id=501)}]},
        )
        result = vqc.verify_certification(
            repo=REPO,
            head_sha=SHA,
            event_name="push",
            ref_name="refs/heads/main",
            api_runner=runner,
        )
        self.assertTrue(result.certified)
        self.assertEqual(result.run_id, 501)
        self.assertEqual(result.run_attempt, 2)
        self.assertIn("501", result.reason)
        self.assertEqual(len(calls), 2)

    def test_happy_path_supports_paginated_runs_and_jobs(self):
        runner, _ = make_api(
            [
                {"workflow_runs": [make_run(run_id=100, conclusion="failure")]},
                {"workflow_runs": [make_run(run_id=200, run_attempt=1)]},
            ],
            {
                (200, 1): [
                    {"jobs": [make_job("secrets", run_attempt=1)]},
                    {"jobs": [make_job("check", run_attempt=1), make_job("e2e", run_attempt=1)]},
                ]
            },
        )
        result = vqc.verify_certification(
            repo=REPO,
            head_sha=SHA,
            event_name="push",
            ref_name="refs/heads/main",
            api_runner=runner,
        )
        self.assertTrue(result.certified)
        self.assertEqual(result.run_id, 200)

    def test_rejects_non_push_events_without_calling_api(self):
        def fail_if_called(path: str) -> str:
            raise AssertionError(f"API should not be called: {path}")

        for event in ("pull_request", "merge_group", "workflow_dispatch", "schedule", ""):
            with self.subTest(event=event):
                result = vqc.verify_certification(
                    repo=REPO,
                    head_sha=SHA,
                    event_name=event,
                    ref_name="refs/heads/main",
                    api_runner=fail_if_called,
                )
                self.assertFalse(result.certified)

    def test_rejects_non_main_refs_without_calling_api(self):
        def fail_if_called(path: str) -> str:
            raise AssertionError(f"API should not be called: {path}")

        for ref in ("refs/heads/feature/x", "refs/tags/v1.0.0", "main", ""):
            with self.subTest(ref=ref):
                result = vqc.verify_certification(
                    repo=REPO,
                    head_sha=SHA,
                    event_name="push",
                    ref_name=ref,
                    api_runner=fail_if_called,
                )
                self.assertFalse(result.certified)

    def test_rejects_invalid_sha_and_repo_without_calling_api(self):
        def fail_if_called(path: str) -> str:
            raise AssertionError(f"API should not be called: {path}")

        for bad_sha in ("", "abc123", SHA.upper(), "z" * 40, f"{SHA}0"):
            with self.subTest(bad_sha=bad_sha):
                result = vqc.verify_certification(
                    repo=REPO,
                    head_sha=bad_sha,
                    event_name="push",
                    ref_name="refs/heads/main",
                    api_runner=fail_if_called,
                )
                self.assertFalse(result.certified)

        for bad_repo in ("", "onlyname", "a/b/c", "../workshop", "owner/..", "owner/repo?x=1"):
            with self.subTest(bad_repo=bad_repo):
                result = vqc.verify_certification(
                    repo=bad_repo,
                    head_sha=SHA,
                    event_name="push",
                    ref_name="refs/heads/main",
                    api_runner=fail_if_called,
                )
                self.assertFalse(result.certified)

    def test_rejects_invalid_candidate_run_fields(self):
        invalid_runs = [
            ("wrong_head_sha", make_run(head_sha=OTHER_SHA)),
            ("wrong_event", make_run(event="pull_request")),
            ("wrong_path", make_run(path=".github/workflows/other.yml")),
            ("wrong_status", make_run(status="in_progress")),
            ("wrong_conclusion_failure", make_run(conclusion="failure")),
            ("wrong_conclusion_skipped", make_run(conclusion="skipped")),
            ("wrong_conclusion_none", make_run(conclusion=None)),
            ("fork_head_repo", make_run(head_repo="attacker/workshop")),
            ("missing_head_repo", make_run(head_repo=None)),
            ("zero_attempt", make_run(run_attempt=0)),
            ("bool_id", make_run(run_id=True)),  # type: ignore[arg-type]
            ("bool_attempt", make_run(run_attempt=True)),  # type: ignore[arg-type]
        ]
        for label, bad_run in invalid_runs:
            with self.subTest(label=label):
                runner, calls = make_api([{"workflow_runs": [bad_run]}], {})
                result = vqc.verify_certification(
                    repo=REPO,
                    head_sha=SHA,
                    event_name="push",
                    ref_name="refs/heads/main",
                    api_runner=runner,
                )
                self.assertFalse(result.certified)
                self.assertEqual(len(calls), 1)

    def test_rejects_missing_or_unsuccessful_required_jobs(self):
        cases = [
            ("missing_secrets", [make_job("check"), make_job("e2e")]),
            ("missing_check", [make_job("secrets"), make_job("e2e")]),
            ("missing_e2e", [make_job("secrets"), make_job("check")]),
            ("e2e_skipped", [make_job("secrets"), make_job("check"), make_job("e2e", conclusion="skipped")]),
            ("check_neutral", [make_job("secrets"), make_job("check", conclusion="neutral"), make_job("e2e")]),
            ("secrets_failure", [make_job("secrets", conclusion="failure"), make_job("check"), make_job("e2e")]),
            ("e2e_cancelled", [make_job("secrets"), make_job("check"), make_job("e2e", conclusion="cancelled")]),
            ("e2e_timed_out", [make_job("secrets"), make_job("check"), make_job("e2e", conclusion="timed_out")]),
            ("e2e_none_conclusion", [make_job("secrets"), make_job("check"), make_job("e2e", conclusion=None)]),
            ("check_in_progress", [make_job("secrets"), make_job("check", status="in_progress"), make_job("e2e")]),
            ("wrong_run_attempt", [make_job("secrets"), make_job("check", run_attempt=2), make_job("e2e")]),
            ("wrong_job_head_sha", [make_job("secrets"), make_job("check", head_sha=OTHER_SHA), make_job("e2e")]),
            ("wrong_job_run_id", [make_job("secrets"), make_job("check", run_id=9999), make_job("e2e")]),
        ]
        for label, jobs in cases:
            with self.subTest(label=label):
                runner, _ = make_api(
                    [{"workflow_runs": [make_run(run_id=701, run_attempt=1)]}],
                    {(701, 1): [{"jobs": jobs}]},
                )
                result = vqc.verify_certification(
                    repo=REPO,
                    head_sha=SHA,
                    event_name="push",
                    ref_name="refs/heads/main",
                    api_runner=runner,
                )
                self.assertFalse(result.certified)

    def test_rejects_duplicate_or_conflicting_required_job_entries(self):
        cases = [
            (
                "success_and_failure_duplicate",
                [
                    make_job("secrets"),
                    make_job("check", conclusion="success"),
                    make_job("check", conclusion="failure"),
                    make_job("e2e"),
                ],
            ),
            (
                "success_and_skipped_duplicate",
                [
                    make_job("secrets"),
                    make_job("check"),
                    make_job("e2e", conclusion="success"),
                    make_job("e2e", conclusion="skipped"),
                ],
            ),
            (
                "two_success_duplicates",
                [
                    make_job("secrets"),
                    make_job("secrets"),
                    make_job("check"),
                    make_job("e2e"),
                ],
            ),
        ]
        for label, jobs in cases:
            with self.subTest(label=label):
                runner, _ = make_api(
                    [{"workflow_runs": [make_run(run_id=801, run_attempt=1)]}],
                    {(801, 1): [{"jobs": jobs}]},
                )
                result = vqc.verify_certification(
                    repo=REPO,
                    head_sha=SHA,
                    event_name="push",
                    ref_name="refs/heads/main",
                    api_runner=runner,
                )
                self.assertFalse(result.certified)

    def test_falls_back_to_older_valid_candidate_or_fails_closed_when_none_valid(self):
        runner, calls = make_api(
            [
                {
                    "workflow_runs": [
                        make_run(run_id=902, run_attempt=1),
                        make_run(run_id=901, run_attempt=1),
                    ]
                }
            ],
            {
                (902, 1): [{"jobs": [make_job("secrets"), make_job("check"), make_job("e2e", conclusion="skipped")]}],
                (901, 1): [{"jobs": make_all_jobs(run_attempt=1, run_id=901)}],
            },
        )
        result = vqc.verify_certification(
            repo=REPO,
            head_sha=SHA,
            event_name="push",
            ref_name="refs/heads/main",
            api_runner=runner,
        )
        self.assertTrue(result.certified)
        self.assertEqual(result.run_id, 901)
        self.assertEqual(len(calls), 3)

        runner_none_valid, _ = make_api(
            [
                {
                    "workflow_runs": [
                        make_run(run_id=904, run_attempt=1),
                        make_run(run_id=903, run_attempt=1),
                    ]
                }
            ],
            {
                (904, 1): [{"jobs": [make_job("secrets"), make_job("check")]}],
                (903, 1): [{"jobs": [make_job("secrets"), make_job("check"), make_job("e2e", conclusion="failure")]}],
            },
        )
        result_fail = vqc.verify_certification(
            repo=REPO,
            head_sha=SHA,
            event_name="push",
            ref_name="refs/heads/main",
            api_runner=runner_none_valid,
        )
        self.assertFalse(result_fail.certified)
        self.assertIn("Checked 2 matching merge_group CI run(s)", result_fail.reason)

    def test_cli_main_writes_certified_true_and_notice(self):
        runner, _ = make_api(
            [{"workflow_runs": [make_run(run_id=612, run_attempt=1)]}],
            {(612, 1): [{"jobs": make_all_jobs(run_attempt=1, run_id=612)}]},
        )
        with tempfile.TemporaryDirectory() as tmp:
            out_file = Path(tmp) / "github_output"
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                exit_code = vqc.main(
                    environ={
                        "GH_REPO": REPO,
                        "HEAD_SHA": SHA,
                        "EVENT_NAME": "push",
                        "GITHUB_REF": "refs/heads/main",
                        "GITHUB_OUTPUT": str(out_file),
                    },
                    api_runner=runner,
                )
            self.assertEqual(exit_code, 0)
            self.assertEqual(out_file.read_text(encoding="utf-8").strip(), "certified=true")
            self.assertIn("::notice::", stdout.getvalue())
            self.assertIn("612", stdout.getvalue())
            self.assertIn(SHA, stdout.getvalue())

    def test_cli_main_fails_closed_and_exits_zero_on_api_or_json_errors(self):
        error_runners = [
            (
                "subprocess_error",
                lambda _path: (_ for _ in ()).throw(subprocess.CalledProcessError(1, ["gh", "api"])),
            ),
            (
                "subprocess_timeout",
                lambda _path: (_ for _ in ()).throw(subprocess.TimeoutExpired(["gh", "api"], 30)),
            ),
            ("malformed_json", lambda _path: "{not-json"),
            ("wrong_top_level_json", lambda _path: json.dumps({"workflow_runs": []})),
            ("missing_key_in_page", lambda _path: json.dumps([{"unexpected": []}])),
            ("non_dict_row", lambda _path: json.dumps([{"workflow_runs": ["bad"]}])),
        ]
        for label, bad_runner in error_runners:
            with self.subTest(label=label), tempfile.TemporaryDirectory() as tmp:
                out_file = Path(tmp) / "github_output"
                stdout = io.StringIO()
                stderr = io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr):
                    exit_code = vqc.main(
                        environ={
                            "GH_REPO": REPO,
                            "HEAD_SHA": SHA,
                            "EVENT_NAME": "push",
                            "REF_NAME": "refs/heads/main",
                            "GITHUB_OUTPUT": str(out_file),
                        },
                        api_runner=bad_runner,
                    )
                self.assertEqual(exit_code, 0)
                self.assertEqual(out_file.read_text(encoding="utf-8").strip(), "certified=false")
                self.assertIn("::warning::", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
