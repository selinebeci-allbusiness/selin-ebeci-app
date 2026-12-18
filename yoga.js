/* Yoga tab: Yoga with Selin at Coorabell Hall (the `yoga` schema, the same booking system as Bloom Yoga Ballina).
   A month of classes with day tabs; the class on now (or next) is open with its students. Check in / No show,
   add a student at the door (an existing student's plan is used automatically, otherwise they pay by card here),
   add classes, cancel a class. Uses the signed-in admin's session; row level security lets only admins do this. */
(function () {
  "use strict";
  var SUPABASE_URL = "https://tcglzmwtmkylvhrxxosg.supabase.co";
  var SUPABASE_KEY = "sb_publishable_RHOEkqHvd8CshT8TGewO9Q_Av9JtgDG";
  var CHECKOUT_API = SUPABASE_URL + "/functions/v1/yoga-checkout";
  var TZ = "Australia/Sydney";
  var OFFERS = [
    { slug: "drop-in", name: "Drop In", price: "$30", note: "one class" },
    { slug: "one-class-weekly", name: "One Class a Week", price: "$20 a week", note: "weekly, cancel any time" },
    { slug: "unlimited-weekly", name: "Unlimited", price: "$34 a week", note: "weekly, cancel any time" }
  ];
  var ERRORS = { CLASS_ENDED: "This class has finished.", CLASS_UNAVAILABLE: "This class can't be booked.", CLASS_FULL: "This class is full.",
    NO_STUDENT: "That student couldn't be found.", ALREADY_BOOKED: "They're already booked into this class.",
    ALREADY_SUBSCRIBED: "They already have this weekly plan.", STRIPE_NOT_CONFIGURED: "Card payments aren't switched on yet." };

  var A, el, sb, y, root, state = { start: null, day: null, classes: [], open: {}, busy: null };
  function dayKey(d) { return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d); }
  function addDays(k, n) { var d = new Date(k + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  // One month at a time: from the start day to the day before the same date next month.
  function addMonths(k, n) { var d = new Date(k + "T12:00:00Z"), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); var last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last)); return d.toISOString().slice(0, 10); }
  function lastDay(k) { return addDays(addMonths(k, 1), -1); }
  function fmtKey(k, o) { return new Intl.DateTimeFormat("en-AU", Object.assign({ timeZone: "UTC" }, o)).format(new Date(k + "T12:00:00Z")); }
  function time(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, "").toLowerCase(); }
  // Ballina wall-clock date + time -> ISO instant (DST-safe: works out the offset for that moment).
  function toIso(k, hm) {
    var guess = new Date(k + "T" + hm + ":00Z");
    var local = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .format(guess).replace(", ", "T") + ":00Z");
    return new Date(guess.getTime() - (local - guess)).toISOString();
  }
  function name(s) { return [s.first_name, s.last_name].filter(Boolean).join(" ") || s.email || "Student"; }

  window.SbYoga = {
    show: function () {
      A = window.SbAdmin; el = A.el; sb = A.sb; y = sb.schema("yoga"); root = document.getElementById("view-yoga");
      if (state.start) return load();
      state.start = dayKey(new Date());
      // Before the first class (or in a quiet fortnight), open on the next class.
      y.from("class_sessions").select("starts_at").eq("status", "scheduled").gte("starts_at", new Date().toISOString()).order("starts_at").limit(1)
        .then(function (r) { var n = (r.data || [])[0]; if (n && dayKey(new Date(n.starts_at)) > lastDay(state.start)) state.start = dayKey(new Date(n.starts_at)); load(); });
    }
  };

  async function load() {
    root.replaceChildren(el("h1", { text: "Yoga at Coorabell" }), el("p", { cls: "muted", text: "Loading classes…" }));
    var from = toIso(state.start, "00:00"), to = toIso(addDays(lastDay(state.start), 1), "00:00");
    var s = await y.from("class_sessions").select("id,title,status,starts_at,ends_at,capacity,cancel_reason,class_styles(name)")
      .gte("starts_at", from).lt("starts_at", to).order("starts_at");
    if (s.error) { root.replaceChildren(el("h1", { text: "Yoga at Coorabell" }), el("p", { cls: "cal-msg", text: "Classes couldn't be loaded: " + s.error.message })); return; }
    var ids = (s.data || []).map(function (c) { return c.id; });
    var b = ids.length ? await y.from("class_bookings")
      .select("id,session_id,student_id,status,paid_with,checked_in_at,students(first_name,last_name,email,phone),student_passes(credits_total,credits_used,products(name)),memberships(products(name))")
      .in("session_id", ids).in("status", ["booked", "attended", "no_show"]).order("created_at") : { data: [] };
    state.classes = (s.data || []).map(function (c) {
      c.attendees = (b.data || []).filter(function (x) { return x.session_id === c.id; });
      return c;
    });
    // Before the first class, open on the first day with a class.
    var today = dayKey(new Date());
    if (!state.day) {
      var first = state.classes.find(function (c) { return c.status === "scheduled"; });
      state.day = state.classes.some(function (c) { return dayKey(new Date(c.starts_at)) === today; }) || !first ? today : dayKey(new Date(first.starts_at));
      if (state.day > lastDay(state.start)) state.day = state.start;
    }
    render();
  }

  function render() {
    var days = []; for (var k = state.start; k <= lastDay(state.start); k = addDays(k, 1)) days.push(k);
    var head = el("div", { cls: "y-head" }, [
      el("h1", { text: "Yoga at Coorabell" }),
      el("div", { cls: "y-nav" }, [
        el("button", { cls: "arrow", type: "button", "aria-label": "Earlier", onclick: function () { state.start = addMonths(state.start, -1); state.day = state.start; load(); } }, ["‹"]),
        el("span", { text: fmtKey(days[0], { day: "numeric", month: "short" }) + " – " + fmtKey(days[days.length - 1], { day: "numeric", month: "short", year: "numeric" }) }),
        el("button", { cls: "arrow", type: "button", "aria-label": "Later", onclick: function () { state.start = addDays(lastDay(state.start), 1); state.day = state.start; load(); } }, ["›"]),
        el("button", { cls: "btn ghost small", type: "button", onclick: function () { state.start = dayKey(new Date()); state.day = null; load(); } }, ["Today"]),
        el("button", { cls: "btn small", type: "button", onclick: addClassForm }, ["+ Add a class"]),
        el("a", { cls: "btn ghost small", href: "#yoga-students" }, ["Students"])
      ])
    ]);
    // Only the days that have a class (Tuesdays, Thursdays and Saturdays), not every day of the fortnight.
    var classDays = days.filter(function (k) { return state.classes.some(function (c) { return dayKey(new Date(c.starts_at)) === k; }); });
    if (classDays.length && classDays.indexOf(state.day) < 0) state.day = classDays.find(function (k) { return k >= dayKey(new Date()); }) || classDays[0];
    var tabs = el("div", { cls: "y-days" }, classDays.map(function (k) {
      var n = state.classes.filter(function (c) { return dayKey(new Date(c.starts_at)) === k && c.status === "scheduled"; }).length;
      return el("button", { type: "button", cls: "y-day" + (k === state.day ? " on" : "") + (n ? " has" : ""), title: fmtKey(k, { weekday: "long", day: "numeric", month: "long" }),
        onclick: function () { state.day = k; render(); } }, [el("small", { text: fmtKey(k, { weekday: "short" }).slice(0, 2).toUpperCase() }), el("b", { text: String(+k.slice(8)) })]);
    }));
    var list = state.classes.filter(function (c) { return dayKey(new Date(c.starts_at)) === state.day; });
    var now = Date.now();
    var nearest = (list.find(function (c) { return Date.parse(c.starts_at) <= now && now < Date.parse(c.ends_at); }) ||
      list.find(function (c) { return Date.parse(c.starts_at) > now; }) || list[list.length - 1] || {}).id;
    var body = list.length ? list.map(function (c) { return classCard(c, state.open[c.id] != null ? state.open[c.id] : c.id === nearest); })
      : [el("p", { cls: "y-empty", text: classDays.length ? "No classes on this day." : "No classes in this month." })];
    root.replaceChildren.apply(root, [head, tabs].concat(body));
  }

  function classCard(c, open) {
    var booked = c.attendees.filter(function (a) { return a.status !== "no_show"; }).length;
    var live = c.status === "scheduled" && Date.parse(c.ends_at) > Date.now();
    var header = el("div", { cls: "y-chead" }, [
      el("button", { type: "button", cls: "y-toggle", "aria-expanded": open ? "true" : "false", onclick: function () { state.open[c.id] = !open; render(); } }, [
        el("span", { cls: "muted", text: open ? "▾" : "▸" }),
        el("b", { text: time(c.starts_at) }),
        el("span", { text: (c.title || (c.class_styles || {}).name || "Yoga with Selin") + (c.status === "canceled" ? " (cancelled)" : "") }),
        el("span", { cls: "y-count", text: booked + "/" + c.capacity })
      ]),
      live ? el("span", { cls: "y-add" }, [
        el("button", { type: "button", cls: "btn ghost small", onclick: function () { addStudent(c, "existing"); } }, ["+ Existing student"]),
        el("button", { type: "button", cls: "btn ghost small", onclick: function () { addStudent(c, "new"); } }, ["+ New student"])
      ]) : null
    ]);
    if (!open) return el("section", { cls: "y-class" }, [header]);
    var rows = c.attendees.length ? c.attendees.map(function (a) { return attendee(a); }) : [el("p", { cls: "y-empty", text: "No students booked yet." })];
    var foot = c.status === "scheduled" ? el("div", { cls: "y-foot" }, [
      el("span", { cls: "muted", text: time(c.starts_at) + " – " + time(c.ends_at) + " · Coorabell Hall" }),
      el("button", { type: "button", cls: "link", onclick: function () { cancelClass(c, booked); } }, ["Cancel this class"])
    ]) : el("div", { cls: "y-foot" }, [el("span", { cls: "muted", text: c.cancel_reason || "Cancelled" })]);
    return el("section", { cls: "y-class" }, [header].concat(rows, [foot]));
  }

  function attendee(a) {
    var st = a.students || {}, sp = a.student_passes, mem = a.memberships;
    var pkg = (mem && mem.products && mem.products.name) || (sp && sp.products && sp.products.name) ||
      ({ payment: "Paid separately", comp: "Complimentary", free: "Free" })[a.paid_with] || a.paid_with || "";
    var busy = state.busy === a.id;
    var act = function (status) { return async function () {
      state.busy = a.id; render();
      var patch = status === "attended" ? { status: "attended", checked_in_at: new Date().toISOString() } : status === "no_show" ? { status: "no_show", checked_in_at: null } : { status: "booked", checked_in_at: null };
      var r = await y.from("class_bookings").update(patch).eq("id", a.id);
      state.busy = null;
      if (r.error) alertRow(r.error.message);
      load();
    }; };
    var actions = a.status === "booked"
      ? [el("button", { type: "button", cls: "btn small", disabled: busy, onclick: act("attended") }, ["Check in"]),
         el("button", { type: "button", cls: "btn ghost small", disabled: busy, onclick: act("no_show") }, ["No show"])]
      : [el("span", { cls: a.status === "attended" ? "y-ok" : "muted", text: a.status === "attended" ? "✓ Checked in" : "No show" }),
         el("button", { type: "button", cls: "btn ghost small", disabled: busy, onclick: act("booked") }, ["Undo"])];
    return el("div", { cls: "y-row " + a.status }, [
      el("div", { cls: "y-who" }, [
        el("b", { text: name(st) }), st.email ? el("span", { cls: "muted", text: " (" + st.email + ")" }) : null,
        el("div", { cls: "muted", text: "Booked with: " + (pkg || "–") + (sp && sp.credits_total != null ? " · " + (sp.credits_total - sp.credits_used) + " of " + sp.credits_total + " left" : "") + (st.phone ? " · " + st.phone : "") })
      ]),
      el("div", { cls: "y-actions" }, actions)
    ]);
  }
  function alertRow(m) { var p = root.querySelector(".y-alert") || root.insertBefore(el("p", { cls: "cal-msg y-alert" }), root.children[1]); p.textContent = m; }

  async function cancelClass(c, booked) {
    var reason = prompt((booked ? booked + " student(s) are booked and will be told nothing automatically. " : "") + "Cancel this class? Add a short reason (optional):", "");
    if (reason === null) return;
    var r = await y.rpc("admin_cancel_class", { p_session_id: c.id, p_reason: reason || null });
    if (r.error) alertRow(r.error.message); else load();
  }

  // ---------- popup ----------
  function modal(title, sub) {
    var bg = el("div", { cls: "y-modal-bg" }), box = el("div", { cls: "y-modal", role: "dialog", "aria-modal": "true" });
    var close = function () { document.removeEventListener("keydown", esc); if (box._checkout) try { box._checkout.destroy(); } catch (e) {} bg.remove(); };
    var esc = function (e) { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", esc);
    bg.addEventListener("click", function (e) { if (e.target === bg) close(); });
    box.appendChild(el("div", { cls: "y-mhead" }, [el("div", {}, [el("h2", { text: title }), sub ? el("p", { cls: "muted", text: sub }) : null]),
      el("button", { cls: "close", type: "button", "aria-label": "Close", onclick: close }, ["×"])]));
    var content = el("div", { cls: "y-mbody" });
    box.appendChild(content); bg.appendChild(box); document.body.appendChild(bg);
    return { box: box, body: content, close: close };
  }

  function addStudent(c, tab) {
    var m = modal(c.title || (c.class_styles || {}).name || "Yoga with Selin", fmtKey(dayKey(new Date(c.starts_at)), { weekday: "short", day: "numeric", month: "short" }) + ", " + time(c.starts_at));
    var msg = el("p", { cls: "y-msg" });
    var tabs = el("div", { cls: "y-tabs" });
    var area = el("div");
    function setTab(t) {
      tab = t; msg.textContent = ""; msg.className = "y-msg";
      tabs.replaceChildren(
        el("button", { type: "button", cls: t === "existing" ? "on" : "", onclick: function () { setTab("existing"); } }, ["Existing student"]),
        el("button", { type: "button", cls: t === "new" ? "on" : "", onclick: function () { setTab("new"); } }, ["New student"]));
      if (t === "existing") existing(); else newForm();
    }
    function say(t, ok) { msg.textContent = t; msg.className = "y-msg " + (ok ? "ok" : "bad"); }

    function existing() {
      var input = el("input", { type: "search", placeholder: "Type a name or email…", autocomplete: "off" });
      var results = el("div", { cls: "y-results" }), timer = null, last = "";
      input.addEventListener("input", function () {
        clearTimeout(timer);
        var q = input.value.trim();
        if (q.length < 2) { results.textContent = ""; return; }
        timer = setTimeout(async function () {
          var safe = q.replace(/[,()%]/g, " ");
          var r = await y.from("students").select("id,first_name,last_name,email,phone")
            .or("first_name.ilike.%" + safe + "%,last_name.ilike.%" + safe + "%,email.ilike.%" + safe + "%").order("first_name").limit(8);
          if (input.value.trim() !== q) return;
          last = q;
          results.replaceChildren.apply(results, (r.data || []).length ? r.data.map(function (s) {
            return el("button", { type: "button", onclick: function () { book(s); } }, [el("b", { text: name(s) }), s.email ? el("span", { cls: "muted", text: " (" + s.email + ")" }) : null]);
          }) : [el("p", { cls: "muted", text: "No one found. Use “New student”." })]);
        }, 200);
      });
      area.replaceChildren(input, results);
      input.focus();
    }

    function newForm() {
      var f = el("form", { cls: "y-form" }, [
        el("input", { name: "first_name", placeholder: "First name", required: true, autocomplete: "off" }),
        el("input", { name: "last_name", placeholder: "Last name", autocomplete: "off" }),
        el("input", { name: "email", type: "email", placeholder: "Email", required: true, autocomplete: "off" }),
        el("input", { name: "phone", type: "tel", placeholder: "Phone (optional)", autocomplete: "off" }),
        el("button", { cls: "btn", type: "submit" }, ["Add and choose a plan"])
      ]);
      f.addEventListener("submit", async function (e) {
        e.preventDefault();
        var d = Object.fromEntries(new FormData(f)), email = String(d.email || "").trim().toLowerCase();
        f.querySelector("button").disabled = true;
        var found = await y.from("students").select("id,first_name,last_name,email,phone").ilike("email", email).limit(1);
        var s = (found.data || [])[0];
        if (!s) {
          var ins = await y.from("students").insert({ first_name: String(d.first_name).trim(), last_name: String(d.last_name || "").trim() || null,
            email: email, phone: String(d.phone || "").trim() || null, source: "admin" }).select("id,first_name,last_name,email,phone").single();
          if (ins.error) { f.querySelector("button").disabled = false; return say(ins.error.message); }
          s = ins.data;
        }
        book(s);
      });
      area.replaceChildren(f);
      f.querySelector("input").focus();
    }

    async function book(s) {
      say("Checking " + name(s) + "…", true);
      var r = await y.rpc("admin_book_student", { p_session_id: c.id, p_student_id: s.id });
      if (r.error) return say(ERRORS[r.error.message] || r.error.message);
      var d = r.data || {};
      if (d.status === "already") { say(name(s) + " is already booked into this class.", true); return; }
      if (d.status === "booked") {
        say("✓ " + name(s) + " is booked with " + d.used + (d.total != null ? " · " + d.left + " of " + d.total + " left" : "") + ".", true);
        area.textContent = ""; load(); return;
      }
      say(name(s) + " has no plan for this class. Choose one and they can pay by card here:", true);
      area.replaceChildren(el("div", { cls: "y-offers" }, OFFERS.map(function (o) {
        return el("button", { type: "button", onclick: function () { pay(s, o); } }, [el("b", { text: o.name }), " ", el("span", { text: o.price }), el("small", { text: o.note })]);
      }).concat([el("button", { type: "button", cls: "link", onclick: function () { setTab(tab); } }, ["Cancel"])])));
    }

    async function pay(s, o) {
      say("Opening the card payment…", true);
      try {
        var token = (await sb.auth.getSession()).data.session.access_token;
        var r = await fetch(CHECKOUT_API, { method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create", session_id: c.id, product: o.slug, student_id: s.id, return_url: "https://app.selinebeci.com/" }) });
        var j = await r.json();
        if (!r.ok || !j.client_secret) throw new Error(ERRORS[j.error] || j.error || "The payment couldn't start.");
        if (!window.Stripe) await new Promise(function (ok, no) { var sc = document.createElement("script"); sc.src = "https://js.stripe.com/dahlia/stripe.js"; sc.onload = ok; sc.onerror = function () { no(new Error("Card payments couldn't load.")); }; document.head.appendChild(sc); });
        var stripe = window.Stripe(j.publishable_key), make = (stripe.createEmbeddedCheckoutPage || stripe.initEmbeddedCheckout).bind(stripe);
        var holder = el("div", { id: "yogaCheckout", cls: "y-checkout" });
        area.replaceChildren(el("button", { type: "button", cls: "link", onclick: function () { if (m.box._checkout) m.box._checkout.destroy(); m.box._checkout = null; book(s); } }, ["← Back to plans"]), holder);
        say(o.name + " for " + name(s) + ": enter their card below.", true);
        m.box._checkout = await make({ fetchClientSecret: async function () { return j.client_secret; }, onComplete: function () { done(s, j.checkout_id); } });
        m.box._checkout.mount("#yogaCheckout");
      } catch (e) { say(e.message); }
    }

    async function done(s, id) {
      if (m.box._checkout) try { m.box._checkout.destroy(); } catch (e) {}
      m.box._checkout = null; area.textContent = "";
      say("Payment received. Booking them in…", true);
      var res = {};
      for (var i = 0; i < 6; i++) {
        var r = await fetch(CHECKOUT_API, { method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "status", checkout_id: id }) });
        res = await r.json().catch(function () { return {}; });
        if (res.status === "booked" || res.status === "not_booked") break;
        await new Promise(function (ok) { setTimeout(ok, 2000); });
      }
      if (res.status === "booked") say("✓ Paid and booked: " + name(s) + ", " + res.product + ". A receipt and booking email are on their way.", true);
      else say("Payment received, but the class couldn't be booked" + (res.reason ? " (" + res.reason + ")" : "") + ". Their " + (res.product || "plan") + " is saved to their account.");
      load();
    }

    m.body.append(tabs, msg, area);
    setTab(tab);
  }

  // ---------- add a class ----------
  function addClassForm() {
    var m = modal("Add a class", "Yoga with Selin at Coorabell Hall");
    var f = el("form", { cls: "y-form" }, [
      el("label", {}, ["Date", el("input", { name: "date", type: "date", required: true, value: state.day || dayKey(new Date()) })]),
      el("label", {}, ["Start time", el("input", { name: "time", type: "time", required: true, value: "07:30" })]),
      el("label", {}, ["Length (minutes)", el("input", { name: "mins", type: "number", min: "15", step: "5", required: true, value: "60" })]),
      el("label", {}, ["Spots", el("input", { name: "cap", type: "number", min: "1", required: true, value: "40" })]),
      el("label", {}, ["Name (optional)", el("input", { name: "title", placeholder: "Yoga with Selin" })]),
      el("label", { cls: "y-check" }, [el("input", { name: "weeks", type: "checkbox" }), " Repeat weekly for 12 weeks"]),
      el("button", { cls: "btn", type: "submit" }, ["Add"])
    ]);
    var msg = el("p", { cls: "y-msg" });
    f.addEventListener("submit", async function (e) {
      e.preventDefault();
      var d = Object.fromEntries(new FormData(f));
      f.querySelector("button").disabled = true;
      var meta = await Promise.all([y.from("class_styles").select("id").eq("slug", "yoga").single(), y.from("teachers").select("id").limit(1).single(), y.from("locations").select("id").limit(1).single()]);
      var rows = [];
      for (var w = 0; w < (d.weeks ? 12 : 1); w++) {
        var k = addDays(d.date, w * 7), st = toIso(k, d.time);
        rows.push({ kind: "class", style_id: meta[0].data.id, teacher_id: meta[1].data && meta[1].data.id, location_id: meta[2].data && meta[2].data.id,
          title: String(d.title || "").trim() || null, starts_at: st, ends_at: new Date(Date.parse(st) + (+d.mins) * 60000).toISOString(), capacity: +d.cap });
      }
      var r = await y.from("class_sessions").insert(rows);
      if (r.error) { f.querySelector("button").disabled = false; msg.className = "y-msg bad"; msg.textContent = r.error.message; return; }
      m.close(); state.day = d.date; if (d.date < state.start || d.date > lastDay(state.start)) state.start = d.date; load();
    });
    m.body.append(f, msg);
  }
})();
