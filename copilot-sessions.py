#!/usr/bin/env python3
"""Every Copilot session on this Mac, with its folder, cost, start time and title, as JSON.

Read by copilot-sessions.js (the "Copilot Sessions Cost" view in the Chat's ⋯ menu).
Runs standalone too:  ./copilot-sessions.py | jq '.sessions[:3]'

Where the data lives (measured on VS Code 1.14x / Copilot CLI 1.0.114, Dec 2026):

- ~/.copilot/session-store.db — one row per session of the Copilot agent engine, whoever drove it:
  the CLI, VS Code's Chat (since it runs on the "agent host"), IntelliJ, Autopilot. The cost is
  `assistant_usage_events.total_nano_aiu`, one row per model call (1e9 nano = 1 AI credit =
  $0.01). Calls only carry a price since 20 Jul 2026.
- ~/.copilot/session-state/<id>/workspace.yaml — `client_name` says who drove the session
  (`github/cli`, `vscode-agent-host`, `copilot-intellij`…) and `name` is the engine's title.
- ~/Library/Application Support/Code/agentSessionData/<vscode id>/session.db — VS Code's own
  record of a chat it started: `customTitle` is the nicer title shown in the Chat's Sessions
  list ("buna greeting"), and `defaultChatProviderData.sdkSessionId` is the engine's session id.
  The VS Code id and the engine id differ, so this link is the only way to join them.

Old VS Code chats (before the agent host, the last one on 2 Oct 2026) live in
workspaceStorage/*/chatSessions/*.jsonl and are not read here; the copilot-usage skill has a reader.
"""
import glob
import json
import os
import re
import sqlite3
import sys

HOME = os.path.expanduser("~")
STORE = os.path.join(HOME, ".copilot", "session-store.db")
STATE = os.path.join(HOME, ".copilot", "session-state")
VSC_AGENT_DATA = os.path.join(HOME, "Library", "Application Support", "Code", "agentSessionData")
NANO_PER_CREDIT = 1_000_000_000
USD_PER_CREDIT = 0.01

CLIENTS = {
    "github/cli": "CLI",
    "vscode-agent-host": "VS Code",
    "vscode": "VS Code",
    "copilot-intellij": "IntelliJ",
    "air-plugin:idea": "IntelliJ",
    "github/autopilot": "Autopilot",
    "github/acp": "ACP",
}


def ro(path):
    """A connection we only ever SELECT through.

    Read-only URI first: the CLI and VS Code may be writing to these databases right now. But
    macOS's own SQLite (3.51, the one /usr/bin/python3 links, i.e. what the extension runs) fails
    `mode=ro` on these WAL databases with "unable to open database file" — Homebrew's 3.54 opens
    them fine. Then a plain connection: it reads the WAL too, and we never write through it.
    (`immutable=1` would open, but it ignores the WAL, so the last hours of sessions vanish.)
    """
    try:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2)
        con.execute("SELECT 1 FROM sqlite_master LIMIT 1")
        return con
    except sqlite3.OperationalError:
        return sqlite3.connect(path, timeout=2)


def workspace_yaml(sid):
    """The flat `key: value` lines of workspace.yaml; block scalars (`name: |-`) are skipped."""
    out = {}
    try:
        with open(os.path.join(STATE, sid, "workspace.yaml"), encoding="utf-8") as fh:
            for line in fh:
                m = re.match(r"^([a-z_]+):\s?(.*)$", line.rstrip("\n"))
                if m and m.group(2) not in ("|-", "|", ">", ">-"):
                    out[m.group(1)] = m.group(2).strip().strip("'\"")
    except OSError:
        pass
    return out


def vscode_titles():
    """engine session id -> VS Code's title for it, from every chat VS Code started."""
    titles = {}
    for db in glob.glob(os.path.join(VSC_AGENT_DATA, "*", "session.db")):
        try:
            con = ro(db)
            meta = dict(con.execute(
                "SELECT key, value FROM session_metadata "
                "WHERE key IN ('customTitle', 'defaultChatProviderData')").fetchall())
            con.close()
        except sqlite3.Error:
            continue
        try:
            sdk = json.loads(meta.get("defaultChatProviderData") or "{}").get("sdkSessionId")
        except ValueError:
            sdk = None
        if sdk and meta.get("customTitle"):
            titles[sdk] = meta["customTitle"]
    return titles


TEMP_ROOTS = ("/private/tmp/", "/tmp/", "/private/var/folders/", "/var/folders/")
_ROOTS = {}


def project_root(cwd, git_root):
    """The folder a session is counted under: its git repo, not the sub-folder it ran in.

    Eval harnesses start one session per scratch sub-folder (walkie-talkie/evals/…/copilot__move__0),
    and counting each of those as its own folder buried the real projects under 270 rows.
    """
    if not cwd:
        return ""
    if (cwd + "/").startswith(TEMP_ROOTS):
        return "(temp dir)"
    if git_root:
        return git_root
    if cwd not in _ROOTS:
        cur, found = cwd, cwd
        while cur and cur != "/":
            if os.path.exists(os.path.join(cur, ".git")):
                found = cur
                break
            cur = os.path.dirname(cur)
        _ROOTS[cwd] = found
    return _ROOTS[cwd]


# --- cache misses -------------------------------------------------------------
# Every call re-sends the whole conversation. While the provider still holds it in its prompt
# cache, that prefix is billed as a cache READ (Opus 5.5: $0.50/M); once it has expired it is
# billed again as a cache WRITE ($6.25/M) or plain input — 10x more for the same tokens.
# Claude keeps the cache 5 minutes, so a coffee break, or a tool / approval prompt that takes
# longer than that, makes the next call pay for the whole context again.
#
# A miss: within one stream (a session's main agent, or one sub-agent), a call that reads from
# cache less than half of what the previous call sent, when that was at least MISS_MIN_TOKENS.
# What it cost = the tokens that should have been read × (the rate they were billed at − the
# cache-read rate), with the call's own per-token rates from `token_details_json`.
MISS_MIN_TOKENS = 5000
CACHE_TTL_SEC = 300


def call_rates(details_json):
    """Nano-AIC per token, by token type, as this call was actually billed."""
    rates = {}
    try:
        for d in json.loads(details_json or "[]"):
            if d.get("batchSize"):
                rates[d["tokenType"]] = d["costPerBatch"] / d["batchSize"]
    except (ValueError, TypeError, KeyError):
        pass
    return rates


def epoch_ms(iso):
    import datetime as dt
    try:
        return dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() * 1000
    except (AttributeError, ValueError):
        return None


def miss_cause(initiator, gap_sec, model, prev_model):
    if model != prev_model:
        return "switch"            # another model has no cache of this conversation
    if gap_sec >= CACHE_TTL_SEC:
        # The user wrote the next prompt after the cache expired, or the agent itself sat
        # waiting (a long tool, a permission prompt nobody answered) before its next call.
        return "pause" if initiator == "user" else "wait"
    return "other"                 # the prefix changed: compaction, new instructions, a reset


def find_misses(calls):
    """calls: one session's usage rows, oldest first -> list of misses."""
    prev, out = {}, []
    for c in calls:
        stream = c["agent_id"] or ""
        p = prev.get(stream)
        prev[stream] = c
        if not p or (p["input_tokens"] or 0) < MISS_MIN_TOKENS:
            continue
        expected = min(p["input_tokens"] or 0, c["input_tokens"] or 0)
        read = c["cache_read_tokens"] or 0
        if read >= 0.5 * (p["input_tokens"] or 0):
            continue
        missed = max(0, expected - read)
        if not missed:
            continue
        rates = call_rates(c["token_details_json"])
        r_read = rates.get("cache_read", 0)
        written = c["cache_write_tokens"] or 0
        lost = (min(missed, written) * (rates.get("cache_write", rates.get("input", 0)) - r_read)
                + max(0, missed - written) * (rates.get("input", 0) - r_read))
        end_prev, end_this = epoch_ms(p["created_at"]), epoch_ms(c["created_at"])
        gap = ((end_this - (c["duration_ms"] or 0)) - end_prev) / 1000 if end_prev and end_this else 0
        out.append({
            "at": c["created_at"],
            "gapSec": max(0, round(gap)),
            "cause": miss_cause(c["initiator"], gap, c["model"], p["model"]),
            "model": c["model"],
            "prevModel": p["model"],
            "tokens": missed,
            "subAgent": bool(stream),
            "usd": round(max(0, lost) / NANO_PER_CREDIT * USD_PER_CREDIT, 4),
        })
    return out


def one_line(text, limit=120):
    text = re.sub(r"\s+", " ", text or "").strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def load():
    if not os.path.exists(STORE):
        return []
    con = ro(STORE)
    con.row_factory = sqlite3.Row
    try:
        usage = {r["session_id"]: r for r in con.execute("""
            SELECT session_id,
                   SUM(COALESCE(total_nano_aiu, 0)) AS nano,
                   COUNT(*)                         AS calls,
                   SUM(total_nano_aiu IS NULL)      AS unpriced,
                   MIN(created_at)                  AS first_at,
                   MAX(created_at)                  AS last_at
            FROM assistant_usage_events GROUP BY session_id""")}
        models = {}
        for r in con.execute("""
            SELECT session_id, model, SUM(COALESCE(total_nano_aiu, 0)) AS nano
            FROM assistant_usage_events GROUP BY session_id, model"""):
            models.setdefault(r["session_id"], {})[r["model"] or "?"] = r["nano"] / NANO_PER_CREDIT
        turns, first_prompt = {}, {}
        for r in con.execute("SELECT session_id, user_message FROM turns ORDER BY session_id, turn_index"):
            if (r["user_message"] or "").strip():
                turns[r["session_id"]] = turns.get(r["session_id"], 0) + 1
                first_prompt.setdefault(r["session_id"], r["user_message"])
        calls = {}
        for r in con.execute("""
            SELECT session_id, agent_id, model, input_tokens, cache_read_tokens, cache_write_tokens,
                   created_at, duration_ms, initiator, token_details_json
            FROM assistant_usage_events ORDER BY session_id, created_at, id"""):
            calls.setdefault(r["session_id"], []).append(r)
        rows = con.execute("SELECT id, cwd, repository, branch, summary, created_at, updated_at "
                           "FROM sessions").fetchall()
    finally:
        con.close()

    vsc = vscode_titles()
    sessions = []
    for s in rows:
        sid = s["id"]
        u = usage.get(sid)
        if not u and not turns.get(sid):
            continue                      # opened and closed: nothing said, nothing spent
        ws = workspace_yaml(sid)
        client = CLIENTS.get(ws.get("client_name", ""), ws.get("client_name") or "CLI")
        if sid in vsc:
            client = "VS Code"
        title = vsc.get(sid) or ws.get("name") or s["summary"] or first_prompt.get(sid) or "(untitled)"
        cwd = s["cwd"] or ""
        root = project_root(cwd, ws.get("git_root"))
        credits = (u["nano"] if u else 0) / NANO_PER_CREDIT
        misses = find_misses(calls.get(sid, []))
        sessions.append({
            "id": sid,
            "title": one_line(title),
            "folder": root,
            "folderName": os.path.basename(root.rstrip("/")) or root or "—",
            "cwd": cwd,
            "repo": s["repository"] or "",
            "branch": s["branch"] or "",
            "client": client,
            "started": (u["first_at"] if u and u["first_at"] else s["created_at"]) or "",
            "ended": (u["last_at"] if u and u["last_at"] else s["updated_at"]) or "",
            "credits": round(credits, 3),
            "usd": round(credits * USD_PER_CREDIT, 4),
            "calls": u["calls"] if u else 0,
            # A call the engine did not price (before 20 Jul 2026, or an unpriced model):
            # the cost shown is then a floor, not the whole bill.
            "partial": bool(u and u["unpriced"]),
            "priced": bool(u),
            "turns": turns.get(sid, 0),
            "misses": misses,
            "missUsd": round(sum(m["usd"] for m in misses), 4),
            "models": {m: round(v, 3) for m, v in sorted(models.get(sid, {}).items(),
                                                          key=lambda kv: -kv[1])},
        })
    sessions.sort(key=lambda r: r["started"], reverse=True)
    return sessions


if __name__ == "__main__":
    json.dump({"usdPerCredit": USD_PER_CREDIT, "cacheTtlSec": CACHE_TTL_SEC, "sessions": load()}, sys.stdout, ensure_ascii=False)
