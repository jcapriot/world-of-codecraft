// Restart a quest's Claude Code sessions in place, so they pick up an update ("Update installed ·
// Restart to update"). For each Claude in the tab: find its session id (~/.claude/sessions/<pid>.json),
// end it with SIGTERM (not "/exit", which would land on top of a half-typed prompt), wait for the
// terminal's shell to come back, and type `claude --resume <id>` there. Those last steps run as a
// detached shell on the session's machine, so closing the menu can't stop one half done. Claude runs inside a login
// shell that stays when it exits, so the quest keeps its tab, pane and terminal.
// A Claude that's working or waiting on you is left alone.

import { exec, agents } from "herdr";

const BUSY = new Set(["working", "blocked"]);
// flags worth keeping on the new command line (with how many values each takes)
const KEEP = { "--model": 1, "--permission-mode": 1, "--dangerously-skip-permissions": 0, "--add-dir": 1, "--chrome": 0 };

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

async function hcGet(address) {
  const r = await exec("hc", ["get", address, "--json"], { timeout: 10_000 });
  if (r.code !== 0) throw new Error((r.stderr || `hc get ${address}`).trim());
  return JSON.parse(r.stdout);
}

const isClaude = (fg) => Boolean(fg?.argv?.[0]) && /(^|\/)claude$/.test(fg.argv[0]);

/** The installed Claude Code version on a machine ("2.1.334"), or null. */
export async function installedClaude(machine) {
  try {
    const r = await exec("sh", ["-c", 'p=$(command -v claude || echo "$HOME/.local/bin/claude"); basename "$(readlink -f "$p" 2>/dev/null || readlink "$p" || echo "$p")"'],
      { on: machine ?? undefined, timeout: 10_000 });
    const v = r.stdout.trim();
    if (/^\d+\.\d+\.\d+/.test(v)) return v;
    const r2 = await exec("claude", ["--version"], { on: machine ?? undefined, timeout: 15_000 });
    return r2.stdout.trim().split(/\s+/)[0] || null;
  } catch {
    return null;
  }
}

/** The tab's Claude sessions: [{ address, status, version }] (version: what it runs now). */
export async function claudesIn(tabId) {
  const out = [];
  for (const a of agents().filter((x) => x.tab === tabId && x.app === "claude-code")) {
    try {
      const fg = (await hcGet(a.address)).foreground;
      if (isClaude(fg)) out.push({ address: a.address, status: a.status, version: fg.name ?? null });
    } catch {}
  }
  return out;
}

/** Restart one Claude in place. Resolves to "restarted", "busy" or "skipped". */
async function restartOne(a, machine) {
  if (BUSY.has(a.status)) return "busy";
  const fg = (await hcGet(a.address)).foreground;
  if (!isClaude(fg) || !fg.pid) return "skipped";
  const on = machine ?? undefined;
  let sid = null;
  try {
    const r = await exec("sh", ["-c", `cat "$HOME/.claude/sessions/${Number(fg.pid)}.json"`], { on, timeout: 10_000 });
    sid = JSON.parse(r.stdout).sessionId ?? null;
  } catch {}
  const argv = fg.argv.slice(1);
  if (!sid) { const i = argv.findIndex((x) => x === "--resume" || x === "-r"); if (i !== -1) sid = argv[i + 1] ?? null; }
  if (!sid) return "skipped";
  const keep = [];
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    if (!(flag in KEEP)) continue;
    if (inline !== undefined || KEEP[flag] === 0) { keep.push(argv[i]); continue; }
    keep.push(flag, ...argv.slice(i + 1, i + 1 + KEEP[flag])); i += KEEP[flag];
  }
  const cmd = ["claude", ...keep, "--resume", sid].map(quote).join(" ");
  // on another machine, its own hc knows the terminal by its plain address
  const address = machine && a.address.startsWith(`${machine}/`) ? a.address.slice(machine.length + 1) : a.address;
  const pid = Number(fg.pid);
  const script = `kill -TERM ${pid} || exit 1
i=0; while kill -0 ${pid} 2>/dev/null; do i=$((i+1)); [ $i -gt 150 ] && exit 1; sleep 0.2; done
sleep 1
exec hc send ${quote(address)} ${quote(cmd)}`;
  const r = await exec("sh", ["-c", `nohup sh -c ${quote(script)} >/dev/null 2>&1 &`], { on, timeout: 10_000 });
  if (r.code !== 0) throw new Error((r.stderr || "restart").trim());
  return "restarted";
}

/** Restart every idle Claude in a tab. Resolves to { restarted, busy, failed }. */
export async function restartTab(tabId, machine) {
  const tally = { restarted: 0, busy: 0, failed: 0 };
  for (const a of agents().filter((x) => x.tab === tabId && x.app === "claude-code")) {
    try {
      const r = await restartOne(a, machine);
      if (r === "restarted") tally.restarted++;
      else if (r === "busy") tally.busy++;
    } catch {
      tally.failed++;
    }
  }
  return tally;
}
