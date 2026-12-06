"""Single-process coaching prototype. Session content stays in server memory."""

from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
import secrets
import threading
import time

from dotenv import load_dotenv
from flask import Flask, Request, g, jsonify, make_response, render_template, request, send_from_directory

from coach import CoachError, LiveCoach, SAMPLE, SAMPLE_PROPOSAL, SAMPLE_QUESTION, SOURCE, SOURCE_IDS, valid_text
from documents import DocumentError, MAX_PDF_BYTES, MAX_PDF_PAGES, extract_pdf
import workshop
import introductions
import production
import studio


MAX_CHARS = 6000
SESSION_TTL = 3600
COOKIE = "coach_session"


class MemoryUploadRequest(Request):
    def _get_file_stream(self, total_content_length, content_type, filename=None, content_length=None):
        # Werkzeug's default stream spills larger files to a temporary disk file.
        # The upload route's hard request cap makes an in-memory stream bounded.
        return BytesIO()


def create_app(config=None, coach=None):
    load_dotenv(Path(__file__).parent / ".env")
    app = Flask(__name__)
    app.request_class = MemoryUploadRequest
    app.config.update(production.environment_config())
    app.config.update(
        MAX_CONTENT_LENGTH=40000,
        MAX_FORM_PARTS=2,
        OPENROUTER_API_KEY=os.getenv("OPENROUTER_API_KEY", ""),
        OPENROUTER_MODEL=os.getenv("OPENROUTER_MODEL", "anthropic/claude-sonnet-4.6"),
        BODY_OF_WORK_SOURCE_PATH=os.getenv("BODY_OF_WORK_SOURCE_PATH", str(Path.home() / ".config" / "ai-coach" / "body-of-work-v1.json")),
    )
    if config:
        app.config.update(config)
    limits = production.install(app)
    app.extensions["request_limits"] = limits
    generator = coach or LiveCoach()
    # A reviewed, private packet is loaded once per process. Never place it in
    # session state, browser configuration, exports, or the public repository.
    try:
        workshop_packet = workshop.load_packet(app.config["BODY_OF_WORK_SOURCE_PATH"])
    except (OSError, ValueError, TypeError):
        workshop_packet = None
    sessions = {}
    lock = threading.RLock()

    def ready():
        key = app.config["OPENROUTER_API_KEY"].strip()
        return bool(key and "replace" not in key.lower() and app.config["OPENROUTER_MODEL"].strip())

    def error(message, status=400):
        return jsonify(error=message), status

    @app.before_request
    def protect_request():
        g.sid = request.cookies.get(COOKIE)
        g.client_key = limits.identity(production.client_address(request, app.config["RENDER_PROXY"]))
        g.paid_counted_without_session = False
        if request.path.startswith("/api/"):
            # Count even invalid input before parsing, session creation, or a paid
            # request. Changing routes, resetting, or dropping cookies cannot
            # clear the shared per-IP allowance. Sample attempts count too.
            limits.api(g.client_key)
            if request.method == "POST" and request.path in production.PAID_PATHS:
                with lock:
                    entry = sessions.get(g.sid)
                    if entry and time.monotonic() - entry["touched"] > SESSION_TTL:
                        entry = None
                    quota_id = entry["quota_id"] if entry else None
                limits.paid(g.client_key, quota_id)
                g.paid_counted_without_session = quota_id is None
        if request.method == "POST":
            upload = request.path in {"/api/documents", "/api/studio/documents"}
            if upload:
                request.max_content_length = MAX_PDF_BYTES + 65536
            elif request.path == "/api/studio/restore":
                request.max_content_length = 262144
            elif request.path in {"/api/studio/documents/review", "/api/studio/generate", "/api/studio/review"}:
                # Bound the UTF-8/JSON envelope for reviewed entries, selected
                # passages, or a résumé edit. Individual field limits still apply.
                request.max_content_length = 262144
            expected_type = request.mimetype == "multipart/form-data" if upload else request.is_json
            if request.headers.get("X-Coach-Request") != "1" or not expected_type:
                return error("Please use the app to submit this request.", 403)
            origin = request.headers.get("Origin")
            if origin and origin != request.host_url.rstrip("/"):
                return error("This request came from a different website.", 403)
            if request.headers.get("Sec-Fetch-Site") == "cross-site":
                return error("This request came from a different website.", 403)

    @app.after_request
    def response_headers(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' https://us-assets.i.posthog.com; style-src 'self'; img-src 'self' data:; "
            "connect-src 'self' https://us.i.posthog.com https://us-assets.i.posthog.com; "
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )
        if app.config["PRODUCTION"] and request.is_secure:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        if getattr(g, "new_sid", None):
            response.set_cookie(COOKIE, g.new_sid, httponly=True, samesite="Strict", max_age=SESSION_TTL,
                                secure=app.config["SESSION_COOKIE_SECURE"])
        return response

    @app.errorhandler(production.RateLimitExceeded)
    def rate_limited(exc):
        response = jsonify(error="Too many requests. Please wait before trying again.")
        response.status_code = 429
        response.headers["Retry-After"] = str(exc.retry_after)
        return response

    @app.errorhandler(413)
    def too_large(_error):
        if request.path in {"/api/documents", "/api/studio/documents"}:
            return error("Choose one PDF no larger than 5 MB, or paste the relevant text instead.", 413)
        if request.path == "/api/studio/restore":
            return error("Choose a story-library export smaller than 256 KB.", 413)
        return error("That text is too long. Please use a shorter example.", 413)

    @app.errorhandler(400)
    def malformed(_error):
        return error("The request could not be read. Please try again.")

    def body():
        data = request.get_json(silent=True)
        return data if isinstance(data, dict) else {}

    def session(create=False, quota_id=None):
        # Caller holds lock. Cookies contain an opaque identifier, never personal text.
        now = time.monotonic()
        for sid in list(sessions):
            if now - sessions[sid]["touched"] > SESSION_TTL:
                del sessions[sid]
        entry = sessions.get(g.sid)
        if entry is None and create:
            if len(sessions) >= 100:
                return None
            if quota_id is None:
                limits.session_creation(g.client_key)
            quota_id = quota_id or secrets.token_hex(16)
            if g.paid_counted_without_session:
                limits.first_paid_session(quota_id)
                g.paid_counted_without_session = False
            g.sid = g.new_sid = secrets.token_urlsafe(32)
            entry = {"state": None, "version": 0, "operation": None, "touched": now, "quota_id": quota_id}
            sessions[g.sid] = entry
        if entry:
            entry["touched"] = now
        return entry

    def reserve(stage=None, version=None, replace_workshop=False):
        # Caller holds lock. An operation ID prevents a delayed model response from
        # restoring content after Start over, or a double click from paying twice.
        entry = session(create=stage is None)
        if not entry:
            return None, error("This session expired. Please start again.", 409)
        if entry["operation"]:
            return None, error("A request is already running. Please wait.", 409)
        if stage is None and not replace_workshop and entry["state"] and entry["state"].get("flow") in {"body_of_work", "story_studio"}:
            return None, error("Your workshop or story library is still open. Export it and choose Start over before beginning a different exercise.", 409)
        if stage is not None:
            state = entry["state"]
            if not state or state["stage"] != stage or type(version) is not int or version != entry["version"]:
                return None, error("This step has already changed. Please start again if needed.", 409)
        entry["operation"] = secrets.token_hex(16)
        return (g.sid, entry["operation"], entry["version"], deepcopy(entry["state"])), None

    def finish(ticket, state=None, failure=None, failure_status=502):
        sid, operation, version, _ = ticket
        with lock:
            entry = sessions.get(sid)
            if not entry or entry["operation"] != operation or entry["version"] != version:
                return error("This session was restarted. The old response was discarded.", 409)
            entry["operation"] = None
            if failure:
                return error(str(failure), failure_status)
            entry["version"] += 1
            state["version"] = entry["version"]
            entry["state"] = state
            return jsonify(deepcopy(state))

    @app.get("/health")
    def health():
        # Hosting health probes neither create sessions nor consume user quotas.
        return jsonify(status="ok")

    @app.get("/")
    def index():
        return render_template("studio.html")

    @app.get("/reflection")
    def reflection_page():
        return render_template("app.html")

    @app.get("/workshop")
    def workshop_page():
        return render_template("studio.html")

    @app.get("/book-workshop")
    def book_workshop_page():
        return render_template("workshop.html")

    @app.get("/api/studio/config")
    def studio_configuration():
        with lock:
            if not session(create=True):
                return error("The app is busy. Please try again later.", 503)
        return jsonify(live_ready=ready(), document_limits={"max_bytes": MAX_PDF_BYTES,
                       "max_pages": MAX_PDF_PAGES, "max_cards": studio.MAX_EXPERIENCES},
                       max_experiences=studio.MAX_EXPERIENCES, session_minutes=60,
                       format="ai-coach-story-studio-v1")

    @app.get("/api/studio/state")
    def studio_current():
        with lock:
            entry = session(create=True)
            if not entry:
                return error("The app is busy. Please try again later.", 503)
            current = entry["state"]
            is_studio = bool(current and current.get("flow") == "story_studio")
            return jsonify(state=deepcopy(current) if is_studio else None,
                           current_version=entry["version"],
                           legacy_present=bool(current and not is_studio),
                           working=bool(entry["operation"]))

    def reserve_studio_replacement(data):
        # Caller holds lock; replacing an existing library is an explicit choice.
        entry = session()
        if not entry or type(data.get("version")) is not int or data["version"] != entry["version"]:
            return None, error("This session has changed. Reload the saved library before continuing.", 409)
        if entry["state"] and data.get("replace") is not True:
            return None, error("Export your current work first, then confirm replacing this session.", 409)
        return reserve(replace_workshop=True)

    @app.post("/api/studio/start")
    def studio_start():
        data = body()
        try:
            state = studio.new_state(data.get("mode", "live"))
        except studio.StudioError as exc:
            return error(str(exc))
        with lock:
            ticket, failure = reserve_studio_replacement(data)
        return failure if failure else finish(ticket, state)

    def studio_transition(operation):
        data = body()
        with lock:
            ticket, failure = reserve("studio", data.get("version"))
        if failure:
            return failure
        try:
            state = operation(ticket[3], data)
        except studio.StudioError as exc:
            return finish(ticket, failure=exc, failure_status=400)
        except CoachError as exc:
            return finish(ticket, failure=exc)
        return finish(ticket, state)

    @app.post("/api/studio/experience")
    def studio_experience():
        return studio_transition(studio.save_experience)

    @app.post("/api/studio/core")
    def studio_core():
        return studio_transition(studio.save_core)

    @app.post("/api/studio/generate")
    def studio_generate():
        def generate(state, data):
            if state["mode"] != "sample" and not ready():
                raise studio.StudioError("AI drafting is not configured. You can still save your experiences and write your core narrative.")
            return studio.generate(state, data, app.config)
        return studio_transition(generate)

    @app.post("/api/studio/review")
    def studio_review():
        return studio_transition(studio.review)

    @app.post("/api/studio/documents")
    def studio_document():
        if not ready():
            return error("PDF review needs an AI connection. You can add an experience in your own words instead.", 503)
        if (set(request.files) != {"file"} or len(request.files.getlist("file")) != 1
                or set(request.form) != {"version"} or len(request.form.getlist("version")) != 1):
            return error("Choose exactly one PDF and reload the saved library before uploading.")
        try:
            version = int(request.form["version"])
        except (TypeError, ValueError):
            return error("Reload the saved library before uploading.", 409)
        uploaded = request.files["file"]
        name = (uploaded.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
        name = "".join(character for character in name if character.isprintable())[:160]
        if not name.lower().endswith(".pdf"):
            return error("Choose a PDF with selectable text, or add an experience in your own words.")
        content = uploaded.stream.read(MAX_PDF_BYTES + 1)
        if len(content) > MAX_PDF_BYTES:
            return error("Choose a PDF no larger than 5 MB.", 413)
        with lock:
            ticket, failure = reserve("studio", version)
        if failure:
            return failure
        old = ticket[3]
        if old["mode"] != "live" or old.get("pending") or old.get("import_review") or len(old["experiences"]) >= studio.MAX_EXPERIENCES:
            return finish(ticket, failure="Open your own library with room for more experiences, and finish any pending review before importing.", failure_status=400)
        try:
            pages = extract_pdf(content)
            # Do not pay for extraction if a reset invalidated the parse operation.
            with lock:
                entry = sessions.get(ticket[0])
                if not entry or entry["operation"] != ticket[1] or entry["version"] != ticket[2]:
                    return error("This session was restarted. The upload was discarded.", 409)
            cards = generator.extract_experiences(pages, app.config, max_cards=studio.MAX_EXPERIENCES,
                                                 recover_numeric_mismatch=True)
            state = studio.set_import_candidates(old, cards, name)
        except (DocumentError, studio.StudioError) as exc:
            return finish(ticket, failure=exc, failure_status=400)
        except CoachError as exc:
            return finish(ticket, failure=exc)
        return finish(ticket, state)

    @app.post("/api/studio/documents/review")
    def studio_document_review():
        return studio_transition(lambda state, data: studio.review_import(state, data.get("cards")))

    @app.get("/api/studio/export")
    def studio_export():
        with lock:
            entry = session()
            if not entry or not entry["state"] or entry["state"].get("flow") != "story_studio":
                return error("There is no story library to export yet.", 409)
            try:
                payload = studio.export_state(deepcopy(entry["state"]))
            except studio.StudioError as exc:
                return error(str(exc), 400)
        response = make_response(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
        response.headers["Content-Type"] = "application/json; charset=utf-8"
        response.headers["Content-Disposition"] = 'attachment; filename="ai-coach-story-library.json"'
        return response

    @app.post("/api/studio/restore")
    def studio_restore():
        data = body()
        try:
            state = studio.restore_state(data.get("payload"))
        except studio.StudioError as exc:
            return error(str(exc))
        with lock:
            ticket, failure = reserve_studio_replacement(data)
        return failure if failure else finish(ticket, state)

    def saved_resume(identifier):
        # Never expose another session's document, a pending draft, or a version
        # invalidated by source edits. Print/download do not make a model call.
        with lock:
            entry = session()
            current = entry["state"] if entry else None
            if not current or current.get("flow") != "story_studio":
                return None
            return next((deepcopy(item) for item in current.get("resumes", [])
                         if item["id"] == identifier and item["status"] == "kept"), None)

    @app.get("/api/studio/resumes/<identifier>/download")
    def studio_resume_download(identifier):
        item = saved_resume(identifier)
        if item is None:
            return error("Keep a reviewed résumé before downloading. If its source changed, create and review a fresh version.", 409)
        if request.args.get("format", "txt") != "txt":
            return error("Choose the text download, or use Print / PDF.")
        response = make_response(item["text"] + "\n")
        response.headers["Content-Type"] = "text/plain; charset=utf-8"
        response.headers["Content-Disposition"] = f'attachment; filename="{item["profile"]}-resume.txt"'
        return response

    @app.get("/api/studio/resumes/<identifier>/print")
    def studio_resume_print(identifier):
        item = saved_resume(identifier)
        if item is None:
            return error("Keep a reviewed résumé before printing. If its source changed, create and review a fresh version.", 409)
        return render_template("resume_print.html", resume=item)

    @app.get("/api/workshop/config")
    def workshop_configuration():
        with lock:
            if not session(create=True):
                return error("The app is busy. Please try again later.", 503)
        return jsonify(live_ready=ready(), available=workshop_packet is not None,
                       method=workshop.public_metadata(), steps=workshop.STEPS,
                       sample_answers=workshop.SAMPLE_ANSWERS,
                       opening_method=introductions.public_metadata(), sample_opening=introductions.sample_settings(),
                       error=None if workshop_packet else "The book workshop's local source guide is not configured. The fictional walkthrough is still available.")

    @app.get("/api/workshop/state")
    def workshop_current():
        with lock:
            entry = session(create=True)
            if not entry:
                return error("The app is busy. Please try again later.", 503)
            state = entry["state"]
            is_workshop = bool(state and state.get("flow") == "body_of_work")
            return jsonify(state=deepcopy(state) if is_workshop else None,
                           imported_experiences=deepcopy(state.get("accepted_experiences", [])) if state and not is_workshop else [],
                           current_version=entry["version"], legacy_present=bool(state and not is_workshop))

    @app.post("/api/workshop/start")
    def workshop_start():
        data = body()
        mode = data.get("mode")
        if mode not in ("sample", "live"):
            return error("Choose your own experience or the fictional walkthrough.")
        if mode == "live" and workshop_packet is None:
            return error("The book workshop's local source guide is not configured. You can still try the fictional walkthrough.", 503)
        with lock:
            entry = session()
            if not entry or type(data.get("version")) is not int or data["version"] != entry["version"]:
                return error("This session has changed. Reload the workshop before starting.", 409)
            if data.get("use_document") is True:
                old = entry["state"] or {}
                approved = {card["id"]: card for card in old.get("accepted_experiences", [])}
                ids = data.get("experience_ids")
                if (mode != "live" or old.get("flow") == "body_of_work" or not approved
                        or not isinstance(ids, list) or not ids or len(ids) > 6
                        or any(not isinstance(i, str) or i not in approved for i in ids)
                        or len(set(ids)) != len(ids)):
                    return error("Choose only experiences you have already reviewed and approved.")
                experiences = [deepcopy(approved[i]) for i in ids]
            elif mode == "sample":
                experiences = []  # The engine owns the fixed fictional fixture.
            else:
                supplied = data.get("experiences")
                if not isinstance(supplied, list) or not 1 <= len(supplied) <= 3:
                    return error("Add one to three experiences to explore.")
                experiences = []
                for card in supplied:
                    if (not isinstance(card, dict) or set(card) != {"title", "details"}
                            or not valid_text(card.get("title"), 120) or not valid_text(card.get("details"), 1200)):
                        return error("Give each experience a title (up to 120 characters) and your own description (up to 1,200 characters).")
                    experiences.append(dict(id="experience-" + secrets.token_hex(8), title=card["title"].strip(),
                                            details=card["details"].strip(), user_edited=True, origin="self_report"))
            ticket, failure = reserve(replace_workshop=True)
        if failure:
            return failure
        try:
            state = workshop.new_state(mode, experiences, data.get("opening"))
        except (workshop.WorkshopError, introductions.IntroductionError) as exc:
            return finish(ticket, failure=exc, failure_status=400)
        return finish(ticket, state)

    def workshop_transition(operation):
        data = body()
        with lock:
            ticket, failure = reserve("workshop", data.get("version"))
        if failure:
            return failure
        try:
            state = operation(ticket[3], data)
        except (workshop.WorkshopError, introductions.IntroductionError) as exc:
            return finish(ticket, failure=exc, failure_status=400)
        except CoachError as exc:
            return finish(ticket, failure=exc)
        return finish(ticket, state)

    @app.post("/api/workshop/answer")
    def workshop_answer():
        def advance(state, data):
            if type(data.get("skip", False)) is not bool:
                raise workshop.WorkshopError("Choose to answer or leave this question open.")
            return workshop.advance(state, data.get("answer"), data.get("skip", False))
        return workshop_transition(advance)

    @app.post("/api/workshop/revise")
    def workshop_revise():
        return workshop_transition(lambda state, data: workshop.revise(state, data.get("step_id")))

    @app.post("/api/workshop/synthesize")
    def workshop_synthesize():
        def synthesize(state, data):
            if type(data.get("own_words", False)) is not bool:
                raise workshop.WorkshopError("Choose AI suggestions or your own words.")
            if data.get("own_words") is True or state["mode"] == "sample":
                return workshop.build_own_words(state)
            if not ready():
                raise workshop.WorkshopError("AI suggestions need a configured API key. You can keep your own words without one.")
            if workshop_packet is None:
                raise workshop.WorkshopError("The reviewed source guide is unavailable. You can keep your own words.")
            return workshop.synthesize(state, workshop_packet, app.config)
        return workshop_transition(synthesize)

    @app.post("/api/workshop/review")
    def workshop_review():
        return workshop_transition(lambda state, data: workshop.review(state, data.get("decisions")))

    @app.post("/api/workshop/opening")
    def workshop_opening():
        return workshop_transition(lambda state, data: introductions.configure(state, data.get("opening")))

    @app.post("/api/workshop/introductions")
    def workshop_introductions():
        def generate(state, data):
            if state["mode"] != "sample" and not ready():
                raise introductions.IntroductionError("AI introductions need a configured API key. You can write and save your own versions instead.")
            return introductions.generate(state, app.config)
        return workshop_transition(generate)

    @app.post("/api/workshop/introductions/review")
    def workshop_introduction_review():
        return workshop_transition(lambda state, data: introductions.save_review(state, data.get("choices")))

    @app.get("/api/workshop/export")
    def workshop_export():
        with lock:
            entry = session()
            if not entry or not entry["state"] or entry["state"].get("flow") != "body_of_work":
                return error("There is no book workshop to export yet.", 409)
            payload = workshop.export_state(deepcopy(entry["state"]))
        response = make_response(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
        response.headers["Content-Type"] = "application/json; charset=utf-8"
        response.headers["Content-Disposition"] = 'attachment; filename="ai-coach-body-of-work.json"'
        return response

    @app.get("/analytics/<filename>")
    def analytics_asset(filename):
        # Share exactly these two public files with GitHub Pages; never expose a
        # generic repository-file route or server configuration.
        if filename not in {"analytics.js", "analytics-config.js"}:
            return error("Not found.", 404)
        return send_from_directory(Path(__file__).parent / "docs" / "assets", filename)

    @app.get("/api/config")
    def configuration():
        # Establish the cookie before a slow model call so Start over can cancel it.
        with lock:
            if not session(create=True):
                return error("The app is busy. Please try again later.", 503)
        return jsonify(live_ready=ready(), model=app.config["OPENROUTER_MODEL"] if ready() else None,
                       source=SOURCE, sample=SAMPLE, max_chars=MAX_CHARS,
                       document_limits={"max_bytes": MAX_PDF_BYTES, "max_pages": MAX_PDF_PAGES,
                                        "max_cards": 6})

    @app.post("/api/documents")
    def upload_document():
        if not ready():
            return error("Document review is not configured. You can still use the fictional example.", 503)
        if set(request.files) != {"file"} or len(request.files.getlist("file")) != 1 or request.form:
            return error("Choose exactly one PDF file, or paste the relevant text instead.")
        uploaded = request.files["file"]
        name = (uploaded.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
        name = "".join(character for character in name if character.isprintable())[:160]
        if not name.lower().endswith(".pdf"):
            return error("Choose a PDF file, or paste the relevant text instead.")
        data = uploaded.stream.read(MAX_PDF_BYTES + 1)
        if len(data) > MAX_PDF_BYTES:
            return error("Choose a PDF no larger than 5 MB, or paste the relevant text instead.", 413)
        with lock:
            # A cookie must already exist before a slow parse/model call so reset
            # can invalidate that call, including the first upload in a browser.
            if not session():
                return error("Please reload the workshop before uploading your PDF.", 409)
            ticket, failure = reserve()
        if failure:
            return failure
        try:
            pages = extract_pdf(data)
            page_count = len(pages)
            with lock:
                entry = sessions.get(ticket[0])
                if not entry or entry["operation"] != ticket[1] or entry["version"] != ticket[2]:
                    return error("This session was restarted. The upload was discarded.", 409)
            cards = generator.extract_experiences(pages, app.config)
        except DocumentError as exc:
            return finish(ticket, failure=exc, failure_status=400)
        except CoachError as exc:
            return finish(ticket, failure=exc)
        experience_cards = [dict(id=secrets.token_hex(12), title=card["title"], details=card["details"],
                                 evidence=deepcopy(card["evidence"])) for card in cards]
        state = dict(mode="live", stage="import_review", background=None, question=None, answer=None,
                     proposal=None, accepted=None, decision=None, source_ids=SOURCE_IDS,
                     document={"id": secrets.token_hex(12), "name": name,
                               "page_count": page_count, "warnings": []},
                     experience_cards=experience_cards, accepted_experiences=[])
        return finish(ticket, state)

    @app.post("/api/documents/review")
    def review_document():
        data = body()
        with lock:
            ticket, failure = reserve("import_review", data.get("version"))
            if failure:
                return failure
            state = ticket[3]
            supplied = data.get("cards")
            original = {card["id"]: card for card in state["experience_cards"]}
            if not isinstance(supplied, list) or not 1 <= len(supplied) <= 6 or len(supplied) != len(original):
                return finish(ticket, failure="Review every experience card before continuing.", failure_status=400)
            accepted = []
            seen = set()
            for card in supplied:
                if (not isinstance(card, dict) or set(card) != {"id", "include", "title", "details"}
                        or not isinstance(card["id"], str) or card["id"] not in original or card["id"] in seen
                        or type(card["include"]) is not bool
                        or not isinstance(card["title"], str) or len(card["title"]) > 120
                        or not isinstance(card["details"], str) or len(card["details"]) > 600
                        or (card["include"] and (not card["title"].strip() or not card["details"].strip()))):
                    return finish(ticket, failure="The card review was incomplete or changed. Please review the displayed cards again.", failure_status=400)
                seen.add(card["id"])
                if card["include"]:
                    approved = deepcopy(original[card["id"]])
                    approved.update(title=card["title"].strip(), details=card["details"].strip())
                    approved["user_edited"] = any(approved[field] != original[card["id"]][field]
                                                  for field in ("title", "details"))
                    accepted.append(approved)
            if not accepted:
                return finish(ticket, failure="Keep at least one experience, or use Start over to discard the upload.", failure_status=400)
            state.update(stage="imported", accepted_experiences=accepted, experience_cards=[])
            return finish(ticket, state)

    @app.post("/api/start")
    def start():
        data = body()
        mode = data.get("mode")
        if mode not in ("sample", "live"):
            return error("Choose the fictional example or the live exercise.")
        if mode == "live" and not ready():
            return error("Live coaching is not configured. The fictional example is available now.", 503)
        if data.get("use_document") is True:
            if mode != "live":
                return error("Document experiences can only be used in live coaching.")
            with lock:
                ticket, failure = reserve("imported", data.get("version"))
            if failure:
                return failure
            imported = ticket[3]
            background = "\n\n".join(card["title"] + "\n" + card["details"]
                                      for card in imported["accepted_experiences"])
        else:
            imported = None
            background = SAMPLE["background"] if mode == "sample" else data.get("background")
            if not valid_text(background, MAX_CHARS):
                return error("Add some background, up to 6,000 characters.")
            with lock:
                ticket, failure = reserve()
        if failure:
            return failure
        try:
            question = SAMPLE_QUESTION if mode == "sample" else generator.question(background, app.config)
        except CoachError as exc:
            return finish(ticket, failure=exc)
        state = dict(mode=mode, stage="question", background=background, question=question,
                     answer=None, proposal=None, accepted=None, decision=None, source_ids=SOURCE_IDS)
        if imported:
            state.update(document=imported["document"], accepted_experiences=imported["accepted_experiences"],
                         experience_cards=[])
        return finish(ticket, state)

    @app.post("/api/answer")
    def answer():
        data = body()
        with lock:
            ticket, failure = reserve("question", data.get("version"))
        if failure:
            return failure
        state = ticket[3]
        answer_text = SAMPLE["answer"] if state["mode"] == "sample" else data.get("answer")
        if not valid_text(answer_text, MAX_CHARS):
            return finish(ticket, failure="Add your answer, up to 6,000 characters.", failure_status=400)
        try:
            proposal = deepcopy(SAMPLE_PROPOSAL) if state["mode"] == "sample" else generator.propose(
                state["background"], state["question"], answer_text, app.config)
        except CoachError as exc:
            return finish(ticket, failure=exc)
        state.update(answer=answer_text, proposal=proposal, stage="review")
        return finish(ticket, state)

    @app.post("/api/review")
    def review():
        data = body()
        decision = data.get("decision")
        if decision not in ("accept", "edit", "reject"):
            return error("Choose accept, edit or reject.")
        if decision == "edit" and (not valid_text(data.get("theme"), 160) or not valid_text(data.get("statement"), 600)):
            return error("Add a theme (up to 160 characters) and a statement (up to 600).")
        with lock:
            ticket, failure = reserve("review", data.get("version"))
            if failure:
                return failure
            state = ticket[3]
            accepted = deepcopy(state["proposal"]) if decision != "reject" else None
            if decision == "edit":
                accepted.update(theme=data["theme"].strip(), statement=data["statement"].strip())
            state.update(stage="complete", accepted=accepted, decision=decision, proposal=None)
            return finish(ticket, state)

    @app.post("/api/reset")
    def reset():
        with lock:
            entry = session()
            quota_id = entry["quota_id"] if entry else None
            if entry:
                del sessions[g.sid]
            # Rotate the opaque cookie and invalidate old operations while
            # preserving the same hourly allowance. This does not add capacity.
            if not session(create=True, quota_id=quota_id):
                return error("The app is busy. Please try again later.", 503)
        return jsonify(ok=True)

    @app.get("/api/export")
    def export():
        with lock:
            entry = session()
            if not entry or not entry["state"]:
                return error("There is no exercise to export yet.")
            state = deepcopy(entry["state"])
            if state.get("flow") == "body_of_work":
                return workshop_export()
            if state.get("flow") == "story_studio":
                return studio_export()
            if state["stage"] == "import_review":
                return error("Review the experience cards before exporting. Unapproved cards are not exported.", 409)
        payload = {
            "format": "ai-coach-exercise-v1", "fictional_sample": state["mode"] == "sample",
            "note": "Fictional walkthrough; no AI call was made." if state["mode"] == "sample" else "AI-generated interpretations need your review.",
            "exercise": state, "sources": [SOURCE],
        }
        response = make_response(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
        response.headers["Content-Type"] = "application/json; charset=utf-8"
        response.headers["Content-Disposition"] = 'attachment; filename="ai-coach-exercise.json"'
        return response

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8787, debug=False)
