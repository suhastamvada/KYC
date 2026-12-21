/* Merge GitHub Discussion tallies with repository-hosted proposals.
   A static proposal drops out once a Discussion with the same title exists,
   so the Discussion becomes the single card and keeps the full text. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.kycMergeProposals = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function normalizeTitle(title) {
    return String(title || "")
      .trim()
      .replace(/^\[proposal\]\s*/i, "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function emptyAmendments() {
    return { total: 0, amendments: 0, objections: 0 };
  }

  function materializeStatic(source, prior, extra) {
    var record = {
      id: source.id,
      staticId: source.id,
      title: source.title,
      url: source.url || "",
      number: source.number,
      createdAt: source.createdAt,
      lastEditedAt: (prior && prior.lastEditedAt) || source.lastEditedAt || source.createdAt,
      comments: prior && prior.comments ? prior.comments : 0,
      up: prior && typeof prior.up === "number" ? prior.up : 0,
      down: prior && typeof prior.down === "number" ? prior.down : 0,
      net: 0,
      githubUp: prior && typeof prior.githubUp === "number" ? prior.githubUp : 0,
      githubDown: prior && typeof prior.githubDown === "number" ? prior.githubDown : 0,
      googleUp: prior && typeof prior.googleUp === "number" ? prior.googleUp : 0,
      googleDown: prior && typeof prior.googleDown === "number" ? prior.googleDown : 0,
      amendments: (prior && prior.amendments) || emptyAmendments(),
      sustainedSupport: prior ? prior.sustainedSupport || null : null,
      anomalies: (prior && prior.anomalies) || [],
      source: "repository",
      summary: source.summary || "",
      sections: source.sections || null,
    };

    if (extra && extra.portal) {
      var addUp = extra.portal.countableUp != null ? extra.portal.countableUp : extra.portal.googleUp || 0;
      var addDown = extra.portal.countableDown != null ? extra.portal.countableDown : extra.portal.googleDown || 0;
      record.googleUp = extra.portal.googleUp || 0;
      record.googleDown = extra.portal.googleDown || 0;
      record.up = (record.githubUp || 0) + addUp;
      record.down = (record.githubDown || 0) + addDown;
      record.amendments = extra.amendments || record.amendments;
      record.sustainedSupport = extra.sustainedSupport || null;
      record.anomalies = extra.anomalies || [];
      if (extra.lastRevisionAt) record.lastEditedAt = extra.lastRevisionAt;
    }

    record.net = record.up - record.down;
    return record;
  }

  function mergeProposalLists(catalog, staticDoc, workerByNumber) {
    var list = Array.isArray(catalog) ? catalog : [];
    var staticProposals = Array.isArray(staticDoc)
      ? staticDoc
      : (staticDoc && Array.isArray(staticDoc.proposals) ? staticDoc.proposals : []);
    var workers = workerByNumber || {};
    if (!staticProposals.length) {
      return list.filter(Boolean).slice().sort(function (a, b) {
        return (b.net - a.net) || (a.number - b.number);
      });
    }
    var github = [];
    var priorStatic = new Map();

    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item) continue;
      if (item.source === "repository") priorStatic.set(item.number, item);
      else github.push(item);
    }

    var byTitle = new Map();
    for (var s = 0; s < staticProposals.length; s++) {
      byTitle.set(normalizeTitle(staticProposals[s].title), staticProposals[s]);
    }

    var consumed = new Set();
    var merged = github.map(function (proposal) {
      var match = byTitle.get(normalizeTitle(proposal.title));
      if (!match) return proposal;
      consumed.add(match.id || match.number);
      return Object.assign({}, proposal, {
        staticId: match.id || null,
        summary: match.summary || proposal.summary || "",
        sections: match.sections || proposal.sections || null,
        source: proposal.source || "github",
      });
    });

    for (var n = 0; n < staticProposals.length; n++) {
      var source = staticProposals[n];
      var key = source.id || source.number;
      if (consumed.has(key)) continue;
      if (github.some(function (proposal) { return proposal.number === source.number; })) continue;
      merged.push(materializeStatic(source, priorStatic.get(source.number), workers[source.number]));
    }

    merged.sort(function (a, b) {
      return (b.net - a.net) || (a.number - b.number);
    });
    return merged;
  }

  return {
    normalizeTitle: normalizeTitle,
    mergeProposalLists: mergeProposalLists,
  };
});
