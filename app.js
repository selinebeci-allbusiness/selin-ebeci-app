/* Selin Ebeci admin (app.selinebeci.com).
   Sign-in is Supabase Auth; only accounts listed in admin_users can read anything (row level security). */
(function () {
  "use strict";
  var SUPABASE_URL = "https://tcglzmwtmkylvhrxxosg.supabase.co";
  var SUPABASE_KEY = "sb_publishable_RHOEkqHvd8CshT8TGewO9Q_Av9JtgDG"; // publishable key, safe in the browser
  var OFFERS_API = SUPABASE_URL + "/functions/v1/offers";
  var TZ = "Australia/Sydney";
  var DAYS = 35;          // one view: 5 weeks, starting 2 days ago
  var DAY = 86400000;

  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var $ = function (id) { return document.getElementById(id); };
  var state = { start: null, bookings: [], options: {}, open: null };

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
  function isFree(b) { var t = b.appointment_types || {}; return t.payment_mode === "free" || (t.price_cents || 0) === 0; }
  function clientName(b) { var c = b.clients || {}; return [c.first_name, c.last_name].filter(Boolean).join(" ") || "Client"; }
  var STATUS = { confirmed: "Booked", completed: "Attended", no_show: "No show", canceled: "Cancelled", pending_payment: "Awaiting payment", held: "Held" };

  // ---------- sign in ----------
  function showLogin(msg) { $("app").hidden = true; $("login").hidden = false; document.querySelector(".login-error").textContent = msg || ""; }
  async function start() {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) return showLogin();
    var admin = await sb.rpc("is_admin");
    if (admin.error || admin.data !== true) { await sb.auth.signOut(); return showLogin("This account doesn't have admin access."); }
    $("login").hidden = true; $("app").hidden = false;
    var o = await sb.from("offer_options").select("slug,option_number,option_title,label");
    (o.data || []).forEach(function (x) { state.options[x.slug] = x; });
    goToday();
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
  sb.auth.onAuthStateChange(function (ev) { if (ev === "SIGNED_OUT") showLogin(); });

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
      .select("id,starts_at,ends_at,status,price_cents,amount_paid_cents,client_notes,internal_notes,video_link,client_timezone,source,cancel_reason," +
        "appointment_types(name,payment_mode,price_cents,duration_minutes),calendars(name),businesses(name)," +
        "clients(first_name,last_name,email,phone),client_offers(choice,chosen_at,sent_at,paid_at),booking_answers(label,value)")
      .gte("starts_at", from).lt("starts_at", to).neq("status", "held").order("starts_at");
    if (r.error) { $("cal-msg").textContent = r.error.code === "PGRST301" ? "Please sign in again." : "Couldn't load appointments: " + r.error.message; return; }
    state.bookings = r.data || [];
    $("cal-msg").textContent = "";
    render(end);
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

  // ---------- appointment details ----------
  function closeDrawer() { $("drawer").hidden = true; $("drawer-bg").hidden = true; state.open = null; }
  $("drawer-close").addEventListener("click", closeDrawer);
  $("drawer-bg").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && state.open) closeDrawer(); });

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

    if (isFree(b) && b.status !== "canceled") body.appendChild(attendance(b, offer));
    else if (b.status !== "canceled") body.appendChild(attendance(b, null, true));

    var answers = (b.booking_answers || []).filter(function (a) { return a.value; });
    if (b.client_notes || answers.length) {
      body.appendChild(el("h3", { text: "Client form" }));
      body.appendChild(el("dl", { cls: "d-rows answers" }, [].concat.apply([],
        (b.client_notes ? [{ label: "Notes", value: b.client_notes }] : []).concat(answers).map(function (a) { return [el("dt", { text: a.label }), el("dd", { text: a.value })]; }))));
    }
    if (b.internal_notes) { body.appendChild(el("h3", { text: "History" })); body.appendChild(el("p", { cls: "d-notes", text: b.internal_notes })); }
    $("drawer").hidden = false; $("drawer-bg").hidden = false;
    $("drawer-close").focus();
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
      box.appendChild(el("p", { cls: "hint", text: offer && offer.sent_at ? "" : "Choosing Attended emails the client your offers straight away." }));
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

  async function callOffers(payload) {
    var s = (await sb.auth.getSession()).data.session;
    if (!s) { showLogin("Please sign in again."); throw new Error("signed out"); }
    var r = await fetch(OFFERS_API, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: "Bearer " + s.access_token }, body: JSON.stringify(payload) });
    return r.json();
  }
  async function setAttendance(b, attended, box, msg) {
    box.querySelectorAll("input").forEach(function (i) { i.disabled = true; });
    msg.textContent = attended && isFree(b) && !(one(b.client_offers) || {}).sent_at ? "Saving and emailing the offers…" : "Saving…";
    try {
      var d = await callOffers({ action: "attendance", booking_id: b.id, attended: attended });
      if (d.error) { msg.textContent = d.error; box.querySelectorAll("input").forEach(function (i) { i.disabled = false; }); return; }
      b.status = d.status;
      if (d.offer) b.client_offers = d.offer;
      refreshCard(b);
      openDrawer(b.id);
      var m = document.querySelector(".d-msg");
      if (m) m.textContent = d.offers && d.offers.error ? d.offers.error : d.offers && d.offers.sent ? "Saved. Offers emailed to " + (b.clients || {}).email + "." : "Saved.";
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

  start();
})();
