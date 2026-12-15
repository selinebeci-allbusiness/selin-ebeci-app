/* Settings tab: weekly availability for each booking calendar, and the coupon list.
   Uses the signed-in admin's Supabase session (row level security lets only admins change these tables). */
(function () {
  "use strict";
  var DAYS = [["Monday", 1], ["Tuesday", 2], ["Wednesday", 3], ["Thursday", 4], ["Friday", 5], ["Saturday", 6], ["Sunday", 0]];
  var CALENDARS = [
    { slug: "sessions-online", title: "Package sessions: Online", note: "90-minute sessions on Google Meet. A range needs at least 1 hour 30 minutes for one session.", min: 90 },
    { slug: "sessions-byron", title: "Package sessions: In person, Byron Bay", note: "90-minute sessions at 2/4 Ti-Tree Place. A range needs at least 1 hour 30 minutes for one session.", min: 90 },
    { slug: "online", title: "Free strategy session (online)", note: "30-minute free sessions. Each 30 minutes of a range is one bookable time.", min: 30 },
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

      // ---------- availability ----------
      var avail = el("section", { cls: "records-section", "aria-labelledby": "avail-h" }, [
        el("h2", { id: "avail-h", text: "Your availability" }),
        el("p", { cls: "set-lead", text: "The weekly hours clients can book, in Sydney time. Clients see up to 7 days ahead. Changes apply straight away to new bookings; existing bookings stay as they are." }),
      ]);
      var cards = el("div", { cls: "set-cards" });
      avail.appendChild(cards);
      root.appendChild(avail);
      CALENDARS.forEach(function (c) { cards.appendChild(calendarCard(c)); });

      // ---------- coupons ----------
      var coupons = el("section", { cls: "records-section", "aria-labelledby": "coupons-h" }, [
        el("h2", { id: "coupons-h", text: "Coupons" }),
      ]);
      var couponBox = el("div", {}, [el("p", { cls: "records-status", role: "status", text: "Loading…" })]);
      coupons.appendChild(couponBox);
      root.appendChild(coupons);
      loadCoupons(couponBox);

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
          } catch (err) {
            msg.textContent = "Couldn't save: " + (err.message || err) + ". Please try again.";
            await load();
          }
          save.disabled = false;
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
