/* Ads → Leads page (#ads-leads): every lead, newest first. Rows live in meta_leads:
   - source meta_form: an instant form on a Meta ad, written by the meta-leadgen function the moment Meta sends it;
   - source website_guide: the free guide form on selinebeci.com, and booking_page: step 1 of the free strategy session
     booking (name, email, phone), both written by the ml-subscribe function. Both functions' source is in the selin-ebeci-website repo. Each lead is also matched by
   email to clients, so a lead who went on to book a strategy session shows it. The file name avoids the word "ads"
   because ad blockers hide such files. */
(function () {
  "use strict";
  var TZ = "Australia/Sydney";
  var ML = { added: ["Added", "s-completed"], failed: ["Failed", "s-no_show"], skipped: ["Skipped", ""], pending: ["Waiting", ""] };
  var FROM = { meta_form: "Meta instant form", website_guide: "Website free guide", booking_page: "Website booking form" };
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
  function lead() { return el("p", { cls: "set-lead", text: "Everyone who left their details: instant forms on your Meta ads, the free guide form on your website, and the first step of the strategy session booking (even if they didn't finish). The Ad column shows the ad they came from, when it's known." }); }

  window.SbLeads = { show: function () {
    A = window.SbAdmin; el = A.el; sb = A.sb; root = document.getElementById("view-ads-leads");
    load();
  } };

  async function load() {
    var mine = ++request;
    root.replaceChildren(head(), lead(), el("p", { cls: "records-status", role: "status", text: "Loading leads…" }));
    var r = await sb.from("meta_leads").select("id,source,full_name,email,phone,ad_id,ad_name,adset_name,campaign_name,form_name,lead_created_at,created_at,mailerlite_status,mailerlite_error")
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

  // ---------- Book a free strategy session for a lead ----------
  var strategyTypes = null;
  async function bookLead(l) {
    var panel = A.openPanel();
    var name = l.full_name && !/^<test lead/i.test(l.full_name) ? l.full_name : (l.email || "this lead");
    panel.replaceChildren(el("p", { cls: "d-label", text: "Book a free strategy session" }), el("h2", { id: "d-title", text: name }),
      el("p", { cls: "records-status", text: "Loading…" }));
    if (!strategyTypes) {
      var r = await sb.from("appointment_types").select("id,name,duration_minutes,businesses!inner(slug)").eq("businesses.slug", "selin-ebeci")
        .eq("payment_mode", "free").eq("is_active", true).eq("kind", "appointment").order("sort_order");
      strategyTypes = (r.data || []).sort(function (a, b) { return /online/i.test(b.name) - /online/i.test(a.name); }); // online first
    }
    var tz = "Australia/Sydney", start = new Date(Date.now() + 15 * 60000);
    start.setMinutes(start.getMinutes() < 30 ? 30 : 60, 0, 0);
    var date = el("input", { type: "date", required: true, value: new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(start) });
    var time = el("input", { type: "time", required: true, step: "300", value: new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(start) });
    var type = el("select", {}, strategyTypes.map(function (t) { return el("option", { value: t.id, text: t.name }); }));
    var send = el("button", { type: "submit", cls: "btn small", text: "Book it" });
    var result = el("div", { role: "status" });
    var parts = String(l.full_name && !/^<test lead/i.test(l.full_name) ? l.full_name : "").trim().split(/\s+/);
    var form = el("form", { cls: "package-book-form", onsubmit: async function (e) {
      e.preventDefault();
      if (send.disabled) return;
      send.disabled = true; send.textContent = "Booking…"; result.replaceChildren();
      try {
        var r = await A.api(A.BOOKING_API, { action: "admin_book", type_id: type.value, local_start: date.value + "T" + time.value,
          first_name: parts[0] || (l.email || "").split("@")[0] || "Client", last_name: parts.slice(1).join(" "), email: l.email || "", phone: l.phone || "",
          notes: "Booked from Leads" + (l.ad_name ? " (ad: " + l.ad_name + ")" : "") });
        if (!r || !r.ok) throw new Error((r && r.error) || "The booking couldn't be made.");
        var b = r.booking, sent = [r.sent.email ? "email" : null, r.sent.sms ? "text" : null].filter(Boolean);
        panel.replaceChildren(el("p", { cls: "d-label", text: "Booked" }), el("h2", { id: "d-title", text: name }),
          el("p", { cls: "d-when", text: new Intl.DateTimeFormat("en-AU", { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(b.start)) + " · " + b.type }),
          b.video_link ? el("p", {}, ["Google Meet: ", el("a", { href: b.video_link, target: "_blank", rel: "noopener", text: b.video_link })]) : null,
          el("p", { cls: "d-msg", text: sent.length ? "The confirmation " + sent.join(" and ") + (sent.length > 1 ? " were" : " was") + " sent." : "Nothing was sent: no email or mobile." }),
          el("button", { type: "button", cls: "link", text: "Close", onclick: function () { A.closePanel(); } }));
        load();
      } catch (err) {
        result.replaceChildren(el("p", { cls: "d-msg bad", text: err.message }));
        send.disabled = false; send.textContent = "Book it";
      }
    } }, [
      el("div", { cls: "package-book-when" }, [el("label", {}, ["Date", date]), el("label", {}, ["Time (Sydney)", time])]),
      strategyTypes.length > 1 ? el("label", {}, ["Session", type]) : null,
      el("p", { cls: "hint", text: "Any time works. " + (l.email || l.phone ? "The confirmation email and text with the Google Meet link go to " + [l.email, l.phone].filter(Boolean).join(" and ") + "." : "") }),
      el("div", { cls: "package-book-buttons" }, [send, el("button", { type: "button", cls: "link", text: "Cancel", onclick: function () { A.closePanel(); } })]),
      result
    ]);
    panel.replaceChildren(el("p", { cls: "d-label", text: "Book a free strategy session" }), el("h2", { id: "d-title", text: name }),
      el("p", { cls: "muted", text: [l.email, l.phone].filter(Boolean).join(" · ") }), form);
    date.focus();
  }

  function paint() {
    var search = el("input", { type: "search", cls: "ys-search", placeholder: "Search by name, email, phone or ad…", "aria-label": "Search leads", value: query, autocomplete: "off" });
    var box = el("div");
    function draw() {
      query = search.value.trim();
      var q = query.toLowerCase(), digits = q.replace(/\D/g, "");
      var found = all.filter(function (l) {
        if (!q) return true;
        return [l.full_name, l.email, FROM[l.source], l.ad_name, l.campaign_name, l.adset_name, l.form_name].some(function (v) { return String(v || "").toLowerCase().indexOf(q) >= 0; }) ||
          (digits.length >= 3 && String(l.phone || "").replace(/\D/g, "").indexOf(digits) >= 0);
      });
      var nBooked = all.filter(function (l) { return booked[String(l.email || "").toLowerCase()]; }).length;
      box.replaceChildren(
        el("p", { cls: "muted ys-count", text: found.length + (found.length === 1 ? " lead" : " leads") + (q ? " found" : "") + (!q && nBooked ? " · " + nBooked + " booked a session" : "") }),
        found.length ? el("div", { cls: "records-table-wrap" }, [el("table", { cls: "records-table" }, [
          el("thead", {}, [el("tr", {}, ["Lead", "Came from", "Email", "Mobile", "Ad", "Ad campaign", "Received", "MailerLite", "Booked a session?", ""].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
          el("tbody", {}, found.map(function (l) {
            var m = ML[l.mailerlite_status] || [l.mailerlite_status || "—", ""];
            var bk = booked[String(l.email || "").toLowerCase()];
            var test = l.source === "meta_form" && !l.ad_id && !l.ad_name;
            return el("tr", {}, [
              el("th", { scope: "row", text: l.full_name || "—" }),
              el("td", { text: FROM[l.source] || l.source }),
              el("td", {}, [l.email ? el("a", { href: "mailto:" + l.email, text: l.email }) : "—"]),
              el("td", {}, [l.phone ? el("a", { href: "tel:" + l.phone.replace(/[^\d+]/g, ""), text: l.phone }) : "—"]),
              el("td", {}, [el("span", { text: l.ad_name || (test ? "Test lead" : "—") }), l.source === "meta_form" && l.form_name ? el("small", { cls: "muted lf-sub", text: l.form_name }) : null]),
              el("td", { text: [l.campaign_name, /^\d+$/.test(l.adset_name || "") ? null : l.adset_name].filter(Boolean).join(" · ") || "—" }), // a bare number is the ad set's ID, not its name
              el("td", { text: when(l.lead_created_at || l.created_at) }),
              el("td", {}, [el("span", { cls: "tag " + m[1], text: m[0], title: l.mailerlite_error || null })]),
              el("td", {}, bk ? [el("strong", { text: "Yes" }), el("small", { cls: "muted lf-sub", text: bk.map(function (x) { return when(x.starts_at); }).join(", ") })]
                : [el("span", { cls: "muted", text: l.source === "booking_page" ? "No, didn't choose a time" : "No" })]),
              el("td", { cls: "lf-book" }, [l.email || l.phone ? el("button", { type: "button", cls: "btn small", text: "Book", "aria-label": "Book a strategy session for " + (l.full_name || l.email), onclick: function () { bookLead(l); } }) : null])
            ]);
          }))
        ])]) : el("p", { cls: "y-empty", text: q ? "No leads match that search." : "No leads yet." })
      );
    }
    search.addEventListener("input", draw);
    root.replaceChildren(head(), lead(), search, box);
    draw();
    if (query) search.focus();
  }
})();
