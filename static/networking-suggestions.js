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
  function metadata(candidate) {
    return /^(?:source\s*:|dates?\s+as\s+listed\b|to\s+confirm\b)/i.test(candidate.quote.trim()) ||
      /^(?:source|source metadata|dates as listed|to confirm)$/i.test((candidate.label || "").trim());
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
    // Prefer usable prose to copied bookkeeping, without changing any quotation.
    const factual = ranked.filter(item => !item.metadata);
    const pool = factual.length ? factual : ranked;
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
  return Object.freeze({ suggestDetails });
});
