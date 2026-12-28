/* Ads tab: results for each ad (from UTM links), the UTM link builder, and how to match links to ads in Meta.
   Links live in ad_links. Visits, guide sign-ups and bookings live in ad_visits, written by the campaign-visit function
   when someone arrives at selinebeci.com from a link with UTM tags. Reports come from the ad_results database function. */
(function () {
  "use strict";
  var SITE = "https://www.selinebeci.com";
  var GOALS = {
    guide: { label: "Free guide", path: "/free-guide/", campaign: "free-guide", prefix: "fg", result: "guides" },
    session: { label: "Free strategy session", path: "/strategy/", campaign: "strategy-session", prefix: "ss", result: "bookings" }
  };
  var SOURCES = [["meta", "paid_social", "Facebook or Instagram ad"], ["instagram", "social", "Instagram post, story or bio"], ["facebook", "social", "Facebook post"],
    ["mailerlite", "email", "Email newsletter"], ["flyer", "print", "Flyer or QR code"]];
  // Meta fills in the {{...}} parts itself, so the same line works on every ad.
  var META_LINE = "utm_source=meta&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}";
  var MIN_VISITS = 50, MIN_RESULTS = 5;   // before one ad is called the leader
  var A, el, sb, root, links = [], results = [], range = "all", sort = { key: "results", down: true }, request = 0, built = false;

  function slug(v) { return String(v || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, ""); }
  function linkFor(l) {
    return SITE + GOALS[l.goal].path + "?" + new URLSearchParams({ utm_source: l.source, utm_medium: l.medium, utm_campaign: l.campaign, utm_content: l.code });
  }
  function money(c) { return c == null ? "—" : new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(c / 100); }
  function pct(n) { return n == null ? "—" : (n * 100).toFixed(n && n < .1 ? 1 : 0) + "%"; }
  function copyButton(text, label, name) {
    var b = el("button", { type: "button", cls: "btn small ghost", text: label, "aria-label": name || label });
    b.addEventListener("click", async function () {
      try { await navigator.clipboard.writeText(typeof text === "function" ? text() : text); b.textContent = "Copied"; }
      catch (e) { b.textContent = "Couldn't copy"; }
      setTimeout(function () { b.textContent = label; }, 1800);
    });
    return b;
  }
  function section(id, title, lead) {
    return el("section", { cls: "records-section", "aria-labelledby": id }, [el("h2", { id: id, text: title }), lead ? el("p", { cls: "set-lead", text: lead }) : null]);
  }

  window.SbCampaigns = { show: function () {
    A = window.SbAdmin; el = A.el; sb = A.sb; root = document.getElementById("view-ads");
    if (!built) { built = true; build(); }
    load();
  } };

  var resultsBox, linksBox;
  function build() {
    root.replaceChildren(el("div", { cls: "y-head" }, [el("h1", { text: "Ads" }), el("div", { cls: "y-nav" }, [el("a", { cls: "btn small", href: "#ads-leads" }, ["Leads"])])]));
    var res = section("ad-results-h", "Results", "What people did after arriving from each ad. A sign-up or booking within 30 days counts for the last ad they clicked. Cancelled bookings aren't counted.");
    var pick = el("select", { id: "ad-range" }, [["all", "All time"], ["7", "Last 7 days"], ["30", "Last 30 days"]].map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
    pick.addEventListener("change", function () { range = pick.value; load(); });
    res.appendChild(el("div", { cls: "ad-bar" }, [el("label", { cls: "ad-range" }, ["Show ", pick]), el("button", { type: "button", cls: "btn small ghost", text: "Refresh", onclick: load })]));
    resultsBox = el("div"); res.appendChild(resultsBox); root.appendChild(res);
    root.appendChild(builder());
    var list = section("ad-links-h", "Your ads and links", "The code is the ad's name in Meta. That's how a result finds its ad.");
    linksBox = el("div"); list.appendChild(linksBox); root.appendChild(list);
    root.appendChild(guide());
  }

  async function load() {
    var mine = ++request;
    if (!results.length && !links.length) resultsBox.replaceChildren(el("p", { cls: "records-status", role: "status", text: "Loading…" }));
    var from = range === "all" ? null : new Date(Date.now() - +range * 864e5).toISOString();
    var r = await Promise.all([sb.from("ad_links").select("*").order("created_at").order("code"), sb.rpc("ad_results", { p_from: from })]);
    if (mine !== request) return;
    var error = r[0].error || r[1].error;
    if (error) { resultsBox.replaceChildren(el("p", { cls: "records-status", role: "status", text: error.code === "PGRST301" ? "Please sign in again." : "Couldn't load the results: " + error.message })); return; }
    links = r[0].data || []; results = r[1].data || [];
    drawResults(); drawLinks();
  }

  // ---------- results ----------
  function rows() {
    var by = {};
    results.forEach(function (x) { by[x.code] = x; });
    var out = links.map(function (l) { var x = by[l.code] || {}; delete by[l.code]; return row(l, x); });
    Object.keys(by).forEach(function (c) { out.push(row(null, by[c])); });
    return out;
  }
  function row(l, x) {
    var o = { link: l, name: l ? l.name : (x.code || "No ad name"), code: l ? l.code : x.code, goal: l ? l.goal : null,
      visits: +x.visits || 0, guides: +x.guides || 0, bookings: +x.bookings || 0, attended: +x.attended || 0, spend: l ? l.spend_cents : null, origin: [x.source, x.campaign].filter(Boolean).join(" · ") };
    o.results = o.goal ? o[GOALS[o.goal].result] : o.guides + o.bookings;
    o.rate = o.visits ? Math.min(1, o.results / o.visits) : null;
    o.cost = range === "all" && o.spend != null && o.results ? o.spend / o.results : null;
    return o;
  }
  // The leader is chosen among ads with the same goal: lowest cost per result if every ad with enough data has its spend, otherwise highest rate.
  function leaders(all) {
    var out = {};
    Object.keys(GOALS).forEach(function (g) {
      var ready = all.filter(function (o) { return o.goal === g && o.visits >= MIN_VISITS && o.results >= MIN_RESULTS; });
      if (ready.length < 2) return;
      var cost = ready.every(function (o) { return o.cost != null; });
      ready.sort(function (a, b) { return cost ? a.cost - b.cost : b.rate - a.rate; });
      out[ready[0].code] = cost ? "Lowest cost" : "Best rate";
    });
    return out;
  }
  function drawResults() {
    var all = rows(), best = leaders(all), total = range === "all";
    var cols = [["name", "Ad"], ["visits", "Visits"], ["guides", "Free guides"], ["bookings", "Bookings"], ["rate", "Result rate"]].concat(total ? [["spend", "Spend"], ["cost", "Cost per result"]] : []);
    all.sort(function (a, b) {
      var x = a[sort.key], y = b[sort.key], d;
      if (x == null || y == null) return x == null && y == null ? a.name.localeCompare(b.name) : x == null ? 1 : -1; // blanks last
      d = typeof x === "string" ? x.localeCompare(y) : x - y;
      return (sort.down ? -d : d) || b.visits - a.visits || a.code.localeCompare(b.code);
    });
    var head = el("tr", {}, cols.map(function (c) {
      var on = sort.key === c[0];
      return el("th", { scope: "col", cls: c[0] === "name" ? null : "num", "aria-sort": on ? (sort.down ? "descending" : "ascending") : null }, [
        el("button", { type: "button", cls: "ad-sort", text: c[1] + (on ? (sort.down ? " ↓" : " ↑") : ""), onclick: function () { sort = { key: c[0], down: on ? !sort.down : c[0] !== "name" && c[0] !== "cost" }; drawResults(); } })]);
    }));
    var body = all.map(function (o) {
      return el("tr", {}, [
        el("th", { scope: "row" }, [el("div", { cls: "ad-name" }, [
          o.link && o.link.image ? el("img", { src: "creative/" + o.link.image, alt: "", width: "52", height: "52", loading: "lazy" }) : el("span", { cls: "ad-noimg", "aria-hidden": "true" }),
          el("div", {}, [el("span", { text: o.name }), best[o.code] ? el("span", { cls: "tag s-completed ad-best", text: best[o.code] }) : null,
            el("small", { text: o.link ? GOALS[o.goal].label : "Not in your list" + (o.origin ? ": " + o.origin : "") })])])]),
        el("td", { cls: "num", text: String(o.visits) }), el("td", { cls: "num", text: String(o.guides) }),
        el("td", { cls: "num", text: o.bookings + (o.attended ? " (" + o.attended + " attended)" : "") }), el("td", { cls: "num", text: pct(o.rate) })
      ].concat(total ? [el("td", { cls: "num" }, [o.link ? spendInput(o.link) : "—"]), el("td", { cls: "num", text: money(o.cost) })] : []));
    });
    var visits = all.reduce(function (n, o) { return n + o.visits; }, 0);
    var note = !visits ? "No visits yet. Results appear here once someone clicks an ad or link with UTM tags."
      : Object.keys(best).length ? "" : "It's too early to pick a winner. An ad needs at least " + MIN_VISITS + " visits and " + MIN_RESULTS + " results, and another ad to compare it with.";
    resultsBox.replaceChildren(
      el("p", { cls: "records-status", role: "status", text: note }),
      el("div", { cls: "records-scroll", role: "region", "aria-label": "Ad results", tabindex: "0" }, [el("table", { cls: "records-table ad-table" }, [el("thead", {}, [head]), el("tbody", {}, body)])]),
      el("p", { cls: "hint", text: "Result rate is the share of visits that led to what the ad is for: a free guide or a booking." + (total ? " Type each ad's total spend from Meta to see its cost per result." : " Choose All time to see spend and cost per result.") }));
  }
  function spendInput(l) {
    var i = el("input", { type: "number", min: "0", step: "0.01", inputmode: "decimal", cls: "ad-spend", placeholder: "$", value: l.spend_cents == null ? null : (l.spend_cents / 100).toFixed(2), "aria-label": "Total spend for " + l.name });
    i.addEventListener("change", async function () {
      var v = i.value.trim() === "" ? null : Math.round(+i.value * 100);
      if (v != null && !(v >= 0 && v < 1e9)) { i.classList.add("bad"); return; }
      i.disabled = true;
      var r = await sb.from("ad_links").update({ spend_cents: v }).eq("id", l.id).select("id").maybeSingle();
      i.disabled = false;
      if (r.error || !r.data) { i.classList.add("bad"); i.title = "Couldn't save"; return; }
      l.spend_cents = v; drawResults();
    });
    return i;
  }

  // ---------- builder ----------
  function builder() {
    var box = section("ad-build-h", "UTM link builder", "Add each new ad here before you create it in Meta. It gets its own code and link.");
    var name = el("input", { type: "text", maxlength: "100", required: true, placeholder: "For example: Break Through Your Ceiling" });
    var goal = el("select", {}, Object.keys(GOALS).map(function (g) { return el("option", { value: g, text: GOALS[g].label }); }));
    var source = el("select", {}, SOURCES.map(function (s) { return el("option", { value: s[0], text: s[2] }); }));
    var campaign = el("input", { type: "text", maxlength: "80", value: GOALS.guide.campaign });
    var code = el("code", { cls: "ad-code" }), url = el("code", { cls: "ad-url" }), msg = el("p", { cls: "set-msg", role: "status" });
    var save = el("button", { type: "submit", cls: "btn small", text: "Save ad" });
    function current() {
      var g = goal.value, s = SOURCES.filter(function (x) { return x[0] === source.value; })[0], n = 0, p = GOALS[g].prefix;
      links.forEach(function (l) { var m = l.code.match(new RegExp("^" + p + "(\\d+)-")); if (m) n = Math.max(n, +m[1]); });
      return { name: name.value.trim(), goal: g, source: s[0], medium: s[1], campaign: slug(campaign.value) || GOALS[g].campaign, code: slug(p + (n + 1) + "-" + (slug(name.value) || "your-ad-name")) };
    }
    function preview() { var c = current(); code.textContent = c.code; url.textContent = linkFor(c); msg.textContent = ""; }
    goal.addEventListener("change", function () { campaign.value = GOALS[goal.value].campaign; });
    var form = el("form", { cls: "set-card ad-form" }, [
      el("div", { cls: "ad-fields" }, [el("label", {}, ["Ad name", name]), el("label", {}, ["What is it for?", goal]), el("label", {}, ["Where will people see it?", source]), el("label", {}, ["Campaign", campaign])]),
      el("dl", { cls: "ad-preview" }, [el("dt", { text: "Name this ad in Meta" }), el("dd", {}, [code]), el("dt", { text: "Full link" }), el("dd", {}, [url])]),
      el("div", { cls: "set-actions" }, [save, msg])]);
    form.addEventListener("input", preview); form.addEventListener("change", preview);
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      var c = current();
      if (!slug(c.name)) { msg.textContent = "Please give the ad a name."; name.focus(); return; }
      save.disabled = true; msg.textContent = "Saving…";
      var r = await sb.from("ad_links").insert(c);
      save.disabled = false;
      if (r.error) { msg.textContent = r.error.code === "23505" ? "That code is already used. Refresh the page and try again." : "Couldn't save: " + r.error.message; return; }
      name.value = ""; await load(); preview();
      msg.textContent = "Saved. Copy its code or link from the list below.";
    });
    box.appendChild(form); box.preview = preview; builder.preview = preview; preview();
    return box;
  }

  function drawLinks() {
    if (builder.preview && !document.activeElement.closest(".ad-form")) builder.preview();
    if (!links.length) { linksBox.replaceChildren(el("p", { cls: "records-status", text: "No ads saved yet." })); return; }
    linksBox.replaceChildren(el("div", { cls: "records-scroll", role: "region", "aria-label": "Your ads and links", tabindex: "0" }, [el("table", { cls: "records-table ad-table" }, [
      el("thead", {}, [el("tr", {}, ["Ad", "Code (its name in Meta)", "Campaign", "Copy", ""].map(function (t) { return el("th", { scope: "col", text: t, "aria-label": t ? null : "Delete" }); }))]),
      el("tbody", {}, links.map(function (l) {
        return el("tr", {}, [
          el("th", { scope: "row" }, [el("div", { cls: "ad-name" }, [l.image ? el("img", { src: "creative/" + l.image, alt: "", width: "52", height: "52", loading: "lazy" }) : el("span", { cls: "ad-noimg", "aria-hidden": "true" }), el("div", {}, [el("span", { text: l.name }), el("small", { text: GOALS[l.goal].label })])])]),
          el("td", {}, [el("code", { text: l.code })]), el("td", { text: l.campaign }),
          el("td", {}, [el("div", { cls: "ad-copy" }, [copyButton(l.code, "Code", "Copy the code for " + l.name), copyButton(linkFor(l), "Link", "Copy the link for " + l.name)])]),
          el("td", { cls: "records-edit" }, [removeButton(l)])]);
      }))])]));
  }
  function removeButton(l) {
    var b = el("button", { type: "button", cls: "link", text: "Delete", "aria-label": "Delete " + l.name }), sure = false;
    b.addEventListener("click", async function () {
      if (!sure) { sure = true; b.textContent = "Delete it?"; setTimeout(function () { sure = false; b.textContent = "Delete"; }, 4000); return; }
      b.disabled = true;
      var r = await sb.from("ad_links").delete().eq("id", l.id);
      if (r.error) { b.disabled = false; b.textContent = "Couldn't delete"; return; }
      load();
    });
    return b;
  }

  // ---------- strategy ----------
  function guide() {
    var box = section("ad-how-h", "How to match each ad to its results");
    box.appendChild(el("div", { cls: "set-card ad-guide" }, [
      el("p", {}, [el("strong", { text: "One rule: the ad's name in Meta is its code from the list above." }), " Meta puts that name into the link, and the result lands on the right row here."]),
      el("ol", {}, [
        el("li", { text: "In Meta, name the ad with its code, for example fg1-break-through-your-ceiling. Do this before you publish, because Meta keeps using the first published name in the link." }),
        el("li", { text: "Set the website address to the plain page: " + SITE + "/free-guide/ or " + SITE + "/strategy/" }),
        el("li", {}, ["In the ad's Tracking section, paste this line into URL parameters. It's the same for every ad:", el("div", { cls: "ad-line" }, [el("code", { text: META_LINE }), copyButton(META_LINE, "Copy line")])]),
        el("li", { text: "Duplicate the ad. In each copy, change only the image and the name." })]),
      el("h3", { text: "What the codes mean" }),
      el("dl", { cls: "ad-preview" }, [
        el("dt", { text: "fg1, fg2…" }), el("dd", { text: "Free guide ads" }), el("dt", { text: "ss1, ss2…" }), el("dd", { text: "Free strategy session ads" }),
        el("dt", { text: "After the number" }), el("dd", { text: "The headline or hook, so you can recognise the ad" })]),
      el("h3", { text: "How to choose a winner" }),
      el("ol", {}, [
        el("li", { text: "Change one thing at a time. Your image ads change only the headline, except fg4, which is also red, so its result could be the colour or the words." }),
        el("li", { text: "Leave the ads alone for at least 7 days." }),
        el("li", { text: "Add each ad's spend from Meta to the results table, then compare cost per result. Compare guide ads with guide ads, and session ads with session ads." }),
        el("li", { text: "Turn off the weakest ads. Keep the best one and test it against a new headline." })]),
      el("p", { cls: "hint", text: "Meta's numbers and these won't match exactly. Meta also counts some people who saw an ad without clicking it. Outside Meta, such as in your Instagram bio or a newsletter, use the full link from the list instead." })]));
    return box;
  }
})();
