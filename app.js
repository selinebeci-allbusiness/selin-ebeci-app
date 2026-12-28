/* Selin Ebeci admin (app.selinebeci.com).
   Sign-in is Supabase Auth; only accounts listed in admin_users can read anything (row level security). */
(function () {
  "use strict";
  var SUPABASE_URL = "https://tcglzmwtmkylvhrxxosg.supabase.co";
  var SUPABASE_KEY = "sb_publishable_RHOEkqHvd8CshT8TGewO9Q_Av9JtgDG"; // publishable key, safe in the browser
  var OFFERS_API = SUPABASE_URL + "/functions/v1/offers";
  var BOOKING_API = SUPABASE_URL + "/functions/v1/booking";
  var RESEND_API = SUPABASE_URL + "/functions/v1/booking-resend";
  var TZ = "Australia/Sydney";
  var DAYS = 35;          // one view: 5 weeks, starting 2 days ago
  var DAY = 86400000;

  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var $ = function (id) { return document.getElementById(id); };
  window.SbAdmin = { sb: sb, el: function () { return el.apply(null, arguments); } }; // for settings.js
  var state = { start: null, bookings: [], options: {}, open: null, admin: false };

  // ---------- small helpers ----------
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "cls") n.className = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c != null && c !== false) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function dayKey(d) { return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }
  function keyToUTC(k) { var p = k.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function addDays(k, n) { return new Date(keyToUTC(k) + n * DAY).toISOString().slice(0, 10); }
  function fmtKey(k, opts) { return new Intl.DateTimeFormat("en-AU", Object.assign({ timeZone: "UTC" }, opts)).format(new Date(keyToUTC(k))); }
  function fmtTime(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(" ", "").toLowerCase(); }
  function fmtFull(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)); }
  function fmtShort(iso) { return new Intl.DateTimeFormat("en-AU", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso)); }
  function one(x) { return Array.isArray(x) ? x[0] || null : x || null; }
  function isFree(b) { var t = b.appointment_types || {}; return !b.client_credit_id && (t.payment_mode === "free" || (t.price_cents || 0) === 0); }
  function nameOf(c) { return [c.first_name, c.last_name].filter(Boolean).join(" ") || "Client"; }
  function clientName(b) { return nameOf(b.clients || {}); }
  var STATUS = { confirmed: "Booked", completed: "Attended", no_show: "No show", canceled: "Cancelled", pending_payment: "Awaiting payment", held: "Held" };
  var CREDIT_FIELDS = "id,sessions_total,sessions_used,purchased_at,expires_at,products(name)";

  function creditSummary(row) {
    var product = one(row.products);
    var left = row.sessions_total == null || row.sessions_used == null ? null : Math.max(0, row.sessions_total - row.sessions_used);
    var expired = row.expires_at && new Date(row.expires_at) <= new Date();
    return {
      name: product ? product.name : "Unlinked package",
      left: left,
      status: expired ? "Expired" : left === 0 ? "Used up" : left == null ? "Balance unavailable" : "Active",
      expiry: row.expires_at ? fmtKey(dayKey(new Date(row.expires_at)), { day: "numeric", month: "short", year: "numeric" }) : "No expiry"
    };
  }

  // ---------- sign in ----------
  function showLogin(msg) {
    state.admin = false;
    state.start = null;
    state.bookings = [];
    state.options = {};
    closeDrawer();
    Object.keys(recordLists).forEach(function (id) {
      recordLists[id].request++;
      $(id).textContent = "";
    });
    $("app").hidden = true;
    $("login").hidden = false;
    document.querySelector(".login-error").textContent = msg || "";
  }
  async function start() {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) return showLogin();
    var admin = await sb.rpc("is_admin");
    if (admin.error || admin.data !== true) { await sb.auth.signOut(); return showLogin("This account doesn't have admin access."); }
    state.admin = true;
    $("login").hidden = true; $("app").hidden = false;
    var o = await sb.from("offer_options").select("slug,option_number,option_title,label");
    if (!state.admin) return;
    (o.data || []).forEach(function (x) { state.options[x.slug] = x; });
    route();
  }
  $("login-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var f = e.target, btn = f.querySelector("button");
    btn.disabled = true; document.querySelector(".login-error").textContent = "";
    var r = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    btn.disabled = false;
    if (r.error) { document.querySelector(".login-error").textContent = "That email and password don't match. Please try again."; return; }
    f.password.value = "";
    start();
  });
  $("sign-out").addEventListener("click", async function () { await sb.auth.signOut(); showLogin(); });
  // ---------- navigation and Supabase records ----------
  var PAGE_SIZE = 40;
  var routes = ["calendar", "clients", "packages", "yoga", "yoga-students", "settings", "ads", "ads-leads"];
  var recordLists = {
    "client-list": {
      label: "Clients", table: "clients", request: 0, order: ["last_name", "first_name"],
      select: "id,first_name,last_name,email,phone,business:businesses!clients_source_business_id_fkey(name)",
      columns: ["Client", "Email", "Phone", "Source business"],
      clientId: function (row) { return row.id; },
      editable: true, // an Edit button on each row opens the client straight into Edit details
      cells: function (row) {
        var business = one(row.business);
        return [nameOf(row), row.email, row.phone, business && business.name];
      }
    },
    "credit-list": {
      label: "Client packages", table: "client_credits", request: 0, order: ["purchased_at"], newestFirst: true,
      select: CREDIT_FIELDS + ",client_id,clients(first_name,last_name)",
      columns: ["Client", "Package", "Total", "Used", "Left", "Expires", "Status"],
      clientId: function (row) { return row.client_id; },
      cells: function (row) {
        var client = one(row.clients), info = creditSummary(row);
        return [client && nameOf(client), info.name, row.sessions_total, row.sessions_used, info.left, info.expiry, info.status];
      }
    },
    "product-list": {
      label: "Package catalogue", table: "products", request: 0, order: ["name"],
      select: "id,name,kind,sessions_included,price_cents,currency,billing_interval,is_active",
      columns: ["Package", "Type", "Sessions", "Price", "Status"],
      cells: function (row) {
        var kinds = { package: "Package", subscription: "Subscription", gift_certificate: "Gift certificate" };
        var currency = /^[A-Z]{3}$/.test(row.currency || "") ? row.currency : "AUD";
        var price = new Intl.NumberFormat("en-AU", { style: "currency", currency: currency }).format(row.price_cents / 100);
        if (row.kind === "subscription" && row.billing_interval) price += " / " + row.billing_interval;
        return [row.name, kinds[row.kind] || row.kind, row.sessions_included, price, row.is_active ? "Active" : "Inactive"];
      }
    }
  };

  function route() {
    if (!state.admin) return;
    var view = window.location.hash.slice(1);
    if (routes.indexOf(view) === -1) view = "calendar";
    closeDrawer();
    // The Students page's area, added here too in case the browser still has an older copy of the page.
    if (!$("view-yoga-students") && $("view-yoga")) $("view-yoga").insertAdjacentHTML("afterend", '<main id="view-yoga-students" class="records-view yoga-view" hidden></main>');
    routes.forEach(function (name) { var v = $("view-" + name); if (v) v.hidden = name !== view; });
    document.querySelectorAll(".menu a").forEach(function (link) {
      var active = link.getAttribute("href") === "#" + view.split("-")[0]; // the Students page sits under Yoga, Leads under Ads
      link.classList.toggle("on", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (view === "calendar") {
      if (state.start) load();
      else goToday();
    } else if (view === "clients") {
      loadRecords("client-list", 0);
    } else if (view === "yoga") {
      if (window.SbYoga) window.SbYoga.show();
    } else if (view === "yoga-students") {
      if (window.SbYogaStudents) window.SbYogaStudents.show();
      else { var sc = document.createElement("script"); sc.src = "yoga-students.js?v=2"; sc.onload = function () { window.SbYogaStudents.show(); }; document.head.appendChild(sc); }
    } else if (view === "settings") {
      if (window.SbSettings) window.SbSettings.show();
    } else if (view === "ads") {
      if (window.SbCampaigns) window.SbCampaigns.show();
    } else if (view === "ads-leads") {
      if (!$("view-ads-leads")) $("view-ads").insertAdjacentHTML("afterend", '<main id="view-ads-leads" class="records-view" hidden></main>');
      $("view-ads-leads").hidden = false;
      if (window.SbLeads) window.SbLeads.show();
      else { var sl = document.createElement("script"); sl.src = "leadforms.js?v=4"; sl.onload = function () { window.SbLeads.show(); }; document.head.appendChild(sl); }
    } else {
      loadRecords("credit-list", 0);
      loadRecords("product-list", 0);
    }
  }
  window.addEventListener("hashchange", route);

  async function loadRecords(id, page) {
    if (!state.admin) return;
    var list = recordLists[id], target = $(id), request = ++list.request;
    var message = el("p", { cls: "records-status", role: "status", text: "Loading…" });
    target.replaceChildren(message);
    var result;
    try {
      var query = sb.from(list.table).select(list.select);
      list.order.forEach(function (field) { query = query.order(field, { ascending: !list.newestFirst }); });
      var offset = page * PAGE_SIZE;
      result = await query.order("id").range(offset, offset + PAGE_SIZE);
    } catch (error) {
      result = { error: error };
    }
    if (!state.admin || request !== list.request) return;
    if (result.error) {
      message.textContent = result.error.code === "PGRST301" ? "Please sign in again." : "Couldn't load " + list.label.toLowerCase() + ".";
      target.appendChild(el("button", { type: "button", cls: "link", text: "Try again", onclick: function () { loadRecords(id, page); } }));
      return;
    }
    var rows = result.data || [];
    if (!rows.length) {
      if (page > 0) return loadRecords(id, page - 1);
      message.textContent = "No " + list.label.toLowerCase() + " found.";
      return;
    }
    message.textContent = "";
    var table = el("table", { cls: "records-table" }, [
      el("thead", {}, [el("tr", {}, list.columns.concat(list.editable ? [""] : []).map(function (title) {
        return el("th", { scope: "col", text: title, "aria-label": title ? null : "Edit" }); }))]),
      el("tbody", {}, rows.slice(0, PAGE_SIZE).map(function (row) {
        var cells = list.cells(row);
        var edit = list.editable ? [el("td", { cls: "records-edit" }, [el("button", {
          type: "button", cls: "btn small ghost", text: "Edit", "aria-haspopup": "dialog",
          "aria-label": "Edit " + (cells[0] || "client"),
          onclick: function (event) { openClientDrawer(list.clientId(row), cells[0] || "Client", event.currentTarget, true); }
        })])] : [];
        return el("tr", {}, cells.map(function (value, i) {
          var clientId = i === 0 && list.clientId && list.clientId(row);
          if (clientId) return el("th", { scope: "row" }, [el("button", {
            type: "button", cls: "link client-link", text: value || "Client", "aria-haspopup": "dialog",
            onclick: function (event) { openClientDrawer(clientId, value || "Client", event.currentTarget); }
          })]);
          return el(i === 0 ? "th" : "td", { scope: i === 0 ? "row" : null, text: value == null || value === "" ? "—" : value });
        }).concat(edit));
      }))
    ]);
    target.appendChild(el("div", { cls: "records-scroll", role: "region", "aria-label": list.label, tabindex: "0" }, [table]));
    if (page === 0 && rows.length <= PAGE_SIZE) return;
    function pageButton(label, next, disabled) {
      return el("button", { type: "button", cls: "btn ghost small", text: label, disabled: disabled, onclick: function () { loadRecords(id, next); } });
    }
    target.appendChild(el("nav", { cls: "records-pages", "aria-label": list.label + " pages" }, [
      pageButton("Previous", page - 1, page === 0),
      el("span", { text: "Page " + (page + 1) }),
      pageButton("Next", page + 1, rows.length <= PAGE_SIZE)
    ]));
  }

  // ---------- calendar ----------
  function goToday() { state.start = addDays(dayKey(new Date()), -2); load(); }
  $("prev").addEventListener("click", function () { state.start = addDays(state.start, -DAYS); load(); });
  $("next").addEventListener("click", function () { state.start = addDays(state.start, DAYS); load(); });
  $("today").addEventListener("click", goToday);

  async function load() {
    var end = addDays(state.start, DAYS);
    $("range").textContent = fmtKey(state.start, { day: "numeric", month: "short", year: "numeric" }) + " – " + fmtKey(addDays(end, -1), { day: "numeric", month: "short", year: "numeric" });
    $("cal-msg").textContent = "Loading…";
    var from = new Date(keyToUTC(state.start) - DAY).toISOString(), to = new Date(keyToUTC(end) + DAY).toISOString();
    var r = await sb.from("bookings")
      .select("id,client_id,starts_at,ends_at,status,price_cents,amount_paid_cents,client_credit_id,client_notes,internal_notes,video_link,client_timezone,source,cancel_reason," +
        "appointment_types(name,payment_mode,price_cents,duration_minutes),calendars(name),businesses(name)," +
        "clients(first_name,last_name,email,phone),client_offers(choice,chosen_at,sent_at,paid_at),booking_answers(label,value)")
      .gte("starts_at", from).lt("starts_at", to).neq("status", "held").order("starts_at");
    if (r.error) { $("cal-msg").textContent = r.error.code === "PGRST301" ? "Please sign in again." : "Couldn't load appointments: " + r.error.message; return; }
    state.bookings = r.data || [];
    $("cal-msg").textContent = "";
    render(end);
    return true;
  }

  function render(end) {
    var head = $("cal-head"), grid = $("cal-grid"), today = dayKey(new Date());
    head.textContent = ""; grid.textContent = "";
    for (var i = 0; i < 7; i++) head.appendChild(el("div", { text: fmtKey(addDays(state.start, i), { weekday: "short" }) }));
    var byDay = {};
    state.bookings.forEach(function (b) { var k = dayKey(new Date(b.starts_at)); (byDay[k] = byDay[k] || []).push(b); });
    for (var k = state.start; k < end; k = addDays(k, 1)) {
      var list = byDay[k] || [];
      var cell = el("div", { cls: "day" + (k === today ? " today" : "") + (k < today ? " past" : "") + (list.length ? "" : " empty") }, [
        el("div", { cls: "day-num" }, [el("span", { cls: "wd", text: fmtKey(k, { weekday: "short" }) + " " }), fmtKey(k, { day: "numeric" }),
          (k === state.start || fmtKey(k, { day: "numeric" }) === "1") ? el("span", { cls: "mon", text: " " + fmtKey(k, { month: "short" }) }) : null]),
      ]);
      list.forEach(function (b) { cell.appendChild(card(b)); });
      grid.appendChild(cell);
    }
    if (!state.bookings.length) $("cal-msg").textContent = "No appointments in these five weeks.";
  }

  function card(b) {
    var offer = one(b.client_offers), t = b.appointment_types || {};
    var tags = [];
    if (b.status !== "confirmed") tags.push(el("span", { cls: "tag s-" + b.status, text: STATUS[b.status] || b.status }));
    if (offer && offer.paid_at) tags.push(el("span", { cls: "tag paid", text: "Paid: " + shortChoice(offer.choice) }));
    else if (offer && offer.choice) tags.push(el("span", { cls: "tag choice", text: "Chose: " + shortChoice(offer.choice) }));
    else if (offer && offer.sent_at) tags.push(el("span", { cls: "tag sent", text: "Offers sent" }));
    return el("button", { type: "button", cls: "appt s-" + b.status + (isFree(b) ? " free" : ""), onclick: function () { openDrawer(b.id); } }, [
      el("span", { cls: "a-time", text: fmtTime(b.starts_at) }),
      el("span", { cls: "a-name", text: clientName(b) }),
      el("span", { cls: "a-type", text: t.name || "" }),
      tags.length ? el("span", { cls: "a-tags" }, tags) : null,
    ]);
  }
  function choiceLabel(slug) { var o = state.options[slug]; return o ? o.label.replace(/^Book (the |a )?/, "") : slug; }
  function shortChoice(slug) { var o = state.options[slug]; if (!o) return slug; return o.option_title + (/-plan$/.test(slug) ? " (payment plan)" : /-full$/.test(slug) ? " (in full)" : ""); }

  // ---------- client packages ----------
  async function readDrawerRows(view, buildQuery) {
    var result = [], size = 100;
    for (var offset = 0; state.open === view && state.admin; offset += size) {
      var page = await buildQuery().order("id").range(offset, offset + size - 1);
      if (page.error) throw page.error;
      var rows = page.data || [];
      result = result.concat(rows);
      if (rows.length < size) break;
    }
    return result;
  }

  function showDrawerError(target, message, retry) {
    target.replaceChildren(el("p", { cls: "records-status", role: "status", text: message }),
      el("button", { type: "button", cls: "link", text: "Try again", onclick: retry }));
  }

  function openClientDrawer(clientId, name, trigger, startEditing) {
    if (!state.admin) return;
    var view = { clientId: clientId, trigger: trigger };
    state.open = view;
    var list = el("div", { cls: "client-credit-list" });
    var details = el("div", {});
    var title = el("h2", { id: "d-title", text: name });
    $("drawer-body").replaceChildren(el("p", { cls: "d-label", text: "Client" }), title, details,
      el("p", { cls: "d-label", text: "Client packages" }), list);
    showDrawer();
    sb.from("clients").select("first_name,last_name,email,phone").eq("id", clientId).maybeSingle().then(function (r) {
      if (!r.data || !state.admin || state.open !== view) return;
      details.replaceChildren(clientEditor(clientId, r.data, function (saved) {
        title.textContent = nameOf(saved);
        details.replaceChildren(clientEditor(clientId, saved));
        details.firstChild.appendChild(el("p", { cls: "d-msg", role: "status", text: "Details saved." }));
        var listId = "client-list"; if (recordLists[listId]) loadRecords(listId, 0);
      }, startEditing));
    });

    async function loadPackages() {
      list.replaceChildren(el("p", { cls: "records-status", role: "status", text: "Loading packages…" }));
      try {
        var rows = await readDrawerRows(view, function () {
          return sb.from("client_credits").select(CREDIT_FIELDS).eq("client_id", clientId)
            .order("purchased_at", { ascending: false });
        });
        if (!state.admin || state.open !== view) return;
        list.replaceChildren(...(rows.length ? rows.map(function (row) {
          return packageDisclosure(view, row);
        }) : [el("p", { cls: "records-status", role: "status", text: "No packages found for this client." })]));
      } catch (error) {
        if (state.admin && state.open === view) showDrawerError(list, "Couldn't load this client's packages.", loadPackages);
      }
    }
    loadPackages();
  }

  function packageDisclosure(view, row) {
    var info = creditSummary(row), loaded = false, loading = false, request = 0;
    var sessions = el("div", { cls: "package-sessions" });
    var actions = el("div", { cls: "package-actions" });
    var meta = el("span", { cls: "package-meta" });
    function refreshMeta() {
      info = creditSummary(row);
      meta.textContent = info.status + (info.left == null ? "" : " · " + row.sessions_used + " used · " + info.left + " left");
    }
    refreshMeta();
    var details = el("details", { cls: "package-disclosure", ontoggle: function (event) {
      if (event.currentTarget.open && !loaded && !loading) loadSessions();
    } }, [
      el("summary", {}, [el("strong", { text: info.name }), meta]), sessions, actions
    ]);

    async function loadSessions() {
      var current = ++request;
      loading = true;
      sessions.replaceChildren(el("p", { cls: "records-status", role: "status", text: "Loading sessions…" }));
      try {
        var rows = await readDrawerRows(view, function () {
          return sb.from("bookings").select("id,starts_at,status,appointment_types(name)")
            .eq("client_id", view.clientId).eq("client_credit_id", row.id).order("starts_at", { ascending: false });
        });
        if (!state.admin || state.open !== view || current !== request) return;
        loaded = true;
        sessions.replaceChildren(rows.length ? el("ul", { cls: "session-list" }, rows.map(function (booking) {
          var type = one(booking.appointment_types);
          return el("li", {}, [
            el("strong", { text: type ? type.name : "Session" }),
            el("time", { datetime: booking.starts_at, text: fmtFull(booking.starts_at) }),
            el("span", { cls: "session-status", text: STATUS[booking.status] || booking.status })
          ]);
        })) : el("p", { cls: "records-status", role: "status", text: "No sessions linked to this package." }));
      } catch (error) {
        if (state.admin && state.open === view && current === request) showDrawerError(sessions, "Couldn't load this package's sessions.", loadSessions);
      } finally {
        if (current === request) loading = false;
      }
    }

    function showBookingButton() {
      actions.textContent = "";
      if (info.status !== "Active") return;
      actions.appendChild(el("button", { type: "button", cls: "btn ghost small", text: "Create appointment",
        onclick: function () {
          openPackageBooking(view, row.id, actions, showBookingButton, function (booking) {
            row.sessions_used = booking.sessions_used;
            refreshMeta();
            loaded = false;
            if (details.open) loadSessions();
          });
        }
      }));
    }
    showBookingButton();
    return details;
  }

  async function openPackageBooking(view, creditId, target, closeForm, onBooked) {
    var message = el("p", { cls: "records-status", role: "status", text: "Loading session types…" });
    target.replaceChildren(message);
    var options;
    try {
      var response = await sb.rpc("admin_package_booking_options", { p_credit_id: creditId });
      if (response.error) throw response.error;
      options = response.data || [];
    } catch (error) {
      if (!state.admin || state.open !== view) return;
      message.textContent = "Couldn't load session types. Please try again.";
      target.appendChild(el("button", { type: "button", cls: "link", text: "Back", onclick: closeForm }));
      return;
    }
    if (!state.admin || state.open !== view) return;
    if (!options.length) {
      message.textContent = "No bookable session type is available for this package.";
      target.appendChild(el("button", { type: "button", cls: "link", text: "Back", onclick: closeForm }));
      return;
    }

    var typeOptions = options.map(function (option) {
      return el("option", { value: option.appointment_type_id, text: option.label + " · " + option.duration_minutes + " min" });
    });
    if (typeOptions.length > 1) typeOptions.unshift(el("option", { value: "", text: "Choose a session type" }));
    var typeInput = el("select", { required: true }, typeOptions);
    var dateInput = el("input", { type: "date", required: true, min: dayKey(new Date()) });
    var timeInput = el("input", { type: "time", required: true });
    var save = el("button", { type: "submit", cls: "btn small", text: "Create appointment" });
    var cancel = el("button", { type: "button", cls: "link", text: "Cancel", onclick: closeForm });
    var result = el("p", { cls: "records-status", role: "status" });
    var requestId = window.crypto.randomUUID(), pending = false;
    var form = el("form", { cls: "package-book-form", onsubmit: submit }, [
      el("label", {}, ["Session type", typeInput]),
      el("div", { cls: "package-book-when" }, [
        el("label", {}, ["Date", dateInput]), el("label", {}, ["Time (Sydney)", timeInput])
      ]),
      el("div", { cls: "package-book-buttons" }, [save, cancel]),
      result
    ]);
    target.replaceChildren(form);
    (options.length > 1 ? typeInput : dateInput).focus();

    async function submit(event) {
      event.preventDefault();
      if (pending || !state.admin || state.open !== view || !typeInput.value || !dateInput.value || !timeInput.value) return;
      pending = true;
      save.disabled = cancel.disabled = typeInput.disabled = dateInput.disabled = timeInput.disabled = true;
      result.textContent = "Saving appointment…";
      try {
        var saved = await sb.rpc("admin_create_package_booking", {
          p_credit_id: creditId, p_appointment_type_id: typeInput.value,
          p_local_start: dateInput.value + "T" + timeInput.value, p_request_id: requestId
        });
        if (saved.error) throw saved.error;
        if (!saved.data || !saved.data.id) throw new Error("No booking returned");
        if (!state.admin || state.open !== view) return;
        var booking = saved.data;
        onBooked(booking);
        target.replaceChildren(el("p", { role: "status", text: "Booked for " + fmtFull(booking.starts_at) + "." }),
          el("button", { type: "button", cls: "btn ghost small", text: "View on Calendar", onclick: function () {
            state.start = addDays(dayKey(new Date(booking.starts_at)), -2);
            window.location.hash = "calendar";
          } }));
      } catch (error) {
        if (state.admin && state.open === view) result.textContent = packageBookingError(error);
      } finally {
        pending = false;
        save.disabled = cancel.disabled = typeInput.disabled = dateInput.disabled = timeInput.disabled = false;
      }
    }
  }

  function packageBookingError(error) {
    var message = error.message || "";
    if (error.code === "23P01" || /TIME_BOOKED|TIME_BLOCKED|TIME_CLASS/.test(message)) return "That time overlaps an appointment, class or block. Choose another time.";
    if (/CREDIT_EXPIRED/.test(message)) return "The package expires before that appointment.";
    if (/CREDIT_UNAVAILABLE|TYPE_UNAVAILABLE/.test(message)) return "That package or session type is no longer available.";
    if (/PAST_START/.test(message)) return "Choose a date and time in the future.";
    if (/AMBIGUOUS_SYDNEY_TIME/.test(message)) return "Choose another time outside the Sydney daylight-saving change.";
    if (/REQUEST_ALREADY_USED/.test(message)) return "This form already submitted a booking. Reopen the client to check.";
    return "Couldn't confirm the appointment. Try again to check or complete the same booking.";
  }

  // ---------- appointment details ----------
  function showDrawer() {
    $("drawer").hidden = false;
    $("drawer-bg").hidden = false;
    $("app").inert = true;
    $("drawer-close").focus();
  }
  function closeDrawer(restoreFocus) {
    var trigger = state.open && state.open.trigger;
    $("drawer").hidden = true;
    $("drawer-bg").hidden = true;
    $("drawer-body").textContent = "";
    $("app").inert = false;
    state.open = null;
    if (restoreFocus && trigger && trigger.isConnected) trigger.focus();
  }
  // For calbook.js (Calendar, "Book a session"): the drawer as an empty panel, the admin API and a calendar refresh.
  Object.assign(window.SbAdmin, {
    api: function (endpoint, payload) { return callAdminApi(endpoint, payload); }, BOOKING_API: BOOKING_API,
    openPanel: function () {
      closeDrawer();
      state.open = "new-booking";
      $("drawer-body").textContent = "";
      $("drawer").hidden = false; $("drawer-bg").hidden = false; $("app").inert = true; $("drawer-close").focus();
      return $("drawer-body");
    },
    closePanel: function () { closeDrawer(); },
    reload: function (startIso) {
      var day = dayKey(new Date(startIso));
      if (day < state.start || day >= addDays(state.start, DAYS)) state.start = addDays(day, -2);
      if (window.location.hash.slice(1) === "calendar" || !window.location.hash) load();
    }
  });
  if ($("book-session")) $("book-session").addEventListener("click", function () { if (window.SbBook) window.SbBook.open(); });
  $("drawer-close").addEventListener("click", function () { closeDrawer(true); });
  $("drawer-bg").addEventListener("click", function () { closeDrawer(true); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && state.open) closeDrawer(true); });

  function openDrawer(id) {
    var b = state.bookings.find(function (x) { return x.id === id; }); if (!b) return;
    state.open = id;
    var c = b.clients || {}, t = b.appointment_types || {}, offer = one(b.client_offers);
    var body = $("drawer-body"); body.textContent = "";
    body.appendChild(el("p", { cls: "d-label", text: t.name || "Appointment" }));
    body.appendChild(el("h2", { id: "d-title", text: clientName(b) }));
    body.appendChild(el("p", { cls: "d-when", text: fmtFull(b.starts_at) + " · " + (t.duration_minutes || "") + " min" }));
    var rows = [
      ["Status", STATUS[b.status] || b.status],
      ["Email", c.email ? el("a", { href: "mailto:" + c.email, text: c.email }) : "—"],
      ["Phone", c.phone ? el("a", { href: "tel:" + c.phone.replace(/\s/g, ""), text: c.phone }) : "—"],
      ["Calendar", (b.calendars || {}).name || "—"],
      ["Business", (b.businesses || {}).name || "—"],
      b.client_timezone && b.client_timezone !== TZ ? ["Client time zone", b.client_timezone] : null,
      b.video_link ? ["Video link", el("a", { href: b.video_link, target: "_blank", rel: "noopener", text: b.video_link })] : null,
      b.price_cents ? ["Price", "$" + (b.price_cents / 100).toFixed(2) + (b.amount_paid_cents ? " · paid $" + (b.amount_paid_cents / 100).toFixed(2) : "")] : null,
      b.status === "canceled" && b.cancel_reason ? ["Cancel reason", b.cancel_reason] : null,
    ].filter(Boolean);
    body.appendChild(el("dl", { cls: "d-rows" }, [].concat.apply([], rows.map(function (r) { return [el("dt", { text: r[0] }), el("dd", {}, [r[1]])]; }))));

    if (b.client_id) body.appendChild(clientEditor(b.client_id, b.clients || {}, async function () {
      if (await load() && state.admin && state.open === b.id) openDrawer(b.id);
    }));
    if (["confirmed", "completed", "no_show", "pending_payment"].includes(b.status)) body.appendChild(appointmentActions(b));

    if (isFree(b) && b.status !== "canceled") body.appendChild(attendance(b, offer));
    else if (b.status !== "canceled") body.appendChild(attendance(b, null, true));

    var answers = (b.booking_answers || []).filter(function (a) { return a.value; });
    if (b.client_notes || answers.length) {
      body.appendChild(el("h3", { text: "Client form" }));
      body.appendChild(el("dl", { cls: "d-rows answers" }, [].concat.apply([],
        (b.client_notes ? [{ label: "Notes", value: b.client_notes }] : []).concat(answers).map(function (a) { return [el("dt", { text: a.label }), el("dd", { text: a.value })]; }))));
    }
    if (b.internal_notes) { body.appendChild(el("h3", { text: "History" })); body.appendChild(el("p", { cls: "d-notes", text: b.internal_notes })); }
    showDrawer();
  }

  /* Client details (name, email, mobile), editable. Saving changes the client everywhere, including future emails and reminders. */
  function clientEditor(clientId, client, onSaved, startEditing) {
    var box = el("div", { cls: "d-box", role: "group", "aria-label": "Client details" });
    var current = { first_name: client.first_name || "", last_name: client.last_name || "", email: client.email || "", phone: client.phone || "" };
    if (startEditing) setTimeout(showForm, 0); else showView();
    return box;

    function showView() {
      box.replaceChildren(
        el("p", { cls: "d-box-title", text: "Client details" }),
        el("p", { text: (nameOf(current) || "No name") + " · " + (current.email || "no email") + (current.phone ? " · " + current.phone : "") }),
        el("div", { cls: "package-book-buttons" }, [el("button", { type: "button", cls: "btn small ghost", text: "Edit details", onclick: showForm })]));
    }

    function showForm() {
      function input(label, key, type, auto) {
        var i = el("input", { type: type, value: current[key], autocomplete: auto });
        return { label: el("label", {}, [label, i]), input: i };
      }
      var f = input("First name", "first_name", "text", "off"), l = input("Last name", "last_name", "text", "off"),
        e = input("Email", "email", "email", "off"), p = input("Mobile", "phone", "tel", "off");
      f.input.required = true; e.input.required = true;
      var save = el("button", { type: "submit", cls: "btn small", text: "Save details" });
      var back = el("button", { type: "button", cls: "link", text: "Back", onclick: showView });
      var result = el("p", { cls: "records-status", role: "status" });
      box.replaceChildren(el("form", { cls: "package-book-form client-edit", onsubmit: submit }, [
        el("p", { cls: "d-box-title", text: "Edit client details" }),
        el("div", { cls: "package-book-when" }, [f.label, l.label]),
        el("div", { cls: "package-book-when" }, [e.label, p.label]),
        el("p", { cls: "hint", text: "After fixing an email address, use Resend confirmation so the client gets their booking email." }),
        el("div", { cls: "package-book-buttons" }, [save, back]),
        result,
      ]));
      f.input.focus();

      async function submit(event) {
        event.preventDefault();
        if (save.disabled || !state.admin) return;
        var next = { first_name: f.input.value.trim(), last_name: l.input.value.trim() || null,
          email: e.input.value.trim().toLowerCase(), phone: p.input.value.trim() || null };
        if (!next.first_name) { result.textContent = "Please add a first name."; return; }
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(next.email)) { result.textContent = "Please add a valid email address."; return; }
        save.disabled = back.disabled = true; result.textContent = "Saving…";
        var r = await sb.from("clients").update(Object.assign({ updated_at: new Date().toISOString() }, next)).eq("id", clientId).select("id");
        if (r.error || !(r.data || []).length) {
          save.disabled = back.disabled = false;
          result.textContent = r.error && r.error.code === "23505" ? "Another client already uses that email address." : "Couldn't save: " + ((r.error && r.error.message) || "please sign in again.");
          return;
        }
        current = { first_name: next.first_name, last_name: next.last_name || "", email: next.email, phone: next.phone || "" };
        if (onSaved) await onSaved(current);
        else { showView(); box.appendChild(el("p", { cls: "d-msg", role: "status", text: "Details saved." })); }
      }
    }
  }

  function appointmentActions(booking) {
    var box = el("div", { cls: "d-box", role: "group", "aria-label": "Manage appointment" });
    showActions();
    return box;

    function showActions() {
      box.replaceChildren(el("div", { cls: "package-book-buttons" }, [
        el("button", { type: "button", cls: "btn small", text: "Reschedule", onclick: function () { showForm(false); } }),
        el("button", { type: "button", cls: "btn small ghost", text: "Cancel booking", onclick: function () { showForm(true); } }),
        booking.status === "confirmed" && Date.parse(booking.starts_at) > Date.now()
          ? el("button", { type: "button", cls: "btn small ghost", text: "Resend confirmation", onclick: showResend }) : null,
      ]));
    }

    /* Send the confirmation email again (with the reschedule and cancel buttons and calendar invite) to the client's current email. */
    function showResend() {
      var email = (booking.clients || {}).email;
      var send = el("button", { type: "submit", cls: "btn small", text: "Send confirmation" });
      var back = el("button", { type: "button", cls: "link", text: "Back", onclick: showActions });
      var result = el("p", { cls: "records-status", role: "status" });
      var form = el("form", { cls: "package-book-form", onsubmit: submit }, [
        el("p", { cls: "d-box-title", text: "Resend confirmation" }),
        el("p", { text: email ? "Send the confirmation email for " + fmtFull(booking.starts_at) + " to " + email + "?" : "This client has no email address. Add one in Client details first." }),
        el("div", { cls: "package-book-buttons" }, [email ? send : null, back]),
        result,
      ]);
      box.replaceChildren(form);
      (email ? send : back).focus();
      async function submit(event) {
        event.preventDefault();
        if (send.disabled || !state.admin || state.open !== booking.id) return;
        send.disabled = back.disabled = true;
        result.textContent = "Sending…";
        try {
          var response = await callAdminApi(RESEND_API, { booking_id: booking.id });
          if (!response.ok) throw new Error(response.error || "The email could not be sent.");
          if (state.open !== booking.id) return;
          showActions();
          box.appendChild(el("p", { cls: "d-msg", role: "status", text: "Confirmation sent to " + response.to + "." }));
        } catch (error) {
          if (state.open === booking.id) { result.textContent = error.message || "The email could not be sent."; send.disabled = back.disabled = false; }
        }
      }
    }

    function showForm(cancel) {
      var start = new Date(booking.starts_at);
      var dateInput = el("input", { type: "date", required: true, value: dayKey(start) });
      var timeInput = el("input", { type: "time", required: true, value: new Intl.DateTimeFormat("en-GB", {
        timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).format(start) });
      var confirm = el("button", { type: "submit", cls: "btn small", text: cancel ? "Confirm cancellation" : "Confirm new time" });
      var back = el("button", { type: "button", cls: "link", text: "Back", onclick: showActions });
      var result = el("p", { cls: "records-status", role: "status" });
      var email = (booking.clients || {}).email;
      var form = el("form", { cls: "package-book-form", onsubmit: submit }, [
        el("p", { cls: "d-box-title", text: cancel ? "Cancel appointment" : "Reschedule appointment" }),
        cancel ? el("p", { text: "Cancel " + clientName(booking) + "'s appointment on " + fmtFull(booking.starts_at) + "?" })
          : el("div", { cls: "package-book-when" }, [
            el("label", {}, ["New date", dateInput]),
            el("label", {}, ["New time (Sydney)", timeInput]),
          ]),
        email ? el("p", { cls: "hint", text: "The client will receive an email about this change." }) : null,
        el("div", { cls: "package-book-buttons" }, [confirm, back]),
        result,
      ]);
      box.replaceChildren(form);
      (cancel ? back : dateInput).focus();

      async function submit(event) {
        event.preventDefault();
        if (confirm.disabled || !state.admin || state.open !== booking.id) return;
        confirm.disabled = back.disabled = dateInput.disabled = timeInput.disabled = true;
        result.textContent = cancel ? "Cancelling appointment…" : "Saving new time…";
        try {
          var payload = { action: cancel ? "admin_cancel" : "admin_reschedule", booking_id: booking.id };
          if (!cancel) payload.local_start = dateInput.value + "T" + timeInput.value;
          var response = await callAdminApi(BOOKING_API, payload);
          if (!response.ok) throw new Error(response.error || "The appointment could not be updated.");
          if (!state.admin || state.open !== booking.id) return;
          if (!cancel) {
            var day = dayKey(new Date(response.booking.start));
            if (day < state.start || day >= addDays(state.start, DAYS)) state.start = addDays(day, -2);
          }
          if (await load() && state.admin && state.open === booking.id) openDrawer(booking.id);
          if (state.open === booking.id) {
            var status = $("drawer-body").querySelector(".appointment-change-status");
            if (!status) {
              status = el("p", { cls: "appointment-change-status d-msg", role: "status" });
              $("drawer-body").prepend(status);
            }
            status.textContent = cancel ? "Appointment cancelled." : "Appointment rescheduled.";
          }
        } catch (error) {
          if (state.open === booking.id) result.textContent = error.message || "The appointment could not be updated.";
        } finally {
          confirm.disabled = back.disabled = dateInput.disabled = timeInput.disabled = false;
        }
      }
    }
  }

  function attendance(b, offer, plain) {
    var box = el("div", { cls: "d-box" });
    var cur = b.status === "completed" ? "yes" : b.status === "no_show" ? "no" : "";
    var msg = el("p", { cls: "d-msg", role: "status" });
    function radio(val, label) {
      return el("label", { cls: "r" }, [el("input", { type: "radio", name: "att-" + b.id, value: val, checked: cur === val, onchange: function () { setAttendance(b, val === "yes", box, msg); } }), label]);
    }
    box.appendChild(el("p", { cls: "d-box-title", text: "Session outcome" }));
    box.appendChild(el("div", { cls: "radios" }, [radio("yes", "Attended"), radio("no", "No show")]));
    if (!plain) {
      box.appendChild(el("p", { cls: "hint", text: offer && offer.sent_at ? "" : "Choosing Attended emails the client your offers and sends a text to let them know." }));
      if (offer && offer.sent_at) {
        box.appendChild(el("p", { cls: "d-offer" }, ["Offers emailed " + fmtShort(offer.sent_at) + ". ",
          el("button", { type: "button", cls: "link", text: "Send again", onclick: function () { resend(b, msg); } })]));
        box.appendChild(el("p", { cls: "d-choice" }, offer.choice
          ? (offer.paid_at
            ? [el("strong", { text: "Booked and paid: " }), choiceLabel(offer.choice), el("span", { cls: "muted", text: " · " + fmtShort(offer.paid_at) })]
            : [el("strong", { text: "Client chose: " }), choiceLabel(offer.choice), offer.chosen_at ? el("span", { cls: "muted", text: " · " + fmtShort(offer.chosen_at) + " (not paid yet)" }) : null])
          : [el("span", { cls: "muted", text: "The client hasn't chosen an option yet." })]));
      }
    }
    box.appendChild(msg);
    return box;
  }

  function callOffers(payload) { return callAdminApi(OFFERS_API, payload); }
  async function callAdminApi(endpoint, payload) {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) { showLogin("Please sign in again."); throw new Error("Please sign in again."); }
    var r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: "Bearer " + s.access_token }, body: JSON.stringify(payload) });
    return r.json();
  }
  async function setAttendance(b, attended, box, msg) {
    box.querySelectorAll("input").forEach(function (i) { i.disabled = true; });
    msg.textContent = attended && isFree(b) && !(one(b.client_offers) || {}).sent_at ? "Saving and sending the follow-up…" : "Saving…";
    try {
      var d;
      if (b.client_credit_id) {
        var booking = await sb.from("bookings").update({ status: attended ? "completed" : "no_show" })
          .eq("id", b.id).eq("client_credit_id", b.client_credit_id).in("status", ["confirmed", "completed", "no_show"])
          .select("status").maybeSingle();
        d = booking.data || { error: "Couldn't update this package session." };
      } else {
        d = await callOffers({ action: "attendance", booking_id: b.id, attended: attended });
      }
      if (d.error) { msg.textContent = d.error; box.querySelectorAll("input").forEach(function (i) { i.disabled = false; }); return; }
      b.status = d.status;
      if (d.offer) b.client_offers = d.offer;
      refreshCard(b);
      openDrawer(b.id);
      var m = document.querySelector(".d-msg");
      if (m) {
        var followUp = d.offers || {};
        var message = followUp.error || "Saved.";
        if (followUp.sent) {
          message += " Offers emailed to " + (b.clients || {}).email + ".";
          if (followUp.sms === "sent") message += " Follow-up text sent.";
          if (followUp.sms === "skipped") message += " Follow-up text skipped. Check the mobile number and SMS settings.";
          if (followUp.sms === "failed") message += " Follow-up text could not be sent.";
        }
        m.textContent = message;
      }
    } catch (e) { msg.textContent = "Couldn't save. Please check your connection."; box.querySelectorAll("input").forEach(function (i) { i.disabled = false; }); }
  }
  async function resend(b, msg) {
    msg.textContent = "Sending…";
    try {
      var d = await callOffers({ action: "resend_offers", booking_id: b.id });
      if (d.offer) b.client_offers = d.offer;
      openDrawer(b.id);
      var m = document.querySelector(".d-msg"); if (m) m.textContent = d.error || "Offers emailed again.";
    } catch (e) { msg.textContent = "Couldn't send. Please check your connection."; }
  }
  function refreshCard(b) {
    var end = addDays(state.start, DAYS); render(end);
  }

  sb.auth.onAuthStateChange(function (ev) { if (ev === "SIGNED_OUT") showLogin(); });
  start();
})();
