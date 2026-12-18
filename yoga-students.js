/* Yoga Students page (#yoga-students): every Yoga with Selin student, with a search box. Click a student to see
   their My Account from Selin's side: edit their details, see their plans and passes, move or cancel their classes.
   Uses the signed-in admin's session; row level security and the admin_* functions let only admins do this. */
(function () {
  "use strict";
  var TZ = "Australia/Sydney";
  var ERRORS = { NOT_BOOKED: "That booking is no longer active.", CLASS_UNAVAILABLE: "That class can't be booked.",
    ALREADY_BOOKED: "They're already booked into that class.", SAME_CLASS: "That's the class they're already in.",
    CLASS_FULL: "That class is full.", NOT_ADMIN: "Please sign in again as an admin." };
  var A, el, y, root, all = [], query = "", current = null;

  function name(s) { return [s.first_name, s.last_name].filter(Boolean).join(" ") || s.email || "Student"; }
  function day(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso)); }
  function time(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, "").toLowerCase(); }
  function when(s) { return day(s.starts_at) + ", " + time(s.starts_at); }
  function cname(s) { return s.title || (s.class_styles || {}).name || "Yoga with Selin"; }
  function money(c) { return "$" + (c / 100).toFixed(2).replace(/\.00$/, ""); }
  function msg(text, ok) { return el("p", { cls: "y-msg " + (ok ? "ok" : "bad"), role: "status", text: text }); }

  window.SbYogaStudents = {
    show: function () {
      A = window.SbAdmin; el = A.el; y = A.sb.schema("yoga"); root = document.getElementById("view-yoga-students");
      current ? openStudent(current) : list();
    }
  };

  // ---------- the list ----------
  async function list() {
    current = null;
    root.replaceChildren(head("Students"), el("p", { cls: "muted", text: "Loading students…" }));
    var r = await y.from("students").select("id,first_name,last_name,email,phone,created_at").order("first_name").limit(2000);
    if (r.error) { root.replaceChildren(head("Students"), msg("Students couldn't be loaded: " + r.error.message)); return; }
    all = r.data || [];
    var search = el("input", { type: "search", cls: "ys-search", placeholder: "Search by name, email or phone…", "aria-label": "Search students", value: query, autocomplete: "off" });
    var box = el("div");
    function paint() {
      query = search.value.trim();
      var q = query.toLowerCase(), digits = q.replace(/\D/g, "");
      var found = all.filter(function (s) {
        if (!q) return true;
        return name(s).toLowerCase().indexOf(q) >= 0 || String(s.email || "").toLowerCase().indexOf(q) >= 0 ||
          (digits.length >= 3 && String(s.phone || "").replace(/\D/g, "").indexOf(digits) >= 0);
      });
      box.replaceChildren(
        el("p", { cls: "muted ys-count", text: found.length + (found.length === 1 ? " student" : " students") + (q ? " found" : "") }),
        found.length ? el("div", { cls: "records-table-wrap" }, [el("table", { cls: "records-table" }, [
          el("thead", {}, [el("tr", {}, ["Student", "Email", "Mobile", "Joined"].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
          el("tbody", {}, found.map(function (s) {
            return el("tr", {}, [
              el("th", { scope: "row" }, [el("button", { type: "button", cls: "link ys-name", onclick: function () { openStudent(s.id); } }, [name(s)])]),
              el("td", { text: s.email || "—" }), el("td", { text: s.phone || "—" }), el("td", { text: day(s.created_at) })
            ]);
          }))
        ])]) : el("p", { cls: "y-empty", text: q ? "No students match that search." : "No students yet." })
      );
    }
    search.addEventListener("input", paint);
    root.replaceChildren(head("Students"), search, box);
    paint();
    if (query) search.focus();
  }

  function head(title, back) {
    return el("div", { cls: "y-head" }, [el("h1", { text: title }), el("div", { cls: "y-nav" }, [
      back ? el("button", { type: "button", cls: "btn ghost small", onclick: list }, ["← All students"]) : null,
      el("a", { cls: "btn ghost small", href: "#yoga" }, ["← Classes"])
    ])]);
  }

  // ---------- one student ----------
  async function openStudent(id) {
    current = id;
    root.replaceChildren(head("Student", true), el("p", { cls: "muted", text: "Loading…" }));
    var res = await Promise.all([
      y.from("students").select("id,first_name,last_name,email,phone,internal_notes,user_id,created_at").eq("id", id).maybeSingle(),
      y.from("class_bookings").select("id,session_id,status,paid_with,student_pass_id,membership_id,checked_in_at,class_sessions(id,starts_at,ends_at,title,status,class_styles(name)),student_passes(products(name)),memberships(products(name))")
        .eq("student_id", id).neq("status", "canceled"),
      y.from("student_passes").select("id,credits_total,credits_used,starts_at,expires_at,status,created_at,products(name)").eq("student_id", id).order("created_at", { ascending: false }),
      y.from("memberships").select("id,status,started_at,current_period_end,cancel_at,products(name,price_cents,billing_interval)").eq("student_id", id).order("started_at", { ascending: false })
    ]);
    var st = res[0].data;
    if (!st) { root.replaceChildren(head("Student", true), msg(res[0].error ? res[0].error.message : "That student couldn't be found.")); return; }
    if (current !== id) return;
    var now = new Date().toISOString();
    var rows = (res[1].data || []).filter(function (b) { return b.class_sessions; });
    var upcoming = rows.filter(function (b) { return b.status === "booked" && b.class_sessions.starts_at >= now; })
      .sort(function (a, b) { return a.class_sessions.starts_at.localeCompare(b.class_sessions.starts_at); });
    var past = rows.filter(function (b) { return upcoming.indexOf(b) < 0; })
      .sort(function (a, b) { return b.class_sessions.starts_at.localeCompare(a.class_sessions.starts_at); });

    root.replaceChildren(
      head(name(st), true),
      section("Details", [details(st)]),
      section("Upcoming classes", upcoming.length ? upcoming.map(function (b) { return upcomingRow(st, b); }) : [el("p", { cls: "y-empty", text: "No classes booked." })]),
      section("Weekly plans", (res[3].data || []).length ? res[3].data.map(planRow) : [el("p", { cls: "y-empty", text: "No weekly plan." })]),
      section("Passes", (res[2].data || []).length ? res[2].data.map(passRow) : [el("p", { cls: "y-empty", text: "No passes." })]),
      section("Past classes", past.length ? past.map(pastRow) : [el("p", { cls: "y-empty", text: "No past classes." })])
    );
  }

  function section(title, kids) { return el("section", { cls: "y-class ys-sec" }, [el("h2", { cls: "ys-h", text: title })].concat(kids)); }
  function paidWith(b) {
    return (b.memberships && b.memberships.products && b.memberships.products.name) || (b.student_passes && b.student_passes.products && b.student_passes.products.name) ||
      ({ payment: "Paid separately", comp: "Complimentary", free: "Free", intro_offer: "First Class Free" })[b.paid_with] || b.paid_with || "";
  }

  // Their details: view, then Edit details.
  function details(st) {
    var box = el("div", { cls: "ys-body" });
    function view(note) {
      box.replaceChildren(
        el("dl", { cls: "ys-dl" }, [
          el("dt", { text: "Name" }), el("dd", { text: name(st) }),
          el("dt", { text: "Email" }), el("dd", { text: st.email || "—" }),
          el("dt", { text: "Mobile" }), el("dd", { text: st.phone || "Not added" }),
          el("dt", { text: "Login" }), el("dd", { text: st.user_id ? "Has an account" : "No login yet (booked without an account)" }),
          el("dt", { text: "Joined" }), el("dd", { text: day(st.created_at) }),
          el("dt", { text: "Notes" }), el("dd", { text: st.internal_notes || "—" })
        ]),
        el("button", { type: "button", cls: "btn ghost small", onclick: form }, ["Edit details"])
      );
      if (note) box.appendChild(msg(note, true));
    }
    function form() {
      var f = el("form", { cls: "y-form" }, [
        el("label", {}, ["First name", el("input", { name: "first_name", required: true, value: st.first_name || "", autocomplete: "off" })]),
        el("label", {}, ["Last name", el("input", { name: "last_name", value: st.last_name || "", autocomplete: "off" })]),
        el("label", {}, ["Email", el("input", { name: "email", type: "email", required: true, value: st.email || "", autocomplete: "off" })]),
        el("label", {}, ["Mobile", el("input", { name: "phone", type: "tel", value: st.phone || "", autocomplete: "off" })]),
        el("label", { cls: "ys-wide" }, ["Notes (only you see these)", el("input", { name: "internal_notes", value: st.internal_notes || "", autocomplete: "off" })]),
        el("button", { cls: "btn", type: "submit" }, ["Save details"]),
        el("button", { cls: "link", type: "button", onclick: function () { view(); } }, ["Cancel"])
      ]);
      var out = el("p", { cls: "y-msg" });
      f.addEventListener("submit", async function (e) {
        e.preventDefault();
        var d = Object.fromEntries(new FormData(f));
        var next = { first_name: String(d.first_name).trim(), last_name: String(d.last_name || "").trim() || null, email: String(d.email).trim().toLowerCase(),
          phone: String(d.phone || "").trim() || null, internal_notes: String(d.internal_notes || "").trim() || null };
        if (!next.first_name) { out.className = "y-msg bad"; out.textContent = "Please add a first name."; return; }
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(next.email)) { out.className = "y-msg bad"; out.textContent = "Please add a valid email."; return; }
        f.querySelector("button[type=submit]").disabled = true; out.className = "y-msg"; out.textContent = "Saving…";
        var r = await y.from("students").update(next).eq("id", st.id).select("id");
        if (r.error || !(r.data || []).length) {
          f.querySelector("button[type=submit]").disabled = false; out.className = "y-msg bad";
          out.textContent = r.error && r.error.code === "23505" ? "Another student already uses that email." : "Couldn't save: " + ((r.error && r.error.message) || "please sign in again.");
          return;
        }
        Object.assign(st, next);
        var i = all.findIndex(function (s) { return s.id === st.id; }); if (i >= 0) Object.assign(all[i], next);
        root.querySelector(".y-head h1").textContent = name(st);
        view("Details saved.");
      });
      box.replaceChildren(f, out);
      f.querySelector("input").focus();
    }
    view();
    return box;
  }

  // An upcoming class: Move to another class, or Cancel.
  function upcomingRow(st, b) {
    var s = b.class_sessions, row = el("div", { cls: "y-row" }), late = Date.parse(s.starts_at) - Date.now() < 12 * 3600e3;
    function show(note, ok) {
      row.replaceChildren(
        el("div", { cls: "y-who" }, [el("b", { text: cname(s) }), el("div", { cls: "muted", text: when(s) + " · " + paidWith(b) }), note ? msg(note, ok) : null]),
        el("div", { cls: "y-actions" }, [
          el("button", { type: "button", cls: "btn ghost small", onclick: move }, ["Move"]),
          el("button", { type: "button", cls: "btn ghost small", onclick: cancel }, ["Cancel"])
        ])
      );
    }
    async function move() {
      row.replaceChildren(el("p", { cls: "muted", text: "Loading classes…" }));
      var r = await y.from("class_sessions").select("id,starts_at,title,status,capacity,class_styles(name)").eq("status", "scheduled").eq("kind", "class")
        .gte("starts_at", new Date().toISOString()).neq("id", s.id).order("starts_at").limit(120);
      var pick = el("select", { "aria-label": "Move to" }, [el("option", { value: "", text: "Choose a class…" })].concat((r.data || []).map(function (c) {
        return el("option", { value: c.id, text: when(c) + " · " + cname(c) });
      })));
      var go = el("button", { type: "button", cls: "btn small" }, ["Move them"]);
      go.addEventListener("click", async function () {
        if (!pick.value) return;
        go.disabled = true;
        var m = await y.rpc("admin_move_booking", { p_booking_id: b.id, p_session_id: pick.value });
        if (m.error) { go.disabled = false; return show(ERRORS[m.error.message] || m.error.message); }
        openStudent(st.id);
      });
      row.replaceChildren(el("div", { cls: "y-who" }, [el("b", { text: "Move " + cname(s) + ", " + when(s) }),
        el("div", { cls: "ys-move" }, [pick, go, el("button", { type: "button", cls: "link", onclick: function () { show(); } }, ["Back"])]),
        el("p", { cls: "muted", text: "They'll get a new calendar invite for the new class, and the old one is removed." })]));
      pick.focus();
    }
    function cancel() {
      var give = el("input", { type: "checkbox", checked: true });
      var hasPass = !!b.student_pass_id;
      var yes = el("button", { type: "button", cls: "btn small" }, ["Yes, cancel"]);
      yes.addEventListener("click", async function () {
        yes.disabled = true;
        var c = await y.rpc("admin_cancel_booking", { p_booking_id: b.id, p_return_class: hasPass ? give.checked : true });
        if (c.error) { yes.disabled = false; return show(ERRORS[c.error.message] || c.error.message); }
        openStudent(st.id);
      });
      row.replaceChildren(el("div", { cls: "y-who" }, [
        el("b", { text: "Cancel " + cname(s) + ", " + when(s) + "?" }),
        hasPass ? el("label", { cls: "ys-check" }, [give, " Give the class back to their " + paidWith(b) + (late ? " (it's less than 12 hours away)" : "")]) : null,
        el("p", { cls: "muted", text: "Their calendar invite is removed, so Google lets them know it's cancelled." }),
        el("div", { cls: "ys-move" }, [yes, el("button", { type: "button", cls: "link", onclick: function () { show(); } }, ["Keep it"])])
      ]));
    }
    show();
    return row;
  }

  function pastRow(b) {
    var s = b.class_sessions;
    var status = b.status === "late_cancel" ? "Late cancel" : b.status === "attended" || b.checked_in_at ? "Attended" : b.status === "no_show" ? "No show"
      : s.starts_at >= new Date().toISOString() ? "Booked" : "Not checked in";
    return el("div", { cls: "y-row" + (b.status === "attended" ? " attended" : "") }, [
      el("div", { cls: "y-who" }, [el("b", { text: cname(s) }), el("div", { cls: "muted", text: when(s) + " · " + paidWith(b) })]),
      el("span", { cls: b.status === "attended" ? "y-ok" : "muted", text: status })
    ]);
  }
  function planRow(m) {
    var p = m.products || {}, price = p.price_cents ? money(p.price_cents) + (p.billing_interval ? " a " + p.billing_interval : "") : "";
    var bits = [price, "since " + day(m.started_at), m.cancel_at ? "ends " + day(m.cancel_at) : m.current_period_end && m.status === "active" ? "renews " + day(m.current_period_end) : ""].filter(Boolean);
    var tag = m.cancel_at && m.status === "active" ? "Ending" : m.status === "active" ? "Active" : m.status === "canceled" ? "Ended" : m.status;
    return el("div", { cls: "y-row" }, [el("div", { cls: "y-who" }, [el("b", { text: p.name || "Weekly plan" }), el("div", { cls: "muted", text: bits.join(" · ") })]),
      el("span", { cls: tag === "Active" ? "y-ok" : "muted", text: tag })]);
  }
  function passRow(x) {
    var left = x.credits_total == null ? "Unlimited classes" : (x.credits_total - x.credits_used) + " of " + x.credits_total + " left";
    var usable = x.status === "active" && (!x.expires_at || x.expires_at > new Date().toISOString());
    var tag = usable ? "Active" : x.status === "refunded" ? "Refunded" : x.status === "used_up" ? "Used" : "Expired";
    return el("div", { cls: "y-row" }, [el("div", { cls: "y-who" }, [el("b", { text: (x.products || {}).name || "Class pass" }),
      el("div", { cls: "muted", text: [left, "bought " + day(x.created_at || x.starts_at), x.expires_at ? "until " + day(x.expires_at) : ""].filter(Boolean).join(" · ") })]),
      el("span", { cls: usable ? "y-ok" : "muted", text: tag })]);
  }
})();
