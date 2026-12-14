// Port forwarding over one multiplexed ssh connection per machine.
// State is always read from reality: a local port is "ours for machine m" when
// the process listening on it is m's ssh master. Nothing to get out of sync.
import { exec, hc, home, shared, setShared } from "herdr";
import { config } from "./config.js";

const LIST_SCRIPT =
  'uname -s; if [ "$(uname -s)" = Linux ] && command -v ss >/dev/null 2>&1; ' +
  "then ss -ltnpH; else lsof -nP -iTCP -sTCP:LISTEN -F pcn 2>/dev/null; fi";

const LOCAL_HOSTS = new Set(["*", "0.0.0.0", "::", "127.0.0.1", "::1", "localhost"]);

export const controlPath = (name) => `${home()}/.ssh/hfwd-${name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
export const spec = (port) => `${port}:localhost:${port}`;

function splitHostPort(addr) {
  const i = addr.lastIndexOf(":");
  let host = addr.slice(0, i).replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  return { host, port: Number(addr.slice(i + 1)) };
}

// ss -ltnpH  →  [{host, port, pid, cmd}]   (pid/cmd only for our own processes)
function parseSs(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || cols[0] !== "LISTEN") continue;
    const { host, port } = splitHostPort(cols[3]);
    const m = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
    out.push({ host, port, pid: m ? Number(m[2]) : null, cmd: m ? m[1] : null });
  }
  return out;
}

// lsof -F pcn  →  [{host, port, pid, cmd}]   (lsof only sees our own processes)
function parseLsof(text) {
  const out = [];
  let pid = null, cmd = null;
  for (const line of text.split("\n")) {
    const tag = line[0], val = line.slice(1);
    if (tag === "p") pid = Number(val);
    else if (tag === "c") cmd = val;
    else if (tag === "n") {
      const { host, port } = splitHostPort(val);
      if (port) out.push({ host, port, pid, cmd });
    }
  }
  return out;
}

async function listListeners(on) {
  const r = await exec("sh", ["-c", LIST_SCRIPT], { on: on ?? undefined, timeout: 15000 });
  const [os, ...rest] = r.stdout.split("\n");
  const body = rest.join("\n");
  return os.trim() === "Linux" ? parseSs(body) : parseLsof(body);
}

// port → {pid, cmd} for this computer.
export async function localListeners() {
  const map = new Map();
  for (const l of await listListeners(null)) if (!map.has(l.port)) map.set(l.port, l);
  return map;
}

export function eligible(l) {
  if (!l.pid || !l.cmd) return false; // not ours
  if (l.port < config.minPort || l.port > config.maxPort) return false;
  if (config.ignorePorts.includes(l.port)) return false;
  if (config.ignoreProcesses.some((p) => l.cmd.startsWith(p))) return false;
  return LOCAL_HOSTS.has(l.host) || l.host.startsWith("127."); // reachable as remote localhost
}

// {all: Set<port>, ports: Map<port, {cmd, pid}>} for a remote machine.
export async function remotePorts(name) {
  const all = new Set(), ports = new Map();
  for (const l of await listListeners(name)) {
    all.add(l.port);
    if (eligible(l) && !ports.has(l.port)) ports.set(l.port, l);
  }
  return { all, ports };
}

const rank = (n) => { const i = (config.priority ?? []).indexOf(n); return i < 0 ? 1e9 : i; };

// How ssh reaches a machine, from herdr-core's target: "host", "user@host", an ssh_config Host,
// or with a port ("user@10.0.0.7:2222", "[fd00::7]:2222"), which ssh itself doesn't accept.
export function sshDest(target) {
  const v6 = target.match(/^(.*@)?\[([^\]]+)\]:(\d+)$/);
  if (v6) return { args: ["-p", v6[3]], dest: `${v6[1] ?? ""}${v6[2]}` };
  const v4 = target.match(/^([^:\[\]]+):(\d+)$/);
  if (v4) return { args: ["-p", v4[2]], dest: v4[1] };
  return { args: [], dest: target };
}

// Connected, non-temporary machines from herdr-core: [{name, target, via, ssh}].
// Machines added with --via aren't reached over ssh, so they can't carry forwards.
export async function remoteMachines() {
  const r = await hc(["machine", "ls", "--json"]);
  let list = [];
  try { list = JSON.parse(r.stdout).machines ?? []; } catch { return []; }
  return list
    .filter((m) => m.state === "connected" && !m.temporary && m.target)
    .filter((m) => !config.machines || config.machines.includes(m.name))
    .map((m) => ({ name: m.name, id: m.id, target: m.target, via: Boolean(m.via), ssh: sshDest(m.target) }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

// The mux commands below only talk to the local control socket; the host is required syntax.
const mux = (m, ...args) => exec("ssh", ["-S", controlPath(m.name), ...args, m.ssh.dest], { timeout: 10000 });

export async function masterPid(m) {
  const r = await mux(m, "-O", "check");
  const match = (r.stderr + r.stdout).match(/pid=(\d+)/);
  return r.code === 0 && match ? Number(match[1]) : null;
}

// Starts the machine's ssh master in the background if it isn't running. Returns its pid or throws.
export async function ensureMaster(m) {
  if (m.via) throw new Error(`${m.name} is reached with --via, not ssh, so its ports can't be forwarded`);
  const pid = await masterPid(m);
  if (pid) return pid;
  const r = await exec("sh", ["-c",
    'umask 077; mkdir -p "${1%/*}"; sock="$1"; shift; ' +
    'ssh -fNM -S "$sock" -o BatchMode=yes -o ConnectTimeout=8 -o ServerAliveInterval=15 ' +
    '-o ServerAliveCountMax=3 -o ExitOnForwardFailure=no "$@" </dev/null >/dev/null 2>"$sock.err"; ' +
    'c=$?; cat "$sock.err"; rm -f "$sock.err"; exit $c',
    "sh", controlPath(m.name), ...m.ssh.args, m.ssh.dest], { timeout: 20000 }).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
  const started = await masterPid(m);
  if (!started) throw new Error(`can't open ssh to ${m.target}: ${(r.stdout + r.stderr).trim() || `exit ${r.code}`}`);
  return started;
}

export async function forward(m, port) {
  const r = await mux(m, "-O", "forward", "-L", spec(port));
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.code}`);
}

export async function cancel(m, port) {
  await mux(m, "-O", "cancel", "-L", spec(port));
}

// Ports the user forwarded by clicking a link (kept even if the filter skips them)
// and ports the user stopped (not re-forwarded until the remote port goes away).
const keyOf = (machine, port) => `${machine}:${port}`;
const getSet = (k) => new Set(shared(k) ?? []);
const save = (k, set) => setShared(k, [...set]);
export const MANUAL = "port-forward.manual", MUTED = "port-forward.muted";
export const has = (k, machine, port) => getSet(k).has(keyOf(machine, port));
export function add(k, machine, port) { const s = getSet(k); s.add(keyOf(machine, port)); save(k, s); }
export function del(k, machine, port) { const s = getSet(k); if (s.delete(keyOf(machine, port))) save(k, s); }

export function describeOwner(local) {
  return local ? `${local.cmd ?? "another program"}${local.pid ? ` (pid ${local.pid})` : ""}` : "another program";
}

export async function openUrl(url) {
  await exec("sh", ["-c", 'if [ "$(uname -s)" = Darwin ]; then open "$1"; else xdg-open "$1"; fi', "sh", url]);
}
