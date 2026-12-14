// Auto port forwarding (like Rex): every port a remote machine starts listening on
// is forwarded to the same localhost port here. If that local port is taken, it is
// skipped with a warning. The strip shows what's forwarded; click opens, right-click stops.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, notify, checking, shared } from "herdr";
import { config } from "./config.js";
import {
  localListeners, remoteMachines, remotePorts, masterPid, ensureMaster, forward, cancel,
  MANUAL, MUTED, has, add, del, describeOwner, openUrl,
} from "./engine.js";

export default class PortForward extends View {
  init(_props, cx) {
    this.entries = []; // [{machine, port, cmd, status: "on"|"conflict"|"muted"|"error", detail}]
    this.warned = new Set(); // keys already warned about, cleared when resolved
    this.retryAt = new Map(); // machine → time to try connecting again after a failure
    this.busy = false;
    if (checking()) return;
    cx.timer.every(config.intervalMs, (cx) => this.tick(cx));
    this.tick(cx);
  }

  warnOnce(key, title, body) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    notify({ title, body, level: "warning", timeout: 10000 });
  }

  tick(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try { await this.reconcile(); } catch (e) { console.error?.(`port-forward: ${e}`); }
      this.busy = false;
      cx.notify();
    });
  }

  async reconcile() {
    const local = await localListeners();
    const machines = await remoteMachines();
    const entries = [];
    const stillWarn = new Set();
    const masters = new Map(); // pid → machine name

    // Who already holds which local port (so the current holder keeps it).
    const scans = [];
    for (const m of machines) {
      let remote;
      try { remote = await remotePorts(m.name); } catch { continue; } // unreachable now: leave its forwards alone
      const pid = await masterPid(m);
      if (pid) masters.set(pid, m.name);
      scans.push({ m, remote, pid });
    }

    for (const { m, remote, pid } of scans) {
      const ours = new Set([...local].filter(([, l]) => pid && l.pid === pid).map(([p]) => p));

      // Drop forwards whose remote port is gone (or no longer wanted).
      for (const port of ours) {
        const wanted = remote.ports.has(port) || (has(MANUAL, m.name, port) && remote.all.has(port));
        if (wanted && !has(MUTED, m.name, port)) continue;
        await cancel(m, port);
        local.delete(port);
        if (!remote.all.has(port)) notify({ title: `Stopped forwarding ${m.name}:${port}`, body: "The remote port closed.", level: "info", timeout: 4000 });
      }
      for (const key of [MANUAL, MUTED]) {
        for (const k of shared(key) ?? []) {
          const [name, port] = k.split(":");
          if (name === m.name && !remote.all.has(Number(port))) del(key, name, Number(port));
        }
      }

      const want = new Map(remote.ports);
      for (const port of ours) if (!want.has(port) && remote.all.has(port)) want.set(port, { cmd: "manual" });

      for (const [port, l] of [...want].sort((a, b) => a[0] - b[0])) {
        const base = { machine: m.name, port, cmd: l.cmd };
        if (has(MUTED, m.name, port)) { entries.push({ ...base, status: "muted", detail: "stopped by you" }); continue; }
        if (ours.has(port)) { entries.push({ ...base, status: "on" }); continue; }

        const holder = local.get(port);
        if (holder) {
          const other = masters.get(holder.pid);
          const who = other ? `the forward from ${other}` : describeOwner(holder);
          const key = `${m.name}:${port}:${holder.pid}`;
          stillWarn.add(key);
          this.warnOnce(key, `Port ${port} not forwarded`,
            `${m.name}:${port} (${l.cmd}) was skipped: localhost:${port} here is used by ${who}.`);
          entries.push({ ...base, status: "conflict", detail: `localhost:${port} used by ${who}` });
          continue;
        }

        const wait = (this.retryAt.get(m.name) ?? 0) - Date.now();
        if (wait > 0 && !pid) {
          const key = `${m.name}:${port}:error`;
          stillWarn.add(key);
          entries.push({ ...base, status: "error", detail: `can't connect to ${m.name}; retrying in ${Math.ceil(wait / 60000)} min` });
          continue;
        }

        try {
          const mpid = await ensureMaster(m);
          masters.set(mpid, m.name);
          this.retryAt.delete(m.name);
          await forward(m, port);
          local.set(port, { pid: mpid, cmd: "ssh" });
          notify({ title: `Forwarded ${m.name}:${port}`, body: `${l.cmd} → http://localhost:${port}`, level: "success", timeout: 5000 });
          entries.push({ ...base, status: "on" });
        } catch (e) {
          if (!(await masterPid(m))) this.retryAt.set(m.name, Date.now() + (config.retryMs ?? 300000));
          const key = `${m.name}:${port}:error`;
          stillWarn.add(key);
          this.warnOnce(key, `Can't forward ${m.name}:${port}`, String(e.message ?? e));
          entries.push({ ...base, status: "error", detail: String(e.message ?? e) });
        }
      }
    }

    // Forget warnings that no longer apply, so they fire again if the problem comes back.
    for (const k of this.warned) if (!stillWarn.has(k)) this.warned.delete(k);
    this.entries = entries;
  }

  stop(e, cx) {
    cx.spawn(async (cx) => {
      const m = (await remoteMachines()).find((x) => x.name === e.machine);
      add(MUTED, e.machine, e.port);
      if (m && e.status === "on") await cancel(m, e.port);
      this.tick(cx);
    });
  }

  unmute(e, cx) {
    del(MUTED, e.machine, e.port);
    this.tick(cx);
  }

  render() {
    const t = theme();
    const color = { on: t.done, conflict: t.blocked, error: t.blocked, muted: t.dim };
    const chip = (e) =>
      h_flex().id(`pf-${e.machine}-${e.port}`).gap(6).items_center().px(8).h(20).rounded(4)
        .hover((s) => s.bg(t.hover))
        .on_click((_ev, cx) => {
          if (e.status === "on") openUrl(`http://localhost:${e.port}`);
          else if (e.status === "muted") this.unmute(e, cx);
          else notify({ title: `${e.machine}:${e.port} not forwarded`, body: e.detail, level: "warning", timeout: 8000 });
        })
        .on_mouse_down("right", (_ev, cx) => { if (e.status !== "muted") this.stop(e, cx); })
        .child(div().size(6).rounded(3).bg(color[e.status]))
        .child(div().text_color(e.status === "muted" ? t.dim : t.foreground).child(`:${e.port}`))
        .child(div().text_color(t.dim).child(`${e.machine} · ${e.cmd}`));

    return h_flex().id("root").size_full().px(10).gap(4).items_center().bg(t.chrome)
      .border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(div().text_color(t.dim).pr(4).child("⇄ ports"))
      .children(this.entries.length ? this.entries.map(chip) : [div().text_color(t.dim).child("no remote ports")])
      .child(div().flex_1())
      .when(this.entries.length > 0, (el) => el.child(div().text_color(t.dim).child("click: open · right-click: stop")));
  }
}
