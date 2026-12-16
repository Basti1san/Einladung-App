"""
Einladungs-Kit: Einladung per QR-Code -> Webseite -> Zu-/Absage -> Dashboard + Excel.

Alles, was sich pro Anlass ändert (Texte, Datum, Ort, Design), steht in
config/event.json und themes/<name>.css. Der Code hier bleibt gleich.
"""
import csv
import datetime as dt
import io
import json
import os
import re
import secrets
import sqlite3
from functools import wraps
from pathlib import Path

import click
import qrcode
import qrcode.image.svg
from flask import (Flask, Response, abort, flash, g, redirect, render_template,
                   request, send_file, session, url_for)
from openpyxl import Workbook
from openpyxl.chart import PieChart, Reference
from openpyxl.styles import Alignment, Font, PatternFill

BASE = Path(__file__).resolve().parent
EVENT_FILE = Path(os.environ.get("EVENT_CONFIG", BASE / "config" / "event.json"))
DB_PATH = Path(os.environ.get("DATABASE", BASE / "data" / "rsvp.db"))

STATUS_OPEN, STATUS_YES, STATUS_NO = "offen", "zugesagt", "abgesagt"

app = Flask(__name__)


# --------------------------------------------------------------------------- #
# Konfiguration
# --------------------------------------------------------------------------- #
def load_config():
    with open(EVENT_FILE, encoding="utf-8") as f:
        cfg = json.load(f)
    cfg.setdefault("theme", "elegant")
    cfg.setdefault("colors", {})
    cfg.setdefault("texts", {})
    cfg.setdefault("rsvp", {})
    r = cfg["rsvp"]
    r.setdefault("open_invitation", True)
    r.setdefault("max_persons_default", 2)
    r.setdefault("ask_dietary", True)
    r.setdefault("ask_message", True)
    r.setdefault("allow_changes", True)
    return cfg


def secret_key():
    if os.environ.get("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    p = DB_PATH.parent / "secret_key"
    p.parent.mkdir(parents=True, exist_ok=True)
    if not p.exists():
        p.write_text(secrets.token_hex(32))
    return p.read_text().strip()


app.secret_key = secret_key()


@app.before_request
def _cfg():
    # Bei jedem Request neu laden -> Änderungen an event.json wirken sofort.
    g.cfg = load_config()


@app.context_processor
def inject():
    cfg = g.get("cfg") or load_config()
    return {"cfg": cfg, "ev": cfg.get("event", {}), "t": cfg["texts"],
            "deadline_passed": deadline_passed(cfg), "csrf_token": csrf_token,
            "fmt_date": fmt_date}


def deadline_passed(cfg):
    d = cfg["rsvp"].get("deadline")
    return bool(d) and dt.date.today() > dt.date.fromisoformat(d)


def fmt_date(iso):
    if not iso:
        return ""
    try:
        d = dt.date.fromisoformat(iso)
    except ValueError:
        return iso
    months = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli",
              "August", "September", "Oktober", "November", "Dezember"]
    days = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag",
            "Samstag", "Sonntag"]
    return f"{days[d.weekday()]}, {d.day}. {months[d.month - 1]} {d.year}"


def base_url():
    return (g.cfg.get("base_url") or request.host_url).rstrip("/")


# --------------------------------------------------------------------------- #
# Datenbank
# --------------------------------------------------------------------------- #
SCHEMA = """
CREATE TABLE IF NOT EXISTS guests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    token        TEXT UNIQUE NOT NULL,
    name         TEXT NOT NULL,
    email        TEXT DEFAULT '',
    group_name   TEXT DEFAULT '',
    max_persons  INTEGER DEFAULT 1,
    status       TEXT DEFAULT 'offen',
    persons      INTEGER DEFAULT 0,
    dietary      TEXT DEFAULT '',
    message      TEXT DEFAULT '',
    source       TEXT DEFAULT 'liste',   -- 'liste' = eingeladen, 'offen' = über allgemeinen Link
    responded_at TEXT,
    created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);
"""


def db():
    if "db" not in g:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.executescript(SCHEMA)
    return g.db


@app.teardown_appcontext
def _close(_exc):
    conn = g.pop("db", None)
    if conn:
        conn.close()


def new_token():
    return secrets.token_urlsafe(6).replace("-", "x").replace("_", "y")


def add_guest(name, email="", group_name="", max_persons=None, source="liste"):
    if max_persons in (None, ""):
        max_persons = load_config()["rsvp"]["max_persons_default"]
    token = new_token()
    db().execute(
        "INSERT INTO guests (token, name, email, group_name, max_persons, source)"
        " VALUES (?,?,?,?,?,?)",
        (token, name.strip(), email.strip(), group_name.strip(), int(max_persons), source))
    db().commit()
    return token


def get_guest(token):
    return db().execute("SELECT * FROM guests WHERE token=?", (token,)).fetchone()


def all_guests():
    return db().execute(
        "SELECT * FROM guests ORDER BY CASE status WHEN 'zugesagt' THEN 0 "
        "WHEN 'abgesagt' THEN 1 ELSE 2 END, name COLLATE NOCASE").fetchall()


def stats():
    rows = all_guests()
    s = {"total": len(rows),
         "yes": sum(r["status"] == STATUS_YES for r in rows),
         "no": sum(r["status"] == STATUS_NO for r in rows),
         "open": sum(r["status"] == STATUS_OPEN for r in rows),
         "persons": sum(r["persons"] for r in rows if r["status"] == STATUS_YES),
         "invited_persons": sum(r["max_persons"] for r in rows if r["source"] == "liste")}
    s["answered_pct"] = round(100 * (s["yes"] + s["no"]) / s["total"]) if s["total"] else 0
    return s


def import_csv_text(text):
    """CSV mit Spalten: name;email;gruppe;personen  (Komma oder Semikolon)."""
    dialect = csv.Sniffer().sniff(text[:2048], delimiters=";,")
    reader = csv.DictReader(io.StringIO(text), dialect=dialect)
    n = 0
    for row in reader:
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        name = row.get("name")
        if not name:
            continue
        add_guest(name, row.get("email", ""), row.get("gruppe", row.get("group", "")),
                  row.get("personen", row.get("max_persons")) or None)
        n += 1
    return n


# --------------------------------------------------------------------------- #
# Sicherheit (Admin-Login + CSRF)
# --------------------------------------------------------------------------- #
def admin_password():
    return os.environ.get("ADMIN_PASSWORD") or g.cfg.get("admin_password", "")


def login_required(fn):
    @wraps(fn)
    def wrapper(*a, **kw):
        if not session.get("admin"):
            return redirect(url_for("admin_login", next=request.path))
        return fn(*a, **kw)
    return wrapper


def csrf_token():
    if "csrf" not in session:
        session["csrf"] = secrets.token_hex(16)
    return session["csrf"]


@app.before_request
def _check_csrf():
    if request.method == "POST":
        if request.form.get("csrf") != session.get("csrf"):
            abort(400, "Formular abgelaufen – bitte Seite neu laden.")


# --------------------------------------------------------------------------- #
# QR-Codes
# --------------------------------------------------------------------------- #
def qr_svg(data):
    img = qrcode.make(data, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=2)
    buf = io.BytesIO()
    img.save(buf)
    svg = buf.getvalue().decode()
    return re.sub(r"^<\?xml[^>]*>", "", svg)


def qr_png(data):
    img = qrcode.make(data, box_size=12, border=2)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    buf.seek(0)
    return buf


def guest_url(token):
    return f"{base_url()}/i/{token}"


# --------------------------------------------------------------------------- #
# Öffentliche Seiten
# --------------------------------------------------------------------------- #
def read_form(max_persons):
    status = request.form.get("status")
    if status not in (STATUS_YES, STATUS_NO):
        return None, g.cfg["texts"].get("err_choose", "Bitte zu- oder absagen.")
    persons = 0
    if status == STATUS_YES:
        try:
            persons = int(request.form.get("persons", 1))
        except ValueError:
            persons = 1
        persons = max(1, min(persons, max_persons))
    return {"status": status, "persons": persons,
            "dietary": request.form.get("dietary", "")[:500],
            "message": request.form.get("message", "")[:2000]}, None


def save_answer(token, data):
    db().execute(
        "UPDATE guests SET status=?, persons=?, dietary=?, message=?, responded_at=? WHERE token=?",
        (data["status"], data["persons"], data["dietary"], data["message"],
         dt.datetime.now().isoformat(timespec="seconds"), token))
    db().commit()


@app.route("/", methods=["GET", "POST"])
def index():
    """Allgemeine Einladung (ein QR-Code für alle) – Gast trägt Namen selbst ein."""
    cfg = g.cfg
    if not cfg["rsvp"]["open_invitation"]:
        return render_template("closed.html")
    max_p = cfg["rsvp"]["max_persons_default"]
    if request.method == "POST":
        if deadline_passed(cfg):
            abort(403)
        name = request.form.get("name", "").strip()
        data, err = read_form(max_p)
        if not name:
            err = cfg["texts"].get("err_name", "Bitte gib deinen Namen an.")
        if err:
            flash(err)
            return render_template("invite.html", guest=None, max_persons=max_p, form=request.form)
        token = add_guest(name, request.form.get("email", ""), max_persons=max_p, source="offen")
        save_answer(token, data)
        return redirect(url_for("thanks", token=token))
    return render_template("invite.html", guest=None, max_persons=max_p, form={})


@app.route("/i/<token>", methods=["GET", "POST"])
def invite(token):
    """Persönliche Einladung (ein QR-Code pro Gast)."""
    guest = get_guest(token) or abort(404)
    locked = deadline_passed(g.cfg) or (
        guest["status"] != STATUS_OPEN and not g.cfg["rsvp"]["allow_changes"])
    if request.method == "POST":
        if locked:
            abort(403)
        data, err = read_form(guest["max_persons"])
        if err:
            flash(err)
            return render_template("invite.html", guest=guest, max_persons=guest["max_persons"],
                                   form=request.form, locked=locked)
        save_answer(token, data)
        return redirect(url_for("thanks", token=token))
    return render_template("invite.html", guest=guest, max_persons=guest["max_persons"],
                           form=guest, locked=locked)


@app.route("/danke/<token>")
def thanks(token):
    guest = get_guest(token) or abort(404)
    return render_template("thanks.html", guest=guest)


@app.route("/theme.css")
def theme_css():
    """Theme-Datei + optionale Farb-Overrides aus event.json."""
    name = re.sub(r"[^a-z0-9_-]", "", g.cfg["theme"].lower())
    path = BASE / "themes" / f"{name}.css"
    css = path.read_text(encoding="utf-8") if path.exists() else ""
    overrides = "".join(f"--{k}:{v};" for k, v in g.cfg["colors"].items()
                        if v and re.fullmatch(r"[a-z-]+", k))
    if overrides:
        css += f"\n:root{{{overrides}}}\n"
    return Response(css, mimetype="text/css")


@app.route("/qr/allgemein.png")
def qr_open_png():
    return send_file(qr_png(base_url() + "/"), mimetype="image/png",
                     download_name="qr-einladung.png")


# --------------------------------------------------------------------------- #
# Admin
# --------------------------------------------------------------------------- #
@app.route("/admin/login", methods=["GET", "POST"])
def admin_login():
    if request.method == "POST":
        pw = admin_password()
        if pw and secrets.compare_digest(request.form.get("password", ""), pw):
            session["admin"] = True
            nxt = request.args.get("next", "")
            return redirect(nxt if nxt.startswith("/admin") else url_for("dashboard"))
        flash("Falsches Passwort.")
    return render_template("admin/login.html", no_password=not admin_password())


@app.route("/admin/logout")
def admin_logout():
    session.pop("admin", None)
    return redirect(url_for("admin_login"))


@app.route("/admin")
@login_required
def dashboard():
    return render_template("admin/dashboard.html", guests=all_guests(), s=stats(),
                           base=base_url())


@app.post("/admin/guests")
@login_required
def admin_add_guest():
    if request.form.get("name", "").strip():
        add_guest(request.form["name"], request.form.get("email", ""),
                  request.form.get("group_name", ""), request.form.get("max_persons") or None)
        flash("Gast hinzugefügt.")
    return redirect(url_for("dashboard"))


@app.post("/admin/import")
@login_required
def admin_import():
    f = request.files.get("file")
    if not f:
        return redirect(url_for("dashboard"))
    raw = f.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252")   # Excel-CSV unter Windows
    flash(f"{import_csv_text(text)} Gäste importiert.")
    return redirect(url_for("dashboard"))


@app.post("/admin/guests/<token>/delete")
@login_required
def admin_delete(token):
    db().execute("DELETE FROM guests WHERE token=?", (token,))
    db().commit()
    flash("Gast gelöscht.")
    return redirect(url_for("dashboard"))


@app.post("/admin/guests/<token>/reset")
@login_required
def admin_reset(token):
    db().execute("UPDATE guests SET status='offen', persons=0, responded_at=NULL WHERE token=?",
                 (token,))
    db().commit()
    flash("Antwort zurückgesetzt.")
    return redirect(url_for("dashboard"))


@app.route("/admin/qr")
@login_required
def qr_sheet():
    """Druckbogen: ein QR-Code pro Gast (+ allgemeiner QR-Code)."""
    guests = [g_ for g_ in all_guests() if g_["source"] == "liste"]
    cards = [{"guest": x, "url": guest_url(x["token"]), "svg": qr_svg(guest_url(x["token"]))}
             for x in guests]
    open_qr = qr_svg(base_url() + "/") if g.cfg["rsvp"]["open_invitation"] else None
    return render_template("admin/qr_sheet.html", cards=cards, open_qr=open_qr, base=base_url())


@app.route("/admin/qr/<token>.png")
@login_required
def qr_guest_png(token):
    guest = get_guest(token) or abort(404)
    safe = re.sub(r"[^A-Za-z0-9]+", "-", guest["name"]).strip("-")
    return send_file(qr_png(guest_url(token)), mimetype="image/png",
                     download_name=f"qr-{safe}.png", as_attachment=True)


EXPORT_COLS = [("Name", "name"), ("E-Mail", "email"), ("Gruppe", "group_name"),
               ("Status", "status"), ("Personen", "persons"), ("Max. Personen", "max_persons"),
               ("Unverträglichkeiten", "dietary"), ("Nachricht", "message"),
               ("Quelle", "source"), ("Geantwortet am", "responded_at"), ("Link", None)]


def export_name(ext):
    slug = re.sub(r"[^a-z0-9]+", "-", g.cfg.get("event", {}).get("occasion", "event").lower())
    return f"rsvp-{slug.strip('-')}-{dt.date.today()}.{ext}"


@app.route("/admin/export.csv")
@login_required
def export_csv():
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow([c for c, _ in EXPORT_COLS])
    for r in all_guests():
        w.writerow([r[k] if k else guest_url(r["token"]) for _, k in EXPORT_COLS])
    return Response("﻿" + buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename={export_name('csv')}"})


@app.route("/admin/export.xlsx")
@login_required
def export_xlsx():
    s = stats()
    ev = g.cfg.get("event", {})
    wb = Workbook()

    ws = wb.active
    ws.title = "Übersicht"
    ws["A1"] = f"{ev.get('occasion', '')} – {ev.get('title', '')}"
    ws["A1"].font = Font(size=14, bold=True)
    ws["A2"] = f"Stand: {dt.datetime.now():%d.%m.%Y %H:%M}"
    rows = [("Zugesagt", s["yes"]), ("Abgesagt", s["no"]), ("Offen", s["open"]),
            ("Einladungen gesamt", s["total"]), ("Personen (Zusagen)", s["persons"]),
            ("Rücklaufquote %", s["answered_pct"])]
    for i, (k, v) in enumerate(rows, start=4):
        ws.cell(i, 1, k).font = Font(bold=True)
        ws.cell(i, 2, v)
    ws.column_dimensions["A"].width = 24
    pie = PieChart()
    pie.title = "Antworten"
    pie.add_data(Reference(ws, min_col=2, min_row=4, max_row=6))
    pie.set_categories(Reference(ws, min_col=1, min_row=4, max_row=6))
    pie.height, pie.width = 7, 10
    ws.add_chart(pie, "D3")

    ws2 = wb.create_sheet("Gäste")
    ws2.append([c for c, _ in EXPORT_COLS])
    for c in ws2[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="444444")
    fills = {STATUS_YES: "C6EFCE", STATUS_NO: "FFC7CE", STATUS_OPEN: "FFEB9C"}
    for r in all_guests():
        ws2.append([r[k] if k else guest_url(r["token"]) for _, k in EXPORT_COLS])
        ws2.cell(ws2.max_row, 4).fill = PatternFill("solid", fgColor=fills.get(r["status"], "FFFFFF"))
    widths = [24, 28, 14, 11, 10, 13, 24, 40, 9, 20, 40]
    for i, wdt in enumerate(widths, start=1):
        ws2.column_dimensions[ws2.cell(1, i).column_letter].width = wdt
    for row in ws2.iter_rows(min_row=2):
        row[7].alignment = Alignment(wrap_text=True, vertical="top")
    ws2.auto_filter.ref = ws2.dimensions
    ws2.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return send_file(buf, download_name=export_name("xlsx"), as_attachment=True,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


# --------------------------------------------------------------------------- #
# Kommandozeile:  flask --app app <befehl>
# --------------------------------------------------------------------------- #
@app.cli.command("import-guests")
@click.argument("csv_file", type=click.Path(exists=True))
def cli_import(csv_file):
    """Gästeliste aus CSV importieren (Spalten: name;email;gruppe;personen)."""
    raw = Path(csv_file).read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252")
    click.echo(f"{import_csv_text(text)} Gäste importiert.")


@app.cli.command("list-links")
def cli_links():
    """Alle persönlichen Einladungslinks anzeigen."""
    base = (load_config().get("base_url") or "http://localhost:5000").rstrip("/")
    for r in all_guests():
        click.echo(f"{r['name']:<30} {r['status']:<10} {base}/i/{r['token']}")


@app.cli.command("export-qr")
@click.argument("outdir", default="qr-codes")
def cli_export_qr(outdir):
    """QR-Codes aller Gäste als PNG-Dateien speichern (z.B. für Druckerei/Canva)."""
    base = (load_config().get("base_url") or "").rstrip("/")
    if not base:
        raise click.ClickException('Bitte "base_url" in config/event.json setzen.')
    out = Path(outdir)
    out.mkdir(exist_ok=True)
    for r in all_guests():
        if r["source"] != "liste":
            continue
        safe = re.sub(r"[^A-Za-z0-9]+", "-", r["name"]).strip("-")
        (out / f"{safe}-{r['token']}.png").write_bytes(qr_png(f"{base}/i/{r['token']}").read())
    (out / "_allgemein.png").write_bytes(qr_png(base + "/").read())
    click.echo(f"QR-Codes gespeichert in {out.resolve()}")


if __name__ == "__main__":
    app.run(debug=True, host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
