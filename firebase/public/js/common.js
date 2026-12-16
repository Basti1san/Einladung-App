// Gemeinsame Hilfsfunktionen für Gästeseite und Dashboard.
// Firebase wird über /__/firebase/init.js automatisch mit dem richtigen Projekt
// verbunden – es muss keine Konfiguration kopiert werden.

const App = {};

App.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August",
  "September", "Oktober", "November", "Dezember"];
const DAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

App.parseDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
};

App.fmtDate = (iso) => {
  const d = App.parseDate(iso);
  if (!d) return iso || "";
  return `${DAYS[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

// Anmeldeschluss gilt bis einschließlich zum genannten Tag (Ende des Tages, lokale Zeit).
App.deadlineEnd = (cfg) => {
  const d = App.parseDate(cfg.rsvp.deadline);
  return d ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) : null;
};
App.deadlinePassed = (cfg) => {
  const end = App.deadlineEnd(cfg);
  return !!end && new Date() >= end;
};

App.loadConfig = async () => {
  const res = await fetch("/event.json", { cache: "no-store" });
  const cfg = await res.json();
  cfg.theme ||= "elegant";
  cfg.colors ||= {};
  cfg.texts ||= {};
  cfg.event ||= {};
  cfg.rsvp = Object.assign({ open_invitation: true, max_persons_default: 2, ask_dietary: true,
    ask_message: true, allow_changes: true, deadline: "" }, cfg.rsvp || {});
  return cfg;
};

App.applyTheme = (cfg) => {
  const link = document.getElementById("theme");
  if (link) link.href = `/themes/${cfg.theme.replace(/[^a-z0-9_-]/gi, "")}.css`;
  for (const [k, v] of Object.entries(cfg.colors)) {
    if (v && /^[a-z-]+$/.test(k)) document.documentElement.style.setProperty(`--${k}`, v);
  }
};

App.db = () => firebase.firestore();
App.eventRef = (cfg) => App.db().collection("einladung_events").doc(cfg.id);
App.guestsRef = (cfg) => App.eventRef(cfg).collection("guests");
App.guestUrl = (token) => `${location.origin}/i/${token}`;
App.ts = () => firebase.firestore.FieldValue.serverTimestamp();

App.toDate = (ts) => (ts && ts.toDate ? ts.toDate() : null);
App.fmtDateTime = (ts) => {
  const d = App.toDate(ts);
  if (!d) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Kopfbereich der Einladung (Titel, Datum, Ort, Beschreibung).
App.eventHeader = (cfg) => {
  const ev = cfg.event, e = App.esc;
  const addr = ev.address
    ? (ev.map_url && /^https:\/\//.test(ev.map_url)
        ? `<br><a href="${e(ev.map_url)}" target="_blank" rel="noopener">${e(ev.address)}</a>`
        : `<br>${e(ev.address)}`)
    : "";
  return `
    <header class="hero">
      ${ev.image ? `<img class="hero-img" src="${e(ev.image)}" alt="">` : ""}
      <p class="occasion">${e(ev.occasion)}</p>
      <h1>${e(ev.title)}</h1>
      ${ev.host ? `<p class="host">${e(ev.host)}</p>` : ""}
    </header>
    <section class="details">
      <div><span class="label">Wann</span><strong>${e(App.fmtDate(ev.date))}</strong>${ev.time ? `<br>${e(ev.time)}` : ""}</div>
      <div><span class="label">Wo</span><strong>${e(ev.location)}</strong>${addr}</div>
      ${ev.dress_code ? `<div><span class="label">Dresscode</span><strong>${e(ev.dress_code)}</strong></div>` : ""}
    </section>
    ${ev.description ? `<p class="description">${e(ev.description)}</p>` : ""}`;
};

// QR-Code als SVG (für Druckbogen) bzw. PNG (zum Herunterladen).
App.qr = (text) => {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q;
};
App.qrSvg = (text) => App.qr(text).createSvgTag({ cellSize: 4, margin: 2, scalable: true });
App.qrPngUrl = (text, size = 600) => {
  const q = App.qr(text), n = q.getModuleCount(), margin = 2;
  const cell = Math.floor(size / (n + 2 * margin));
  const c = document.createElement("canvas");
  c.width = c.height = cell * (n + 2 * margin);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++)
    for (let col = 0; col < n; col++)
      if (q.isDark(r, col)) ctx.fillRect((col + margin) * cell, (r + margin) * cell, cell, cell);
  return c.toDataURL("image/png");
};

App.download = (url, name) => {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
};
