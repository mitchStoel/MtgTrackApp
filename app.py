import json
import os
import sqlite3
from datetime import datetime, timedelta
from functools import wraps
from flask import Flask, jsonify, render_template, request, session
from werkzeug.security import check_password_hash, generate_password_hash

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "edh-playgroup-secret-change-me")


@app.after_request
def cache_background_assets(response):
    if request.path.startswith("/static/background/") and response.status_code in (200, 304):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


DB_PATH = os.environ.get("DB_PATH", "mtg_tracker.db")
DEFAULT_ACCOUNT_PASSWORD = "edh1234"


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def sync_owner_accounts(conn):
    owners = conn.execute(
        "SELECT DISTINCT TRIM(owner) AS owner FROM commanders "
        "WHERE owner IS NOT NULL AND TRIM(owner) != ''"
    ).fetchall()
    default_hash = generate_password_hash(DEFAULT_ACCOUNT_PASSWORD)
    for row in owners:
        conn.execute(
            "INSERT OR IGNORE INTO user_accounts (owner, password_hash) VALUES (?, ?)",
            (row["owner"], default_hash)
        )


def _get_table_columns(cur, table_name: str) -> set[str]:
    rows = cur.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {row["name"] for row in rows}


def run_migrations(conn):
    cur = conn.cursor()

    # 1. Migraties voor 'commanders'
    cmd_cols = _get_table_columns(cur, "commanders")
    if "commander_2" not in cmd_cols:
        cur.execute("ALTER TABLE commanders ADD COLUMN commander_2 TEXT DEFAULT ''")
    if "mana_cost" not in cmd_cols:
        cur.execute("ALTER TABLE commanders ADD COLUMN mana_cost TEXT DEFAULT ''")
    if "power_level" not in cmd_cols:
        cur.execute("ALTER TABLE commanders ADD COLUMN power_level INTEGER DEFAULT 3")
    if "is_active" not in cmd_cols:
        cur.execute("ALTER TABLE commanders ADD COLUMN is_active INTEGER DEFAULT 1")
    if "is_deleted" not in cmd_cols:
        cur.execute("ALTER TABLE commanders ADD COLUMN is_deleted INTEGER DEFAULT 0")

    token_cols = _get_table_columns(cur, "commander_tokens")
    if "included" not in token_cols:
        cur.execute(
            "ALTER TABLE commander_tokens ADD COLUMN included INTEGER NOT NULL DEFAULT 0 "
            "CHECK (included IN (0, 1))"
        )

    # 2. Migraties voor 'games' (voor het geval een oudere DB kolommen mist)
    game_cols = _get_table_columns(cur, "games")
    if "turns" not in game_cols:
        cur.execute("ALTER TABLE games ADD COLUMN turns INTEGER DEFAULT 0")
    if "played_at" not in game_cols:
        cur.execute("ALTER TABLE games ADD COLUMN played_at TEXT DEFAULT ''")
    if "win_condition" not in game_cols:
        cur.execute("ALTER TABLE games ADD COLUMN win_condition TEXT DEFAULT ''")

    # 3. Migraties voor 'game_participants'
    part_cols = _get_table_columns(cur, "game_participants")
    if "seat_order" not in part_cols:
        cur.execute("ALTER TABLE game_participants ADD COLUMN seat_order INTEGER DEFAULT 1")
    if "is_winner" not in part_cols:
        cur.execute("ALTER TABLE game_participants ADD COLUMN is_winner INTEGER DEFAULT 0")
    if "played_alternative_id" not in part_cols:
        cur.execute(
            "ALTER TABLE game_participants ADD COLUMN played_alternative_id INTEGER "
            "REFERENCES commander_alternatives(id)"
        )

    conn.commit()


def migrate_legacy_power_votes(conn):
    conn.execute(
        """
        INSERT INTO commander_power_vote_log
            (commander_id, deck_owner, commander_1, commander_2,
             voter_owner, power_level, voted_at)
        SELECT
            v.commander_id,
            c.owner,
            c.commander_1,
            COALESCE(c.commander_2, ''),
            v.voter_owner,
            v.power_level,
            COALESCE(NULLIF(v.updated_at, ''), CURRENT_TIMESTAMP)
        FROM commander_power_votes v
        JOIN commanders c ON c.id = v.commander_id
        WHERE NOT EXISTS (
            SELECT 1
            FROM commander_power_vote_log logged
            WHERE logged.commander_id = v.commander_id
              AND logged.voter_owner = v.voter_owner COLLATE NOCASE
        )
        """
    )


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS auth_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            password_hash TEXT NOT NULL
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS user_accounts (
            owner TEXT COLLATE NOCASE PRIMARY KEY,
            password_hash TEXT NOT NULL,
            must_change_password INTEGER NOT NULL DEFAULT 1,
            preferences_json TEXT NOT NULL DEFAULT '{}'
        )
    """)

    cur.execute("SELECT id FROM auth_config WHERE id = 1")
    if not cur.fetchone():
        initial_password = os.environ.get("INITIAL_PASSWORD")
        if not initial_password:
            conn.close()
            raise RuntimeError("INITIAL_PASSWORD must be set when initializing a new database")
        cur.execute(
            "INSERT INTO auth_config (id, password_hash) VALUES (1, ?)",
            (generate_password_hash(initial_password),)
        )

    cur.execute("""
        CREATE TABLE IF NOT EXISTS commanders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner TEXT NOT NULL,
            commander_1 TEXT NOT NULL,
            commander_2 TEXT DEFAULT '',
            mana_cost TEXT DEFAULT '',
            power_level INTEGER DEFAULT 2,
            is_active INTEGER DEFAULT 1,
            is_deleted INTEGER DEFAULT 0
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS commander_power_votes (
            commander_id INTEGER NOT NULL,
            voter_owner TEXT COLLATE NOCASE NOT NULL,
            power_level INTEGER NOT NULL CHECK (power_level BETWEEN 1 AND 5),
            updated_at TEXT NOT NULL,
            PRIMARY KEY (commander_id, voter_owner),
            FOREIGN KEY (commander_id) REFERENCES commanders(id) ON DELETE CASCADE
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS commander_power_vote_log (
            vote_id INTEGER PRIMARY KEY AUTOINCREMENT,
            commander_id INTEGER NOT NULL,
            deck_owner TEXT NOT NULL,
            commander_1 TEXT NOT NULL,
            commander_2 TEXT NOT NULL DEFAULT '',
            voter_owner TEXT COLLATE NOCASE NOT NULL,
            power_level INTEGER NOT NULL CHECK (power_level BETWEEN 1 AND 5),
            voted_at TEXT NOT NULL
        )
    """)
    cur.execute("""
        CREATE INDEX IF NOT EXISTS idx_commander_power_vote_log_latest
        ON commander_power_vote_log (commander_id, voter_owner, vote_id)
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS commander_alternatives (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            commander_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            scryfall_id TEXT NOT NULL,
            color_identity TEXT NOT NULL DEFAULT '',
            UNIQUE (commander_id, name COLLATE NOCASE),
            UNIQUE (commander_id, scryfall_id),
            FOREIGN KEY (commander_id) REFERENCES commanders(id) ON DELETE CASCADE
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS commander_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            commander_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            scryfall_id TEXT NOT NULL,
            included INTEGER NOT NULL DEFAULT 0 CHECK (included IN (0, 1)),
            UNIQUE (commander_id, name COLLATE NOCASE),
            UNIQUE (commander_id, scryfall_id),
            FOREIGN KEY (commander_id) REFERENCES commanders(id) ON DELETE CASCADE
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS win_conditions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE
        )
    """)

    default_wincons = [
        "Combat Damage",
        "Commander Damage",
        "Combo",
        "Alternate Wincon",
        "Mill / Deckout",
        "Drain / Life Loss"
    ]
    for wc in default_wincons:
        cur.execute("INSERT OR IGNORE INTO win_conditions (name) VALUES (?)", (wc,))

    cur.execute("""
        CREATE TABLE IF NOT EXISTS games (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            turns INTEGER NOT NULL,
            played_at TEXT NOT NULL,
            win_condition TEXT NOT NULL
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS game_participants (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            game_id INTEGER NOT NULL,
            commander_id INTEGER NOT NULL,
            seat_order INTEGER NOT NULL,
            is_winner INTEGER NOT NULL DEFAULT 0,
            played_alternative_id INTEGER,
            FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
            FOREIGN KEY (commander_id) REFERENCES commanders(id),
            FOREIGN KEY (played_alternative_id) REFERENCES commander_alternatives(id)
        )
    """)

    # Voer schema-aanpassingen uit op de reeds bestaande database
    run_migrations(conn)
    migrate_legacy_power_votes(conn)
    sync_owner_accounts(conn)

    conn.commit()
    conn.close()


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("authenticated") or not session.get("owner"):
            return jsonify({"error": "Niet ingelogd"}), 401
        if session.get("must_change_password"):
            return jsonify({"error": "Wijzig eerst je wachtwoord", "must_change_password": True}), 403
        return fn(*args, **kwargs)
    return wrapper


def extract_colors(mana_cost: str) -> list[str]:
    text = (mana_cost or "").upper()
    ordered = ["W", "U", "B", "R", "G"]
    found = [c for c in ordered if c in text]
    return found if found else ["C"]


def _commander_combination_exists(conn, owner, cmd1, cmd2, exclude_id=None):
    query = """
        SELECT 1
        FROM commanders
        WHERE TRIM(owner) = ? COLLATE NOCASE
          AND (
            (TRIM(commander_1) = ? COLLATE NOCASE
             AND TRIM(COALESCE(commander_2, '')) = ? COLLATE NOCASE)
            OR
            (TRIM(commander_1) = ? COLLATE NOCASE
             AND TRIM(COALESCE(commander_2, '')) = ? COLLATE NOCASE)
          )
    """
    params = [owner, cmd1, cmd2, cmd2, cmd1]
    if exclude_id is not None:
        query += " AND id != ?"
        params.append(exclude_id)
    return conn.execute(query + " LIMIT 1", params).fetchone() is not None


def _latest_power_votes(conn, commander_id, owner):
    return conn.execute(
        """
        SELECT v.voter_owner, v.power_level
        FROM commander_power_vote_log v
        WHERE v.commander_id = ?
          AND v.vote_id = (
              SELECT MAX(latest.vote_id)
              FROM commander_power_vote_log latest
              WHERE latest.commander_id = v.commander_id
                AND latest.voter_owner = v.voter_owner COLLATE NOCASE
          )
          AND TRIM(v.voter_owner) != TRIM(?) COLLATE NOCASE
        """,
        (commander_id, owner)
    ).fetchall()


def _power_level_from_votes(conn, commander_id, owner, fallback):
    rows = _latest_power_votes(conn, commander_id, owner)
    if not rows:
        return fallback
    total = sum(row["power_level"] for row in rows)
    return (total + len(rows) - 1) // len(rows)


class CommanderAlternativeError(ValueError):
    def __init__(self, message, status_code=400):
        super().__init__(message)
        self.status_code = status_code


class CommanderTokenError(ValueError):
    pass


def _normalize_commander_tokens(tokens):
    if not isinstance(tokens, list):
        raise CommanderTokenError("Tokens moeten een lijst zijn")

    normalized = []
    seen_names = set()
    seen_scryfall_ids = set()
    for token in tokens:
        if not isinstance(token, dict):
            raise CommanderTokenError("Ongeldig token")
        raw_name = token.get("name")
        raw_scryfall_id = token.get("scryfall_id")
        if not isinstance(raw_name, str) or not isinstance(raw_scryfall_id, str):
            raise CommanderTokenError("Tokennaam en Scryfall-id zijn verplicht")

        name = raw_name.strip()
        scryfall_id = raw_scryfall_id.strip()
        if not name or not scryfall_id:
            raise CommanderTokenError("Tokennaam en Scryfall-id zijn verplicht")

        normalized_name = name.casefold()
        normalized_scryfall_id = scryfall_id.casefold()
        if normalized_name in seen_names or normalized_scryfall_id in seen_scryfall_ids:
            raise CommanderTokenError(f"{name} staat al bij de tokens")
        seen_names.add(normalized_name)
        seen_scryfall_ids.add(normalized_scryfall_id)
        normalized.append({"name": name, "scryfall_id": scryfall_id})
    return normalized


def _sync_commander_tokens(conn, commander_id, tokens):
    included_by_name = {}
    for token in tokens:
        row = conn.execute(
            """
            SELECT COALESCE(MAX(included), 0) AS included
            FROM commander_tokens
            WHERE name = ? COLLATE NOCASE
            """,
            (token["name"],)
        ).fetchone()
        included_by_name[token["name"].casefold()] = int(row["included"])

    conn.execute("DELETE FROM commander_tokens WHERE commander_id = ?", (commander_id,))
    conn.executemany(
        """
        INSERT INTO commander_tokens (commander_id, name, scryfall_id, included)
        VALUES (?, ?, ?, ?)
        """,
        [
            (
                commander_id,
                token["name"],
                token["scryfall_id"],
                included_by_name[token["name"].casefold()]
            )
            for token in tokens
        ]
    )


def _sync_commander_alternatives(conn, commander_id, alternatives, mana_cost, main_names):
    if not isinstance(alternatives, list):
        raise CommanderAlternativeError("Alternatieve commanders moeten een lijst zijn")

    color_order = ("W", "U", "B", "R", "G")
    deck_identity = set(extract_colors(mana_cost)) - {"C"}
    main_names = {name.strip().casefold() for name in main_names if name.strip()}
    existing_rows = conn.execute(
        "SELECT id, name, scryfall_id, color_identity FROM commander_alternatives WHERE commander_id = ?",
        (commander_id,)
    ).fetchall()
    existing = {row["id"]: dict(row) for row in existing_rows}

    retained_ids = set()
    additions = []
    seen_names = set()
    seen_scryfall_ids = set()

    for alternative in alternatives:
        if not isinstance(alternative, dict):
            raise CommanderAlternativeError("Ongeldige alternative commander")

        raw_name = alternative.get("name")
        raw_scryfall_id = alternative.get("scryfall_id")
        identity = alternative.get("color_identity")
        if (
            not isinstance(raw_name, str)
            or not isinstance(raw_scryfall_id, str)
            or not isinstance(identity, list)
            or not all(isinstance(color, str) for color in identity)
        ):
            raise CommanderAlternativeError("Naam, Scryfall-id en kleuridentiteit zijn verplicht")
        name = raw_name.strip()
        scryfall_id = raw_scryfall_id.strip()
        if not name or not scryfall_id:
            raise CommanderAlternativeError("Naam, Scryfall-id en kleuridentiteit zijn verplicht")

        identity_set = set(identity)
        if not identity_set.issubset(set(color_order)):
            raise CommanderAlternativeError("Ongeldige kleuridentiteit")
        if not identity_set.issubset(deck_identity):
            raise CommanderAlternativeError(
                f"{name} past niet binnen de kleuridentiteit van dit deck"
            )

        normalized_name = name.casefold()
        normalized_scryfall_id = scryfall_id.casefold()
        if normalized_name in main_names:
            raise CommanderAlternativeError(
                f"{name} is al de hoofdcommander van dit deck"
            )
        if normalized_name in seen_names or normalized_scryfall_id in seen_scryfall_ids:
            raise CommanderAlternativeError(f"{name} staat al bij de alternatieven")
        seen_names.add(normalized_name)
        seen_scryfall_ids.add(normalized_scryfall_id)

        color_identity = "".join(color for color in color_order if color in identity_set)
        alternative_id = alternative.get("id")
        if alternative_id is None:
            additions.append((name, scryfall_id, color_identity))
            continue

        try:
            alternative_id = int(alternative_id)
        except (TypeError, ValueError):
            raise CommanderAlternativeError("Ongeldig alternative commander-id")

        stored = existing.get(alternative_id)
        if not stored:
            raise CommanderAlternativeError("Alternative commander hoort niet bij dit deck")
        if (
            stored["name"] != name
            or stored["scryfall_id"] != scryfall_id
            or stored["color_identity"] != color_identity
        ):
            raise CommanderAlternativeError(
                "Een opgeslagen alternative commander kan niet worden vervangen"
            )
        retained_ids.add(alternative_id)

    for alternative_id in existing.keys() - retained_ids:
        stored = existing[alternative_id]
        games_count = conn.execute(
            "SELECT COUNT(*) FROM game_participants WHERE played_alternative_id = ?",
            (alternative_id,)
        ).fetchone()[0]
        if games_count:
            raise CommanderAlternativeError(
                f"{stored['name']} is in games gebruikt en kan daarom niet worden verwijderd",
                409
            )

    for alternative_id in existing.keys() - retained_ids:
        conn.execute(
            "DELETE FROM commander_alternatives WHERE id = ?",
            (alternative_id,)
        )
    for name, scryfall_id, color_identity in additions:
        conn.execute(
            """
            INSERT INTO commander_alternatives
                (commander_id, name, scryfall_id, color_identity)
            VALUES (?, ?, ?, ?)
            """,
            (commander_id, name, scryfall_id, color_identity)
        )


def get_period_bounds(period: str) -> tuple[str | None, str | None]:
    now = datetime.now()
    if period == "30d":
        return ((now - timedelta(days=30)).strftime("%Y-%m-%d"), None)
    if period == "90d":
        return ((now - timedelta(days=90)).strftime("%Y-%m-%d"), None)
    if period == "year":
        return (f"{now.year}-01-01", None)
    if period == "previousYear":
        return (f"{now.year - 1}-01-01", f"{now.year}-01-01")
    return (None, None)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/auth/status")
def auth_status():
    if session.get("authenticated") and not session.get("owner"):
        session.clear()
    return jsonify({
        "logged_in": bool(session.get("authenticated") and session.get("owner")),
        "owner": session.get("owner"),
        "must_change_password": bool(session.get("must_change_password"))
    })


@app.route("/api/auth/owners")
def auth_owners():
    conn = get_db()
    sync_owner_accounts(conn)
    conn.commit()
    rows = conn.execute(
        "SELECT owner FROM user_accounts ORDER BY owner COLLATE NOCASE"
    ).fetchall()
    conn.close()
    return jsonify([row["owner"] for row in rows])


@app.route("/api/auth/create_account", methods=["POST"])
def create_account():
    data = request.get_json(silent=True) or {}
    owner = data.get("owner", "")
    pod_password = data.get("pod_password", "")
    if not isinstance(owner, str) or not isinstance(pod_password, str):
        return jsonify({"error": "Naam en pod-wachtwoord zijn verplicht"}), 400
    owner = owner.strip()
    if not owner or not pod_password:
        return jsonify({"error": "Naam en pod-wachtwoord zijn verplicht"}), 400

    conn = get_db()
    auth_row = conn.execute(
        "SELECT password_hash FROM auth_config WHERE id = 1"
    ).fetchone()
    if not auth_row or not check_password_hash(auth_row["password_hash"], pod_password):
        conn.close()
        return jsonify({"error": "Onjuist pod-wachtwoord"}), 401

    existing = conn.execute(
        "SELECT 1 FROM user_accounts WHERE owner = ? COLLATE NOCASE",
        (owner,)
    ).fetchone()
    if existing:
        conn.close()
        return jsonify({"error": "Voor deze naam bestaat al een account"}), 409

    conn.execute(
        "INSERT INTO user_accounts (owner, password_hash) VALUES (?, ?)",
        (owner, generate_password_hash(DEFAULT_ACCOUNT_PASSWORD))
    )
    conn.commit()
    conn.close()
    return jsonify({"ok": True, "owner": owner}), 201


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    data = request.get_json(silent=True) or {}
    owner = data.get("owner", "")
    password = data.get("password", "")

    if not isinstance(owner, str) or not isinstance(password, str):
        return jsonify({"error": "Naam en wachtwoord zijn verplicht"}), 400
    owner = owner.strip()
    if not owner or not password:
        return jsonify({"error": "Naam en wachtwoord zijn verplicht"}), 400

    conn = get_db()
    sync_owner_accounts(conn)
    conn.commit()
    row = conn.execute(
        "SELECT owner, password_hash, must_change_password FROM user_accounts "
        "WHERE owner = ? COLLATE NOCASE",
        (owner,)
    ).fetchone()
    conn.close()

    if row and check_password_hash(row["password_hash"], password):
        session["authenticated"] = True
        session["owner"] = row["owner"]
        session["must_change_password"] = bool(row["must_change_password"])
        return jsonify({
            "ok": True,
            "owner": row["owner"],
            "must_change_password": bool(row["must_change_password"])
        })
    return jsonify({"error": "Onjuist wachtwoord"}), 401


@app.route("/api/auth/reset_password", methods=["POST"])
def reset_account_password():
    data = request.get_json(silent=True) or {}
    owner = data.get("owner", "")
    pod_password = data.get("pod_password", "")
    if not isinstance(owner, str) or not isinstance(pod_password, str):
        return jsonify({"error": "Naam en pod-wachtwoord zijn verplicht"}), 400
    owner = owner.strip()

    conn = get_db()
    auth_row = conn.execute(
        "SELECT password_hash FROM auth_config WHERE id = 1"
    ).fetchone()
    if not auth_row or not check_password_hash(auth_row["password_hash"], pod_password):
        conn.close()
        return jsonify({"error": "Onjuist pod-wachtwoord"}), 401

    account = conn.execute(
        "SELECT owner FROM user_accounts WHERE owner = ? COLLATE NOCASE",
        (owner,)
    ).fetchone()
    if not account:
        conn.close()
        return jsonify({"error": "Account niet gevonden"}), 404

    conn.execute(
        "UPDATE user_accounts SET password_hash = ?, must_change_password = 1 "
        "WHERE owner = ? COLLATE NOCASE",
        (generate_password_hash(DEFAULT_ACCOUNT_PASSWORD), account["owner"])
    )
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    session.clear()
    return jsonify({"ok": True})


@app.route("/api/auth/change_password", methods=["PUT"])
@login_required
def change_password():
    data = request.get_json(silent=True) or {}
    current_pw = data.get("current_password", "")
    new_pw = data.get("new_password", "")

    if not isinstance(current_pw, str) or not isinstance(new_pw, str):
        return jsonify({"error": "Huidig en nieuw wachtwoord zijn verplicht"}), 400
    if len(new_pw) < 4:
        return jsonify({"error": "Nieuw wachtwoord moet minimaal 4 tekens bevatten"}), 400

    conn = get_db()
    row = conn.execute(
        "SELECT password_hash FROM user_accounts WHERE owner = ? COLLATE NOCASE",
        (session["owner"],)
    ).fetchone()
    if not row or not check_password_hash(row["password_hash"], current_pw):
        conn.close()
        return jsonify({"error": "Huidig wachtwoord klopt niet"}), 400

    conn.execute(
        "UPDATE user_accounts SET password_hash = ?, must_change_password = 0 "
        "WHERE owner = ? COLLATE NOCASE",
        (generate_password_hash(new_pw), session["owner"])
    )
    conn.commit()
    conn.close()
    session["must_change_password"] = False
    return jsonify({"ok": True})


@app.route("/api/auth/complete_password_setup", methods=["PUT"])
def complete_password_setup():
    if not session.get("authenticated") or not session.get("must_change_password"):
        return jsonify({"error": "Geen verplichte wachtwoordwijziging actief"}), 403

    data = request.get_json(silent=True) or {}
    new_password = data.get("new_password", "")
    if not isinstance(new_password, str) or len(new_password) < 4:
        return jsonify({"error": "Nieuw wachtwoord moet minimaal 4 tekens bevatten"}), 400

    conn = get_db()
    conn.execute(
        "UPDATE user_accounts SET password_hash = ?, must_change_password = 0 "
        "WHERE owner = ? COLLATE NOCASE",
        (generate_password_hash(new_password), session["owner"])
    )
    conn.commit()
    conn.close()
    session["must_change_password"] = False
    return jsonify({"ok": True})


@app.route("/api/auth/preferences", methods=["GET"])
@login_required
def get_user_preferences():
    conn = get_db()
    row = conn.execute(
        "SELECT preferences_json FROM user_accounts WHERE owner = ? COLLATE NOCASE",
        (session["owner"],)
    ).fetchone()
    conn.close()
    if not row:
        return jsonify({"error": "Account niet gevonden"}), 404
    return jsonify(json.loads(row["preferences_json"]))


@app.route("/api/auth/preferences", methods=["PUT"])
@login_required
def save_user_preferences():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Voorkeuren moeten een object zijn"}), 400

    allowed_values = {
        "deck_sort_by": {"newest", "alpha_asc", "alpha_desc", "colors"},
        "deck_status_filter": {"all", "active", "inactive"},
        "deck_power_filter": {"", "1", "2", "3", "4", "5"}
    }
    preferences = {}
    for key, allowed in allowed_values.items():
        value = data.get(key, "")
        if not isinstance(value, str) or value not in allowed:
            return jsonify({"error": "Ongeldige deckvoorkeur"}), 400
        preferences[key] = value

    owner_filter = data.get("deck_owner_filter", "")
    profile_owner = data.get("personal_stats_name", "")
    if not isinstance(owner_filter, str) or len(owner_filter) > 100:
        return jsonify({"error": "Ongeldige eigenaarfilter"}), 400
    if not isinstance(profile_owner, str) or len(profile_owner) > 100:
        return jsonify({"error": "Ongeldige profielnaam"}), 400
    preferences["deck_owner_filter"] = owner_filter
    preferences["personal_stats_name"] = profile_owner

    conn = get_db()
    conn.execute(
        "UPDATE user_accounts SET preferences_json = ? WHERE owner = ? COLLATE NOCASE",
        (json.dumps(preferences), session["owner"])
    )
    if conn.total_changes == 0:
        conn.close()
        return jsonify({"error": "Account niet gevonden"}), 404
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/commanders", methods=["GET"])
def get_commanders():
    conn = get_db()
    rows = conn.execute("SELECT * FROM commanders ORDER BY id DESC").fetchall()
    alternative_rows = conn.execute(
        "SELECT * FROM commander_alternatives ORDER BY name COLLATE NOCASE ASC"
    ).fetchall()
    token_rows = conn.execute(
        "SELECT * FROM commander_tokens ORDER BY name COLLATE NOCASE ASC"
    ).fetchall()
    conn.close()

    alternatives_by_commander = {}
    for row in alternative_rows:
        alternative = dict(row)
        alternative["color_identity"] = list(alternative["color_identity"])
        alternatives_by_commander.setdefault(row["commander_id"], []).append(alternative)
    tokens_by_commander = {}
    for row in token_rows:
        token = dict(row)
        tokens_by_commander.setdefault(row["commander_id"], []).append(token)

    result = []
    for r in rows:
        item = dict(r)
        item["colors"] = extract_colors(item.get("mana_cost", ""))
        item["power_level"] = item.get("power_level") or 2
        item["is_active"] = 1 if item.get("is_active") is None else int(item["is_active"])
        item["is_deleted"] = 1 if item.get("is_deleted") is None else int(item["is_deleted"])
        item["alternatives"] = alternatives_by_commander.get(item["id"], [])
        item["tokens"] = tokens_by_commander.get(item["id"], [])
        result.append(item)
    return jsonify(result)


@app.route("/api/tokens", methods=["GET"])
@login_required
def get_active_tokens():
    conn = get_db()
    rows = conn.execute(
        """
        SELECT t.name, t.scryfall_id, t.included, c.owner, c.commander_1, c.commander_2
        FROM commander_tokens t
        JOIN commanders c ON c.id = t.commander_id
        WHERE COALESCE(c.is_deleted, 0) = 0
          AND COALESCE(c.is_active, 1) = 1
        ORDER BY t.name COLLATE NOCASE, c.owner COLLATE NOCASE,
                 c.commander_1 COLLATE NOCASE
        """
    ).fetchall()
    conn.close()

    tokens_by_name = {}
    for row in rows:
        key = row["name"].casefold()
        token = tokens_by_name.setdefault(key, {
            "name": row["name"],
            "scryfall_id": row["scryfall_id"],
            "included": int(row["included"]),
            "decks": []
        })
        token["included"] = max(token["included"], int(row["included"]))
        deck_name = row["commander_1"]
        if row["commander_2"]:
            deck_name += f" // {row['commander_2']}"
        token["decks"].append({
            "owner": row["owner"],
            "name": deck_name
        })

    return jsonify(sorted(
        tokens_by_name.values(),
        key=lambda token: token["name"].casefold()
    ))


@app.route("/api/tokens/included", methods=["PUT"])
@login_required
def update_token_included():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Tokenstatus is ongeldig"}), 400

    name = data.get("name")
    included = data.get("included")
    if not isinstance(name, str) or not name.strip() or type(included) is not bool:
        return jsonify({"error": "Tokennaam en included-status zijn verplicht"}), 400

    conn = get_db()
    cursor = conn.execute(
        "UPDATE commander_tokens SET included = ? WHERE name = ? COLLATE NOCASE",
        (1 if included else 0, name.strip())
    )
    if cursor.rowcount == 0:
        conn.close()
        return jsonify({"error": "Token niet gevonden"}), 404

    conn.commit()
    conn.close()
    return jsonify({"ok": True, "name": name.strip(), "included": included})


@app.route("/api/votes", methods=["GET"])
@login_required
def get_power_votes():
    selected_owner = (request.args.get("owner") or "").strip()
    if not selected_owner:
        return jsonify({"error": "Kies een deckeigenaar"}), 400

    conn = get_db()
    owner_row = conn.execute(
        "SELECT owner FROM user_accounts WHERE owner = ? COLLATE NOCASE",
        (selected_owner,)
    ).fetchone()
    if not owner_row:
        conn.close()
        return jsonify({"error": "Deckeigenaar niet gevonden"}), 404
    selected_owner = owner_row["owner"]
    if selected_owner.strip().casefold() == session["owner"].strip().casefold():
        conn.close()
        return jsonify({"error": "Je kunt je eigen decks niet beoordelen"}), 403

    rows = conn.execute(
        """
        SELECT
            c.id,
            c.owner,
            c.commander_1,
            c.commander_2,
            c.power_level,
            (
                SELECT COUNT(*)
                FROM commander_power_vote_log v
                WHERE v.commander_id = c.id
                  AND v.vote_id = (
                      SELECT MAX(latest.vote_id)
                      FROM commander_power_vote_log latest
                      WHERE latest.commander_id = v.commander_id
                        AND latest.voter_owner = v.voter_owner COLLATE NOCASE
                  )
                  AND TRIM(v.voter_owner) != TRIM(c.owner) COLLATE NOCASE
            ) AS vote_count,
            (
                SELECT v.power_level
                FROM commander_power_vote_log v
                WHERE v.commander_id = c.id
                  AND v.voter_owner = ? COLLATE NOCASE
                ORDER BY v.vote_id DESC
                LIMIT 1
            ) AS my_vote,
            (
                SELECT COUNT(*)
                FROM user_accounts a
                WHERE TRIM(a.owner) != TRIM(c.owner) COLLATE NOCASE
            ) AS eligible_count
        FROM commanders c
        WHERE COALESCE(c.is_deleted, 0) = 0
          AND COALESCE(c.is_active, 1) = 1
          AND TRIM(c.owner) = TRIM(?) COLLATE NOCASE
        ORDER BY c.owner COLLATE NOCASE, c.commander_1 COLLATE NOCASE
        """,
        (session["owner"], selected_owner)
    ).fetchall()
    conn.close()
    return jsonify([dict(row) for row in rows])


@app.route("/api/votes/owners", methods=["GET"])
@login_required
def get_vote_owners():
    conn = get_db()
    rows = conn.execute(
        """
        SELECT DISTINCT c.owner
        FROM commanders c
        WHERE COALESCE(c.is_deleted, 0) = 0
          AND COALESCE(c.is_active, 1) = 1
          AND TRIM(c.owner) != TRIM(?) COLLATE NOCASE
          AND EXISTS (
              SELECT 1
              FROM user_accounts a
              WHERE TRIM(a.owner) = TRIM(c.owner) COLLATE NOCASE
          )
        ORDER BY c.owner COLLATE NOCASE
        """,
        (session["owner"],)
    ).fetchall()
    conn.close()
    return jsonify([row["owner"] for row in rows])


@app.route("/api/votes/<int:cmd_id>", methods=["PUT"])
@login_required
def submit_power_vote(cmd_id):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Stemgegevens zijn ongeldig"}), 400
    power_level = data.get("power_level")
    if type(power_level) is not int or power_level < 1 or power_level > 5:
        return jsonify({"error": "Kies een powerlevel tussen 1 en 5"}), 400

    voter_owner = session["owner"]
    conn = get_db()
    commander = conn.execute(
        """
        SELECT owner, COALESCE(is_active, 1) AS is_active,
               COALESCE(is_deleted, 0) AS is_deleted
        FROM commanders
        WHERE id = ?
        """,
        (cmd_id,)
    ).fetchone()
    if not commander or commander["is_deleted"] or not commander["is_active"]:
        conn.close()
        return jsonify({"error": "Actief deck niet gevonden"}), 404
    if commander["owner"].strip().casefold() == voter_owner.strip().casefold():
        conn.close()
        return jsonify({"error": "Je kunt niet op je eigen deck stemmen"}), 403

    account = conn.execute(
        "SELECT 1 FROM user_accounts WHERE owner = ? COLLATE NOCASE",
        (voter_owner,)
    ).fetchone()
    if not account:
        conn.close()
        return jsonify({"error": "Stemmeraccount niet gevonden"}), 401

    now = datetime.now().isoformat(timespec="microseconds")
    conn.execute(
        """
        INSERT INTO commander_power_vote_log
            (commander_id, deck_owner, commander_1, commander_2,
             voter_owner, power_level, voted_at)
        SELECT id, owner, commander_1, COALESCE(commander_2, ''),
               ?, ?, ?
        FROM commanders
        WHERE id = ?
        """,
        (voter_owner, power_level, now, cmd_id)
    )
    latest_votes = _latest_power_votes(conn, cmd_id, commander["owner"])
    calculated_level = _power_level_from_votes(
        conn, cmd_id, commander["owner"], power_level
    )
    conn.execute(
        "UPDATE commanders SET power_level = ? WHERE id = ?",
        (calculated_level, cmd_id)
    )
    eligible_count = conn.execute(
        "SELECT COUNT(*) FROM user_accounts WHERE TRIM(owner) != TRIM(?) COLLATE NOCASE",
        (commander["owner"],)
    ).fetchone()[0]
    conn.commit()
    conn.close()
    return jsonify({
        "ok": True,
        "power_level": calculated_level,
        "vote_count": len(latest_votes),
        "eligible_count": eligible_count
    })


@app.route("/api/commanders", methods=["POST"])
@login_required
def create_commander():
    data = request.get_json(silent=True) or {}
    owner = (data.get("owner") or "").strip()
    cmd1 = (data.get("commander_1") or "").strip()
    cmd2 = (data.get("commander_2") or "").strip()
    mana_cost = (data.get("mana_cost") or "").strip()
    power_level = int(data.get("power_level") or 2)
    is_active = 1 if data.get("is_active", True) else 0
    alternatives = data.get("alternatives", [])
    try:
        tokens = _normalize_commander_tokens(data.get("tokens", []))
    except CommanderTokenError as err:
        return jsonify({"error": str(err)}), 400

    if not owner or not cmd1:
        return jsonify({"error": "Owner en Commander Name zijn verplicht"}), 400
    if power_level < 1 or power_level > 5:
        power_level = 2

    conn = get_db()
    if _commander_combination_exists(conn, owner, cmd1, cmd2):
        conn.close()
        return jsonify({"error": "Deze speler heeft deze commandercombinatie al geregistreerd"}), 409

    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO commanders (owner, commander_1, commander_2, mana_cost, power_level)
        VALUES (?, ?, ?, ?, ?)
        """,
        (owner, cmd1, cmd2, mana_cost, power_level)
    )
    new_id = cur.lastrowid
    sync_owner_accounts(conn)
    try:
        _sync_commander_alternatives(
            conn, new_id, alternatives, mana_cost, [cmd1, cmd2]
        )
        _sync_commander_tokens(conn, new_id, tokens)
    except CommanderAlternativeError as err:
        conn.rollback()
        conn.close()
        return jsonify({"error": str(err)}), err.status_code
    conn.commit()
    row = conn.execute("SELECT * FROM commanders WHERE id = ?", (new_id,)).fetchone()
    conn.close()

    item = dict(row)
    item["colors"] = extract_colors(item.get("mana_cost", ""))
    return jsonify(item), 201


@app.route("/api/commanders/<int:cmd_id>", methods=["PUT"])
@login_required
def update_commander(cmd_id):
    data = request.get_json(silent=True) or {}
    owner = (data.get("owner") or "").strip()
    cmd1 = (data.get("commander_1") or "").strip()
    cmd2 = (data.get("commander_2") or "").strip()
    mana_cost = (data.get("mana_cost") or "").strip()
    power_level = int(data.get("power_level") or 2)
    is_active = 1 if data.get("is_active", True) else 0
    alternatives = data.get("alternatives")
    tokens = None
    if "tokens" in data:
        try:
            tokens = _normalize_commander_tokens(data["tokens"])
        except CommanderTokenError as err:
            return jsonify({"error": str(err)}), 400

    if not owner or not cmd1:
        return jsonify({"error": "Owner en Commander Name zijn verplicht"}), 400
    if power_level < 1 or power_level > 5:
        power_level = 2

    conn = get_db()
    existing = conn.execute(
        "SELECT id, owner FROM commanders WHERE id = ? AND COALESCE(is_deleted, 0) = 0",
        (cmd_id,)
    ).fetchone()
    if not existing:
        conn.close()
        return jsonify({"error": "Commander niet gevonden"}), 404

    if _commander_combination_exists(conn, owner, cmd1, cmd2, exclude_id=cmd_id):
        conn.close()
        return jsonify({"error": "Deze speler heeft deze commandercombinatie al geregistreerd"}), 409

    power_level = _power_level_from_votes(conn, cmd_id, owner, power_level)
    conn.execute(
        """
        UPDATE commanders
        SET owner = ?, commander_1 = ?, commander_2 = ?, mana_cost = ?, power_level = ?, is_active = ?
        WHERE id = ?
        """,
        (owner, cmd1, cmd2, mana_cost, power_level, is_active, cmd_id)
    )
    sync_owner_accounts(conn)
    if "alternatives" in data:
        try:
            _sync_commander_alternatives(
                conn, cmd_id, alternatives, mana_cost, [cmd1, cmd2]
            )
        except CommanderAlternativeError as err:
            conn.rollback()
            conn.close()
            return jsonify({"error": str(err)}), err.status_code
    if tokens is not None:
        _sync_commander_tokens(conn, cmd_id, tokens)
    conn.commit()
    row = conn.execute("SELECT * FROM commanders WHERE id = ?", (cmd_id,)).fetchone()
    conn.close()

    item = dict(row)
    item["colors"] = extract_colors(item.get("mana_cost", ""))
    return jsonify(item)


@app.route("/api/commanders/<int:cmd_id>/usage", methods=["GET"])
@login_required
def get_commander_usage(cmd_id):
    conn = get_db()
    commander = conn.execute(
        "SELECT id FROM commanders WHERE id = ? AND COALESCE(is_deleted, 0) = 0",
        (cmd_id,)
    ).fetchone()
    if not commander:
        conn.close()
        return jsonify({"error": "Commander niet gevonden"}), 404

    row = conn.execute(
        "SELECT COUNT(DISTINCT game_id) AS games_count FROM game_participants WHERE commander_id = ?",
        (cmd_id,)
    ).fetchone()
    conn.close()
    return jsonify({"games_count": row["games_count"]})


@app.route("/api/commanders/<int:cmd_id>", methods=["DELETE"])
@login_required
def delete_commander(cmd_id):
    data = request.get_json(silent=True) or {}
    action = data.get("action")
    if action not in {"delete_with_stats", "delete_keep_stats", "inactive"}:
        return jsonify({"error": "Ongeldige verwijderactie"}), 400

    conn = get_db()
    commander = conn.execute(
        "SELECT id FROM commanders WHERE id = ? AND COALESCE(is_deleted, 0) = 0",
        (cmd_id,)
    ).fetchone()
    if not commander:
        conn.close()
        return jsonify({"error": "Commander niet gevonden"}), 404

    games_count = conn.execute(
        "SELECT COUNT(DISTINCT game_id) FROM game_participants WHERE commander_id = ?",
        (cmd_id,)
    ).fetchone()[0]

    if action == "delete_with_stats":
        conn.execute("DELETE FROM game_participants WHERE commander_id = ?", (cmd_id,))
        conn.execute("DELETE FROM commanders WHERE id = ?", (cmd_id,))
    elif action == "delete_keep_stats":
        conn.execute("UPDATE commanders SET is_deleted = 1 WHERE id = ?", (cmd_id,))
    else:
        conn.execute("UPDATE commanders SET is_active = 0 WHERE id = ?", (cmd_id,))

    conn.commit()
    conn.close()
    return jsonify({"ok": True, "games_count": games_count})


@app.route("/api/win_conditions", methods=["GET"])
def get_win_conditions():
    conn = get_db()
    rows = conn.execute("SELECT * FROM win_conditions ORDER BY name ASC").fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/win_conditions", methods=["POST"])
@login_required
def add_win_condition():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Naam is verplicht"}), 400

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("INSERT INTO win_conditions (name) VALUES (?)", (name,))
        conn.commit()
        new_id = cur.lastrowid
        row = conn.execute("SELECT * FROM win_conditions WHERE id = ?", (new_id,)).fetchone()
        conn.close()
        return jsonify(dict(row)), 201
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"error": "Bestaat al"}), 400


@app.route("/api/win_conditions/<int:wc_id>", methods=["DELETE"])
@login_required
def delete_win_condition(wc_id):
    conn = get_db()
    conn.execute("DELETE FROM win_conditions WHERE id = ?", (wc_id,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/games/<int:game_id>", methods=["GET"])
def get_game(game_id):
    conn = get_db()
    game = conn.execute("SELECT * FROM games WHERE id = ?", (game_id,)).fetchone()
    if not game:
        conn.close()
        return jsonify({"error": "Spel niet gevonden"}), 404

    parts = conn.execute(
        "SELECT * FROM game_participants WHERE game_id = ? ORDER BY seat_order ASC",
        (game_id,)
    ).fetchall()
    conn.close()

    return jsonify({
        "id": game["id"],
        "turns": game["turns"],
        "played_at": game["played_at"],
        "win_condition": game["win_condition"],
        "participants": [dict(p) for p in parts]
    })


@app.route("/api/games", methods=["POST"])
@login_required
def create_game():
    data = request.get_json(silent=True) or {}
    turns = int(data.get("turns") or 0)
    played_at = (data.get("played_at") or "").strip()
    win_condition = (data.get("win_condition") or "").strip()
    participants = data.get("participants") or []

    if turns < 1 or not played_at or not win_condition or len(participants) not in (3, 4):
        return jsonify({"error": "Ongeldige spelgegevens"}), 400

    conn = get_db()
    normalized_participants, error = _normalize_game_participants(conn, participants)
    if error:
        conn.close()
        return jsonify({"error": error}), 400

    cur = conn.cursor()
    cur.execute(
        "INSERT INTO games (turns, played_at, win_condition) VALUES (?, ?, ?)",
        (turns, played_at, win_condition)
    )
    game_id = cur.lastrowid

    for p in normalized_participants:
        cur.execute(
            """
            INSERT INTO game_participants
                (game_id, commander_id, seat_order, is_winner, played_alternative_id)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                game_id,
                p["commander_id"],
                p["seat_order"],
                p["is_winner"],
                p["played_alternative_id"]
            )
        )

    conn.commit()
    conn.close()
    return jsonify({"id": game_id}), 201


def _normalize_game_participants(conn, participants):
    normalized = []
    for participant in participants:
        if not isinstance(participant, dict):
            return None, "Ongeldige deelnemersgegevens"
        try:
            commander_id = int(participant["commander_id"])
            seat_order = int(participant["seat_order"])
            alternative_id = participant.get("played_alternative_id")
            alternative_id = int(alternative_id) if alternative_id not in (None, "") else None
        except (KeyError, TypeError, ValueError):
            return None, "Ongeldige deelnemersgegevens"

        if alternative_id is not None:
            alternative = conn.execute(
                """
                SELECT id FROM commander_alternatives
                WHERE id = ? AND commander_id = ?
                """,
                (alternative_id, commander_id)
            ).fetchone()
            if not alternative:
                return None, "De alternative commander hoort niet bij het gekozen deck"

        normalized.append({
            "commander_id": commander_id,
            "seat_order": seat_order,
            "is_winner": 1 if participant.get("is_winner") else 0,
            "played_alternative_id": alternative_id
        })
    return normalized, None


@app.route("/api/games/<int:game_id>", methods=["PUT"])
@login_required
def update_game(game_id):
    data = request.get_json(silent=True) or {}
    turns = int(data.get("turns") or 0)
    played_at = (data.get("played_at") or "").strip()
    win_condition = (data.get("win_condition") or "").strip()
    participants = data.get("participants") or []

    if turns < 1 or not played_at or not win_condition or len(participants) not in (3, 4):
        return jsonify({"error": "Ongeldige spelgegevens"}), 400

    conn = get_db()
    existing = conn.execute("SELECT id FROM games WHERE id = ?", (game_id,)).fetchone()
    if not existing:
        conn.close()
        return jsonify({"error": "Spel niet gevonden"}), 404

    normalized_participants, error = _normalize_game_participants(conn, participants)
    if error:
        conn.close()
        return jsonify({"error": error}), 400

    cur = conn.cursor()
    cur.execute(
        "UPDATE games SET turns = ?, played_at = ?, win_condition = ? WHERE id = ?",
        (turns, played_at, win_condition, game_id)
    )
    cur.execute("DELETE FROM game_participants WHERE game_id = ?", (game_id,))

    for p in normalized_participants:
        cur.execute(
            """
            INSERT INTO game_participants
                (game_id, commander_id, seat_order, is_winner, played_alternative_id)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                game_id,
                p["commander_id"],
                p["seat_order"],
                p["is_winner"],
                p["played_alternative_id"]
            )
        )

    conn.commit()
    conn.close()
    return jsonify({"id": game_id})


@app.route("/api/games/<int:game_id>", methods=["DELETE"])
@login_required
def delete_game(game_id):
    conn = get_db()
    conn.execute("DELETE FROM games WHERE id = ?", (game_id,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/stats")
def get_stats():
    min_games = max(1, int(request.args.get("min_games") or 1))
    period = request.args.get("period") or "all"
    start_date, end_date = get_period_bounds(period)
    pod_size = request.args.get("pod_size") or "all"
    
    conn = get_db()
    if start_date and end_date:
        games = conn.execute(
            "SELECT * FROM games WHERE played_at >= ? AND played_at < ? ORDER BY played_at DESC, id DESC",
            (start_date, end_date)
        ).fetchall()
    elif start_date:
        games = conn.execute(
            "SELECT * FROM games WHERE played_at >= ? ORDER BY played_at DESC, id DESC",
            (start_date,)
        ).fetchall()
    else:
        games = conn.execute("SELECT * FROM games ORDER BY played_at DESC, id DESC").fetchall()

    cmd_rows = conn.execute("SELECT * FROM commanders").fetchall()
    cmd_map = {r["id"]: dict(r) for r in cmd_rows}
    latest_power_vote_rows = conn.execute(
        """
        SELECT v.commander_id, v.voter_owner, v.power_level
        FROM commander_power_vote_log v
        WHERE v.vote_id = (
            SELECT MAX(latest.vote_id)
            FROM commander_power_vote_log latest
            WHERE latest.commander_id = v.commander_id
              AND latest.voter_owner = v.voter_owner COLLATE NOCASE
        )
        ORDER BY v.commander_id, v.vote_id DESC
        """
    ).fetchall()
    power_vote_history_rows = conn.execute(
        """
        SELECT commander_id, voter_owner, power_level, voted_at
        FROM commander_power_vote_log
        ORDER BY vote_id ASC
        """
    ).fetchall()
    power_vote_history_rows = conn.execute(
        """
        SELECT commander_id, voter_owner, power_level, voted_at
        FROM commander_power_vote_log
        ORDER BY vote_id ASC
        """
    ).fetchall()
    alternative_rows = conn.execute("SELECT * FROM commander_alternatives").fetchall()
    alternative_map = {r["id"]: dict(r) for r in alternative_rows}

    game_ids = [g["id"] for g in games]
    all_participants = []
    if game_ids:
        placeholders = ",".join("?" for _ in game_ids)
        all_participants = conn.execute(
            f"SELECT * FROM game_participants WHERE game_id IN ({placeholders}) ORDER BY seat_order ASC",
            game_ids
        ).fetchall()

    quarterly_pod_filter = ""
    quarterly_params = []
    if pod_size in ("3", "4"):
        quarterly_pod_filter = """
            AND g.id IN (
                SELECT game_id FROM game_participants
                GROUP BY game_id HAVING COUNT(*) = ?
            )
        """
        quarterly_params.append(int(pod_size))
    quarterly_rows = conn.execute(
        f"""
        SELECT
            strftime('%Y', g.played_at) AS year,
            CAST((CAST(strftime('%m', g.played_at) AS INTEGER) - 1) / 3 AS INTEGER) + 1 AS quarter,
            c.owner,
            COUNT(DISTINCT g.id) AS quarter_games,
            COUNT(*) AS games,
            SUM(CASE WHEN gp.is_winner = 1 THEN 1 ELSE 0 END) AS wins
        FROM games g
        JOIN game_participants gp ON gp.game_id = g.id
        JOIN commanders c ON c.id = gp.commander_id
        WHERE strftime('%Y', g.played_at) IS NOT NULL
        {quarterly_pod_filter}
        GROUP BY 1, 2, 3
        ORDER BY 1, 2, 3
        """,
        quarterly_params
    ).fetchall()
    conn.close()

    power_votes_by_commander = {}
    for vote in latest_power_vote_rows:
        commander = cmd_map.get(vote["commander_id"])
        if not commander:
            continue
        if vote["voter_owner"].strip().casefold() == commander["owner"].strip().casefold():
            continue
        power_votes_by_commander.setdefault(vote["commander_id"], []).append({
            "owner": vote["voter_owner"],
            "power_level": vote["power_level"]
        })

    power_vote_history_by_commander = {}
    for vote in power_vote_history_rows:
        power_vote_history_by_commander.setdefault(vote["commander_id"], []).append({
            "owner": vote["voter_owner"],
            "power_level": vote["power_level"],
            "voted_at": vote["voted_at"]
        })

    power_vote_history_by_commander = {}
    for vote in power_vote_history_rows:
        power_vote_history_by_commander.setdefault(vote["commander_id"], []).append({
            "owner": vote["voter_owner"],
            "power_level": vote["power_level"],
            "voted_at": vote["voted_at"]
        })

    quarterly_player_agg = {}
    quarterly_game_counts = {}
    for row in quarterly_rows:
        quarter = f"{row['year']}-Q{row['quarter']}"
        quarterly_game_counts[quarter] = row["quarter_games"]
        quarterly_player_agg.setdefault(quarter, {})[row["owner"]] = {
            "games": row["games"],
            "wins": row["wins"]
        }

    raw_parts_by_game = {}
    for p in all_participants:
        raw_parts_by_game.setdefault(p["game_id"], []).append(dict(p))

    if pod_size in ("3", "4"):
        target_size = int(pod_size)
        games = [g for g in games if len(raw_parts_by_game.get(g["id"], [])) == target_size]

    game_ids = [g["id"] for g in games]
    valid_game_set = set(game_ids)
    participants = [p for p in all_participants if p["game_id"] in valid_game_set]

    total_games = len(games)
    avg_turns = round(sum(g["turns"] for g in games) / total_games, 1) if total_games else 0
    game_turns_map = {g["id"]: g["turns"] for g in games}

    owner_registered_identities = {}
    for c in cmd_map.values():
        if c.get("is_deleted"):
            continue
        owner = c["owner"]
        id_key = "".join(extract_colors(c.get("mana_cost", "")))
        is_act = 1 if c.get("is_active") is None else int(c["is_active"])
        entry = owner_registered_identities.setdefault(owner, {
            "active": set(),
            "inactive": set(),
            "active_counts": {},
            "inactive_counts": {}
        })
        if is_act == 1:
            entry["active"].add(id_key)
            entry["active_counts"][id_key] = entry["active_counts"].get(id_key, 0) + 1
        else:
            entry["inactive"].add(id_key)
            entry["inactive_counts"][id_key] = entry["inactive_counts"].get(id_key, 0) + 1

    total_games = len(games)
    avg_turns = round(sum(g["turns"] for g in games) / total_games, 1) if total_games else 0
    game_turns_map = {g["id"]: g["turns"] for g in games}
    game_played_at_map = {g["id"]: g["played_at"] for g in games}

    player_agg = {}
    cmd_agg = {}
    actual_commander_agg = {}
    seat_agg = {s: {"seat_order": s, "games": 0, "wins": 0} for s in range(1, 5)}
    wincon_agg = {}

    for g in games:
        wc = g["win_condition"]
        wincon_agg[wc] = wincon_agg.get(wc, 0) + 1

    parts_by_game = {gid: [] for gid in game_ids}
    for p in participants:
        parts_by_game.setdefault(p["game_id"], []).append(dict(p))
        c = cmd_map.get(p["commander_id"])
        if not c:
            continue

        owner = c["owner"]
        is_win = bool(p["is_winner"])
        seat = p["seat_order"]
        turns = game_turns_map.get(p["game_id"], 0)
        played_at = game_played_at_map[p["game_id"]]

        p_entry = player_agg.setdefault(owner, {
            "owner": owner,
            "games_played": 0,
            "wins": 0,
            "win_turns": [],
            "wincons": {},
            "color_counts": {"W": 0, "U": 0, "B": 0, "R": 0, "G": 0, "C": 0},
            "commanders": {},
            "actual_commanders": {}
        })
        p_entry["games_played"] += 1
        if is_win:
            p_entry["wins"] += 1
            p_entry["win_turns"].append(turns)
            g_obj = next((g for g in games if g["id"] == p["game_id"]), None)
            if g_obj:
                wc = g_obj["win_condition"]
                p_entry["wincons"][wc] = p_entry["wincons"].get(wc, 0) + 1

        colors = extract_colors(c.get("mana_cost", ""))
        for col in colors:
            p_entry["color_counts"][col] = p_entry["color_counts"].get(col, 0) + 1

        disp_name = f"{c['commander_1']} & {c['commander_2']}" if c["commander_2"] else c["commander_1"]
        played_alternative_id = p["played_alternative_id"]
        alternative = alternative_map.get(played_alternative_id)
        if alternative and alternative["commander_id"] == c["id"]:
            actual_name = alternative["name"]
            actual_alternative_id = alternative["id"]
        else:
            actual_name = disp_name
            actual_alternative_id = None

        c_entry = cmd_agg.setdefault(c["id"], {
            "id": c["id"],
            "display_name": disp_name,
            "owner": owner,
            "power_level": c.get("power_level") or 2,
            "colors": colors,
            "games_played": 0,
            "wins": 0
        })
        c_entry["games_played"] += 1
        if is_win:
            c_entry["wins"] += 1

        pc_entry = p_entry["commanders"].setdefault(c["id"], {
            "id": c["id"],
            "display_name": disp_name,
            "power_level": c.get("power_level") or 2,
            "colors": colors,
            "games_played": 0,
            "wins": 0,
            "last_played_at": played_at
        })
        pc_entry["games_played"] += 1
        if played_at > pc_entry["last_played_at"]:
            pc_entry["last_played_at"] = played_at
        if is_win:
            pc_entry["wins"] += 1

        actual_key = actual_alternative_id or 0
        actual_deck_key = (c["id"], actual_key)
        actual_entry = p_entry["actual_commanders"].setdefault(actual_deck_key, {
            "deck_id": c["id"],
            "deck_name": disp_name,
            "actual_commander": actual_name,
            "colors": colors,
            "games_played": 0,
            "wins": 0
        })
        actual_entry["games_played"] += 1
        if is_win:
            actual_entry["wins"] += 1

        global_actual_entry = actual_commander_agg.setdefault(
            (c["id"], actual_key),
            {
                "deck_id": c["id"],
                "deck_name": disp_name,
                "owner": owner,
                "actual_commander": actual_name,
                "colors": colors,
                "games_played": 0,
                "wins": 0
            }
        )
        global_actual_entry["games_played"] += 1
        if is_win:
            global_actual_entry["wins"] += 1

        if seat in seat_agg:
            seat_agg[seat]["games"] += 1
            if is_win:
                seat_agg[seat]["wins"] += 1

    player_stats = []
    player_profiles = {}
    for owner, p_entry in player_agg.items():
        gp = p_entry["games_played"]
        w = p_entry["wins"]
        wr = round((w / gp) * 100, 1) if gp else 0
        player_stats.append({
            "owner": owner,
            "games_played": gp,
            "wins": w,
            "winrate": wr
        })

        avg_wt = round(sum(p_entry["win_turns"]) / len(p_entry["win_turns"]), 1) if p_entry["win_turns"] else None
        fav_wc = max(p_entry["wincons"].items(), key=lambda x: x[1])[0] if p_entry["wincons"] else "-"

        p_cmds = []
        for pc in p_entry["commanders"].values():
            pc_wr = round((pc["wins"] / pc["games_played"]) * 100, 1) if pc["games_played"] else 0
            p_cmds.append({**pc, "winrate": pc_wr})

        actual_commanders = []
        for actual in p_entry["actual_commanders"].values():
            actual_wr = round((actual["wins"] / actual["games_played"]) * 100, 1)
            actual_commanders.append({**actual, "winrate": actual_wr})
        actual_commanders.sort(
            key=lambda item: (-item["winrate"], -item["games_played"], item["deck_name"], item["actual_commander"])
        )
        
        id_info = owner_registered_identities.get(owner, {
            "active": set(),
            "inactive": set(),
            "active_counts": {},
            "inactive_counts": {}
        })
        power_level_decks = []
        for commander in sorted(
            cmd_map.values(),
            key=lambda item: (item["commander_1"].casefold(), item["id"])
        ):
            if commander.get("is_deleted"):
                continue
            if commander["owner"].strip().casefold() != owner.strip().casefold():
                continue
            display_name = (
                f"{commander['commander_1']} & {commander['commander_2']}"
                if commander["commander_2"]
                else commander["commander_1"]
            )
            power_level_decks.append({
                "id": commander["id"],
                "display_name": display_name,
                "power_level": commander.get("power_level") or 2,
                "is_active": 1 if commander.get("is_active") is None else int(commander["is_active"]),
                "votes": power_votes_by_commander.get(commander["id"], []),
                "vote_history": power_vote_history_by_commander.get(commander["id"], []),
                "vote_history": power_vote_history_by_commander.get(commander["id"], [])
            })

        player_profiles[owner] = {
            "owner": owner,
            "games_played": gp,
            "wins": w,
            "winrate": wr,
            "avg_win_turns": avg_wt,
            "favorite_wincon": fav_wc,
            "color_counts": p_entry["color_counts"],
            "active_identities": sorted(id_info["active"]),
            "inactive_identities": sorted(id_info["inactive"] - id_info["active"]),
            "active_identity_counts": id_info["active_counts"],
            "inactive_identity_counts": id_info["inactive_counts"],
            "commanders": p_cmds,
            "power_level_decks": power_level_decks,
            "actual_commanders": actual_commanders
        }

    player_stats.sort(key=lambda x: (-x["winrate"], -x["wins"], x["owner"]))
    quarter_labels = sorted(quarterly_player_agg)
    quarter_owners = sorted({
        owner
        for quarter_players in quarterly_player_agg.values()
        for owner in quarter_players
    })
    quarterly_player_stats = {
        "quarters": quarter_labels,
        "total_games": [quarterly_game_counts[quarter] for quarter in quarter_labels],
        "series": []
    }
    for owner in quarter_owners:
        values = []
        for quarter in quarter_labels:
            quarter_player = quarterly_player_agg[quarter].get(owner)
            if not quarter_player:
                values.append(None)
                continue
            values.append({
                **quarter_player,
                "winrate": round(quarter_player["wins"] / quarter_player["games"] * 100, 1)
            })
        quarterly_player_stats["series"].append({
            "owner": owner,
            "values": values
        })

    all_cmds = []
    for c_entry in cmd_agg.values():
        wr = round((c_entry["wins"] / c_entry["games_played"]) * 100, 1) if c_entry["games_played"] else 0
        all_cmds.append({**c_entry, "winrate": wr})

    top_played = sorted(all_cmds, key=lambda x: (-x["games_played"], -x["wins"]))[:5]
    top_winrate = sorted(
        [c for c in all_cmds if c["games_played"] >= min_games],
        key=lambda x: (-x["winrate"], -x["wins"], -x["games_played"])
    )[:5]

    actual_commander_stats = []
    for actual in actual_commander_agg.values():
        actual_wr = round((actual["wins"] / actual["games_played"]) * 100, 1)
        actual_commander_stats.append({**actual, "winrate": actual_wr})
    actual_commander_stats.sort(
        key=lambda item: (-item["winrate"], -item["games_played"], item["owner"], item["deck_name"])
    )

    seat_stats = []
    for s in range(1, 5):
        s_entry = seat_agg[s]
        wr = round((s_entry["wins"] / s_entry["games"]) * 100, 1) if s_entry["games"] else 0
        seat_stats.append({**s_entry, "winrate": wr})

    wincon_stats = [
        {"win_condition": k, "count": v}
        for k, v in sorted(wincon_agg.items(), key=lambda x: -x[1])
    ]

    recent_games = []
    for g in games:
        enriched_parts = []
        for p in parts_by_game.get(g["id"], []):
            c = cmd_map.get(p["commander_id"], {})
            alternative = alternative_map.get(p["played_alternative_id"])
            is_alternative = bool(alternative and alternative["commander_id"] == p["commander_id"])
            enriched_parts.append({
                "seat_order": p["seat_order"],
                "commander_1": c.get("commander_1", "Unknown"),
                "commander_2": c.get("commander_2", ""),
                "played_commander": alternative["name"] if is_alternative else None,
                "is_alternative": is_alternative,
                "owner": c.get("owner", "Unknown"),
                "is_winner": p["is_winner"]
            })
        recent_games.append({
            "id": g["id"],
            "played_date": g["played_at"],
            "turns": g["turns"],
            "win_condition": g["win_condition"],
            "participants": enriched_parts
        })

    return jsonify({
        "total_games": total_games,
        "avg_turns": avg_turns,
        "player_stats": player_stats,
        "quarterly_player_stats": quarterly_player_stats,
        "top_played": top_played,
        "top_winrate": top_winrate,
        "actual_commander_stats": actual_commander_stats,
        "seat_stats": seat_stats,
        "wincon_stats": wincon_stats,
        "recent_games": recent_games,
        "player_profiles": player_profiles
    })


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5050, debug=True)