/* Settings tab: weekly hours for each booking calendar (Online, Byron Bay), specific dates that replace the weekly
   hours for a day (a calendar of dates for each), and the coupon list.
   Uses the signed-in admin's Supabase session (row level security lets only admins change these tables). */
(function () {
  "use strict";
  var DAYS = [["Monday", 1], ["Tuesday", 2], ["Wednesday", 3], ["Thursday", 4], ["Friday", 5], ["Saturday", 6], ["Sunday", 0]];
  // One calendar for online sessions (free strategy + paid sessions) and one for Byron Bay.
  var CALENDARS = [
    { slug: "online", title: "Online", note: "Free 30-minute strategy sessions and 90-minute sessions on Google Meet. A 90-minute session only fits into a range of at least 1 hour 30 minutes.", min: 30 },
    { slug: "sessions-byron", title: "In person, Byron Bay", note: "Free strategy sessions and 90-minute sessions at 2/4 Ti-Tree Place. A 90-minute session only fits into a range of at least 1 hour 30 minutes.", min: 30 },
  ];
  function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date()); }
  function hhmm(t) { return String(t || "").slice(0, 5); }
  function mins(t) { var p = hhmm(t).split(":"); return +p[0] * 60 + +p[1]; }
  function nice(t) {
    var m = mins(t), h = Math.floor(m / 60), mm = m % 60;
    return (h % 12 || 12) + (mm ? ":" + String(mm).padStart(2, "0") : "") + (h < 12 ? "am" : "pm");
  }

  var loaded = false;
  window.SbSettings = {
    show: function () {
      var A = window.SbAdmin, el = A.el, sb = A.sb;
      var root = document.getElementById("view-settings");
      if (loaded) return;
      loaded = true;
      root.textContent = "";
      root.appendChild(el("h1", { text: "Settings" }));

      // ---------- last-minute booking link (kept in admin_settings, readable only when signed in) ----------
      var linkBtn = el("button", { type: "button", cls: "btn", text: "Copy the Last-Minute Booking Link", disabled: true });
      var linkText = el("code", { cls: "lm-link", text: "Loading…" });
      var linkNote = el("p", { cls: "set-note", role: "status" });
      root.appendChild(el("section", { cls: "records-section", "aria-labelledby": "lm-h" }, [
        el("h2", { id: "lm-h", text: "Last-minute booking link" }),
        el("p", { cls: "set-lead", text: "Send this link to a client so they can book a free online strategy session themselves, even within the next 6 hours. Everyone else, including people from your ads, can only book at least 6 hours ahead. Keep it private: anyone with the link can book at short notice." }),
        el("div", { cls: "set-card lm-card" }, [linkText, linkBtn, linkNote])
      ]));
      sb.from("admin_settings").select("value").eq("key", "quick_booking_link").maybeSingle().then(function (r) {
        var url = r.data && r.data.value;
        if (!url) { linkText.textContent = "Not set up yet."; return; }
        linkText.textContent = url;
        linkBtn.disabled = false;
        linkBtn.addEventListener("click", async function () {
          try { await navigator.clipboard.writeText(url); }
          catch (e) { var t = document.createElement("textarea"); t.value = url; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
          linkBtn.textContent = "Copied ✓"; linkNote.textContent = "Paste it into a text or email to your client.";
          setTimeout(function () { linkBtn.textContent = "Copy the Last-Minute Booking Link"; linkNote.textContent = ""; }, 2500);
        });
      });

      // ---------- availability ----------
      var avail = el("section", { cls: "records-section", "aria-labelledby": "avail-h" }, [
        el("h2", { id: "avail-h", text: "Your weekly hours" }),
        el("p", { cls: "set-lead", text: "Your usual hours each week, in Sydney time. Changes apply straight away to new bookings; existing bookings stay as they are. A booking in one calendar blocks the same time in the other." }),
      ]);
      var cards = el("div", { cls: "set-cards" });
      avail.appendChild(cards);
      root.appendChild(avail);
      CALENDARS.forEach(function (c) { cards.appendChild(calendarCard(c)); });

      // ---------- specific dates ----------
      var dates = el("section", { cls: "records-section", "aria-labelledby": "dates-h" }, [
        el("h2", { id: "dates-h", text: "Specific dates" }),
        el("p", { cls: "set-lead", text: "Each date shows its hours. Faded hours come from your weekly hours. Click a date to change its hours; the new hours replace the weekly hours for that date only. Existing bookings stay as they are." }),
      ]);
      var dateCards = el("div", { cls: "sd-cards" });
      dates.appendChild(dateCards);
      root.appendChild(dates);
      CALENDARS.forEach(function (c) { dateCards.appendChild(datesCard(c)); });

      // ---------- coupons ----------
      var coupons = el("section", { cls: "records-section", "aria-labelledby": "coupons-h" }, [
        el("h2", { id: "coupons-h", text: "Coupons" }),
      ]);
      var couponBox = el("div", {}, [el("p", { cls: "records-status", role: "status", text: "Loading…" })]);
      coupons.appendChild(couponBox);
      root.appendChild(coupons);
      loadCoupons(couponBox);

      function rangeRow(s, e, msg) {
        var a = el("input", { type: "time", step: "1800", value: s, "aria-label": "From" });
        var b = el("input", { type: "time", step: "1800", value: e, "aria-label": "To" });
        [a, b].forEach(function (i) { i.addEventListener("change", function () { msg.textContent = "Not saved yet."; }); });
        var row = el("div", { cls: "set-range" }, [a, el("span", { text: "to" }), b]);
        row.appendChild(el("button", { type: "button", cls: "set-x", "aria-label": "Remove these hours", text: "×", onclick: function () { row.remove(); msg.textContent = "Not saved yet."; } }));
        return row;
      }

      function calendarCard(c) {
        var card = el("div", { cls: "set-card" }, [el("h3", { text: c.title }), el("p", { cls: "set-note", text: c.note })]);
        var body = el("div", { cls: "set-days" }, [el("p", { cls: "records-status", text: "Loading…" })]);
        var msg = el("p", { cls: "set-msg", role: "status" });
        var save = el("button", { type: "button", cls: "btn small", text: "Save hours" });
        card.appendChild(body);
        card.appendChild(el("div", { cls: "set-actions" }, [save, msg]));
        var cal = null, oldIds = [], rows = {};

        async function load() {
          var r = await sb.from("calendars").select("id,name,default_location_id").eq("slug", c.slug).maybeSingle();
          if (r.error || !r.data) { body.textContent = "Couldn't load this calendar."; save.disabled = true; return; }
          cal = r.data;
          var w = await sb.from("availability_window_calendars").select("window_id, availability_windows(id,weekday,specific_date,start_time,end_time,valid_from,valid_until)").eq("calendar_id", cal.id);
          if (w.error) { body.textContent = "Couldn't load the hours: " + w.error.message; return; }
          var t = today(), ranges = {};
          oldIds = [];
          (w.data || []).forEach(function (x) {
            var win = Array.isArray(x.availability_windows) ? x.availability_windows[0] : x.availability_windows;
            if (!win || win.specific_date) return;
            oldIds.push(win.id);
            if (win.valid_until && win.valid_until < t) return;   // ended, not shown
            (ranges[win.weekday] = ranges[win.weekday] || []).push({ start: hhmm(win.start_time), end: hhmm(win.end_time) });
          });
          body.textContent = "";
          DAYS.forEach(function (d) {
            var list = el("div", { cls: "set-ranges" });
            var row = el("div", { cls: "set-day" }, [el("div", { cls: "set-dayname", text: d[0] }), list]);
            rows[d[1]] = list;
            (ranges[d[1]] || []).sort(function (a, b) { return a.start.localeCompare(b.start); }).forEach(function (r) { list.appendChild(rangeRow(r.start, r.end)); });
            list.appendChild(el("button", { type: "button", cls: "link set-add", text: "+ Add hours", onclick: function (e) {
              var last = list.querySelectorAll(".set-range"), prev = last.length ? last[last.length - 1].querySelectorAll("input")[1].value : "";
              var s = prev || "10:00", e2 = String(Math.min(23, +s.slice(0, 2) + 2)).padStart(2, "0") + s.slice(2);
              list.insertBefore(rangeRow(s, e2), e.currentTarget); msg.textContent = "Not saved yet.";
            } }));
            body.appendChild(row);
          });
        }
        function rangeRow(s, e) {
          var a = el("input", { type: "time", step: "1800", value: s, "aria-label": "From" });
          var b = el("input", { type: "time", step: "1800", value: e, "aria-label": "To" });
          [a, b].forEach(function (i) { i.addEventListener("change", function () { msg.textContent = "Not saved yet."; }); });
          var row = el("div", { cls: "set-range" }, [a, el("span", { text: "to" }), b]);
          row.appendChild(el("button", { type: "button", cls: "set-x", "aria-label": "Remove these hours", text: "×", onclick: function () { row.remove(); msg.textContent = "Not saved yet."; } }));
          return row;
        }
        save.addEventListener("click", async function () {
          if (!cal) return;
          var out = [], problem = "";
          card.querySelectorAll(".set-bad").forEach(function (n) { n.classList.remove("set-bad"); });
          DAYS.forEach(function (d) {
            rows[d[1]].querySelectorAll(".set-range").forEach(function (r) {
              var i = r.querySelectorAll("input"), s = i[0].value, e = i[1].value;
              if (!s || !e || mins(e) <= mins(s)) { r.classList.add("set-bad"); problem = problem || d[0] + ": the end time must be after the start time."; return; }
              if (mins(e) - mins(s) < c.min) { r.classList.add("set-bad"); problem = problem || d[0] + " " + nice(s) + " to " + nice(e) + " is too short for a " + c.min + "-minute session."; return; }
              out.push({ weekday: d[1], start_time: s, end_time: e });
            });
          });
          if (problem) { msg.textContent = problem; return; }
          save.disabled = true; msg.textContent = "Saving…";
          try {
            // Add the new hours first, then remove the old ones, so the calendar is never left empty.
            if (out.length) {
              var ins = await sb.from("availability_windows").insert(out.map(function (o) {
                return { label: cal.name, weekday: o.weekday, start_time: o.start_time, end_time: o.end_time, location_id: cal.default_location_id };
              })).select("id");
              if (ins.error) throw ins.error;
              var link = await sb.from("availability_window_calendars").insert(ins.data.map(function (x) { return { window_id: x.id, calendar_id: cal.id }; }));
              if (link.error) throw link.error;
            }
            if (oldIds.length) {
              var un = await sb.from("availability_window_calendars").delete().eq("calendar_id", cal.id).in("window_id", oldIds);
              if (un.error) throw un.error;
              var del = await sb.from("availability_windows").delete().in("id", oldIds);
              if (del.error) throw del.error;
            }
            await load();
            msg.textContent = "Saved. Clients now see these hours.";
            // Refresh the date calendar below so it shows the new weekly hours straight away.
            window.dispatchEvent(new CustomEvent("sb-weekly-hours-saved", { detail: { slug: c.slug } }));
          } catch (err) {
            msg.textContent = "Couldn't save: " + (err.message || err) + ". Please try again.";
            await load();
          }
          save.disabled = false;
        });
        load();
        return card;
      }

      // A month calendar for one booking calendar. Each date shows its hours: the weekly hours (faded) or its own hours.
      // Click a date to change its hours right there; they replace the weekly hours for that date only.
      function datesCard(c) {
        var DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
        var card = el("div", { cls: "set-card sd-card" }, [el("h3", { text: c.title })]);
        var head = el("div", { cls: "sd-head" });
        var legend = el("p", { cls: "sd-legend" }, [
          el("span", { cls: "sd-key weekly", text: "Weekly hours" }), el("span", { cls: "sd-key own", text: "Own hours for that date" }), el("span", { cls: "sd-key off", text: "Not available" })]);
        var grid = el("div", { cls: "sd-grid" });
        card.appendChild(head); card.appendChild(legend); card.appendChild(grid);
        var cal = null, weekly = {}, own = {}, month = today().slice(0, 7), open = null;

        function keyOf(y, m, d) { return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }
        function wdOf(k) { var p = k.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay(); }
        function label(k, opts) { var p = k.split("-"); return new Intl.DateTimeFormat("en-AU", Object.assign({ timeZone: "UTC" }, opts)).format(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]))); }
        function short(t) { return nice(t).replace(":00", ""); }

        async function load() {
          var r = await sb.from("calendars").select("id,name,default_location_id").eq("slug", c.slug).maybeSingle();
          if (r.error || !r.data) { grid.textContent = "Couldn't load this calendar."; return; }
          cal = r.data;
          var w = await sb.from("availability_window_calendars").select("window_id, availability_windows(id,weekday,specific_date,start_time,end_time,valid_until)").eq("calendar_id", cal.id);
          var d = await sb.from("availability_days").select("day").eq("calendar_id", cal.id).gte("day", today());
          if (w.error || d.error) { grid.textContent = "Couldn't load the dates: " + (w.error || d.error).message; return; }
          weekly = {}; own = {};
          (d.data || []).forEach(function (x) { own[x.day] = own[x.day] || { ranges: [], ids: [] }; });
          (w.data || []).forEach(function (x) {
            var win = Array.isArray(x.availability_windows) ? x.availability_windows[0] : x.availability_windows;
            if (!win) return;
            var r2 = { start: hhmm(win.start_time), end: hhmm(win.end_time) };
            if (win.specific_date) {
              if (win.specific_date < today()) return;
              var o = own[win.specific_date] = own[win.specific_date] || { ranges: [], ids: [] };
              o.ranges.push(r2); o.ids.push(win.id);
            } else if (!win.valid_until || win.valid_until >= today()) (weekly[win.weekday] = weekly[win.weekday] || []).push(r2);
          });
          var byStart = function (a, b) { return a.start.localeCompare(b.start); };
          Object.keys(own).forEach(function (k) { own[k].ranges.sort(byStart); });
          Object.keys(weekly).forEach(function (k) { weekly[k].sort(byStart); });
          draw();
        }
        function shift(n) { var y = +month.slice(0, 4), m = +month.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + "-" + String(m + 1).padStart(2, "0"); }

        function draw() {
          var y = +month.slice(0, 4), m = +month.slice(5, 7), t = today();
          head.textContent = "";
          head.appendChild(el("button", { type: "button", cls: "sd-nav", "aria-label": "Previous month", disabled: month <= t.slice(0, 7), text: "‹", onclick: function () { month = shift(-1); open = null; draw(); } }));
          head.appendChild(el("div", { cls: "sd-month", text: label(keyOf(y, m, 1), { month: "long", year: "numeric" }) }));
          head.appendChild(el("button", { type: "button", cls: "sd-nav", "aria-label": "Next month", text: "›", onclick: function () { month = shift(1); open = null; draw(); } }));
          grid.textContent = "";
          DOW.forEach(function (n) { grid.appendChild(el("div", { cls: "sd-dow", text: n })); });
          var first = (wdOf(keyOf(y, m, 1)) + 6) % 7, last = new Date(Date.UTC(y, m, 0)).getUTCDate();
          for (var i = 0; i < first; i++) grid.appendChild(el("div", { cls: "sd-blank" }));
          for (var dd = 1; dd <= last; dd++) grid.appendChild(cell(keyOf(y, m, dd)));
        }

        function cell(k) {
          var t = today(), past = k < t, o = own[k], wk = weekly[wdOf(k)] || [];
          var kind = o ? (o.ranges.length ? "own" : "off") : "weekly";
          var box = el("div", { cls: "sd-day " + kind + (past ? " past" : "") + (k === t ? " today" : "") + (open === k ? " editing" : "") });
          box.appendChild(el("div", { cls: "sd-num", text: String(+k.slice(8)) }));
          var list = el("div", { cls: "sd-hours" });
          var ranges = o ? o.ranges : wk;
          if (kind === "off") list.appendChild(el("span", { cls: "sd-none", text: "Not available" }));
          else if (!ranges.length) list.appendChild(el("span", { cls: "sd-none", text: "No hours" }));
          else ranges.forEach(function (r) { list.appendChild(el("span", { text: short(r.start) + "–" + short(r.end) })); });
          box.appendChild(list);
          if (open === k && !past) {
            var ed = editor(k);
            if ((wdOf(k) + 6) % 7 >= 4) ed.classList.add("right");
            box.appendChild(ed);
            return box;
          }
          if (!past) {
            box.setAttribute("role", "button"); box.tabIndex = 0;
            box.setAttribute("aria-label", "Change hours for " + label(k, { weekday: "long", day: "numeric", month: "long" }));
            var go = function () { open = k; draw(); var f = grid.querySelector(".sd-day.editing input"); if (f) f.focus(); };
            box.addEventListener("click", go);
            box.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
          }
          return box;
        }

        // The hours of one date, edited inside its box. Starts from its own hours, else the weekly hours.
        function editor(k) {
          var o = own[k], wk = weekly[wdOf(k)] || [];
          var wrap = el("div", { cls: "sd-edit" });
          wrap.addEventListener("click", function (e) { e.stopPropagation(); });
          var msg = el("p", { cls: "set-msg", role: "status" });
          var list = el("div", { cls: "set-ranges" });
          var start = o ? o.ranges : wk;
          start.forEach(function (r) { list.appendChild(rangeRow(r.start, r.end, msg)); });
          var add = el("button", { type: "button", cls: "link set-add", text: "+ Add hours", onclick: function () {
            var rs = list.querySelectorAll(".set-range"), prev = rs.length ? rs[rs.length - 1].querySelectorAll("input")[1].value : "";
            var s2 = prev || "10:00", e2 = String(Math.min(23, +s2.slice(0, 2) + 2)).padStart(2, "0") + s2.slice(2);
            list.insertBefore(rangeRow(s2, e2, msg), add); msg.textContent = "";
          } });
          list.appendChild(add);
          wrap.appendChild(el("div", { cls: "sd-edit-title", text: label(k, { weekday: "long", day: "numeric", month: "long" }) }));
          wrap.appendChild(list);
          var btns = el("div", { cls: "sd-edit-btns" });
          var save = el("button", { type: "button", cls: "btn small", text: "Save" });
          btns.appendChild(save);
          btns.appendChild(el("button", { type: "button", cls: "link", text: "Not available", onclick: function () { store(k, "off", [], msg); } }));
          if (o) btns.appendChild(el("button", { type: "button", cls: "link", text: "Back to weekly hours", onclick: function () { store(k, "weekly", [], msg); } }));
          btns.appendChild(el("button", { type: "button", cls: "link", text: "Cancel", onclick: function () { open = null; draw(); } }));
          wrap.appendChild(btns); wrap.appendChild(msg);
          save.addEventListener("click", function () {
            var out = [], problem = "";
            list.querySelectorAll(".set-bad").forEach(function (n) { n.classList.remove("set-bad"); });
            list.querySelectorAll(".set-range").forEach(function (r) {
              var i = r.querySelectorAll("input"), s2 = i[0].value, e2 = i[1].value;
              if (!s2 || !e2 || mins(e2) <= mins(s2)) { r.classList.add("set-bad"); problem = problem || "The end time must be after the start time."; return; }
              if (mins(e2) - mins(s2) < c.min) { r.classList.add("set-bad"); problem = problem || nice(s2) + " to " + nice(e2) + " is too short for a session."; return; }
              out.push({ start: s2, end: e2 });
            });
            if (problem) { msg.textContent = problem; return; }
            if (!out.length) { store(k, "off", [], msg); return; }
            // Same as the weekly hours and no own hours yet: nothing to change.
            var same = out.length === wk.length && out.every(function (x, i) { return x.start === wk[i].start && x.end === wk[i].end; });
            store(k, same ? "weekly" : "hours", out, msg);
          });
          return wrap;
        }

        async function store(k, mode, out, msg) {
          if (!cal) return;
          msg.textContent = "Saving…";
          var oldIds = own[k] ? own[k].ids : [];
          try {
            if (mode === "weekly") {
              var dd2 = await sb.from("availability_days").delete().eq("calendar_id", cal.id).eq("day", k);
              if (dd2.error) throw dd2.error;
            } else {
              var up = await sb.from("availability_days").upsert({ calendar_id: cal.id, day: k }, { onConflict: "calendar_id,day" });
              if (up.error) throw up.error;
              if (out.length) {
                var ins = await sb.from("availability_windows").insert(out.map(function (x) {
                  return { label: cal.name + " " + k, specific_date: k, start_time: x.start, end_time: x.end, location_id: cal.default_location_id };
                })).select("id");
                if (ins.error) throw ins.error;
                var link = await sb.from("availability_window_calendars").insert(ins.data.map(function (x) { return { window_id: x.id, calendar_id: cal.id }; }));
                if (link.error) throw link.error;
              }
            }
            if (oldIds.length) {
              var un = await sb.from("availability_window_calendars").delete().eq("calendar_id", cal.id).in("window_id", oldIds);
              if (un.error) throw un.error;
              var del = await sb.from("availability_windows").delete().in("id", oldIds);
              if (del.error) throw del.error;
            }
            open = null;
            await load();
          } catch (err) {
            msg.textContent = "Couldn't save: " + (err.message || err) + ". Please try again.";
          }
        }
        window.addEventListener("sb-weekly-hours-saved", function onSaved(e) {
          if (!card.isConnected) { window.removeEventListener("sb-weekly-hours-saved", onSaved); return; } // Settings was left: stop listening
          if (!e.detail || e.detail.slug === c.slug) { open = null; load(); }
        });
        load();
        return card;
      }

      async function loadCoupons(box) {
        var r = await sb.from("coupons").select("id,code,name,percent_off,amount_off_cents,valid_from,valid_until,max_uses,times_used,is_active,applies_to").order("code");
        box.textContent = "";
        if (r.error) { box.appendChild(el("p", { cls: "records-status", text: "Couldn't load coupons: " + r.error.message })); return; }
        if (!r.data.length) { box.appendChild(el("p", { cls: "records-status", text: "No coupons yet." })); return; }
        var fmtDate = function (d) { return d ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", year: "numeric" }).format(new Date(d)) : ""; };
        var applies = { appointment: "Sessions", product: "Packages", any: "Anything" };
        box.appendChild(el("p", { cls: "set-lead", text: r.data.length + " coupons. Turn one off to stop clients using it." }));
        box.appendChild(el("div", { cls: "records-scroll" }, [el("table", { cls: "records-table" }, [
          el("thead", {}, [el("tr", {}, ["Code", "Discount", "For", "Used", "Valid", "Status"].map(function (h) { return el("th", { scope: "col", text: h }); }))]),
          el("tbody", {}, r.data.map(function (c) {
            var disc = c.percent_off != null ? Number(c.percent_off) + "% off" : c.amount_off_cents != null ? "$" + (c.amount_off_cents / 100).toFixed(2).replace(/\.00$/, "") + " off" : "Not set";
            var used = (c.times_used || 0) + (c.max_uses != null ? " of " + c.max_uses : "");
            var valid = c.valid_from || c.valid_until ? [fmtDate(c.valid_from) || "Any time", fmtDate(c.valid_until) || "no end"].join(" to ") : "Always";
            var btn = el("button", { type: "button", cls: "set-toggle" + (c.is_active ? " on" : ""), "aria-pressed": c.is_active ? "true" : "false", text: c.is_active ? "Active" : "Off" });
            btn.addEventListener("click", async function () {
              var next = !c.is_active; btn.disabled = true;
              var u = await sb.from("coupons").update({ is_active: next }).eq("id", c.id);
              btn.disabled = false;
              if (u.error) { btn.textContent = "Couldn't change"; return; }
              c.is_active = next; btn.classList.toggle("on", next); btn.setAttribute("aria-pressed", next ? "true" : "false"); btn.textContent = next ? "Active" : "Off";
            });
            return el("tr", {}, [el("th", { scope: "row", text: c.code }), el("td", { text: disc }), el("td", { text: applies[c.applies_to] || c.applies_to || "" }), el("td", { text: used }), el("td", { text: valid }), el("td", {}, [btn])]);
          })),
        ])]));
      }
    },
  };
})();
