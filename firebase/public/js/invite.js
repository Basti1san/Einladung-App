// Gästeseite: "/" = allgemeine Einladung, "/i/<code>" = persönliche Einladung.
(async () => {
  const app = document.getElementById("app");
  const e = App.esc;
  let cfg, t;

  const fail = (msg) => {
    app.innerHTML = (cfg ? App.eventHeader(cfg) : "") + `<p class="notice">${e(msg)}</p>`;
  };

  try {
    cfg = await App.loadConfig();
  } catch (err) {
    console.error(err);
    app.innerHTML = `<p class="notice">Die Einladung konnte nicht geladen werden.</p>`;
    return;
  }
  t = cfg.texts;
  App.applyTheme(cfg);
  document.title = `${cfg.event.occasion || ""} – ${cfg.event.title || ""}`;

  const m = location.pathname.match(/^\/i\/([A-Za-z0-9]+)\/?$/);
  const token = m ? m[1] : null;
  const showThanks = new URLSearchParams(location.search).has("danke");
  const storeKey = `einladung:${cfg.id}`;

  // Einstellungen aus der Datenbank (werden beim Öffnen des Dashboards gespeichert).
  let settings;
  try {
    const snap = await App.eventRef(cfg).get();
    settings = snap.exists ? snap.data() : null;
  } catch (err) {
    console.error(err);
    return fail("Verbindung fehlgeschlagen – bitte später erneut versuchen.");
  }
  if (!settings) return fail("Diese Einladung ist noch nicht freigeschaltet.");

  const deadlinePassed = App.deadlinePassed(cfg);

  // ---------------------------------------------------------------- Persönlich
  if (token) {
    let guest;
    try {
      const snap = await App.guestsRef(cfg).doc(token).get();
      guest = snap.exists ? snap.data() : null;
    } catch (err) {
      console.error(err);
      return fail("Verbindung fehlgeschlagen – bitte später erneut versuchen.");
    }
    if (!guest) return fail("Diese Einladung wurde nicht gefunden. Bitte prüfe den Link.");
    try { localStorage.setItem(storeKey, token); } catch (_) {}

    if (showThanks && guest.status !== "offen") return renderThanks(guest);
    const locked = deadlinePassed || (guest.status !== "offen" && !settings.allowChanges);
    return renderForm(guest, guest.maxPersons || 1, locked);
  }

  // ---------------------------------------------------------------- Allgemein
  if (!settings.openInvitation) return fail(t.closed || "Bitte nutze den Link aus deiner Einladung.");
  renderForm(null, settings.maxPersonsDefault || 1, deadlinePassed);

  // ---------------------------------------------------------------- Ansichten
  function renderForm(guest, maxPersons, locked) {
    const g = guest || { status: "offen", persons: 1, dietary: "", message: "" };
    const greeting = guest ? (t.greeting || "Hallo {name},").replace("{name}", guest.name) : (t.greeting_open || "Hallo!");
    let previous = "";
    try {
      const prev = !guest && localStorage.getItem(storeKey);
      if (prev) previous = `<p class="small">Du hast schon geantwortet? <a href="/i/${e(prev)}">${e(t.change_answer || "Antwort ändern")}</a></p>`;
    } catch (_) {}

    const current = guest && guest.status !== "offen"
      ? `<p class="current">${e(t.current_answer || "Deine aktuelle Antwort")}:
           <strong class="badge ${e(guest.status)}">${e(guest.status)}</strong>
           ${guest.status === "zugesagt" ? `(${guest.persons} Pers.)` : ""}</p>` : "";

    const options = Array.from({ length: maxPersons }, (_, i) => i + 1)
      .map((n) => `<option value="${n}" ${(g.persons || 1) === n ? "selected" : ""}>${n}</option>`).join("");

    const form = locked
      ? `<p class="notice">${e(deadlinePassed ? (t.deadline_over || "Die Anmeldefrist ist abgelaufen.") : "Deine Antwort ist gespeichert.")}</p>`
      : `<form class="rsvp-form" id="f" novalidate>
          <h2>${e(t.question || "Bist du dabei?")}</h2>
          ${guest ? "" : `
            <label>${e(t.name || "Dein Name")}<input name="name" required maxlength="100" autocomplete="name"></label>
            <label>${e(t.email || "E-Mail (optional)")}<input name="email" type="email" maxlength="200" autocomplete="email"></label>`}
          <div class="choice">
            <label class="opt yes"><input type="radio" name="status" value="zugesagt" ${g.status === "zugesagt" ? "checked" : ""}><span>${e(t.yes || "Ja")}</span></label>
            <label class="opt no"><input type="radio" name="status" value="abgesagt" ${g.status === "abgesagt" ? "checked" : ""}><span>${e(t.no || "Nein")}</span></label>
          </div>
          <div class="if-yes">
            ${maxPersons > 1
              ? `<label>${e(t.persons || "Anzahl Personen")}<select name="persons">${options}</select></label>`
              : `<input type="hidden" name="persons" value="1">`}
            ${cfg.rsvp.ask_dietary ? `<label>${e(t.dietary || "Unverträglichkeiten")}<input name="dietary" maxlength="500" value="${e(g.dietary)}"></label>` : ""}
          </div>
          ${cfg.rsvp.ask_message ? `<label>${e(t.message || "Nachricht")}<textarea name="message" rows="3" maxlength="2000">${e(g.message)}</textarea></label>` : ""}
          <p class="notice" id="err" hidden></p>
          <button type="submit">${e(t.submit || "Antwort senden")}</button>
          ${cfg.rsvp.deadline ? `<p class="small">${e(t.deadline_note || "Bitte antworte bis")} ${e(App.fmtDate(cfg.rsvp.deadline))}.</p>` : ""}
          ${previous}
        </form>`;

    app.innerHTML = `${App.eventHeader(cfg)}
      <section class="rsvp"><p class="greeting">${e(greeting)}</p>${current}${form}</section>`;

    const f = document.getElementById("f");
    if (f) f.addEventListener("submit", (ev) => submit(ev, f, guest, maxPersons));
  }

  async function submit(ev, f, guest, maxPersons) {
    ev.preventDefault();
    const err = document.getElementById("err");
    const showErr = (msg) => { err.textContent = msg; err.hidden = false; };
    const fd = new FormData(f);
    const status = fd.get("status");
    if (status !== "zugesagt" && status !== "abgesagt") return showErr(t.err_choose || "Bitte zu- oder absagen.");
    const name = (fd.get("name") || "").trim();
    if (!guest && !name) return showErr(t.err_name || "Bitte gib deinen Namen an.");

    let persons = 0;
    if (status === "zugesagt") persons = Math.min(Math.max(parseInt(fd.get("persons"), 10) || 1, 1), maxPersons);
    const answer = {
      status, persons,
      dietary: String(fd.get("dietary") || "").slice(0, 500),
      message: String(fd.get("message") || "").slice(0, 2000),
      respondedAt: App.ts(),
    };

    const btn = f.querySelector("button");
    btn.disabled = true;
    try {
      let id = token;
      if (guest) {
        await App.guestsRef(cfg).doc(token).update(answer);
      } else {
        const ref = App.guestsRef(cfg).doc();
        id = ref.id;
        await ref.set({
          name: name.slice(0, 100), email: String(fd.get("email") || "").trim().slice(0, 200),
          group: "", maxPersons, source: "offen", createdAt: App.ts(), ...answer,
        });
        try { localStorage.setItem(storeKey, id); } catch (_) {}
      }
      location.href = `/i/${id}?danke`;
    } catch (e2) {
      console.error(e2);
      btn.disabled = false;
      showErr("Die Antwort konnte nicht gespeichert werden. Bitte versuche es erneut.");
    }
  }

  function renderThanks(guest) {
    const ev = cfg.event;
    const yes = guest.status === "zugesagt";
    const canChange = settings.allowChanges && !deadlinePassed;
    app.classList.add("center");
    app.innerHTML = `
      <p class="occasion">${e(ev.occasion)}</p>
      <h1>Danke, ${e(guest.name)}!</h1>
      <p class="big">${e(yes ? t.thanks_yes : t.thanks_no)}</p>
      ${yes ? `<section class="details">
        <div><span class="label">Wann</span><strong>${e(App.fmtDate(ev.date))}</strong><br>${e(ev.time)}</div>
        <div><span class="label">Wo</span><strong>${e(ev.location)}</strong><br>${e(ev.address)}</div>
        <div><span class="label">Personen</span><strong>${guest.persons}</strong></div>
      </section>` : ""}
      ${canChange ? `<p><a class="button ghost" href="/i/${e(token)}">${e(t.change_answer || "Antwort ändern")}</a></p>
        <p class="small">Tipp: Speichere dir diese Seite als Lesezeichen, um deine Antwort später zu ändern.</p>` : ""}`;
  }
})();
