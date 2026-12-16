// Dashboard: Anmeldung mit Google, Live-Übersicht, Gäste verwalten, QR-Codes, Excel/CSV.
(async () => {
  const app = document.getElementById("app");
  const e = App.esc;
  const cfg = await App.loadConfig();
  const ev = cfg.event;
  document.title = `Dashboard – ${ev.occasion || ""}`;
  let guests = [];
  let unsubscribe = null;

  firebase.auth().onAuthStateChanged(async (user) => {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    if (!user) return renderLogin();
    try {
      await syncSettings();
    } catch (err) {
      console.error(err);
      return renderLogin(`Das Konto ${user.email} ist nicht als Admin freigeschaltet. ` +
        `Trage die Adresse in firestore.rules ein und veröffentliche die Regeln (firebase deploy --only firestore:rules).`);
    }
    renderShell(user);
    unsubscribe = App.guestsRef(cfg).onSnapshot(
      (snap) => { guests = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderData(); },
      (err) => { console.error(err); flash("Fehler beim Laden der Gäste: " + err.message); });
  });

  // Einstellungen aus event.json in die Datenbank schreiben – die Regeln prüfen damit
  // Anmeldeschluss, Personenzahl usw., sodass Gäste sie nicht umgehen können.
  async function syncSettings() {
    const end = App.deadlineEnd(cfg);
    await App.eventRef(cfg).set({
      title: `${ev.occasion || ""} – ${ev.title || ""}`,
      deadline: end ? firebase.firestore.Timestamp.fromDate(end) : null,
      openInvitation: !!cfg.rsvp.open_invitation,
      allowChanges: !!cfg.rsvp.allow_changes,
      maxPersonsDefault: Math.max(1, parseInt(cfg.rsvp.max_persons_default, 10) || 1),
      updatedAt: App.ts(),
    });
  }

  function renderLogin(msg) {
    app.className = "admin-wrap narrow";
    app.innerHTML = `
      <h1>Dashboard</h1>
      <p class="muted">${e(ev.occasion)} – ${e(ev.title)}</p>
      ${msg ? `<p class="notice">${e(msg)}</p>` : ""}
      <div class="panel">
        <p>Melde dich mit deinem Google-Konto an.</p>
        <button id="login">Mit Google anmelden</button>
        ${msg ? `<button class="button ghost" id="logout">Abmelden</button>` : ""}
      </div>`;
    document.getElementById("login").onclick = () =>
      firebase.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider())
        .catch((err) => renderLogin("Anmeldung fehlgeschlagen: " + err.message));
    const lo = document.getElementById("logout");
    if (lo) lo.onclick = () => firebase.auth().signOut();
  }

  function renderShell(user) {
    app.className = "admin-wrap";
    app.innerHTML = `
      <header class="admin-head">
        <div>
          <p class="muted">${e(ev.occasion)} · ${e(App.fmtDate(ev.date))} · Event-ID <code>${e(cfg.id)}</code></p>
          <h1>${e(ev.title)}</h1>
        </div>
        <nav>
          <button class="button" id="xlsx">Excel-Export</button>
          <button class="button ghost" id="csv">CSV</button>
          <button class="button ghost" id="print">QR-Druckbogen</button>
          <a class="button ghost" href="/" target="_blank">Einladung ansehen</a>
          <a class="muted" href="#" id="logout" title="${e(user.email)}">Abmelden</a>
        </nav>
      </header>
      <div id="flash"></div>
      <section class="kpis" id="kpis"></section>
      <div id="bar"></div>
      <section class="panel">
        <div class="table-tools">
          <h2>Gäste</h2>
          <input id="q" type="search" placeholder="Suchen …">
          <select id="f"><option value="">Alle</option><option>zugesagt</option><option>abgesagt</option><option>offen</option></select>
        </div>
        <div class="table-scroll">
          <table id="guests">
            <thead><tr><th>Name</th><th>Gruppe</th><th>Status</th><th>Pers.</th><th>Ernährung</th><th>Nachricht</th><th>Antwort</th><th></th></tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </section>
      <section class="grid2">
        <form class="panel" id="add">
          <h2>Gast hinzufügen</h2>
          <label>Name<input name="name" required maxlength="100"></label>
          <label>E-Mail<input name="email" type="email"></label>
          <div class="row">
            <label>Gruppe<input name="group" placeholder="z.B. Familie"></label>
            <label>Max. Personen<input name="maxPersons" type="number" min="1" value="${e(cfg.rsvp.max_persons_default)}"></label>
          </div>
          <button>Hinzufügen</button>
        </form>
        <form class="panel" id="import">
          <h2>Gästeliste importieren</h2>
          <p class="muted">CSV (aus Excel „Speichern unter → CSV“) mit den Spalten
            <code>name;email;gruppe;personen</code>. Nur <code>name</code> ist Pflicht.</p>
          <input type="file" name="file" accept=".csv,text/csv" required>
          <button>Importieren</button>
        </form>
      </section>`;

    document.getElementById("logout").onclick = (x) => { x.preventDefault(); firebase.auth().signOut(); };
    document.getElementById("q").oninput = filter;
    document.getElementById("f").onchange = filter;
    document.getElementById("xlsx").onclick = exportXlsx;
    document.getElementById("csv").onclick = exportCsv;
    document.getElementById("print").onclick = printSheet;
    document.getElementById("add").onsubmit = addGuest;
    document.getElementById("import").onsubmit = importCsv;
    document.getElementById("guests").onclick = tableAction;
  }

  // ------------------------------------------------------------------ Anzeige
  const ORDER = { zugesagt: 0, abgesagt: 1, offen: 2 };
  const sorted = () => [...guests].sort((a, b) =>
    (ORDER[a.status] ?? 3) - (ORDER[b.status] ?? 3) || String(a.name).localeCompare(String(b.name), "de"));

  function stats() {
    const s = { total: guests.length, yes: 0, no: 0, open: 0, persons: 0 };
    for (const g of guests) {
      if (g.status === "zugesagt") { s.yes++; s.persons += g.persons || 0; }
      else if (g.status === "abgesagt") s.no++;
      else s.open++;
    }
    s.pct = s.total ? Math.round((100 * (s.yes + s.no)) / s.total) : 0;
    return s;
  }

  function renderData() {
    const s = stats();
    document.getElementById("kpis").innerHTML = `
      <div class="kpi yes"><span>Zugesagt</span><strong>${s.yes}</strong></div>
      <div class="kpi no"><span>Abgesagt</span><strong>${s.no}</strong></div>
      <div class="kpi open"><span>Offen</span><strong>${s.open}</strong></div>
      <div class="kpi"><span>Personen kommen</span><strong>${s.persons}</strong></div>
      <div class="kpi"><span>Rücklauf</span><strong>${s.pct} %</strong></div>`;
    document.getElementById("bar").innerHTML = s.total ? `
      <div class="bar" role="img" aria-label="${s.yes} zugesagt, ${s.no} abgesagt, ${s.open} offen">
        ${[["yes", s.yes], ["no", s.no], ["open", s.open]].filter(([, n]) => n)
          .map(([k, n]) => `<div class="seg ${k}" style="flex:${n}">${n}</div>`).join("")}
      </div>
      <p class="legend"><i class="yes"></i>Zugesagt <i class="no"></i>Abgesagt <i class="open"></i>Offen
        <span class="muted">· ${s.total} Einladungen · aktualisiert sich live</span></p>` : "";

    const rows = sorted().map((g) => `
      <tr data-status="${e(g.status)}" data-id="${e(g.id)}">
        <td><strong>${e(g.name)}</strong>${g.email ? `<br><span class="muted">${e(g.email)}</span>` : ""}
          ${g.source === "offen" ? `<span class="tag">über allg. Link</span>` : ""}</td>
        <td>${e(g.group)}</td>
        <td><span class="badge ${e(g.status)}">${e(g.status)}</span></td>
        <td>${g.status === "zugesagt" ? g.persons : "–"}<span class="muted"> / ${e(g.maxPersons)}</span></td>
        <td>${e(g.dietary)}</td>
        <td class="msg">${e(g.message)}</td>
        <td class="muted">${e(App.fmtDateTime(g.respondedAt))}</td>
        <td class="actions">
          <button type="button" class="link" data-act="copy">Link kopieren</button>
          <button type="button" class="link" data-act="qr">QR</button>
          <button type="button" class="link" data-act="reset">Zurücksetzen</button>
          <button type="button" class="link danger" data-act="delete">Löschen</button>
        </td>
      </tr>`).join("");
    document.querySelector("#guests tbody").innerHTML = rows ||
      `<tr><td colspan="8" class="muted">Noch keine Gäste – unten hinzufügen oder CSV importieren.</td></tr>`;
    filter();
  }

  function filter() {
    const term = document.getElementById("q").value.toLowerCase();
    const st = document.getElementById("f").value;
    document.querySelectorAll("#guests tbody tr[data-status]").forEach((tr) => {
      tr.hidden = (st && tr.dataset.status !== st) || !tr.textContent.toLowerCase().includes(term);
    });
  }

  function flash(msg) {
    const el = document.getElementById("flash");
    if (!el) return alert(msg);
    el.innerHTML = `<p class="notice">${e(msg)}</p>`;
    setTimeout(() => { el.innerHTML = ""; }, 5000);
  }

  // ------------------------------------------------------------------ Aktionen
  async function tableAction(x) {
    const btn = x.target.closest("button[data-act]");
    if (!btn) return;
    const id = btn.closest("tr").dataset.id;
    const g = guests.find((y) => y.id === id);
    const ref = App.guestsRef(cfg).doc(id);
    try {
      switch (btn.dataset.act) {
        case "copy":
          try { await navigator.clipboard.writeText(App.guestUrl(id)); btn.textContent = "Kopiert ✓"; }
          catch (_) { prompt("Link:", App.guestUrl(id)); }
          break;
        case "qr":
          App.download(App.qrPngUrl(App.guestUrl(id)), `qr-${safe(g.name)}.png`);
          break;
        case "reset":
          await ref.update({ status: "offen", persons: 0, respondedAt: null });
          break;
        case "delete":
          if (confirm(`${g.name} wirklich löschen?`)) await ref.delete();
          break;
      }
    } catch (err) { console.error(err); flash("Aktion fehlgeschlagen: " + err.message); }
  }

  const newGuest = (name, email, group, maxPersons) => ({
    name: String(name).trim().slice(0, 100),
    email: String(email || "").trim(),
    group: String(group || "").trim(),
    maxPersons: Math.max(1, parseInt(maxPersons, 10) || parseInt(cfg.rsvp.max_persons_default, 10) || 1),
    status: "offen", persons: 0, dietary: "", message: "", source: "liste",
    respondedAt: null, createdAt: App.ts(),
  });

  async function addGuest(x) {
    x.preventDefault();
    const fd = new FormData(x.target);
    if (!String(fd.get("name")).trim()) return;
    try {
      await App.guestsRef(cfg).add(newGuest(fd.get("name"), fd.get("email"), fd.get("group"), fd.get("maxPersons")));
      x.target.reset();
      x.target.maxPersons.value = cfg.rsvp.max_persons_default;
      flash("Gast hinzugefügt.");
    } catch (err) { console.error(err); flash("Fehler: " + err.message); }
  }

  async function importCsv(x) {
    x.preventDefault();
    const file = x.target.file.files[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    let text = new TextDecoder("utf-8").decode(buf);
    if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf); // Excel unter Windows
    const rows = parseCsv(text.replace(/^﻿/, ""));
    if (!rows.length) return flash("Keine Daten gefunden.");
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (row, ...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return row[i] || ""; } return ""; };
    const list = rows.slice(1).filter((r) => col(r, "name").trim());
    try {
      for (let i = 0; i < list.length; i += 400) {
        const batch = App.db().batch();
        for (const r of list.slice(i, i + 400)) {
          batch.set(App.guestsRef(cfg).doc(),
            newGuest(col(r, "name"), col(r, "email", "e-mail"), col(r, "gruppe", "group"), col(r, "personen", "max_persons")));
        }
        await batch.commit();
      }
      x.target.reset();
      flash(`${list.length} Gäste importiert.`);
    } catch (err) { console.error(err); flash("Import fehlgeschlagen: " + err.message); }
  }

  function parseCsv(text) {
    const first = text.split(/\r?\n/)[0] || "";
    const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ";" : ",";
    const rows = [];
    let row = [], cur = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === sep) { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.some((v) => v.trim())) rows.push(row);
        row = [];
      } else cur += c;
    }
    row.push(cur);
    if (row.some((v) => v.trim())) rows.push(row);
    return rows;
  }

  // ------------------------------------------------------------------ Export
  const safe = (s) => String(s).replace(/[^A-Za-z0-9äöüÄÖÜß]+/g, "-").replace(/^-|-$/g, "");
  const fileName = (ext) => {
    const d = new Date(), p = (n) => String(n).padStart(2, "0");
    return `rsvp-${safe(String(ev.occasion || "event").toLowerCase())}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.${ext}`;
  };
  const COLS = ["Name", "E-Mail", "Gruppe", "Status", "Personen", "Max. Personen",
    "Unverträglichkeiten", "Nachricht", "Quelle", "Geantwortet am", "Link"];
  const rowOf = (g) => [g.name, g.email, g.group, g.status, g.persons, g.maxPersons, g.dietary,
    g.message, g.source, App.fmtDateTime(g.respondedAt), App.guestUrl(g.id)];

  function exportCsv() {
    const cell = (v) => { const s = String(v ?? ""); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [COLS, ...sorted().map(rowOf)].map((r) => r.map(cell).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    App.download(url, fileName("csv"));
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let xlsxLoading;
  const loadXlsx = () => xlsxLoading ||= new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "/vendor/xlsx.full.min.js";
    s.onload = ok; s.onerror = no;
    document.head.appendChild(s);
  });

  async function exportXlsx() {
    await loadXlsx();
    const s = stats(), d = new Date();
    const overview = XLSX.utils.aoa_to_sheet([
      [`${ev.occasion || ""} – ${ev.title || ""}`],
      [`Stand: ${d.toLocaleString("de-DE")}`],
      [],
      ["Zugesagt", s.yes], ["Abgesagt", s.no], ["Offen", s.open],
      ["Einladungen gesamt", s.total], ["Personen (Zusagen)", s.persons], ["Rücklaufquote %", s.pct],
    ]);
    overview["!cols"] = [{ wch: 26 }, { wch: 10 }];
    const list = XLSX.utils.aoa_to_sheet([COLS, ...sorted().map(rowOf)]);
    list["!cols"] = [24, 28, 14, 11, 10, 13, 24, 40, 9, 18, 45].map((wch) => ({ wch }));
    list["!autofilter"] = { ref: list["!ref"] };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, overview, "Übersicht");
    XLSX.utils.book_append_sheet(wb, list, "Gäste");
    XLSX.writeFile(wb, fileName("xlsx"));
  }

  function printSheet() {
    const cards = [];
    if (cfg.rsvp.open_invitation) cards.push({ title: ev.title, url: `${location.origin}/`, note: "Allgemeine Einladung" });
    for (const g of sorted().filter((y) => y.source !== "offen"))
      cards.push({ title: g.name, url: App.guestUrl(g.id), note: "Scannen & antworten" });
    document.getElementById("print-sheet").innerHTML = cards.map((c) => `
      <div class="qr-card">
        <p class="occasion">${e(ev.occasion)}</p>
        <h3>${e(c.title)}</h3>
        <div class="qr">${App.qrSvg(c.url)}</div>
        <p class="small">${e(c.note)} · ${e(App.fmtDate(ev.date))}</p>
      </div>`).join("");
    window.print();
  }
})();
