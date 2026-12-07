/* Local, editable evidence suggestions. No generation, storage, or network calls. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CareerAtlasSuggestions = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const ignored = new Set(("a an and are as at be by for from have how i in into is it me my of on or our the their them they this to we what with you your " +
    "about also can could want would like learn learning meet meeting network networking event events conference conferences conversation conversations " +
    "people person professionals professional role roles opportunity opportunities discuss talk talking prepare preparation experience experiences career careers").split(" "));
  const domains = [
    {
      context: /\b(ortho\w*|orthopa\w*|medicin\w*|clinical|surge\w*|surg\w*|residen\w*|doctor\w*|physician\w*|patient\w*|hospital\w*)\b/,
      words: /\b(ortho\w*|orthopa\w*|medicin\w*|medical|clinical|surge\w*|surg\w*|residen\w*|doctor\w*|physician\w*|patient\w*|hospital\w*|musculoskeletal|rotation\w*)\b/g
    },
    {
      context: /\b(medtech|med\s+tech|medical\s+(?:device|technology)|device\w*|product\w*|customer\s+discovery|digital\s+health|user\s+research)\b/,
      words: /\b(medtech|med\s+tech|device\w*|product\w*|prototype\w*|design\w*|customer\w*|discovery|user\w*|technolog\w*|innovation|engineer\w*|commercial\w*|hackathon|digital\s+health)\b/g
    },
    {
      context: /\b(business|invest\w*|venture|capital|financ\w*|mba|entrepreneur\w*|startup\w*)\b/,
      words: /\b(business|invest\w*|venture|capital|financ\w*|mba|entrepreneur\w*|startup\w*|market\w*|strateg\w*|budget\w*|fund\w*|economic\w*|commercial\w*|pitch\w*)\b/g
    }
  ];
  function normalized(value) {
    return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }
  function tokens(value) {
    return new Set((normalized(value).match(/[a-z0-9]+/g) || []).filter(word => word.length > 2 && !ignored.has(word)));
  }
  function reviewNote(value) {
    const words = value.trim();
    return /^(?:source\s*:|dates?\s+as\s+listed\b|to\s+confirm\b|mapped\s+from\s+(?:the\s+)?(?:cv|r[ée]sum[ée])\s+for\s+review\b)/i.test(words) ||
      /^(?:present|current|dates?|role|responsibilities|contribution|ownership)\s+(?:requires?|needs?)\s+(?:confirmation|verification)\b/i.test(words) ||
      /^(?:grant amount|funder|award recipient|individual contribution)\b.*\b(?:unstated|unspecified|not specified|not stated)\b/i.test(words) ||
      /^(?:regulatory exploration|early commercialization (?:efforts|support))\s+(?:does|do)\s+not\s+establish\b/i.test(words);
  }
  function metadata(candidate) {
    return candidate.metadata === true || reviewNote(candidate.quote) ||
      /^(?:source|source metadata|dates as listed|to confirm)$/i.test((candidate.label || "").trim());
  }
  function partitionDetails(item, reflectionLabels = {}) {
    const points = [], notes = [], seen = new Set();
    if (!item || typeof item.id !== "string") return { points, notes };
    const fields = [["details", "Experience", item.details], ...Object.entries(reflectionLabels).map(([field, label]) => [field, label, item.reflection?.[field]])];
    fields.forEach(([field, label, value]) => {
      if (typeof value !== "string") return;
      // Classify a whole source line before splitting. A qualification on the
      // same line stays attached to its claim rather than becoming a new choice.
      value.split(/\r?\n/u).forEach(line => {
        let rest = line.trim();
        const note = reviewNote(rest);
        while (rest) {
          let end = rest.length;
          if (end > 1100) {
            end = rest.lastIndexOf(" ", 1100);
            if (end < 1) end = 1100;
          }
          const quote = rest.slice(0, end).trim();
          rest = rest.slice(end).trim();
          if (!quote || seen.has(quote)) continue;
          seen.add(quote);
          const detail = { source_id: item.id + ":" + field, quote, label };
          (note || quote.split(/\s+/u).length < 3 ? notes : points).push(detail);
        }
      });
    });
    return { points, notes };
  }
  function inferLens(context) {
    const value = normalized(context);
    if (domains[1].context.test(value)) return "Medtech & industry";
    if (domains[2].context.test(value)) return "Business & investing";
    if (domains[0].context.test(value) || /\bmedical\b/.test(value)) return "Medicine & clinical practice";
    return "Professional background";
  }
  function relevanceScorer(context) {
    const value = normalized(context), terms = tokens(value);
    const active = domains.filter(domain => domain.context.test(value));
    return (candidate, title) => {
      const quote = normalized(candidate.quote), heading = normalized(title);
      const quoteTerms = tokens(quote), titleTerms = tokens(heading);
      let score = 0;
      terms.forEach(term => { if (quoteTerms.has(term)) score += 3; else if (titleTerms.has(term)) score += 1; });
      active.forEach(domain => {
        score += Math.min(4, new Set(quote.match(domain.words) || []).size) * 2;
        if (heading.match(domain.words)) score += 1;
      });
      return score;
    };
  }
  function libraryHighlights(experiences, context, lens = "") {
    const scoreContext = relevanceScorer(context);
    const focused = Boolean(String(lens || "").trim()) && normalized(lens).trim() !== "professional background";
    const scoreLens = focused ? relevanceScorer(lens) : scoreContext;
    const labels = { situation: "The situation", action: "Your contribution", outcome: "What happened", learning: "What it meant to you" };
    const seen = new Set(), groups = [];
    (Array.isArray(experiences) ? experiences : []).forEach((experience, index) => {
      if (!experience || typeof experience.id !== "string" || !experience.id.trim() || seen.has(experience.id)) return;
      seen.add(experience.id);
      const title = typeof experience.title === "string" ? experience.title : "Experience";
      const points = partitionDetails(experience, labels).points.map((point, order) => ({
        point, order, focus: scoreLens(point, title), context: scoreContext(point, title)
      })).filter(item => item.focus > 0).sort((a, b) => b.focus - a.focus || b.context - a.context || a.order - b.order).slice(0, 2);
      if (!points.length) return;
      groups.push({ index, focus: points[0].focus, context: points[0].context,
        group: { experience_id: experience.id, title, points: points.map(item => item.point) } });
    });
    // The chosen lens controls relevance; context only orders equally relevant results.
    // Scan the complete library before limiting the visible set. No arbitrary fallback.
    return groups.sort((a, b) => b.focus - a.focus || b.context - a.context || a.index - b.index).slice(0, 6).map(item => item.group);
  }
  function suggestDetails(candidates, context) {
    const contextText = normalized(context), terms = tokens(contextText);
    const active = domains.filter(domain => domain.context.test(contextText));
    const seen = new Set(), ranked = [];
    (Array.isArray(candidates) ? candidates : []).forEach((candidate, index) => {
      if (!candidate || typeof candidate.source_id !== "string" || typeof candidate.quote !== "string" || !candidate.quote.trim()) return;
      const experience = candidate.source_id.split(":")[0];
      if (!experience.trim() || !candidate.source_id.includes(":")) return;
      const key = candidate.source_id + "\u0000" + candidate.quote;
      if (seen.has(key)) return;
      seen.add(key);
      const quote = normalized(candidate.quote), title = normalized(candidate.title);
      const quoteTerms = tokens(quote), titleTerms = tokens(title);
      let relevance = 0;
      terms.forEach(term => { if (quoteTerms.has(term)) relevance += 3; else if (titleTerms.has(term)) relevance += 1; });
      active.forEach(domain => {
        relevance += Math.min(4, new Set(quote.match(domain.words) || []).size) * 2;
        if (title.match(domain.words)) relevance += 1;
      });
      ranked.push({ candidate, experience, index, relevance, metadata: metadata(candidate) });
    });
    // Review notes stay available separately; never suggest them as talking points.
    const pool = ranked.filter(item => !item.metadata);
    const matching = pool.filter(item => item.relevance > 0);
    const matched = matching.length > 0;
    const ordered = (matched ? matching : pool).slice().sort((a, b) => b.relevance - a.relevance || a.index - b.index);
    const groups = new Map();
    ordered.forEach(item => {
      if (!groups.has(item.experience)) groups.set(item.experience, []);
      groups.get(item.experience).push(item);
    });
    const relevantExperiences = [...groups.values()].slice(0, 3), result = [];
    // Round-robin gives distinct experiences a voice before adding more detail.
    for (let round = 0; round < (matched ? 3 : 1); round += 1) {
      for (const group of relevantExperiences) {
        if (group[round]) result.push(group[round].candidate);
        if (result.length >= (matched ? 6 : 3)) return result;
      }
    }
    return result;
  }
  return Object.freeze({ suggestDetails, partitionDetails, inferLens, libraryHighlights });
});
