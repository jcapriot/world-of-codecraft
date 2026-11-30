// Past quests: a district's earlier Claude Code and Codex sessions, for the board. Like the session list in
// VS Code: newest first, click one to resume it as a new quest (`claude --resume <id>` in a new tab),
// archive the ones you're done with (kept per screen, in this mod's localStorage).
//
// Claude Code keeps each session as ~/.claude/projects/<folder, non-alphanumerics as "-">/<id>.jsonl,
// and each running one in ~/.claude/sessions/<pid>.json. A small Python script (run with `exec`, on the
// space's machine) lists the logs for the district's folders, reads each one's title (the last
// custom or AI title, else its first prompt), and leaves out sessions that are running now. It caches
// Codex runs are read too (see the script). It caches
// what it read in ~/.cache/wocc-past-quests.json, keyed by size and modified time, so a look only
// reads logs that changed.

import { exec, panes } from "herdr";
import { folderOf } from "./worktrees.js";

const EVERY = 120_000; // a look at most this often per district, and only while its list is open

const SCRIPT = String.raw`
import json, os, re, sys, time
root = os.path.expanduser("~/.claude")
cache_path = os.path.expanduser("~/.cache/wocc-past-quests.json")
try:
    with open(cache_path) as f: cache = json.load(f)
except Exception:
    cache = {}
live, keep = set(), {}
now_ = time.time()
try:
    for n in os.listdir(os.path.join(root, "sessions")):
        if not n.endswith(".json"): continue
        try:
            with open(os.path.join(root, "sessions", n)) as f: d = json.load(f)
            os.kill(int(d.get("pid") or n[:-5]), 0)
            if d.get("sessionId"): live.add(d["sessionId"])
        except Exception:
            pass
except Exception:
    pass

def text_of(c):
    if isinstance(c, str): return c
    if isinstance(c, list): return " ".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
    return ""

def scan(p):
    title = custom = prompt = cwd = None
    turns = 0
    with open(p, "rb") as f:
        for line in f:
            if b'"type":"user"' in line and b'"tool_result"' not in line:
                try: d = json.loads(line)
                except Exception: continue
                if d.get("isMeta") or d.get("isSidechain"): continue
                t = text_of(d.get("message", {}).get("content")).strip()
                if not t or t.startswith("<") or t.startswith("Caveat:"): continue
                turns += 1
                if prompt is None: prompt = " ".join(t.split())[:300]
                if cwd is None: cwd = d.get("cwd")
            elif b'-title"' in line:
                try: d = json.loads(line)
                except Exception: continue
                if d.get("type") == "custom-title": custom = d.get("customTitle") or custom
                elif d.get("type") == "ai-title": title = d.get("aiTitle") or title
            elif cwd is None and b'"cwd":"' in line:
                m = re.search(rb'"cwd":"((?:[^"\\]|\\.)*)"', line)
                if m:
                    try: cwd = json.loads(b'"' + m.group(1) + b'"')
                    except Exception: pass
    return {"title": custom or title, "prompt": prompt, "cwd": cwd, "turns": turns}

# Codex: each run is ~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl; its first line
# (session_meta) has the id and the folder it ran in. Names are in session_index.jsonl. A running
# one holds a lock on thread-writer-locks/<id>.lock.
croot = os.path.expanduser("~/.codex")
clive, cnames = set(), {}
try:
    import fcntl
    ld = os.path.join(croot, "thread-writer-locks")
    for n in os.listdir(ld):
        if not n.endswith(".lock") or n.startswith("."): continue
        fd = os.open(os.path.join(ld, n), os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB); fcntl.flock(fd, fcntl.LOCK_UN)
        except OSError:
            clive.add(n[:-5])
        finally:
            os.close(fd)
except Exception:
    pass
try:
    with open(os.path.join(croot, "session_index.jsonl"), "rb") as f:
        for line in f:
            try: d = json.loads(line)
            except Exception: continue
            if d.get("id") and d.get("thread_name"): cnames[d["id"]] = d["thread_name"]
except Exception:
    pass

def scan_codex(p):
    sid = cwd = prompt = start = None
    sub = False
    turns = 0
    with open(p, "rb") as f:
        for line in f:
            if sid is None and b'"session_meta"' in line:
                try: m = json.loads(line).get("payload") or {}
                except Exception: continue
                sid, cwd, start = m.get("id") or m.get("session_id"), m.get("cwd"), m.get("timestamp")
                sub = m.get("thread_source") not in (None, "user")
            elif b'"role":"user"' in line and b'"response_item"' in line:
                try: m = json.loads(line).get("payload") or {}
                except Exception: continue
                if m.get("type") != "message": continue
                t = " ".join(x.get("text", "") for x in m.get("content") or [] if isinstance(x, dict)).strip()
                if not t or t.startswith("<") or t.startswith("# AGENTS.md instructions"): continue
                turns += 1
                if prompt is None: prompt = " ".join(t.split())[:300]
    return {"id": sid, "cwd": cwd, "start": start, "prompt": prompt, "turns": 0 if sub else turns}

# The lock isn't always under the run's own id, so also look at the running codex processes:
# "codex resume <id>" names its run; a plain "codex" owns the newest run in its folder that started
# after it did.
procs = []  # (cwd, started) of plain codex processes
try:
    import subprocess
    ps = subprocess.run(["ps", "-ax", "-o", "pid=,etime=,command="], capture_output=True, text=True, timeout=5).stdout
    for row in ps.splitlines():
        m = re.match(r"\s*(\d+)\s+(\S+)\s+(\S*codex)(?:\s+(.*))?$", row)
        if not m or os.path.basename(m.group(3)) != "codex": continue
        args = (m.group(4) or "").split()
        if args and args[0] in ("app-server", "exec", "mcp", "mcp-server", "login", "logout", "completion"): continue
        if len(args) >= 2 and args[0] == "resume" and not args[1].startswith("-"):
            clive.add(args[1]); continue
        e = m.group(2)  # [[dd-]hh:]mm:ss
        d, _, hms = e.rpartition("-")
        parts = [int(x) for x in hms.split(":")]
        while len(parts) < 3: parts.insert(0, 0)
        started = now_ - ((int(d) if d else 0) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2])
        pid = int(m.group(1)); cwd = None
        try: cwd = os.readlink("/proc/%d/cwd" % pid)
        except Exception:
            try:
                o = subprocess.run(["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], capture_output=True, text=True, timeout=5).stdout
                cwd = next((l[1:] for l in o.splitlines() if l.startswith("n")), None)
            except Exception: pass
        if cwd: procs.append((cwd.rstrip("/"), started))
except Exception:
    pass

def iso_(s):
    try:
        import calendar
        return calendar.timegm(time.strptime(s[:19], "%Y-%m-%dT%H:%M:%S"))
    except Exception: return None

codex = []
for dp, _dirs, files in os.walk(os.path.join(croot, "sessions")):
    for n in files:
        if not (n.startswith("rollout-") and n.endswith(".jsonl")): continue
        p = os.path.join(dp, n)
        try: st = os.stat(p)
        except Exception: continue
        key = "%d|%d" % (st.st_size, int(st.st_mtime))
        c = cache.get(p)
        if not c or c.get("k") != key:
            try: c = dict(scan_codex(p), k=key)
            except Exception: continue
        keep[p] = c
        if c.get("id") and c.get("turns"): codex.append((c, int(st.st_mtime)))
# each plain codex process: the newest run in its folder started since (60 s of slack)
for cwd, started in procs:
    mine = [c for c, _ in codex if (c.get("cwd") or "").rstrip("/") == cwd and (iso_(c.get("start") or "") or 0) >= started - 60]
    if mine: clive.add(max(mine, key=lambda c: iso_(c.get("start") or "") or 0)["id"])
codex = [(c, mt) for c, mt in codex if c["id"] not in clive]

out = {}
for folder in sys.argv[1:]:
    d = os.path.join(root, "projects", re.sub(r"[^A-Za-z0-9]", "-", folder))
    items = []
    try: names = os.listdir(d)
    except Exception: names = []
    for n in names:
        if not n.endswith(".jsonl"): continue
        p = os.path.join(d, n)
        try: st = os.stat(p)
        except Exception: continue
        key = "%d|%d" % (st.st_size, int(st.st_mtime))
        c = cache.get(p)
        if not c or c.get("k") != key:
            try: c = dict(scan(p), k=key)
            except Exception: continue
        keep[p] = c
        sid = n[:-6]
        if not c.get("turns") or sid in live: continue
        items.append({"id": sid, "title": c.get("title"), "prompt": c.get("prompt"), "cwd": c.get("cwd") or folder,
                      "folder": folder, "mtime": int(st.st_mtime), "turns": c.get("turns"), "agent": "claude"})
    for c, mt in codex:
        if (c.get("cwd") or "").rstrip("/") != folder.rstrip("/"): continue
        items.append({"id": c["id"], "title": cnames.get(c["id"]), "prompt": c.get("prompt"), "cwd": c["cwd"],
                      "folder": folder, "mtime": mt, "turns": c["turns"], "agent": "codex"})
    out[folder] = items
try:
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    tmp = cache_path + ".%d" % os.getpid()
    with open(tmp, "w") as f: json.dump(keep, f)
    os.replace(tmp, cache_path)
except Exception:
    pass
print(json.dumps(out))
`;

/** A district's folders: where it lives now, where it was made, and its repo's worktrees. */
function foldersOf(sp, trees) {
  const set = new Set([folderOf(sp, panes()), sp.folder].filter(Boolean));
  for (const w of trees?.list ?? []) if (!w.prunable) set.add(w.path);
  if (trees?.main) set.add(trees.main);
  return [...set];
}

export class PastQuests {
  constructor() {
    this.data = {}; // space id -> { list, at, error }
    this.busy = new Set();
    this.resumed = new Map(); // session id -> when it was clicked
    this.archived = new Set();
    try { this.archived = new Set(JSON.parse(localStorage.getItem("past.archived") ?? "[]")); } catch {}
  }

  /** The space's past sessions (newest first), or null before the first look. Ones just resumed are
   *  left out until a look sees them running, so a second click can't open the same session twice. */
  of(sp) {
    const d = this.data[sp.id];
    if (!d) return null;
    const now = Date.now();
    for (const [id, at] of this.resumed) if (now - at > 120_000) this.resumed.delete(id);
    return this.resumed.size ? { ...d, list: d.list.filter((x) => !this.resumed.has(x.id)) } : d;
  }

  /** Just resumed this one: hide it for a while (see `of`). */
  resuming(id) { this.resumed.set(id, Date.now()); }

  isArchived(id) { return this.archived.has(id); }

  setArchived(id, on) {
    on ? this.archived.add(id) : this.archived.delete(id);
    try { localStorage.setItem("past.archived", JSON.stringify([...this.archived])); } catch {}
  }

  /** Look again if the list is old (or `force`). Called while the district's list is open. */
  want(sp, trees, cx, force = false) {
    const d = this.data[sp.id];
    if (this.busy.has(sp.id) || (!force && d && Date.now() - d.at < EVERY)) return;
    const folders = foldersOf(sp, trees);
    if (!folders.length) return;
    this.busy.add(sp.id);
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", ["-c", SCRIPT, ...folders], { on: sp.machine ?? undefined, timeout: 60_000 });
        if (r.code !== 0) throw new Error(r.stderr || `exit ${r.code}`);
        const byFolder = JSON.parse(r.stdout);
        const seen = new Set();
        const list = Object.values(byFolder).flat().filter((x) => !seen.has(x.id) && seen.add(x.id));
        list.sort((a, b) => b.mtime - a.mtime);
        this.data[sp.id] = { list, at: Date.now() };
      } catch (e) {
        this.data[sp.id] = { list: this.data[sp.id]?.list ?? [], at: Date.now(), error: String(e?.message ?? e).slice(0, 200) };
      }
      this.busy.delete(sp.id);
      cx.notify();
    });
  }

  /** Forget a district's list so the next look is fresh (after resuming one, say). */
  stale(sp) { if (this.data[sp.id]) this.data[sp.id].at = 0; }
}

/** "3m", "5h", "2d", "Nov 3": how long ago a session was last touched. */
export function ago(secs) {
  const s = Math.max(0, Date.now() / 1000 - secs);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 14) return `${Math.round(s / 86400)}d`;
  return new Date(secs * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
