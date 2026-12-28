/* Ads → Leads page (#ads-leads): people who filled in an instant form on a Meta ad. Rows live in meta_leads, written by the
   meta-leadgen function (source in the selin-ebeci-website repo) the moment Meta sends a lead. Each lead is also matched by
   email to clients, so a lead who went on to book a strategy session shows it. The file name avoids the word "ads"
   because ad blockers hide such files. */
(function () {
  "use strict";
  var TZ = "Australia/Sydney";
  var ML = { added: ["Added", "s-completed"], failed: ["Failed", "s-no_show"], skipped: ["Skipped", ""], pending: ["Waiting", ""] };
  var A, el, sb, root, all = [], booked = {}, query = "", request = 0;

  function when(iso) {
    return iso ? new Intl.DateTimeFormat("en-AU", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
      .format(new Date(iso)).replace(/\s(am|pm)$/i, function (m) { return m.trim().toLowerCase(); }) : "—";
  }
  function head() {
    return el("div", { cls: "y-head" }, [el("h1", { text: "Leads" }), el("div", { cls: "y-nav" }, [
      el("button", { type: "button", cls: "btn ghost small", onclick: load }, ["Refresh"]),
      el("a", { cls: "btn ghost small", href: "#ads" }, ["← Ads"])
    ])]);
  }
  function lead() { return el("p", { cls: "set-lead", text: "People who filled in an instant form on one of your Meta ads. Each one is also added to the MailerLite group “Free Guide - 3 Biggest Mistakes”." }); }

  window.SbLeads = { show: function () {
    A = window.SbAdmin; el = A.el; sb = A.sb; root = document.getElementById("view-ads-leads");
    load();
  } };

  async function load() {
    var mine = ++request;
    root.replaceChildren(head(), lead(), el("p", { cls: "records-status", role: "status", text: "Loading leads…" }));
    var r = await sb.from("meta_leads").select("id,full_name,email,phone,ad_id,ad_name,adset_name,campaign_name,form_name,lead_created_at,created_at,mailerlite_status,mailerlite_error")
      .order("created_at", { ascending: false }).limit(1000);
    if (mine !== request) return;
    if (r.error) { root.replaceChildren(head(), lead(), el("p", { cls: "records-status", role: "status", text: r.error.code === "PGRST301" ? "Please sign in again." : "Couldn't load the leads: " + r.error.message })); return; }
    all = r.data || [];
    booked = {};
    var emails = all.map(function (l) { return String(l.email || "").trim().toLowerCase(); }).filter(Boolean);
    if (emails.length) {
      // Bookings by the same email (not cancelled), so a lead who booked shows it.
      var b = await sb.from("clients").select("email,bookings(starts_at,status,appointment_types(name))").in("email", emails.slice(0, 300));
      if (mine !== request) return;
      (b.data || []).forEach(function (c) {
        var live = (c.bookings || []).filter(function (x) { return x.status !== "canceled"; })
          .sort(function (x, y) { return x.starts_at < y.starts_at ? -1 : 1; });
        if (live.length) booked[String(c.email).toLowerCase()] = live;
      });
    }
    paint();
  }

  function paint() {
    var search = el("input", { type: "search", cls: "ys-search", placeholder: "Search by name, email, phone or ad…", "aria-label": "Search leads", value: query, autocomplete: "off" });
    var box = el("div");
    function draw() {
      query = search.value.trim();
      var q = query.toLowerCase(), digits = q.replace(/\D/g, "");
      var found = all.filter(function (l) {
        if (!q) return true;
        return [l.full_name, l.email, l.ad_name, l.campaign_name, l.adset_name, l.form_name].some(function (v) { return String(v || "").toLowerCase().indexOf(q) >= 0; }) ||
          (digits.length >= 3 && String(l.phone || "").replace(/\D/g, "").indexOf(digits) >= 0);
      });
      var nBooked = all.filter(function (l) { return booked[String(l.email || "").toLowerCase()]; }).length;
      box.replaceChildren(
        el("p", { cls: "muted ys-count", text: found.length + (found.length === 1 ? " lead" : " leads") + (q ? " found" : "") + (!q && nBooked ? " · " + nBooked + " booked a session" : "") }),
        found.length ? el("div", { cls: "records-table-wrap" }, [el("table", { cls: "records-table" }, [
          el("thead", {}, [el("tr", {}, ["Lead", "Email", "Mobile", "Ad", "Campaign · Ad set", "Received", "MailerLite", "Booked"].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
          el("tbody", {}, found.map(function (l) {
            var m = ML[l.mailerlite_status] || [l.mailerlite_status || "—", ""];
            var bk = booked[String(l.email || "").toLowerCase()];
            var test = !l.ad_id && !l.ad_name;
            return el("tr", {}, [
              el("th", { scope: "row", text: l.full_name || "—" }),
              el("td", {}, [l.email ? el("a", { href: "mailto:" + l.email, text: l.email }) : "—"]),
              el("td", {}, [l.phone ? el("a", { href: "tel:" + l.phone.replace(/[^\d+]/g, ""), text: l.phone }) : "—"]),
              el("td", {}, [el("span", { text: l.ad_name || (test ? "Test lead" : "—") }), l.form_name ? el("small", { cls: "muted lf-sub", text: l.form_name }) : null]),
              el("td", { text: [l.campaign_name, l.adset_name].filter(Boolean).join(" · ") || "—" }),
              el("td", { text: when(l.lead_created_at || l.created_at) }),
              el("td", {}, [el("span", { cls: "tag " + m[1], text: m[0], title: l.mailerlite_error || null })]),
              el("td", { text: bk ? bk.map(function (x) { return when(x.starts_at); }).join(", ") : "—" })
            ]);
          }))
        ])]) : el("p", { cls: "y-empty", text: q ? "No leads match that search." : "No leads yet. They'll appear here as soon as someone fills in an instant form." })
      );
    }
    search.addEventListener("input", draw);
    root.replaceChildren(head(), lead(), search, box);
    draw();
    if (query) search.focus();
  }
})();
