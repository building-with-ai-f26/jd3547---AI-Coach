/* Story studio: personal material stays in server memory until explicitly exported. */
(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const show = (id, value) => { el(id).hidden = !value; };
  const text = (id, value) => { el(id).textContent = value || ""; };
  const make = (tag, value, className) => {
    const item = document.createElement(tag);
    if (value !== undefined) item.textContent = value;
    if (className) item.className = className;
    return item;
  };
  const kinds = { core: "Core narrative", origin: "Origin story", anecdote: "Anecdote", adaptation: "For this context", networking: "Networking prep", resume: "Résumé crafting" };
  const reflectionLabels = { situation: "The situation", action: "Your contribution", outcome: "What happened", learning: "What it meant to you" };
  let config = null, state = null, version = 0, selectedId = null, editingId = null;
  let busy = false, needsRecovery = false, serverWorking = false, legacyPresent = false;
  let experienceDirty = false, coreDirty = false, reviewDirty = false, importDirty = false, contextDirty = false;
  let networkingDirty = false, resumeDirty = false, activeView = "canvas", activeLens = "all", showAll = false, resumeView = false;
  let libraryView = "map", prepStoryId = null, networkingSelectionMode = "automatic", networkingLensMode = "automatic";
  const chosenDetails = new Map(), expandedCards = new Set(), resumeExperiences = new Set();
  const expandedInspector = new Set(), openReviewNotes = new Set();
  const lensTerms = {
    medicine: /medic|clinic|patient|hospital|surg|health|care|physi|ortho|research|laboratory/i,
    technology: /technolog|product|engineer|design|develop|research|device|innovation|software|regulat|data/i,
    business: /business|mba|market|strateg|fund|financ|commercial|customer|manage|invest|team|lead|venture/i
  };
  function sourceText(identifier) {
    const [id, field] = identifier.split(":");
    const item = state?.experiences.find(entry => entry.id === id);
    if (!item) return "";
    return field === "details" ? item.title + "\n" + item.details : item.reflection?.[field] || "";
  }
  const detailKey = detail => detail.source_id + "\n" + detail.quote;
  function detailSections(item) {
    const sections = window.CareerAtlasSuggestions?.partitionDetails?.(item, reflectionLabels) || { points: [], notes: [] };
    // A duplicate may already be selected from a different field. Keep that exact reference.
    sections.points = sections.points.map(point => {
      const chosen = [...chosenDetails.values()].find(detail => detail.source_id.split(":")[0] === item.id && detail.quote === point.quote);
      return chosen ? { ...point, ...chosen, label: chosen.label || reflectionLabels[chosen.source_id.split(":")[1]] || point.label } : point;
    });
    return sections;
  }
  function detailsFor(item) { return detailSections(item).points; }
  function matchesLens(value) {
    const term = el("role-filter").value.trim().toLocaleLowerCase();
    if (term) return value.toLocaleLowerCase().includes(term);
    return activeLens !== "all" && lensTerms[activeLens].test(value);
  }
  function setView(view, focus = false) {
    activeView = view;
    show("canvas-screen", true); show("networking-screen", view === "networking"); show("resume-screen", view === "resume");
    el("library-workspace").classList.toggle("prep-open", view !== "canvas");
    el("nav-canvas").setAttribute("aria-pressed", String(view === "canvas"));
    el("nav-networking").setAttribute("aria-pressed", String(view === "networking"));
    el("nav-resume").setAttribute("aria-pressed", String(view === "resume"));
    if (state) { renderProgress(); renderLibraryView(); }
    if (focus) el(view === "networking" ? "networking-heading" : view === "resume" ? "resume-heading" : "experience-heading").scrollIntoView({ block: "start", behavior: "auto" });
  }
  function setLibraryView(view, focus = false) {
    if (!["map", "core", "experiences", "origins", "anecdotes"].includes(view)) return;
    libraryView = view;
    if (view === "experiences") showAll = true;
    if (state) { renderCanvas(); renderLibraryView(); updateControls(); }
    if (focus) el(view === "core" ? "core-heading" : view === "origins" ? "origin-heading" : view === "anecdotes" ? "anecdotes-section" : view === "experiences" ? "experience-heading" : "map-overview").scrollIntoView({ block: "nearest", behavior: "auto" });
  }
  function renderLibraryView() {
    document.querySelectorAll("[data-library-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.libraryView === libraryView)));
    show("map-overview", libraryView === "map");
    // Forms are not unmounted when browsing: unsaved wording remains in the DOM.
    show("core-panel", libraryView === "core");
    show("canvas-controls", libraryView === "map" || libraryView === "experiences");
    show("experience-collection", libraryView === "experiences");
    show("experience-inspector", libraryView === "map" || libraryView === "experiences" || !el("experience-form").hidden);
    show("story-library", libraryView === "origins" || libraryView === "anecdotes");
    show("origins-section", libraryView === "origins"); show("anecdotes-section", libraryView === "anecdotes");
    const counts = { experiences: state?.experiences.length || 0, origins: state?.origins.length || 0, anecdotes: state?.anecdotes.length || 0 };
    document.querySelectorAll("[data-library-count]").forEach(node => { node.textContent = counts[node.dataset.libraryCount] ?? ""; });
    const story = [...(state?.origins || []), ...(state?.anecdotes || [])].find(item => item.id === prepStoryId && item.status === "kept");
    if (!story) prepStoryId = null;
    show("prep-story-reference", activeView === "networking" && Boolean(story));
    if (story) { text("prep-story-title", story.title); text("prep-story-text", story.text); }
  }
  function renderMap() {
    const map = el("career-map"); map.replaceChildren();
    const experiences = state?.experiences || [];
    // Deterministic overview: no invented categories or inferred ranking.
    const visible = experiences.slice(0, 6);
    if (selectedId && !visible.some(item => item.id === selectedId)) {
      const selected = experiences.find(item => item.id === selectedId);
      if (selected) visible.splice(Math.max(0, visible.length - 1), 1, selected);
    }
    visible.forEach(item => {
      const node = make("button", undefined, "map-node" + (item.id === selectedId ? " is-selected" : "")); node.type = "button";
      node.setAttribute("aria-pressed", String(item.id === selectedId));
      if (matchesLens(item.title + " " + item.details + " " + Object.values(item.reflection || {}).join(" "))) node.classList.add("lens-match");
      const used = [...chosenDetails.values()].some(detail => detail.source_id.startsWith(item.id + ":")) || resumeExperiences.has(item.id);
      if (used) node.classList.add("in-prep");
      node.append(make("span", item.origin === "document" ? "RÉSUMÉ EXPERIENCE" : state.mode === "sample" ? "FICTIONAL EXPERIENCE" : "YOUR EXPERIENCE", "map-node-type"));
      node.append(make("strong", item.title, "map-node-title"));
      node.append(make("span", item.details.length > 120 ? item.details.slice(0, 117).trimEnd() + "…" : item.details, "map-node-summary"));
      const related = [...state.origins, ...state.anecdotes].filter(story => story.experience_id === item.id).length;
      node.append(make("span", used ? "✓ Chosen for prep" : related ? `${related} linked ${related === 1 ? "story" : "stories"} · explore ↗` : "Explore this experience ↗", "map-node-footer"));
      node.addEventListener("click", () => selectExperience(item.id, true)); map.append(node);
    });
    const core = make("button", undefined, "map-core"); core.type = "button";
    core.append(make("span", "YOUR CORE NARRATIVE", "map-core-label"));
    const coreTitle = state?.core?.title || "The thread across your experiences";
    core.append(make("strong", coreTitle));
    core.append(make("span", state.core?.text ? (state.core.text.length > 130 ? state.core.text.slice(0, 127).trimEnd() + "…" : state.core.text) : "Find what connects your background and where you want to go.", "map-core-preview"));
    core.append(make("span", state.core?.status === "needs_review" ? "Review needed · read your full narrative ↗" : state.core ? "Kept · read your full narrative ↗" : "Create your career thread ↗", "map-core-status"));
    core.addEventListener("click", () => setLibraryView("core", true)); map.append(core);
    text("map-caption", experiences.length ? `${visible.length} of ${experiences.length} experiences on the map. Your complete library, stories, and source details are one click away.` : "Start by adding an experience or importing a résumé. Your map will grow from your own material.");
    text("map-view-all", `See all ${experiences.length} experiences →`);
  }
  function clearPrep() {
    networkingSelectionMode = "automatic"; networkingLensMode = "automatic";
    chosenDetails.clear(); expandedCards.clear(); expandedInspector.clear(); openReviewNotes.clear(); resumeExperiences.clear(); showAll = false; activeLens = "all"; resumeView = false;
    ["networking-audience", "networking-setting", "networking-purpose", "networking-lens", "role-filter"].forEach(id => { el(id).value = ""; });
    networkingDirty = false; activeView = "canvas"; libraryView = "map"; prepStoryId = null; show("selection-change", false);
    resumeDirty = false; el("resume-target").value = "";
    document.querySelectorAll('[name="resume-profile"]').forEach(input => { input.checked = input.value === "industry"; });
    document.querySelectorAll("[data-lens]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.lens === "all")));
  }
  function syncSelections() {
    let removed = 0;
    for (const [key, detail] of chosenDetails) {
      if (sourceText(detail.source_id) !== detail.sourceSnapshot) { chosenDetails.delete(key); removed++; }
    }
    if (removed) {
      networkingSelectionMode = "manual";
      const message = "Some chosen details changed in your source and were removed from this selection. Review your selection or refresh suggestions before making another brief.";
      text("selection-change", message); show("selection-change", true); announce(message);
    }
  }
  function suggestNetworkingDetails(refresh = false) {
    if (!state || busy || needsRecovery || serverWorking || state.pending || state.import_review?.length) return;
    if (!refresh && networkingSelectionMode !== "automatic") return;
    const suggest = window.CareerAtlasSuggestions?.suggestDetails;
    if (!suggest) return; // Manual choices still work if the optional helper cannot load.
    networkingSelectionMode = "automatic";
    const context = ["audience", "setting", "purpose", "lens"].map(field => el("networking-" + field).value.trim()).join(" ");
    const candidates = state.experiences.flatMap(item => detailsFor(item).map(detail => ({ ...detail, title: item.title })));
    const suggestions = el("networking-audience").value.trim() ? suggest(candidates, context) : [];
    chosenDetails.clear();
    suggestions.forEach(detail => {
      const sourceSnapshot = sourceText(detail.source_id);
      if (sourceSnapshot.includes(detail.quote)) chosenDetails.set(detailKey(detail), { ...detail, sourceSnapshot });
    });
    networkingDirty = true;
    renderSelections(); renderCanvas(); renderInspectorFacets(); updateControls();
    if (refresh) { show("selection-change", false); announce("Suggestions refreshed. You can remove details or add your own choices."); }
  }
  function chooseDetail(detail, checked) {
    const key = detailKey(detail);
    if (!checked) chosenDetails.delete(key);
    else {
      const id = detail.source_id.split(":")[0];
      const count = [...chosenDetails.values()].filter(item => item.source_id.split(":")[0] === id).length;
      if (chosenDetails.size >= 12 || count >= 3) {
        displayError(count >= 3 ? "Choose up to three details from one experience. Deselect one to make room." : "Choose up to 12 details for one conversation. Deselect one to make room.");
        renderCanvas(); renderInspectorFacets(); updateControls(); return;
      }
      chosenDetails.set(key, { ...detail, sourceSnapshot: sourceText(detail.source_id) });
    }
    networkingSelectionMode = "manual";
    networkingDirty = true; renderCanvas(); renderSelections(); renderInspectorFacets(); updateControls();
  }
  async function selectExperience(id, scroll = false) {
    if (busy) return;
    if (experienceDirty && !(await confirmInPage("You have unsaved changes to this experience. Switch to another experience without those edits?", "Switch experience"))) return;
    experienceDirty = false; show("experience-form", false); selectedId = id;
    renderExperience(); renderCanvas(); updateControls();
    if (scroll) el("experience-display").scrollIntoView({ block: "nearest", behavior: "auto" });
  }
  function restorePendingPrep() {
    const pending = state?.pending;
    if (pending?.kind === "resume") {
      setResumeChoices(pending); resumeDirty = false; activeView = "resume"; return;
    }
    if (pending?.kind !== "networking") return;
    activeView = "networking"; networkingSelectionMode = "manual";
    ["audience", "setting", "purpose"].forEach(field => { el("networking-" + field).value = pending.context?.[field] || ""; });
    el("networking-lens").value = pending.lens || ""; networkingLensMode = pending.lens ? "manual" : "automatic"; updateNetworkingLens();
    chosenDetails.clear();
    (pending.selections || []).forEach(detail => {
      const sourceSnapshot = sourceText(detail.source_id);
      if (sourceSnapshot.includes(detail.quote)) chosenDetails.set(detailKey(detail), { ...detail, sourceSnapshot });
    });
    networkingDirty = false;
  }
  function renderCanvas() {
    const list = el("experience-tabs"); list.replaceChildren();
    const experiences = state?.experiences || [], visible = showAll ? experiences : experiences.slice(0, 6);
    const hasFilter = activeLens !== "all" || el("role-filter").value.trim();
    let matches = 0;
    visible.forEach((item, index) => {
      const card = make("article", undefined, "experience-card" + (item.id === selectedId ? " is-selected" : ""));
      const matched = matchesLens(item.title + " " + item.details + " " + Object.values(item.reflection || {}).join(" "));
      if (matched) { card.classList.add("lens-match"); matches++; }
      const meta = make("div", undefined, "card-meta");
      meta.append(make("span", String(index + 1).padStart(2, "0")), make("span", item.origin === "document" ? "Reviewed PDF entry" : state.mode === "sample" ? "Fictional experience" : "Your experience")); card.append(meta);
      const title = make("button", item.title, "card-title"); title.type = "button"; title.setAttribute("aria-pressed", String(item.id === selectedId));
      title.addEventListener("click", () => selectExperience(item.id));
      card.append(title);
      const facets = detailsFor(item), expanded = expandedCards.has(item.id);
      (expanded ? facets : facets.slice(0, 3)).forEach(detail => {
        const label = make("label", undefined, "experience-facet" + (matchesLens(detail.quote) ? " facet-match" : ""));
        const checkbox = make("input"); checkbox.type = "checkbox"; checkbox.checked = chosenDetails.has(detailKey(detail)); checkbox.dataset.detailChoice = "true";
        checkbox.addEventListener("change", () => chooseDetail(detail, checkbox.checked));
        const words = make("span"); if (detail.label !== "Experience") words.append(make("small", detail.label)); words.append(document.createTextNode(detail.quote));
        label.append(checkbox, words); card.append(label);
      });
      if (!facets.length) card.append(make("p", "Open this experience to review its notes or add a talking point.", "small"));
      if (facets.length > 3) {
        const more = make("button", expanded ? "Show fewer details" : `Show ${facets.length - 3} more details`, "text-button facet-more"); more.type = "button";
        more.addEventListener("click", () => { if (expandedCards.has(item.id)) expandedCards.delete(item.id); else expandedCards.add(item.id); renderCanvas(); updateControls(); }); card.append(more);
      }
      const footer = make("div", undefined, "card-bottom");
      footer.append(make("span", item.evidence ? `Source · page ${item.evidence.page}` : "Self-reported", "small"));
      const inspect = make("button", "Details ↗", "text-button"); inspect.type = "button";
      inspect.addEventListener("click", () => selectExperience(item.id, true));
      footer.append(inspect); card.append(footer); list.append(card);
    });
    text("experience-count", `${experiences.length} ${experiences.length === 1 ? "EXPERIENCE" : "EXPERIENCES"} · ${showAll ? experiences.length : Math.min(6, experiences.length)} SHOWN`);
    show("show-all-experiences", experiences.length > 6 && !resumeView);
    text("show-all-experiences", showAll ? "Show first 6 experiences" : `Show all ${experiences.length} experiences`);
    show("experience-tabs", !resumeView); show("resume-view", resumeView);
    el("toggle-resume").setAttribute("aria-pressed", String(resumeView)); text("toggle-resume", resumeView ? "Return to canvas" : "Résumé view");
    const flat = el("resume-entries"); flat.replaceChildren(); experiences.forEach(item => { const entry = make("article"); entry.append(make("h3", item.title), make("p", item.details)); flat.append(entry); });
    text("lens-note", hasFilter ? `${matches} of the ${visible.length} visible entries contain matching words. Highlights are a simple text match, not a judgment of relevance. Your choices stay the same.` : "Every experience stays visible. Networking prep suggests details for your audience; you can change them.");
    text("selection-count", chosenDetails.size ? `${chosenDetails.size} ${chosenDetails.size === 1 ? "detail" : "details"} chosen for your conversation` : "Open networking prep to get suggestions for your audience");
    text("nav-selection-count", chosenDetails.size ? `(${chosenDetails.size})` : "");
    renderMap();
  }
  function renderSelections() {
    const container = el("networking-selections"); container.replaceChildren();
    const automatic = networkingSelectionMode === "automatic";
    text("networking-selection-status", automatic ? "Suggested from your background for this conversation. Remove anything you don’t want to use." : "Your choices are kept as you edit the audience. Refresh suggestions to replace them with a new selection.");
    text("suggest-networking-details", chosenDetails.size || !automatic ? "Refresh suggestions" : "Suggest details");
    if (!chosenDetails.size) container.append(make("p", automatic ? "Tell us who you’re meeting, and we’ll suggest details from your background." : "No details selected. Refresh suggestions or add details from your canvas.", "empty-selection"));
    chosenDetails.forEach(detail => {
      const entry = make("div", undefined, "selected-detail"), source = state?.experiences.find(item => item.id === detail.source_id.split(":")[0]);
      entry.append(make("strong", source?.title || "Experience"), make("p", detail.quote));
      const remove = make("button", "Remove", "text-button"); remove.type = "button"; remove.dataset.removeDetail = "true";
      remove.addEventListener("click", () => chooseDetail(detail, false)); entry.append(remove); container.append(entry);
    });
    updateNetworkingLens();
  }
  function updateNetworkingLens() {
    if (networkingLensMode === "automatic") {
      const audience = el("networking-audience").value.trim();
      el("networking-lens").value = audience ? window.CareerAtlasSuggestions?.inferLens?.(audience) || "Professional background" : "";
    }
    text("networking-lens-note", networkingLensMode === "automatic" ? "Suggested from your audience. Change it to focus on a different angle." : "Your chosen lens stays as you edit the audience.");
    text("networking-library-scope", `We’ll review all ${state?.experiences.length || 0} saved experiences and suggest talking points from those that fit this setting.`);
  }
  async function adjustBriefContext(item) {
    if (busy || state?.pending || !(await discardUnsaved())) return;
    if (networkingDirty && !(await confirmInPage("Replace the current conversation settings and detail choices with this brief’s context? Your saved briefs stay in your library.", "Use this brief’s context"))) return;
    ["audience", "setting", "purpose"].forEach(field => { el("networking-" + field).value = item.context?.[field] || ""; });
    networkingLensMode = item.lens ? "manual" : "automatic"; el("networking-lens").value = item.lens || "";
    networkingSelectionMode = "automatic"; updateNetworkingLens(); suggestNetworkingDetails();
    setView("networking", true); el("networking-lens").focus();
  }
  function networkingHighlightsNode(item) {
    const section = make("section", undefined, "networking-highlights");
    const context = Object.values(item.context || {}).join(" "), lens = item.lens || window.CareerAtlasSuggestions?.inferLens?.(item.context?.audience || context) || "Your audience";
    section.append(make("h4", "Your résumé for this setting"), make("span", lens, "highlight-lens"));
    const generated = Array.isArray(item.highlights);
    const highlights = generated ? item.highlights : (window.CareerAtlasSuggestions?.libraryHighlights?.(state.experiences, context, lens) || []).map(group => ({ experience_id: group.experience_id, talking_points: group.points.map(point => point.quote), evidence: group.points.map(({source_id, quote}) => ({source_id, quote})) }));
    section.append(make("p", generated ? "Relevant experiences and talking points to draw on as the conversation develops." : "Matches from your current library. Draft a new brief for tailored talking points you can edit and keep.", "small"));
    const list = make("div", undefined, "experience-highlight-list");
    highlights.forEach(highlight => {
      const experience = state.experiences.find(entry => entry.id === highlight.experience_id); if (!experience) return;
      const card = make("article", undefined, "experience-highlight");
      card.append(make("h5", experience.title));
      if (highlight.angle) card.append(make("p", highlight.angle, "highlight-angle"));
      const points = make("ul"); highlight.talking_points.forEach(point => points.append(make("li", point))); card.append(points);
      const source = make("details", undefined, "evidence"); source.append(make("summary", "Original supporting text"), evidenceNode(highlight.evidence)); card.append(source);
      const view = make("button", "Explore this experience ↗", "text-button"); view.type = "button";
      view.addEventListener("click", async () => { setLibraryView("experiences"); await selectExperience(experience.id, true); }); card.append(view); list.append(card);
    });
    if (!highlights.length) list.append(make("p", generated ? "No experience talking points were kept with this brief." : "No clear matches yet. Adjust the audience or lens to explore another angle.", "small"));
    section.append(list);
    const adjust = make("button", "Adjust audience or lens", "button secondary compact"); adjust.type = "button"; adjust.dataset.adjustBrief = "true";
    adjust.addEventListener("click", () => adjustBriefContext(item)); section.append(adjust);
    return section;
  }
  function renderNetworking() {
    const items = state.networking || [], container = el("networking-artifacts"); container.replaceChildren();
    show("saved-networking", items.length > 0); show("networking-empty", !items.length && state.pending?.kind !== "networking");
    items.slice().reverse().forEach(item => {
      const card = make("article", undefined, "panel networking-brief");
      card.append(make("span", item.status === "needs_review" ? "Review needed" : "Kept by you", "badge"), make("h3", item.title));
      card.append(make("p", [item.context?.audience, item.context?.setting].filter(Boolean).join(" · "), "small"));
      [["Your introduction", item.text], ["A story to bring", item.story]].forEach(([heading, words]) => { const section = make("section", undefined, "brief-section"); section.append(make("h4", heading), make("p", words, "preserve")); card.append(section); });
      const questions = make("section", undefined, "brief-section"); questions.append(make("h4", "Questions to ask")); const list = make("ul"); (item.questions || []).forEach(question => list.append(make("li", question))); questions.append(list); card.append(questions);
      card.append(networkingHighlightsNode(item));
      const evidence = make("details", undefined, "evidence"); evidence.append(make("summary", "Sources for the introduction and example"), evidenceNode(item.evidence)); card.append(evidence); container.append(card);
    });
  }
  function resumeProfile() { return document.querySelector('[name="resume-profile"]:checked')?.value || "industry"; }
  function setResumeChoices(item) {
    document.querySelectorAll('[name="resume-profile"]').forEach(input => { input.checked = input.value === item.profile; });
    el("resume-target").value = item.target || "";
    resumeExperiences.clear();
    (item.experience_ids || []).forEach(id => { if (state.experiences.some(experience => experience.id === id)) resumeExperiences.add(id); });
  }
  function renderResumeChoices() {
    const experiences = state?.experiences || [], container = el("resume-experiences"); container.replaceChildren();
    for (const id of resumeExperiences) if (!experiences.some(item => item.id === id)) resumeExperiences.delete(id);
    if (!experiences.length) container.append(make("p", "Add an experience on your canvas first. Education, roles, research, projects, and service can all be useful.", "empty-selection"));
    experiences.forEach(item => {
      const label = make("label", undefined, "resume-experience");
      const input = make("input"); input.type = "checkbox"; input.checked = resumeExperiences.has(item.id); input.dataset.resumeExperience = item.id;
      input.addEventListener("change", () => { if (input.checked) resumeExperiences.add(item.id); else resumeExperiences.delete(item.id); resumeDirty = true; renderResumeSummary(); renderMap(); updateControls(); });
      const words = make("span"); words.append(make("strong", item.title), make("small", item.details.length > 170 ? item.details.slice(0, 170) + "…" : item.details));
      label.append(input, words); container.append(label);
    });
    renderResumeSummary();
  }
  function renderResumeSummary() {
    text("resume-selection-count", `${resumeExperiences.size} of ${state?.experiences.length || 0} experiences selected`);
    const clinical = resumeProfile() === "clinical";
    text("resume-profile-note", clinical ? "An editable clinical CV draft. Review degree status, training, publications, and dates; this does not complete an ERAS application." : "A concise résumé focused on your relevant contributions. Only supported details belong in the draft.");
    text("draft-resume", clinical ? "Draft my clinical CV" : "Draft my industry résumé");
  }
  function renderResumes() {
    const items = state.resumes || [], container = el("resume-artifacts"); container.replaceChildren();
    renderResumeChoices();
    show("saved-resumes", items.length > 0); show("resume-empty", !items.length && state.pending?.kind !== "resume");
    show("resume-cap-note", items.length >= 6);
    items.slice().reverse().forEach(item => {
      const stale = item.status !== "kept", card = make("article", undefined, "panel resume-document");
      card.append(make("span", stale ? "Review needed" : "Kept by you", "badge " + (stale ? "stale" : "kept")), make("h3", item.title));
      card.append(make("p", [item.profile === "clinical" ? "Residency / clinical medicine" : "Industry / medtech", item.target].filter(Boolean).join(" · "), "small"));
      card.append(make("pre", item.text, "resume-paper"));
      const evidence = make("details", undefined, "evidence"); evidence.append(make("summary", "Sources behind this version"), evidenceNode(item.evidence)); card.append(evidence);
      if (stale) card.append(make("p", "This version needs review. Prepare an updated draft from these experiences before downloading it.", "small resume-review-note"));
      const actions = make("div", undefined, "actions");
      if (!stale) {
        const download = make("a", "Download text", "button secondary compact"); download.href = `/api/studio/resumes/${encodeURIComponent(item.id)}/download?format=txt`; download.download = ""; download.dataset.resumeExport = "true";
        const print = make("a", "Print / Save PDF", "button secondary compact"); print.href = `/api/studio/resumes/${encodeURIComponent(item.id)}/print`; print.target = "_blank"; print.rel = "noopener"; print.dataset.resumeExport = "true";
        actions.append(download, print);
      }
      const reuse = make("button", stale ? "Review an updated draft" : "Use these choices", "text-button"); reuse.type = "button"; reuse.dataset.resumeReuse = "true";
      reuse.addEventListener("click", async () => {
        if (busy || state.pending || needsRecovery || serverWorking) return;
        if (resumeDirty && !(await confirmInPage("Replace your current résumé choices and target with this version’s choices? Your saved documents stay in the library.", "Use these choices"))) return;
        setResumeChoices(item); resumeDirty = true; renderResumeChoices(); renderMap(); updateControls();
        el("resume-form").scrollIntoView({block:"start"}); el("draft-resume").focus();
        announce("Choices loaded. Select Draft to prepare a new version for review.");
      });
      actions.append(reuse); card.append(actions); container.append(card);
    });
  }
  function renderProgress() {
    const count = state.experiences.length, coreKept = state.core?.status === "kept", briefs = (state.networking || []).filter(item => item.status === "kept").length;
    text("journey-background", count ? `${count} experiences added` : "Add your background");
    text("journey-core", state.core?.status === "needs_review" ? "Career arc · revisit" : coreKept ? "Career arc · reviewed" : "Career arc · open");
    text("journey-networking", briefs ? `${briefs} conversation ${briefs === 1 ? "brief" : "briefs"} kept` : "Prepare a conversation");
    const steps = el("next-step-action");
    let action, message, label;
    if (state.import_review?.length) { action = "import"; message = "Review the suggested résumé entries. The ones you keep become your canvas."; label = "Review entries"; }
    else if (state.pending) { action = "review"; message = "Your draft is ready. Check the wording and sources, then decide what to keep."; label = "Review draft"; }
    else if (!count) { action = "add"; message = "Add your first experience or import a résumé. You can start with what you already know."; label = "Add experience"; }
    else if (activeView === "resume") { action = "resume"; message = "Choose the version and experiences below. You can build a résumé before completing your career arc."; label = "Choose experiences"; }
    else if (!coreKept) { action = "core"; message = state.core ? "Your core narrative is here. Review its wording when you’re ready; you can still explore experiences or prepare a conversation." : "Find a first version of your career arc. You can also go straight to networking prep."; label = state.core ? "Review my career arc" : "Find my career arc"; }
    else { action = "networking"; message = "Tell us who you’re meeting. We’ll suggest details you can change, then draft a brief for your review."; label = "Prepare a conversation"; }
    steps.dataset.nextAction = action; text("next-step-message", message); text("next-step-action", label);
  }

  function track(action, kind) {
    try { window.AIAnalytics?.track("studio_progress", { action, ...(kind ? { kind } : {}) }); } catch (_) {}
  }
  function announce(message) { text("status", message); }
  function displayError(message) { text("error-message", message); show("error", true); announce(message); }
  function confirmInPage(message, accept = "Continue") {
    const dialog = el("confirmation");
    if (dialog.open) return Promise.resolve(false);
    text("confirmation-message", message);
    text("confirmation-accept", accept);
    dialog.returnValue = "cancel";
    return new Promise(resolve => {
      const cancel = event => { event.preventDefault(); dialog.close("cancel"); };
      const close = () => {
        dialog.removeEventListener("cancel", cancel);
        dialog.removeEventListener("close", close);
        resolve(dialog.returnValue === "confirm");
      };
      dialog.addEventListener("cancel", cancel);
      dialog.addEventListener("close", close);
      dialog.showModal();
    });
  }
  const dirty = () => experienceDirty || coreDirty || reviewDirty || importDirty || contextDirty || networkingDirty || resumeDirty;
  async function discardUnsaved() {
    if (!(experienceDirty || coreDirty || reviewDirty || importDirty)) return true;
    if (!(await confirmInPage("You have wording that has not been saved. Continue without those changes? Your last saved library stays.", "Continue without changes"))) return false;
    experienceDirty = coreDirty = reviewDirty = importDirty = false;
    show("experience-form", false); show("core-form", false);
    render();
    return true;
  }
  async function request(path, data, multipart = false) {
    const controller = new AbortController();
    const options = { credentials: "same-origin", cache: "no-store", signal: controller.signal };
    if (data !== undefined) {
      options.method = "POST";
      options.headers = { "X-Coach-Request": "1" };
      if (multipart) options.body = data;
      else { options.headers["Content-Type"] = "application/json"; options.body = JSON.stringify(data); }
    }
    const timer = window.setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(path, options);
      let result;
      try { result = await response.json(); } catch (_) {
        if (data !== undefined) needsRecovery = true;
        throw new Error("The response could not be read. Your text is still here. Reload saved progress before sending another request.");
      }
      if (!response.ok) {
        if (response.status === 409) needsRecovery = true;
        const message = typeof result.error === "string" ? result.error : "That step could not be completed.";
        const retry = response.status === 429 ? response.headers.get("Retry-After") : null;
        throw new Error(message + (retry && /^\d+$/.test(retry) ? ` Try again in about ${Math.ceil(Number(retry) / 60)} minute(s).` : "") + (response.status === 409 ? " Your unsaved text is still here. Reload the saved library before continuing." : ""));
      }
      return result;
    } catch (error) {
      if (error.name === "AbortError" || error instanceof TypeError) {
        if (data !== undefined) needsRecovery = true;
        throw new Error("The connection did not finish. The server may still be working. Your text is still here; reload saved progress before trying again. No retry was sent.");
      }
      throw error;
    } finally { window.clearTimeout(timer); }
  }
  function updateControls() {
    const locked = busy || !config || needsRecovery || serverWorking;
    document.querySelectorAll("#studio-body button, #studio-body input, #studio-body textarea, #studio-body select").forEach(control => { control.disabled = busy || !config; });
    el("recover").disabled = busy;
    const sample = state?.mode === "sample", pending = Boolean(state?.pending), importing = Boolean(state?.import_review?.length);
    const selected = state?.experiences?.find(item => item.id === selectedId);
    const aiReady = Boolean(state && (sample || config?.live_ready));
    ["start-own", "start-sample", "start-restore", "restore", "reset"].forEach(id => { el(id).disabled = locked; });
    el("start-upload").disabled = locked || !config?.live_ready;
    ["new-experience", "upload", "edit-experience", "write-core"].forEach(id => { el(id).disabled = locked || sample || pending || importing; });
    el("new-experience").disabled ||= (state?.experiences?.length || 0) >= (config?.max_experiences || 24);
    el("upload").disabled ||= !config?.live_ready || (state?.experiences?.length || 0) >= (config?.max_experiences || 24);
    el("edit-experience").disabled ||= !selected;
    el("draft-core").disabled = locked || !aiReady || pending || importing || !state?.experiences?.length;
    el("draft-origin").disabled = locked || !aiReady || pending || importing || !selected;
    el("draft-anecdote").disabled = locked || !aiReady || pending || importing || !selected;
    el("draft-adaptation").disabled = locked || !aiReady || pending || importing || !el("context-origin").value || !el("context-audience").value.trim();
    el("save-experience").disabled = locked || sample || pending || importing;
    el("keep-draft").disabled = locked || !pending;
    el("omit-draft").disabled = locked || !pending;
    el("core-form").querySelector('button[type="submit"]').disabled = locked || sample || pending || importing;
    el("import-form").querySelector('button[type="submit"]').disabled = locked || !importing;
    ["review-name", "review-text", "review-angle", "review-question", "review-story", "review-questions"].forEach(id => { el(id).readOnly = Boolean(sample); });
    el("export").setAttribute("aria-disabled", String(!state || busy || importing || serverWorking));
    el("library").setAttribute("aria-busy", String(busy || serverWorking));
    el("suggest-networking-details").disabled = locked || pending || importing || !state?.experiences?.length || !el("networking-audience").value.trim() || !window.CareerAtlasSuggestions;
    document.querySelectorAll('#networking-form input, #networking-form textarea, #reset-networking-lens, [data-adjust-brief]').forEach(control => { control.disabled = locked || pending || importing; });
    document.querySelectorAll('[data-highlight-field]').forEach(control => { control.disabled = locked || sample; });
    el("draft-networking").disabled = locked || !aiReady || pending || importing || !chosenDetails.size || !el("networking-audience").value.trim();
    el("draft-resume").disabled = locked || !aiReady || pending || importing || !resumeExperiences.size || (state?.resumes?.length || 0) >= 6;
    document.querySelectorAll('#resume-form input, #resume-form textarea, [data-resume-reuse], #resume-select-all, #resume-clear').forEach(control => { control.disabled = locked || pending || importing; });
    document.querySelectorAll('[data-resume-export]').forEach(link => { link.setAttribute("aria-disabled", String(locked)); });
    document.querySelectorAll("[data-detail-choice], [data-remove-detail], [data-prepare-story]").forEach(control => { control.disabled = locked || pending || importing; });
    el("next-step-action").disabled = locked || (el("next-step-action").dataset.nextAction === "add" && sample);
    if (locked) ["new-experience", "upload", "draft-networking", "draft-resume"].forEach(id => { el(id).disabled = true; });
    show("working", busy || serverWorking);
    if (!busy && serverWorking) text("working-message", "The server is still finishing your previous request. Use “Reload saved library” to check for the result.");
  }
  async function perform(action, message = "Saving your library…") {
    if (busy) return;
    busy = true; show("error", false); text("working-message", message); updateControls();
    try { await action(); } catch (error) { displayError(error.message); }
    finally { busy = false; updateControls(); }
  }
  function acceptState(next, message = "Saved to your library.") {
    state = next; version = next.version; legacyPresent = false; needsRecovery = serverWorking = false;
    if (state.pending?.kind === "adaptation") contextDirty = false;
    if (state.pending?.kind === "networking") { networkingDirty = false; activeView = "networking"; }
    if (state.pending?.kind === "resume") { resumeDirty = false; activeView = "resume"; }
    syncSelections();
    if (!state.experiences.some(item => item.id === selectedId)) selectedId = state.experiences[0]?.id || null;
    experienceDirty = coreDirty = reviewDirty = importDirty = false;
    show("experience-form", false); show("core-form", false);
    render();
    try { window.AIAnalytics?.setMode(state.mode); } catch (_) {}
    announce(message);
  }
  function evidenceNode(evidence) {
    const container = make("div");
    if (!evidence?.length) { container.append(make("p", "This wording was written by you. It has no AI evidence check.", "small")); return container; }
    evidence.forEach(item => {
      const entry = make("div", undefined, "evidence-item");
      const id = String(item.source_id || "").split(":")[0];
      const source = state?.experiences.find(experience => experience.id === id);
      entry.append(make("small", source?.title || "Reviewed source material"), make("p", item.quote || ""));
      container.append(entry);
    });
    return container;
  }
  function renderArtifacts(containerId, items, type) {
    const container = el(containerId); container.replaceChildren();
    if (!items?.length) {
      container.append(make("p", type === "origin" ? "Choose an experience and find an origin story. You can keep several different starting points." : type === "anecdote" ? "Unpack one experience, then shape a specific moment into an anecdote." : "Your reviewed versions will appear here.", "small"));
      return;
    }
    items.slice().reverse().forEach(item => {
      const card = make("article", undefined, "artifact-card");
      if (type === "origin" && item.id === el("context-origin").value) card.classList.add("is-selected");
      card.append(make("span", item.status === "needs_review" ? "Review needed" : "Kept by you", "badge " + (item.status === "needs_review" ? "stale" : "kept")), make("h3", item.title), make("p", item.text, "artifact-text"));
      if (item.context) card.append(make("p", [item.context.audience, item.context.setting].filter(Boolean).join(" · "), "context-caption"));
      if (item.angle) { const angle = make("div", undefined, "artifact-angle"); angle.append(make("strong", "Experience emphasis"), make("p", item.angle)); card.append(angle); }
      if (item.question) { const question = make("div", undefined, "artifact-question"); question.append(make("strong", "Bring this question"), make("p", item.question)); card.append(question); }
      const evidence = make("details", undefined, "evidence"); evidence.append(make("summary", "Supporting words"), evidenceNode(item.evidence)); card.append(evidence);
      const sourceIds = new Set([item.experience_id, ...(item.evidence || []).map(ref => ref.source_id.split(":")[0])].filter(Boolean));
      const links = make("div", undefined, "story-source-links");
      sourceIds.forEach(id => {
        const source = state.experiences.find(entry => entry.id === id); if (!source) return;
        const link = make("button", source.title + " ↗", "text-button"); link.type = "button";
        link.addEventListener("click", async () => { setLibraryView("experiences"); await selectExperience(id, true); }); links.append(link);
      });
      if (links.childElementCount) { links.prepend(make("span", "Based on", "small")); card.append(links); }
      if (type === "origin" && item.status === "kept") {
        const choose = make("button", "Use this origin", "text-button"); choose.type = "button";
        choose.addEventListener("click", () => { el("context-origin").value = item.id; renderArtifacts("origins", state.origins, "origin"); updateControls(); el("context-audience").focus(); });
        card.append(choose);
      }
      if (item.status === "needs_review") card.append(make("p", "This version stays in your record but won’t be used for new drafts. Generate a fresh version from the updated material.", "small"));
      if ((type === "origin" || type === "anecdote") && item.status === "kept") {
        const prepare = make("button", "Bring this story into networking prep ↗", "button secondary compact"); prepare.type = "button"; prepare.dataset.prepareStory = "true";
        prepare.addEventListener("click", () => prepareFromStory(item)); card.append(prepare);
      }
      container.append(card);
    });
  }
  function prepareFromStory(item) {
    if (busy || needsRecovery || serverWorking || state.pending || state.import_review?.length || item.status !== "kept") return;
    prepStoryId = item.id; networkingSelectionMode = "manual";
    // Keep story wording as a reference; only currently matching source quotes enter generation.
    (item.evidence || []).forEach(ref => {
      const snapshot = sourceText(ref.source_id), key = detailKey(ref), id = ref.source_id.split(":")[0];
      if (!snapshot.includes(ref.quote) || chosenDetails.has(key) || chosenDetails.size >= 12) return;
      if ([...chosenDetails.values()].filter(detail => detail.source_id.startsWith(id + ":")).length >= 3) return;
      chosenDetails.set(key, { source_id: ref.source_id, quote: ref.quote, label: "Supporting words", sourceSnapshot: snapshot });
    });
    networkingDirty = true; renderSelections(); renderCanvas(); renderInspectorFacets(); setView("networking", true); updateControls();
    announce("The saved story is available for reference. Its matching source quotations were added within your selection limits.");
  }
  function renderInspectorFacets() {
    const container = el("inspector-facets"); container.replaceChildren();
    const item = state?.experiences.find(entry => entry.id === selectedId); if (!item) return;
    const { points, notes } = detailSections(item), expanded = expandedInspector.has(item.id);
    const heading = make("div", undefined, "talking-points-heading");
    heading.append(make("h4", "Talking points"), make("span", `${points.length} available`, "small"));
    container.append(heading, make("p", "Networking prep suggests a starting selection. You can change it here.", "small talking-points-intro"));
    const visible = expanded ? points : points.filter((point, index) => index < 4 || chosenDetails.has(detailKey(point)));
    const groups = new Map();
    visible.forEach(detail => {
      if (!groups.has(detail.label)) {
        const group = make("fieldset", undefined, "talking-point-group");
        group.append(make("legend", detail.label)); groups.set(detail.label, group); container.append(group);
      }
      const label = make("label", undefined, "experience-facet" + (matchesLens(detail.quote) ? " facet-match" : ""));
      const input = make("input"); input.type = "checkbox"; input.dataset.detailChoice = "true"; input.checked = chosenDetails.has(detailKey(detail));
      input.addEventListener("change", () => chooseDetail(detail, input.checked));
      label.append(input, make("span", detail.quote)); groups.get(detail.label).append(label);
    });
    if (!points.length) container.append(make("p", "No talking points yet. Use Edit or go deeper to describe what you did.", "small"));
    if (points.length > 4) {
      const more = make("button", expanded ? "Show fewer talking points" : `Show all ${points.length} talking points`, "text-button facet-more"); more.type = "button";
      more.addEventListener("click", () => { if (expanded) expandedInspector.delete(item.id); else expandedInspector.add(item.id); renderInspectorFacets(); updateControls(); });
      container.append(more);
    }
    if (notes.length) {
      const review = make("details", undefined, "talking-point-notes"); review.open = openReviewNotes.has(item.id);
      review.append(make("summary", `Source notes & items to review (${notes.length})`));
      review.append(make("p", "These stay in your experience record and aren’t suggested as conversation points.", "small"));
      const list = make("ul"); notes.forEach(note => list.append(make("li", note.quote))); review.append(list);
      review.addEventListener("toggle", () => { if (!review.isConnected) return; if (review.open) openReviewNotes.add(item.id); else openReviewNotes.delete(item.id); });
      container.append(review);
    }
    const related = el("inspector-related"); related.replaceChildren();
    [["origins", "Origin story"], ["anecdotes", "Anecdote"]].forEach(([collection, label]) => {
      state[collection].filter(story => story.experience_id === item.id || story.evidence?.some(ref => ref.source_id.startsWith(item.id + ":"))).forEach(story => {
        const link = make("button", `${label}: ${story.title} ↗`, "text-button"); link.type = "button";
        link.addEventListener("click", () => setLibraryView(collection, true)); related.append(link);
      });
    });
  }
  function renderExperience() {
    const item = state.experiences.find(experience => experience.id === selectedId);
    show("empty-experiences", !state.experiences.length); show("experience-display", Boolean(item));
    if (!item) return;
    text("experience-title", item.title); text("experience-details", item.details);
    const source = el("experience-source"); source.replaceChildren();
    if (item.origin === "document" && item.evidence) {
      source.append(make("p", item.user_edited ? "Reviewed PDF experience · summary edited by you" : "Reviewed PDF experience"));
      const details = make("details"); details.append(make("summary", `Original supporting text · page ${item.evidence.page}`), make("blockquote", item.evidence.text)); source.append(details);
    } else source.append(make("p", state.mode === "sample" ? "Fictional example" : "Your own description"));
    const reflections = el("reflection-summary"); reflections.replaceChildren();
    Object.entries(reflectionLabels).forEach(([key, label]) => {
      if (!item.reflection?.[key]) return;
      const section = make("div"); section.append(make("h4", label), make("p", item.reflection[key])); reflections.append(section);
    });
    renderInspectorFacets();
  }
  function renderImport() {
    const cards = state?.import_review || []; show("import-panel", cards.length > 0);
    const container = el("import-cards"); container.replaceChildren();
    text("import-description", state?.import_document ? `Suggested experiences from ${state.import_document}` : "Suggested experiences from your document");
    cards.forEach((card, index) => {
      const article = make("article", undefined, "import-card"); article.dataset.cardId = card.id;
      if (card.source_fallback) {
        article.append(make("p", "Original résumé text · review needed", "badge stale"));
        article.append(make("p", "We couldn't verify a number or date in the AI summary, so we've replaced it with your original résumé text. Review it, give it a useful name, then select Keep this experience if you want it on your canvas.", "small"));
        if ((card.evidence?.text || "").trim() !== card.details) article.append(make("p", "The editable text shows the beginning of this passage. The full source quotation is below; include any important context when editing.", "small"));
      }
      const check = make("input"); check.type = "checkbox"; check.checked = !card.source_fallback; check.dataset.field = "include";
      const label = make("label", undefined, "check-label"); label.append(check, make("span", "Keep this experience")); article.append(label);
      [["title", "A short name", 120], ["details", card.source_fallback ? "Original résumé excerpt — edit if needed" : "Experience summary", 600]].forEach(([field, labelText, maximum]) => {
        const id = `import-${index}-${field}`, label = make("label", labelText), input = make(field === "title" ? "input" : "textarea");
        label.htmlFor = id; input.id = id; input.maxLength = maximum; input.dataset.field = field; input.value = card[field] || "";
        if (field === "title") input.type = "text"; else input.rows = 3;
        article.append(label, input);
      });
      const details = make("details", undefined, "evidence"); details.open = Boolean(card.source_fallback); details.append(make("summary", `Check the source · page ${card.evidence?.page || "?"}`), make("blockquote", card.evidence?.text || "")); article.append(details); container.append(article);
    });
  }
  function renderReview() {
    const pending = state?.pending; show("review-panel", Boolean(pending));
    if (!pending) return;
    text("review-kind", kinds[pending.kind] || "Draft");
    el("review-name").value = pending.title || ""; el("review-text").value = pending.text || "";
    el("review-angle").value = pending.angle || ""; el("review-question").value = pending.question || "";
    show("review-adaptation", pending.kind === "adaptation");
    const networking = pending.kind === "networking", resume = pending.kind === "resume";
    el(resume ? "resume-review-dock" : networking ? "networking-review-dock" : "canvas-review-dock").append(el("review-panel"));
    show("review-networking", networking); text("review-text-label", resume ? "Your résumé or clinical CV — edit before keeping" : networking ? "Your introduction" : "Wording");
    text("review-title", resume ? "Review your document." : "Does this sound like you?");
    el("review-panel").classList.toggle("resume-review", resume);
    el("review-text").maxLength = resume ? 9000 : networking ? 1200 : 2000;
    el("review-text").rows = resume ? 24 : 6;
    el("review-story").value = pending.story || ""; el("review-questions").value = (pending.questions || []).join("\n");
    el("review-evidence").replaceChildren(evidenceNode(pending.evidence));
    renderHighlightReview(pending);
  }
  function renderHighlightReview(pending) {
    const section = el("review-networking-highlights"); section.replaceChildren();
    section.hidden = !Array.isArray(pending.highlights); if (section.hidden) return;
    section.append(make("h3", "Your résumé for this setting"), make("span", pending.lens || "Your audience", "highlight-lens"), make("p", "Draw on different experiences as the conversation develops. Edit the talking points or leave out a card before keeping your brief.", "small"));
    const omitted = pending.omitted_highlight_count;
    if (Number.isInteger(omitted) && omitted > 0 && omitted <= 6) {
      const notice = make("p", `${omitted === 1 ? "One suggestion was" : `${omitted} suggestions were`} left out because a number did not match its supporting text. The remaining suggestions are below; your saved experiences are unchanged.`, "highlight-review-notice small");
      notice.setAttribute("role", "status"); section.append(notice);
    }
    pending.highlights.forEach((highlight, index) => {
      const experience = state.experiences.find(entry => entry.id === highlight.experience_id);
      const card = make("fieldset", undefined, "experience-highlight highlight-review"); card.dataset.highlightIndex = String(index);
      card.append(make("legend", experience?.title || "Experience"));
      const checkLabel = make("label", undefined, "check-label"), check = make("input"); check.type = "checkbox"; check.checked = true; check.dataset.highlightField = "include";
      checkLabel.append(check, make("span", "Keep these talking points")); card.append(checkLabel);
      const angleLabel = make("label", "Angle for this setting"), angle = make("textarea"); angle.id = `highlight-${index}-angle`; angleLabel.htmlFor = angle.id; angle.rows = 2; angle.maxLength = 400; angle.value = highlight.angle; angle.dataset.highlightField = "angle";
      const pointsLabel = make("label", "Talking points · one per line"), points = make("textarea"); points.id = `highlight-${index}-points`; pointsLabel.htmlFor = points.id; points.rows = 4; points.maxLength = 1002; points.value = highlight.talking_points.join("\n"); points.dataset.highlightField = "points";
      card.append(angleLabel, angle, pointsLabel, points);
      const source = make("details", undefined, "evidence"); source.append(make("summary", "Original supporting text"), evidenceNode(highlight.evidence)); card.append(source); section.append(card);
    });
  }
  function render() {
    document.body.classList.toggle("has-library", Boolean(state));
    show("studio-body", Boolean(config)); show("loading", !config); show("welcome", !state); show("library", Boolean(state)); show("legacy-warning", legacyPresent);
    if (!state) { updateControls(); return; }
    show("sample-note", state.mode === "sample"); show("ai-unavailable", state.mode !== "sample" && !config.live_ready);
    text("mode-label", state.mode === "sample" ? "FICTIONAL STORY LIBRARY" : "YOUR STORY LIBRARY");
    text("core-text", state.core?.text || "What connects your experiences, interests, and direction? Start with an experience; let the thread emerge.");
    text("core-status", state.core?.status === "needs_review" ? "Review needed" : state.core ? "Kept by you" : "To discover");
    renderExperience(); renderImport(); renderReview(); renderCanvas(); renderSelections(); renderNetworking(); renderResumes(); renderProgress(); setView(activeView);
    const previous = el("context-origin").value, picker = el("context-origin"); picker.replaceChildren();
    const validOrigins = (state.origins || []).filter(item => item.status === "kept");
    if (!validOrigins.length) { const option = make("option", "Keep an origin story first"); option.value = ""; picker.append(option); }
    validOrigins.forEach(item => { const option = make("option", item.title); option.value = item.id; picker.append(option); });
    if (validOrigins.some(item => item.id === previous)) picker.value = previous;
    renderArtifacts("origins", state.origins, "origin"); renderArtifacts("anecdotes", state.anecdotes, "anecdote"); renderArtifacts("adaptations", state.adaptations, "adaptation");
    renderLibraryView();
    updateControls();
  }
  async function begin(mode, after) {
    if (busy || needsRecovery || serverWorking) return;
    if (legacyPresent || state) {
      if (!(await confirmInPage("Starting a new library replaces this session’s saved work. Export it first if you want to keep a copy. Unsaved typing will also be cleared.", "Start new library"))) return;
    }
    let started = false;
    await perform(async () => {
      acceptState(await request("/api/studio/start", { version, mode, replace: Boolean(legacyPresent || state) }), "Your library is ready.");
      clearPrep(); render();
      el("context-audience").value = ""; el("context-purpose").value = ""; contextDirty = false;
      started = true;
    }, "Opening your library…");
    if (started && after) after();
  }
  function openExperience(item = null) {
    editingId = item?.id || null;
    el("experience-name").value = item?.title || ""; el("experience-description").value = item?.details || "";
    Object.keys(reflectionLabels).forEach(key => { el(`reflection-${key}`).value = item?.reflection?.[key] || ""; });
    el("reflection-fields").open = false; experienceDirty = false;
    libraryView = "experiences"; showAll = true; setView("canvas"); renderCanvas();
    show("experience-form", true); show("edit-warning", Boolean(item));
    el("experience-name").focus(); updateControls();
  }
  async function generate(kind) {
    if (busy || needsRecovery || serverWorking || !state || !(await discardUnsaved())) return;
    const data = { version, kind };
    if (kind === "origin" || kind === "anecdote") {
      const collection = kind === "origin" ? state.origins : state.anecdotes;
      if (collection.some(item => item.experience_id === selectedId) && !(await confirmInPage("You already have an " + (kind === "origin" ? "origin story" : "anecdote") + " for this experience. You can review a new draft first. Keeping it will replace the earlier version; export your library first if you want both.", "Draft a new version"))) return;
      data.experience_id = selectedId;
    }
    if (kind === "adaptation") {
      data.origin_id = el("context-origin").value;
      data.context = { audience: el("context-audience").value.trim(), setting: el("context-setting").value, purpose: el("context-purpose").value.trim() };
    }
    if (kind === "networking") {
      if (!chosenDetails.size) { displayError("Enter your audience for suggestions, or add a detail from your canvas."); return; }
      data.context = { audience: el("networking-audience").value.trim(), setting: el("networking-setting").value.trim(), purpose: el("networking-purpose").value.trim() };
      data.selections = [...chosenDetails.values()].map(({ source_id, quote }) => ({ source_id, quote }));
      if (!el("networking-lens").value.trim()) networkingLensMode = "automatic";
      updateNetworkingLens(); data.include_highlights = true; data.lens = el("networking-lens").value.trim();
    }
    if (kind === "resume") {
      if (!resumeExperiences.size) { displayError("Choose at least one experience for this résumé."); return; }
      data.profile = resumeProfile(); data.target = el("resume-target").value.trim(); data.experience_ids = [...resumeExperiences];
    }
    await perform(async () => {
      track("draft_requested", kind);
      acceptState(await request("/api/studio/generate", data), "Your draft is ready to review.");
      el("review-panel").scrollIntoView({ behavior: "auto", block: "start" }); el("review-text").focus();
    }, state.mode === "sample" ? "Preparing the fictional draft…" : "Connecting your words into a draft. You’ll review it before keeping it…");
  }
  async function chooseUpload() {
    if (busy || needsRecovery || serverWorking || !(await discardUnsaved())) return;
    if (!state) await begin("live", () => { el("pdf-file").value = ""; el("pdf-file").click(); });
    else { el("pdf-file").value = ""; el("pdf-file").click(); }
  }
  async function loadSaved() {
    if (dirty() && !(await confirmInPage("Reloading saved progress will replace unsaved typing with the last server version. Copy any text you want to keep before continuing.", "Reload saved library"))) return;
    await perform(async () => {
      if (!config) config = await request("/api/studio/config");
      const saved = await request("/api/studio/state");
      state = saved.state; version = saved.current_version; legacyPresent = saved.legacy_present; serverWorking = Boolean(saved.working); needsRecovery = false;
      experienceDirty = coreDirty = reviewDirty = importDirty = false; show("experience-form", false); show("core-form", false);
      syncSelections();
      restorePendingPrep();
      if (state && !state.experiences.some(item => item.id === selectedId)) selectedId = state.experiences[0]?.id || null;
      render();
      if (serverWorking) displayError("Your previous request is still running. Check saved progress again shortly; no new AI request has been sent.");
      else announce("Saved progress reloaded.");
    }, "Reloading saved progress…");
  }

  el("start-own").addEventListener("click", () => begin("live", () => openExperience()));
  el("start-sample").addEventListener("click", () => begin("sample"));
  el("start-upload").addEventListener("click", chooseUpload); el("upload").addEventListener("click", chooseUpload);
  el("recover").addEventListener("click", loadSaved);
  el("new-experience").addEventListener("click", async () => { if (await discardUnsaved()) openExperience(); });
  el("edit-experience").addEventListener("click", async () => { if (await discardUnsaved()) openExperience(state.experiences.find(item => item.id === selectedId)); });
  el("cancel-experience").addEventListener("click", async () => { if (experienceDirty && !(await confirmInPage("Discard the unsaved changes to this experience?", "Discard changes"))) return; experienceDirty = false; show("experience-form", false); updateControls(); });
  el("experience-form").addEventListener("input", () => { experienceDirty = true; });
  el("experience-form").addEventListener("submit", async event => {
    event.preventDefault();
    const data = { version, title: el("experience-name").value.trim(), details: el("experience-description").value.trim(), reflection: Object.fromEntries(Object.keys(reflectionLabels).map(key => [key, el(`reflection-${key}`).value.trim()])) };
    if (editingId) data.id = editingId;
    const hasDependentStories = editingId && (state.core || [...state.origins, ...state.anecdotes, ...state.adaptations, ...(state.networking || []), ...(state.resumes || [])].some(item => item.experience_id === editingId || item.experience_ids?.includes(editingId) || item.evidence?.some(ref => ref.source_id.startsWith(editingId + ":")) || item.selections?.some(ref => ref.source_id.startsWith(editingId + ":"))));
    if (experienceDirty && hasDependentStories && !(await confirmInPage("Saving this changed experience marks its related stories for review. Earlier wording stays in your record, but new drafts will use the updated material.", "Save and mark for review"))) return;
    await perform(async () => {
      const next = await request("/api/studio/experience", data);
      selectedId = editingId || next.experiences[next.experiences.length - 1]?.id;
      acceptState(next); track("experience_saved");
    });
  });
  el("write-core").addEventListener("click", async () => { if (!(await discardUnsaved())) return; setLibraryView("core"); el("core-input").value = state.core?.text || ""; coreDirty = false; show("core-form", true); el("core-input").focus(); });
  el("core-input").addEventListener("input", () => { coreDirty = true; });
  el("cancel-core").addEventListener("click", async () => { if (coreDirty && !(await confirmInPage("Discard the unsaved core narrative wording?", "Discard changes"))) return; coreDirty = false; show("core-form", false); });
  el("core-form").addEventListener("submit", async event => { event.preventDefault(); await perform(async () => { acceptState(await request("/api/studio/core", { version, text: el("core-input").value.trim() })); track("core_saved"); }); });
  el("draft-core").addEventListener("click", () => generate("core"));
  el("draft-origin").addEventListener("click", () => generate("origin"));
  el("draft-anecdote").addEventListener("click", () => generate("anecdote"));
  el("context-form").addEventListener("input", () => { contextDirty = true; updateControls(); });
  document.querySelectorAll("[data-audience]").forEach(button => button.addEventListener("click", () => {
    el("context-audience").value = button.dataset.audience;
    if (button.textContent === "LinkedIn") el("context-setting").value = "LinkedIn profile";
    contextDirty = true; updateControls();
  }));
  el("import-form").addEventListener("input", () => { importDirty = true; });
  el("context-origin").addEventListener("change", () => { renderArtifacts("origins", state.origins, "origin"); updateControls(); });
  el("context-form").addEventListener("submit", event => { event.preventDefault(); generate("adaptation"); });
  el("review-form").addEventListener("input", () => { reviewDirty = true; });
  el("review-form").addEventListener("submit", async event => {
    event.preventDefault(); const kind = state.pending.kind, data = { version, decision: "keep" };
    if (state.mode !== "sample") {
      data.title = el("review-name").value.trim(); data.text = el("review-text").value.trim();
      if (kind === "networking") {
        data.story = el("review-story").value.trim();
        data.questions = el("review-questions").value.split("\n").map(line => line.trim()).filter(Boolean);
        if (!data.questions.length || data.questions.length > 3 || data.questions.some(question => question.length > 300)) { displayError("Keep one to three questions, each no longer than 300 characters."); return; }
        if (Array.isArray(state.pending.highlights)) {
          data.highlights = [];
          for (const card of el("review-networking-highlights").querySelectorAll('[data-highlight-index]')) {
            if (!card.querySelector('[data-highlight-field="include"]').checked) continue;
            const original = state.pending.highlights[Number(card.dataset.highlightIndex)];
            const angle = card.querySelector('[data-highlight-field="angle"]').value.trim();
            const talking_points = card.querySelector('[data-highlight-field="points"]').value.split("\n").map(line => line.trim()).filter(Boolean);
            if (!angle || !talking_points.length || talking_points.length > 2 || talking_points.some(point => point.length > 500)) { displayError("For each experience, add an angle and one or two talking points, up to 500 characters each."); return; }
            data.highlights.push({ ...original, angle, talking_points });
          }
        }
      }
      if (kind === "adaptation") { data.angle = el("review-angle").value.trim(); data.question = el("review-question").value.trim(); }
    }
    await perform(async () => { acceptState(await request("/api/studio/review", data), "Version kept. You can use it in your story library."); track("draft_reviewed", kind); });
  });
  el("omit-draft").addEventListener("click", async () => { const kind = state.pending.kind; if (reviewDirty && !(await confirmInPage("Leave out this draft and your unsaved edits? Your experiences stay in the library.", "Leave out draft"))) return; await perform(async () => { acceptState(await request("/api/studio/review", { version, decision: "omit" })); track("draft_reviewed", kind); }); });
  el("pdf-file").addEventListener("change", async () => {
    const file = el("pdf-file").files[0]; if (!file) return;
    if (file.size > (config?.document_limits?.max_bytes || 5 * 1024 * 1024) || !file.name.toLowerCase().endsWith(".pdf")) { displayError("Choose one PDF up to 5 MB with selectable text, or add an experience yourself."); return; }
    const form = new FormData(); form.append("file", file); form.append("version", String(version));
    await perform(async () => { acceptState(await request("/api/studio/documents", form, true), "Review the suggested experiences before adding them."); el("import-panel").scrollIntoView({ behavior: "auto", block: "start" }); }, "Reading your PDF and finding experience cards to review…");
  });
  el("import-form").addEventListener("submit", async event => {
    event.preventDefault();
    const cards = [...el("import-cards").querySelectorAll(".import-card")].map(card => ({ id: card.dataset.cardId, include: card.querySelector('[data-field="include"]').checked, title: card.querySelector('[data-field="title"]').value.trim(), details: card.querySelector('[data-field="details"]').value.trim() }));
    await perform(async () => { acceptState(await request("/api/studio/documents/review", { version, cards })); track("import_reviewed"); });
  });
  ["start-restore", "restore"].forEach(id => el(id).addEventListener("click", () => { el("restore-file").value = ""; el("restore-file").click(); }));
  el("restore-file").addEventListener("change", async () => {
    const file = el("restore-file").files[0]; if (!file) return;
    if (file.size > 200000) { displayError("Choose a story-library export up to 200 KB."); return; }
    let payload;
    try { payload = JSON.parse(await file.text()); } catch (_) { displayError("That file is not readable JSON. Choose a story-library export."); return; }
    if (payload?.format !== "ai-coach-story-studio-v1") { displayError("Choose a Career Atlas library export (earlier Story Studio library exports also work). Earlier workshop exports are reference records and cannot be restored here."); return; }
    if ((state || legacyPresent || dirty()) && !(await confirmInPage("Restoring this file replaces the current session’s library and any unsaved typing. Export your current library first if you want to keep it.", "Restore this library"))) return;
    await perform(async () => { const next = await request("/api/studio/restore", { version, payload, replace: Boolean(state || legacyPresent) }); clearPrep(); acceptState(next); track("restored"); }, "Checking and restoring your library…");
  });
  el("export").addEventListener("click", async event => {
    if (el("export").getAttribute("aria-disabled") === "true") { event.preventDefault(); return; }
    if (dirty() || state?.pending) { event.preventDefault(); if (await confirmInPage("This export contains kept experiences and stories. Unsaved typing and the draft awaiting review are left out. Export the kept library?", "Export kept library")) { track("exported"); window.location.assign("/api/studio/export"); } }
    else track("exported");
  });
  el("reset").addEventListener("click", async () => {
    if (!(await confirmInPage("Starting over clears this session’s library. Export it first to keep a copy you can restore. This will also clear unsaved typing.", "Start over"))) return;
    await perform(async () => { await request("/api/reset", {}); state = null; selectedId = null; clearPrep(); experienceDirty = coreDirty = reviewDirty = importDirty = false; const saved = await request("/api/studio/state"); version = saved.current_version; legacyPresent = saved.legacy_present; needsRecovery = serverWorking = false; contextDirty = false; el("context-audience").value = ""; el("context-purpose").value = ""; render(); announce("Ready for a new library."); });
  });
  ["nav-canvas", "back-to-canvas", "resume-back-to-canvas"].forEach(id => el(id).addEventListener("click", () => { setLibraryView("map"); setView("canvas"); el("map-overview").scrollIntoView({block:"start"}); }));
  el("edit-networking-selection").addEventListener("click", () => { setLibraryView("experiences", true); });
  document.querySelectorAll("[data-library-view]").forEach(button => button.addEventListener("click", () => setLibraryView(button.dataset.libraryView)));
  el("map-view-all").addEventListener("click", () => setLibraryView("experiences", true));
  el("clear-prep-story").addEventListener("click", () => { prepStoryId = null; renderLibraryView(); });
  ["nav-networking", "canvas-networking", "tool-networking"].forEach(id => el(id).addEventListener("click", () => { renderSelections(); setView("networking", true); }));
  el("suggest-networking-details").addEventListener("click", () => suggestNetworkingDetails(true));
  el("networking-form").addEventListener("input", event => {
    if (!["networking-audience", "networking-setting", "networking-purpose", "networking-lens"].includes(event.target.id)) return;
    if (event.target.id === "networking-lens") networkingLensMode = "manual";
    networkingDirty = true; updateNetworkingLens(); suggestNetworkingDetails(); updateControls();
  });
  el("reset-networking-lens").addEventListener("click", () => { networkingLensMode = "automatic"; networkingDirty = true; updateNetworkingLens(); suggestNetworkingDetails(); updateControls(); });
  el("networking-form").addEventListener("submit", event => { event.preventDefault(); generate("networking"); });
  ["nav-resume", "tool-resume"].forEach(id => el(id).addEventListener("click", () => { renderResumeChoices(); setView("resume", true); updateControls(); }));
  el("resume-form").addEventListener("input", () => { resumeDirty = true; renderResumeSummary(); renderMap(); updateControls(); });
  el("resume-form").addEventListener("submit", event => { event.preventDefault(); generate("resume"); });
  el("resume-select-all").addEventListener("click", () => { (state?.experiences || []).forEach(item => resumeExperiences.add(item.id)); resumeDirty = true; renderResumeChoices(); renderMap(); updateControls(); });
  el("resume-clear").addEventListener("click", () => { resumeExperiences.clear(); resumeDirty = true; renderResumeChoices(); renderMap(); updateControls(); });
  el("resume-artifacts").addEventListener("click", event => { if (event.target.closest('[data-resume-export][aria-disabled="true"]')) event.preventDefault(); });
  el("role-filter").addEventListener("input", () => { renderCanvas(); renderInspectorFacets(); updateControls(); });
  document.querySelectorAll("[data-lens]").forEach(button => button.addEventListener("click", () => {
    activeLens = button.dataset.lens; el("role-filter").value = "";
    document.querySelectorAll("[data-lens]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    renderCanvas(); renderInspectorFacets(); updateControls();
  }));
  el("show-all-experiences").addEventListener("click", () => { showAll = !showAll; renderCanvas(); updateControls(); });
  el("toggle-resume").addEventListener("click", () => { resumeView = !resumeView; setLibraryView("experiences"); renderCanvas(); updateControls(); });
  el("next-step-action").addEventListener("click", async () => {
    const action = el("next-step-action").dataset.nextAction;
    if (action === "add") { if (await discardUnsaved()) openExperience(); }
    else if (action === "import") el("import-panel").scrollIntoView({ block: "start" });
    else if (action === "review") { setView(state.pending?.kind === "resume" ? "resume" : state.pending?.kind === "networking" ? "networking" : "canvas"); el("review-panel").scrollIntoView({ block: "start" }); }
    else if (action === "resume") { setView("resume"); el("resume-form").scrollIntoView({block:"start"}); }
    else if (action === "core") { setLibraryView("core"); setView("canvas"); el("core-panel").scrollIntoView({block:"start"}); }
    else setView("networking", true);
  });
  window.addEventListener("beforeunload", event => { if (dirty() || busy) { event.preventDefault(); event.returnValue = ""; } });
  loadSaved();
})();
