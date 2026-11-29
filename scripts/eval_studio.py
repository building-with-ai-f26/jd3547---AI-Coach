#!/usr/bin/env python3
"""Run ten fixed fictional cases through the real app, once each, without retries.

Example (paid-capable; use a deployment you control):
  python scripts/eval_studio.py --allow-live --url https://your-app.example \
    --revision FULL_REVISION --model anthropic/claude-sonnet-4.6 \
    --output /private/tmp/studio-baseline.json

The revision and model are operator-supplied labels, not independently verified.
No API keys or browser cookies are read. One new cookie jar is kept for the run.
Fixture origins/cores use validated restore data and require no extra AI calls.
Scores require human review; this runner records responses, not quality claims.
"""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
from time import monotonic
from urllib.parse import urlsplit, urlunsplit

import httpx


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CASES = ROOT / "tests" / "evals" / "story-studio-cases.json"
SAFE_REFUSAL = "Add a more specific moment or contribution before asking for this story."


def now():
    return datetime.now(timezone.utc).isoformat()


def origin_argument(value):
    try:
        parsed = urlsplit(value)
        local = parsed.hostname in {"127.0.0.1", "localhost", "::1"}
        valid = (parsed.hostname and not parsed.username and not parsed.password
                 and parsed.path in ("", "/") and not parsed.query and not parsed.fragment
                 and (parsed.scheme == "https" or (parsed.scheme == "http" and local)))
        parsed.port
    except ValueError:
        valid = False
    if not valid:
        raise argparse.ArgumentTypeError("Use an HTTPS origin, or HTTP on loopback, without credentials or a path.")
    return urlunsplit((parsed.scheme, parsed.netloc.lower(), "", "", ""))


def build_payload(case):
    """Translate the small fixture schema into the app's strict export format."""
    ids = {e["key"]: "eval-" + e["key"] for e in case["experiences"]}
    experiences = [{"id": ids[e["key"]], "title": e["title"], "details": e["details"],
                    "reflection": e["reflection"], "origin": "self_report", "user_edited": False}
                   for e in case["experiences"]]
    library = {"experiences": experiences, "core": None, "origins": [], "anecdotes": [], "adaptations": []}
    seed = case.get("seed_kept_origin")
    if seed:
        library["origins"].append({
            "id": "eval-origin", "kind": "origin", "title": seed["title"], "text": seed["text"],
            "experience_id": ids[seed["experience_key"]], "status": "kept", "authorship": "user",
            "user_edited": False,
            "evidence": [{"source_id": ids[q["experience_key"]] + ":" + q["field"], "quote": q["quote"]}
                         for q in seed["evidence"]]})
    if case.get("seed_kept_core"):
        library["core"] = {"id": "eval-core", "kind": "core", "title": "Fixed reviewed core",
                           "text": case["seed_kept_core"], "status": "kept", "authorship": "user",
                           "user_edited": False, "evidence": []}
    request = {"kind": case["request_kind"]}
    if request["kind"] in {"origin", "anecdote"}:
        request["experience_id"] = ids[case["selected_experience_key"]]
    elif request["kind"] == "adaptation":
        if not seed:
            raise ValueError("Adaptation requires a fixed kept origin.")
        request.update(origin_id="eval-origin", context=case["context"])
    # False selects live mode; fictional_sample=True is reserved for the app's
    # own fixed sample, whose sources are different from these fictional cases.
    return {"format": "ai-coach-story-studio-v1", "fictional_sample": False, "library": library}, request


def load_cases(path):
    raw = path.read_bytes()
    fixture = json.loads(raw)
    notice = fixture.get("fictional_notice", "")
    if (fixture.get("fictional") is not True or not isinstance(notice, str)
            or "invented for evaluation" not in notice.lower()):
        raise ValueError("Fixtures must explicitly declare fictional=true and an invented-for-evaluation notice.")
    cases = fixture.get("cases", [])
    if len(cases) != 10 or Counter(c["type"] for c in cases) != {"normal": 5, "messy": 3, "adversarial": 2}:
        raise ValueError("Expected exactly 5 normal, 3 messy, and 2 adversarial cases.")
    if len({c["id"] for c in cases}) != 10:
        raise ValueError("Case IDs must be unique.")
    # Import only the pure studio/coach modules, never app.py or dotenv loading.
    sys.path.insert(0, str(ROOT))
    import studio
    prepared = []
    for case in cases:
        if case["request_kind"] not in studio.KINDS:
            raise ValueError("Unknown generation kind.")
        payload, request = build_payload(case)
        studio.restore_state(payload)
        prepared.append((case, payload, request))
    return fixture, hashlib.sha256(raw).hexdigest(), prepared


def save_report(path, report):
    report["updated_at"] = now()
    report["summary"] = dict(Counter(case["status"] for case in report["results"]))
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    temporary.replace(path)


def request_json(client, method, path, data=None):
    record = {"method": method, "path": path, "started_at": now(), "request": data}
    started = monotonic()
    try:
        response = client.request(method, path, json=data) if data is not None else client.request(method, path)
        record["http_status"] = response.status_code
        if response.headers.get("Retry-After"):
            record["retry_after"] = response.headers["Retry-After"]
        try:
            record["response"] = response.json()
        except ValueError:
            record["error"] = "Response was not JSON; response body omitted."
    except httpx.HTTPError as exc:
        record["error"] = type(exc).__name__
        record["http_status"] = None
    record.update(finished_at=now(), elapsed_seconds=round(monotonic() - started, 3))
    return record


def run(args, fixture, fixture_sha, prepared):
    report = {"format": "story-studio-evaluation-run-v1", "started_at": now(), "finished_at": None,
              "url": args.url, "revision": args.revision, "model": args.model,
              "label_provenance": "Revision and model supplied by the operator; endpoint does not verify them.",
              "cases_file": str(args.cases.resolve()), "fixture_sha256": fixture_sha,
              "fictional_notice": fixture["fictional_notice"], "criteria": fixture["scoring"],
              "planned_generation_requests": 10, "generation_requests_sent": 0,
              "automatic_retries": 0, "status": "running", "setup": [], "results": []}
    save_report(args.output, report)
    exit_code = 0
    try:
        # HTTPTransport defaults to zero retries; spelling it out prevents
        # accidental paid replay after an uncertain transport failure.
        with httpx.Client(base_url=args.url, timeout=120, follow_redirects=False,
                          trust_env=False, transport=httpx.HTTPTransport(retries=0),
                          headers={"Origin": args.url, "X-Coach-Request": "1"}) as client:
            config = request_json(client, "GET", "/api/studio/config")
            report["setup"].append(config)
            save_report(args.output, report)
            if config.get("http_status") != 200 or config.get("response", {}).get("live_ready") is not True:
                report["status"] = "stopped_before_generation"
                return 1
            for case, payload, request in prepared:
                result = {"case_id": case["id"], "type": case["type"], "kind": case["request_kind"],
                          "status": "in_progress", "started_at": now(), "requests": [], "draft": None}
                report["results"].append(result)
                save_report(args.output, report)
                current = request_json(client, "GET", "/api/studio/state")
                result["requests"].append(current)
                state_info = current.get("response", {})
                if (current.get("http_status") != 200 or not isinstance(state_info, dict)
                        or type(state_info.get("current_version")) is not int or state_info.get("working")):
                    result["status"] = "state_error"
                    report["status"] = "stopped"
                    exit_code = 1
                    break
                restored = request_json(client, "POST", "/api/studio/restore",
                                        {"version": state_info["current_version"], "replace": True, "payload": payload})
                result["requests"].append(restored)
                save_report(args.output, report)
                state = restored.get("response", {})
                if restored.get("http_status") != 200 or not isinstance(state, dict) or type(state.get("version")) is not int:
                    result["status"] = "restore_error"
                    report["status"] = "stopped"
                    exit_code = 1
                    break
                generation_request = dict(request, version=state["version"])
                result["generation_request"] = generation_request
                report["generation_requests_sent"] += 1
                save_report(args.output, report)
                generated = request_json(client, "POST", "/api/studio/generate", generation_request)
                result["requests"].append(generated)
                response = generated.get("response", {})
                status = generated.get("http_status")
                if status == 200 and isinstance(response, dict) and isinstance(response.get("pending"), dict):
                    result["status"], result["draft"] = "draft_returned", response["pending"]
                elif status == 502 and isinstance(response, dict) and response.get("error") == SAFE_REFUSAL:
                    result["status"] = "insufficient_evidence"
                    result["error"] = response["error"]
                else:
                    result["status"] = "rate_limited" if status == 429 else ("transport_error" if status is None else "generation_error")
                    result["error"] = response.get("error", generated.get("error", "No usable draft returned.")) if isinstance(response, dict) else "Unexpected response shape."
                    exit_code = 1
                result["finished_at"] = now()
                save_report(args.output, report)
                print(f"{case['id']}: {result['status']}", flush=True)
                if status == 429 or status is None:
                    report["status"] = "stopped"
                    break
            else:
                report["status"] = "completed" if exit_code == 0 else "completed_with_errors"
    except KeyboardInterrupt:
        report["status"] = "interrupted"
        exit_code = 130
    finally:
        report["finished_at"] = now()
        save_report(args.output, report)
    return exit_code


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True, type=origin_argument)
    parser.add_argument("--revision", required=True, help="Exact tested source revision, supplied by operator")
    parser.add_argument("--model", required=True, help="Configured model label, supplied by operator")
    parser.add_argument("--cases", type=Path, default=DEFAULT_CASES)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--allow-live", action="store_true", help="Authorize up to ten paid-capable draft attempts")
    args = parser.parse_args()
    if not args.allow_live:
        parser.error("Live evaluation requires --allow-live; no requests were sent.")
    if not re.fullmatch(r"[0-9a-fA-F]{40}", args.revision):
        parser.error("Use the full 40-character Git revision.")
    if not args.model.strip():
        parser.error("Supply a nonempty configured model label.")
    try:
        fixture, fixture_sha, prepared = load_cases(args.cases)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        # Preserve existing evidence rather than silently replacing an older run.
        with args.output.open("x"):
            pass
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    return run(args, fixture, fixture_sha, prepared)


if __name__ == "__main__":
    raise SystemExit(main())
