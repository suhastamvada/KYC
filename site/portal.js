/* KYC portal enhancement. If API_BASE is empty or the Worker is unreachable,
   the static GitHub Pages experience stays unchanged. */
(function () {
  if (typeof API_BASE !== "string" || !API_BASE) return;

  const api = API_BASE.replace(/\/+$/, "");
  const state = {
    user: null,
    config: null,
    tallies: {},
    history: [],
  };

  const bar = document.getElementById("portal-bar");
  const who = document.getElementById("who");
  const btnGithub = document.getElementById("btn-github");
  const btnGoogle = document.getElementById("btn-google");
  const btnLogout = document.getElementById("btn-logout");
  const btnSignin = document.getElementById("btn-signin");
  const submitNav = document.getElementById("nav-submit");
  const submitSection = document.getElementById("submit");
  const propSub = document.getElementById("prop-sub");

  boot().catch(() => {
    /* Worker not deployed yet — leave the static page as-is. */
  });

  async function boot() {
    const cfgRes = await fetch(api + "/api/config", { credentials: "include" });
    if (!cfgRes.ok) return;
    state.config = await cfgRes.json();
    bar.hidden = false;
    submitNav.hidden = false;
    window.kycPortalReady = true;
    propSub.textContent =
      "Ranked by net support. Sign in with GitHub or Google to vote, propose, or file an amendment on this page. GitHub Discussions remain the public record.";

    if (state.config.turnstileSitekey) {
      await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
      renderTurnstile("proposal-turnstile", "proposal");
    }

    btnGithub.onclick = () => {
      location.href = api + "/auth/github?redirect=" + encodeURIComponent(location.href);
    };
    btnGoogle.onclick = () => {
      location.href = api + "/auth/google?redirect=" + encodeURIComponent(location.href);
    };
    btnLogout.onclick = async () => {
      await fetch(api + "/auth/logout", { method: "POST", credentials: "include" });
      state.user = null;
      paintAuth();
    };

    await refreshMe();
    await refreshHistory();
    await refreshTallies();
    document.getElementById("proposal-form").addEventListener("submit", onSubmitProposal);
    paintAuth();
    window.kycAfterProposals = function (data) {
      renderEnhanced(data);
    };
    if (window.__kycLastProposals) renderEnhanced(window.__kycLastProposals);
  }

  async function refreshMe() {
    try {
      const res = await fetch(api + "/api/me", { credentials: "include" });
      const data = await res.json();
      state.user = data.user;
    } catch {
      state.user = null;
    }
    paintAuth();
  }

  function paintAuth() {
    if (!state.user) {
      who.textContent = "Not signed in";
      if (btnSignin) btnSignin.hidden = false;
      btnGithub.hidden = false;
      btnGoogle.hidden = false;
      btnLogout.hidden = true;
      return;
    }
    who.textContent = state.user.displayName;
    if (btnSignin) btnSignin.hidden = true;
    btnGithub.hidden = true;
    btnGoogle.hidden = true;
    btnLogout.hidden = false;
    const modal = document.getElementById("signin-modal");
    if (modal) modal.hidden = true;
  }

  async function refreshHistory() {
    try {
      const res = await fetch(RAW + "/data/vote-history.json", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      state.history = data.snapshots || [];
    } catch {
      state.history = [];
    }
  }

  async function refreshTallies() {
    try {
      const res = await fetch(api + "/api/tally", { credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      state.tallies = {};
      for (const p of data.proposals || []) state.tallies[p.number] = p;
    } catch {
      /* keep GitHub JSON counts */
    }
  }

  function renderEnhanced(data) {
    window.__kycLastProposals = data;
    const list = document.getElementById("prop-list");
    if (!data.proposals || !data.proposals.length) return;
    list.innerHTML = data.proposals
      .map((p) => {
        const t = state.tallies[p.number];
        if (window.kycRenderProposalCard) {
          return window.kycRenderProposalCard(p, { tally: t, interactive: true });
        }
        const up = t ? t.up : p.up;
        const down = t ? t.down : p.down;
        const net = up - down;
        const clock = t && t.sustainedSupport ? t.sustainedSupport : clockFromHistory(p);
        const anomalies = (t && t.anomalies) || p.anomalies || [];
        return `<article class="prop" data-number="${p.number}">
          <h3><a href="${p.url}">${escapeHtml(p.title)}</a></h3>
          <div class="meta">#${p.number} · ${p.comments} comment${p.comments === 1 ? "" : "s"} · opened ${new Date(p.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</div>
          <div class="tallyrow">
            ${omrStrip(up, down)}
            <span class="net"><b>${net >= 0 ? "+" + net : net}</b> net (${up} support / ${down} oppose)</span>
            <button type="button" class="vote support" data-vote="up" aria-label="Support this proposal">Support · ${up}</button>
            <button type="button" class="vote oppose" data-vote="down" aria-label="Oppose this proposal">Oppose · ${down}</button>
            <a class="vote-link" href="${p.url}">Discuss on GitHub →</a>
          </div>
          <div class="clock">${clockLabel(clock)}</div>
          ${anomalies.length ? `<div class="anomaly">Flagged for review: ${anomalies.map((a) => escapeHtml(a.detail || a.kind)).join("; ")}</div>` : ""}
          <div class="drawer">
            <button type="button" class="toggle-amend">Suggest amendment / factual objection</button>
            <div class="amend-box" hidden></div>
          </div>
        </article>`;
      })
      .join("");

    list.querySelectorAll(".prop").forEach((article) => {
      const number = Number(article.getAttribute("data-number"));
      article.querySelectorAll("button.vote").forEach((btn) => {
        btn.addEventListener("click", () => castVote(number, btn.getAttribute("data-vote"), article));
      });
      article.querySelector(".toggle-amend").addEventListener("click", () => toggleAmend(article, number));
    });
    list.querySelectorAll(".prop").forEach((article) => {
      const number = Number(article.getAttribute("data-number"));
      const source = (data.proposals || []).find((p) => p.number === number);
      const t = state.tallies[number];
      const clock = t && t.sustainedSupport ? t.sustainedSupport : source ? clockFromHistory(source) : null;
      const clockEl = article.querySelector(".clock");
      if (clockEl && clock) clockEl.textContent = clockLabel(clock);
    });
    if (window.kycApplyProposalFilter) window.kycApplyProposalFilter();
  }

  function clockFromHistory(p) {
    const start = Date.parse(p.lastEditedAt || p.createdAt);
    const days = Math.max(0, (Date.now() - start) / 86400000);
    return {
      daysElapsed: Math.round(days * 10) / 10,
      requiredDays: 21,
      status: days >= 21 && p.net > 0 ? "sustained" : days >= 21 ? "not_supported" : "pending",
      clockStartedAt: p.lastEditedAt || p.createdAt,
    };
  }

  function clockLabel(clock) {
    if (!clock) return "";
    const days = clock.daysElapsed ?? 0;
    const req = clock.requiredDays ?? 21;
    const trend = trendFor(clock);
    const status = String(clock.status || "").replace(/_/g, " ");
    return `21-day clock: ${days} / ${req} days · ${status}${trend}`;
  }

  function trendFor(clock) {
    if (!state.history.length) return "";
    return " · history snapshots: " + state.history.length;
  }

  async function castVote(number, vote, article) {
    if (!state.user) {
      const modal = document.getElementById("signin-modal");
      if (modal) modal.hidden = false;
      else alert("Sign in with GitHub or Google to vote.");
      return;
    }
    const status = ensureStatus(article);
    status.textContent = "Solving proof-of-work…";
    try {
      const guards = await collectGuards("vote");
      const res = await fetch(api + "/api/proposals/" + number + "/vote", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vote, website: "", ...guards }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.reason || data.error || res.status);
      status.textContent = data.vote ? "Vote recorded: " + data.vote : "Vote cleared";
      await refreshTallies();
      if (window.__kycLastProposals) renderEnhanced(window.__kycLastProposals);
    } catch (err) {
      status.textContent = "Could not record vote: " + err.message;
    }
  }

  async function toggleAmend(article, number) {
    const box = article.querySelector(".amend-box");
    if (!box.hidden) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.innerHTML = `<form class="amend-form">
      <label>Type</label>
      <select name="kind"><option value="amendment">Amendment</option><option value="objection">Factual objection</option></select>
      <label>Section</label>
      <select name="section">
        <option value="problem">Problem</option>
        <option value="evidence">Evidence</option>
        <option value="reform">Proposed reform</option>
        <option value="tradeoffs">Tradeoffs</option>
        <option value="affected">Affected parties</option>
      </select>
      <label>Details</label>
      <textarea name="body" required></textarea>
      <div class="hp" aria-hidden="true"><input name="website" type="text" tabindex="-1" autocomplete="off"></div>
      <div class="turnstile-slot hint"></div>
      <button class="primary" type="submit">Post to the discussion</button>
      <div class="status-line"></div>
    </form>
    <div class="amend-list">Loading amendments…</div>`;
    if (state.config.turnstileSitekey) renderTurnstile(box.querySelector(".turnstile-slot"), "amendment");
    box.querySelector("form").addEventListener("submit", (ev) => onSubmitAmend(ev, number, box));
    await loadAmendments(number, box.querySelector(".amend-list"));
  }

  async function loadAmendments(number, el) {
    try {
      const res = await fetch(api + "/api/proposals/" + number + "/amendments", { credentials: "include" });
      const data = await res.json();
      const rows = data.amendments || [];
      if (!rows.length) {
        el.innerHTML = `<p class="hint">No portal amendments yet. GitHub comments remain visible on the discussion.</p>`;
        return;
      }
      el.innerHTML = rows
        .map(
          (a) => `<div class="amend" data-id="${escapeHtml(a.id)}">
            <div class="tag">${escapeHtml(a.kind)} · ${escapeHtml(a.section)}</div>
            <div>${escapeHtml(a.body)}</div>
            <div class="meta">${escapeHtml(a.author_display)} · ${a.up || 0} support / ${a.down || 0} oppose
              ${a.comment_url ? ` · <a href="${a.comment_url}">GitHub</a>` : ""}</div>
            <button type="button" class="vote support" data-vote="up">Support</button>
            <button type="button" class="vote oppose" data-vote="down">Oppose</button>
          </div>`,
        )
        .join("");
      el.querySelectorAll(".amend").forEach((card) => {
        card.querySelectorAll("button.vote").forEach((btn) => {
          btn.addEventListener("click", () => castAmendVote(card.getAttribute("data-id"), btn.getAttribute("data-vote"), card));
        });
      });
    } catch {
      el.innerHTML = `<p class="hint">Could not load amendments.</p>`;
    }
  }

  async function castAmendVote(id, vote, card) {
    if (!state.user) {
      const modal = document.getElementById("signin-modal");
      if (modal) modal.hidden = false;
      else alert("Sign in to vote on an amendment.");
      return;
    }
    try {
      const guards = await collectGuards("vote");
      const res = await fetch(api + "/api/amendments/" + id + "/vote", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vote, website: "", ...guards }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.reason || data.error || res.status);
      card.querySelector(".meta").textContent = "Vote recorded";
    } catch (err) {
      alert("Could not record amendment vote: " + err.message);
    }
  }

  async function onSubmitProposal(ev) {
    ev.preventDefault();
    const form = ev.target;
    const status = document.getElementById("proposal-status");
    if (!state.user) {
      status.textContent = "Sign in with GitHub or Google to submit.";
      return;
    }
    status.textContent = "Solving proof-of-work…";
    try {
      const guards = await collectGuards("proposal", "proposal-turnstile");
      const res = await fetch(api + "/api/proposals", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title.value,
          problem: form.problem.value,
          evidence: form.evidence.value,
          reform: form.reform.value,
          tradeoffs: form.tradeoffs.value,
          affected: form.affected.value,
          website: form.website.value,
          ...guards,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.reason || data.error || res.status);
      status.innerHTML = `Opened discussion <a href="${data.discussion.url}">#${data.discussion.number}</a>.`;
      form.reset();
    } catch (err) {
      status.textContent = "Submission failed: " + err.message;
    }
  }

  async function onSubmitAmend(ev, number, box) {
    ev.preventDefault();
    const form = ev.target;
    const status = form.querySelector(".status-line");
    if (!state.user) {
      status.textContent = "Sign in to post an amendment or objection.";
      return;
    }
    status.textContent = "Solving proof-of-work…";
    try {
      const guards = await collectGuards("amendment", form.querySelector(".turnstile-slot"));
      const res = await fetch(api + "/api/proposals/" + number + "/amendments", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: form.kind.value,
          section: form.section.value,
          body: form.body.value,
          website: form.website.value,
          ...guards,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.reason || data.error || res.status);
      status.textContent = "Posted to the GitHub discussion.";
      form.reset();
      await loadAmendments(number, box.querySelector(".amend-list"));
    } catch (err) {
      status.textContent = "Could not post: " + err.message;
    }
  }

  async function collectGuards(action, turnstileHost) {
    const challengeRes = await fetch(api + "/api/challenge", { credentials: "include" });
    const challenge = await challengeRes.json();
    const altcha = await solveAltcha(challenge);
    const elapsed = Date.now() - (challenge.issuedAt || Date.now());
    if (elapsed < 3200) await new Promise((r) => setTimeout(r, 3200 - elapsed));
    const turnstileToken = readTurnstile(turnstileHost);
    return { altcha, formToken: challenge.formToken, turnstileToken };
  }

  async function solveAltcha(challenge) {
    const enc = new TextEncoder();
    for (let n = 0; n <= challenge.maxnumber; n++) {
      const buf = await crypto.subtle.digest("SHA-256", enc.encode(challenge.salt + n));
      const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (n % 400 === 0) await new Promise((r) => setTimeout(r, 0));
      if (hex === challenge.challenge) {
        return btoa(
          JSON.stringify({
            algorithm: challenge.algorithm,
            challenge: challenge.challenge,
            number: n,
            salt: challenge.salt,
            signature: challenge.signature,
          }),
        );
      }
    }
    throw new Error("Proof-of-work failed");
  }

  function renderTurnstile(target, action) {
    const el = typeof target === "string" ? document.getElementById(target) : target;
    if (!el || !window.turnstile || !state.config.turnstileSitekey) return;
    el.innerHTML = "";
    const id = window.turnstile.render(el, {
      sitekey: state.config.turnstileSitekey,
      action,
    });
    el.dataset.widgetId = id;
  }

  function readTurnstile(host) {
    if (!state.config || !state.config.turnstileSitekey) return "dev-bypass";
    const el = typeof host === "string" ? document.getElementById(host) : host;
    if (el && el.dataset.widgetId && window.turnstile) {
      const token = window.turnstile.getResponse(el.dataset.widgetId);
      window.turnstile.reset(el.dataset.widgetId);
      return token || "";
    }
    const input = document.querySelector("[name=cf-turnstile-response]");
    return input ? input.value : "";
  }

  function ensureStatus(article) {
    let el = article.querySelector(".status-line");
    if (!el) {
      el = document.createElement("div");
      el.className = "status-line";
      article.appendChild(el);
    }
    return el;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }
})();
