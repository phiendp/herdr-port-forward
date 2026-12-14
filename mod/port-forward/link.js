// Cmd-click on http://localhost:PORT in a terminal on another machine: make sure
// PORT is forwarded from that machine (even if the filter skipped it), then open it here.
import { notify } from "herdr";
import {
  localListeners, remoteMachines, masterPid, ensureMaster, forward,
  MANUAL, MUTED, add, del, describeOwner, openUrl,
} from "./engine.js";

export async function handleLink({ link, source }) {
  if (link.kind !== "url" || !source.machine) return "pass"; // local terminal: open as usual

  const url = new URL(link.url);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (port < 1024) return "pass";

  const m = (await remoteMachines()).find((x) => x.name === source.machine || x.id === source.machine);
  if (!m) {
    notify({ title: "Can't forward", body: `${source.machine} isn't a connected machine.`, level: "warning" });
    return "handled";
  }

  url.hostname = "localhost";
  const local = (await localListeners()).get(port);
  const pid = await masterPid(m);

  if (!(local && pid && local.pid === pid)) {
    if (local) {
      notify({
        title: `Port ${port} not forwarded`,
        body: `localhost:${port} here is used by ${describeOwner(local)}, so ${m.name}:${port} can't be opened.`,
        level: "warning", timeout: 10000,
      });
      return "handled";
    }
    try {
      await ensureMaster(m);
      await forward(m, port);
      add(MANUAL, m.name, port);
      del(MUTED, m.name, port);
      notify({ title: `Forwarded ${m.name}:${port}`, body: `→ ${url}`, level: "success", timeout: 5000 });
    } catch (e) {
      notify({ title: `Can't forward ${m.name}:${port}`, body: String(e.message ?? e), level: "error" });
      return "handled";
    }
  }
  await openUrl(url.toString());
  return "handled";
}
