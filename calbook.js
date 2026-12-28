/* Calendar → "Book a session": Selin books anyone, any session type, any date and time.
   1. Who: a new client, or one found by name, email or phone.  2. Session type, date and time.
   3. A package session (paid sessions only): if the client has a package with sessions left, it counts towards it.
   A strategy session is booked straight away, with no package question.
   The booking function's admin_book action (selin-ebeci-website repo) skips every availability rule, creates the Google Calendar
   event with a Meet link on hello@selinebeci.com, and sends the usual confirmation email and text and Selin's alert. */
(function () {
  "use strict";
  var TZ = "Australia/Sydney";
  var A, el, sb, body, who = null, types = null;

  function dayKey(d) { return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d); }
  function hm(d) { return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d); }
  function nice(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(iso)); }
  function nameOf(c) { return [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Client"; }
  function isStrategy(t) { return /strategy/i.test(t.name) || t.payment_mode === "free"; }
  function msg(text, ok) { return el("p", { cls: "d-msg" + (ok ? "" : " bad"), role: "status", text: text }); }
  function head(step) { return [el("p", { cls: "d-label", text: "Book a session · " + step }), el("h2", { id: "d-title", text: who ? nameOf(who) : "Who is it for?" })]; }

  window.SbBook = { open: function () {
    A = window.SbAdmin; el = A.el; sb = A.sb;
    who = null;
    body = A.openPanel();
    pickClient();
  } };

  // ---------- 1. the client ----------
  function pickClient() {
    var search = el("input", { type: "search", placeholder: "Search by name, email or phone…", "aria-label": "Search clients", autocomplete: "off" });
    var list = el("div", { cls: "bk-results" });
    var timer = null, n = 0;
    search.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(find, 250);
    });
    async function find() {
      var q = search.value.trim().replace(/[%,()*\\]/g, " ").trim(), mine = ++n;
      if (q.length < 2) { list.replaceChildren(); return; }
      var digits = q.replace(/\D/g, "");
      var or = ["first_name.ilike.%" + q + "%", "last_name.ilike.%" + q + "%", "email.ilike.%" + q + "%"];
      if (digits.length >= 3) or.push("phone.ilike.%" + digits.slice(-8) + "%");
      var parts = q.split(/\s+/);
      if (parts.length > 1) or.push("and(first_name.ilike.%" + parts[0] + "%,last_name.ilike.%" + parts.slice(1).join(" ") + "%)");
      var r = await sb.from("clients").select("id,first_name,last_name,email,phone,timezone").or(or.join(",")).order("first_name").limit(20);
      if (mine !== n) return;
      if (r.error) { list.replaceChildren(msg("Couldn't search: " + r.error.message)); return; }
      list.replaceChildren.apply(list, (r.data || []).length ? r.data.map(function (c) {
        return el("button", { type: "button", cls: "bk-client", onclick: function () { who = c; pickType(); } }, [
          el("strong", { text: nameOf(c) }), el("small", { text: [c.email, c.phone].filter(Boolean).join(" · ") || "No email or phone" })]);
      }) : [el("p", { cls: "muted", text: "No clients match. Add them as a new client below." })]);
    }

    var f = { first: el("input", { required: true, autocomplete: "off" }), last: el("input", { autocomplete: "off" }),
      email: el("input", { type: "email", autocomplete: "off" }), phone: el("input", { type: "tel", autocomplete: "off" }) };
    var newForm = el("form", { cls: "package-book-form bk-new", onsubmit: function (e) {
      e.preventDefault();
      who = { isNew: true, first_name: f.first.value.trim(), last_name: f.last.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim() };
      pickType();
    } }, [
      el("div", { cls: "package-book-when" }, [el("label", {}, ["First name", f.first]), el("label", {}, ["Last name (optional)", f.last])]),
      el("div", { cls: "package-book-when" }, [el("label", {}, ["Email", f.email]), el("label", {}, ["Mobile", f.phone])]),
      el("p", { cls: "hint", text: "The confirmation email and text go to the email and mobile you enter here." }),
      el("div", { cls: "package-book-buttons" }, [el("button", { type: "submit", cls: "btn small", text: "Next: session" })])
    ]);
    body.replaceChildren.apply(body, head("1 of 2").concat([
      el("h3", { text: "Existing client" }), el("div", { cls: "package-book-form" }, [search]), list,
      el("h3", { text: "New client" }), newForm
    ]));
    search.focus();
  }

  // ---------- 2. session type, date and time (and package) ----------
  async function pickType() {
    body.replaceChildren.apply(body, head("2 of 2").concat([el("p", { cls: "records-status", text: "Loading…" })]));
    if (!types) {
      var r = await sb.from("appointment_types").select("id,name,payment_mode,duration_minutes,is_active,sort_order,businesses(name,slug)")
        .eq("kind", "appointment").eq("is_active", true).order("sort_order");
      types = (r.data || []).filter(function (t) { var b = t.businesses || {}; return b.slug === "selin-ebeci" || b.slug === "authentic-self"; })
        .filter(function (t) { return t.payment_mode !== "full"; });
      // Selin Ebeci first, strategy sessions at the top.
      types.sort(function (a, b) {
        var x = (a.businesses.slug === "selin-ebeci" ? 0 : 2) + (isStrategy(a) ? 0 : 1), y = (b.businesses.slug === "selin-ebeci" ? 0 : 2) + (isStrategy(b) ? 0 : 1);
        return x - y || a.name.localeCompare(b.name);
      });
    }
    var credits = [];
    if (who.id) {
      var c = await sb.from("client_credits").select("id,sessions_total,sessions_used,expires_at,products(name)").eq("client_id", who.id).order("purchased_at", { ascending: false });
      credits = (c.data || []).filter(function (x) { return x.sessions_total - x.sessions_used > 0 && (!x.expires_at || new Date(x.expires_at) > new Date()); });
    }

    var typeSel = el("select", { required: true }, [el("option", { value: "", text: "Choose a session type…" })].concat(types.map(function (t) {
      return el("option", { value: t.id, text: t.name + " (" + t.duration_minutes + " min" + (t.businesses.slug === "authentic-self" ? ", Authentic Self" : "") + ")" });
    })));
    var now = new Date(Date.now() + 15 * 60000); now.setMinutes(now.getMinutes() < 30 ? 30 : 60, 0, 0);
    var date = el("input", { type: "date", required: true, value: dayKey(now) });
    var time = el("input", { type: "time", required: true, step: "300", value: hm(now) });
    var pkgBox = el("div");
    var pkgChoice = null;
    function showPkg() {
      var t = types.find(function (x) { return x.id === typeSel.value; });
      pkgChoice = null;
      if (!t || isStrategy(t) || !credits.length) {
        pkgBox.replaceChildren(t && !isStrategy(t) && who.id ? el("p", { cls: "hint", text: "No package with sessions left, so this won't come out of a package." }) : "");
        return;
      }
      var opts = credits.map(function (x, i) {
        var r = el("input", { type: "radio", name: "bk-pkg", value: x.id });
        if (i === 0) { r.checked = true; pkgChoice = x.id; }
        r.addEventListener("change", function () { pkgChoice = x.id; });
        var p = Array.isArray(x.products) ? x.products[0] : x.products;
        return el("label", { cls: "bk-radio" }, [r, " " + ((p && p.name) || "Package") + ": " + (x.sessions_total - x.sessions_used) + " of " + x.sessions_total + " left"]);
      });
      var none = el("input", { type: "radio", name: "bk-pkg", value: "" });
      none.addEventListener("change", function () { pkgChoice = null; });
      pkgBox.replaceChildren(el("fieldset", { cls: "bk-pkg" }, [el("legend", { text: "Count it towards a package?" })].concat(opts, [el("label", { cls: "bk-radio" }, [none, " No, don't use a package"])])));
    }
    typeSel.addEventListener("change", showPkg);
    var notes = el("input", { autocomplete: "off", placeholder: "Only you see this" });
    var send = el("button", { type: "submit", cls: "btn small", text: "Book it" });
    var result = el("div", { role: "status" });
    var form = el("form", { cls: "package-book-form", onsubmit: submit }, [
      el("label", {}, ["Session type", typeSel]),
      el("div", { cls: "package-book-when" }, [el("label", {}, ["Date", date]), el("label", {}, ["Time (Sydney)", time])]),
      pkgBox,
      el("label", {}, ["Note (optional)", notes]),
      el("p", { cls: "hint", text: "Any time works: opening hours, notice and clashes aren't checked. " +
        (who.email || who.phone ? "The client gets the confirmation email and text with the Meet link." : "This client has no email or mobile, so nothing is sent to them.") }),
      el("div", { cls: "package-book-buttons" }, [send, el("button", { type: "button", cls: "link", text: "Back", onclick: pickClient })]),
      result
    ]);
    body.replaceChildren.apply(body, head("2 of 2").concat([
      who.isNew ? el("p", { cls: "muted", text: "New client · " + ([who.email, who.phone].filter(Boolean).join(" · ") || "no email or mobile") }) :
        el("p", { cls: "muted", text: [who.email, who.phone].filter(Boolean).join(" · ") }), form]));
    typeSel.focus();

    async function submit(e) {
      e.preventDefault();
      if (send.disabled) return;
      send.disabled = true; send.textContent = "Booking…"; result.replaceChildren();
      var payload = { action: "admin_book", type_id: typeSel.value, local_start: date.value + "T" + time.value, notes: notes.value.trim() };
      if (who.id) payload.client_id = who.id;
      else { payload.first_name = who.first_name; payload.last_name = who.last_name; payload.email = who.email; payload.phone = who.phone; }
      if (pkgChoice) payload.credit_id = pkgChoice;
      try {
        var r = await A.api(A.BOOKING_API, payload);
        if (!r || !r.ok) throw new Error((r && r.error) || "The booking couldn't be made.");
        done(r);
      } catch (err) {
        result.replaceChildren(msg(err.message || "The booking couldn't be made."));
        send.disabled = false; send.textContent = "Book it";
      }
    }
  }

  function done(r) {
    var b = r.booking, sent = [r.sent && r.sent.email ? "email" : null, r.sent && r.sent.sms ? "text" : null].filter(Boolean);
    body.replaceChildren.apply(body, head("booked").concat([
      el("p", { cls: "d-when", text: nice(b.start) + " · " + b.type }),
      b.video_link ? el("p", {}, ["Google Meet: ", el("a", { href: b.video_link, target: "_blank", rel: "noopener", text: b.video_link })]) : null,
      msg(sent.length ? "Booked. The confirmation " + sent.join(" and ") + (sent.length > 1 ? " were" : " was") + " sent to " + nameOf(who) + "." : "Booked. Nothing was sent to the client.", true),
      el("div", { cls: "package-book-buttons" }, [
        el("button", { type: "button", cls: "btn small", text: "Book another", onclick: function () { who = null; pickClient(); } }),
        el("button", { type: "button", cls: "link", text: "Close", onclick: function () { A.closePanel(); } })])
    ]));
    A.reload(b.start);
  }
})();
