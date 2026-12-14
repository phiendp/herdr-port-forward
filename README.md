# herdr-port-forward

Automatic port forwarding for the [Herdr](https://herdr.dev) app.

Run a dev server on another machine in Herdr, and it's on `localhost` here a few seconds later.
No `ssh -L`, no remembering ports.

![A toast after a dev server on "workstation" started listening on port 5173](docs/images/toast.png)

![The status strip: one chip per machine, and a port skipped because localhost:4999 is already taken here](docs/images/strip.png)

- **Automatic.** Every port a remote machine starts listening on is forwarded to the same port here,
  and removed when it closes.
- **Safe on conflicts.** If `localhost:<port>` is already taken here, the port is skipped and a toast
  says what holds it. Nothing is remapped behind your back.
- **Status strip.** One chip per machine with its port count, so the strip stays short however many
  ports there are. Click a machine for its ports: click one to open it in the browser, or stop it.
  Ports with a problem always stay on the strip.
- **Cmd-click.** Click `http://localhost:3000` in a remote terminal and it opens here, forwarding the
  port first if needed.
- **Tunnels outlive the window.** Forwards keep working with Herdr closed. Only the detection of new
  ports needs the app open.

## Requirements

- The Herdr app on macOS or Linux (tested with Herdr app 0.1.21 and herdr-core 0.1.23), with your
  other machines added over ssh (Settings → Machines, or `hc machine add <target>`). Check with
  `hc machine ls`: each machine should say `"state": "connected"`. Any target `hc` accepts works:
  `devbox`, `me@10.0.0.7`, `me@10.0.0.7:2222`, or a `Host` from `~/.ssh/config`.
- `ssh <user>@<machine>` from this computer must work **without a prompt** (key or agent auth).
  The mod connects with `BatchMode=yes`. Test it:
  ```sh
  ssh -o BatchMode=yes <user>@<machine> true && echo ok
  ```
- Remote machines can be Linux or macOS. Windows machines, and machines added with
  `hc machine add --via` (not reached over ssh), are skipped.
- `python3` (used once by the installer). The remote machines need `ss` (Linux) or `lsof` (macOS),
  which come with the OS.

## Install

```sh
git clone https://github.com/phiendp/herdr-port-forward.git
cd herdr-port-forward
./install.sh
```

The installer:

1. Copies the mod to `~/.config/herdr-app/mods/port-forward/`.
2. Clones Herdr's `main` layout to a personal layout named `main-ports`, and adds the strip and the
   link handler to it. Herdr's own layouts are read-only, so a mod can't add itself to them.
3. Checks the mod with `herdr-app check` and switches the window to `main-ports`.

Already have your own layout? Put the strip there instead:

```sh
./install.sh --layout my-layout
```

To update later, `git pull && ./install.sh`. Your `config.js` is never overwritten
(`--force-config` resets it).

## Tutorial

This walks through one session with a remote machine called `devbox`. Use your own machine name.

### 1. Start a dev server on the remote machine

Open a terminal on `devbox` in Herdr (a space on that machine) and start anything that listens on a port:

```sh
python3 -m http.server 5173 --bind 127.0.0.1
```

### 2. Watch it get forwarded

Within about 3 seconds a toast appears: **Forwarded devbox:5173**. The strip at the bottom of the
window shows the port with a blue dot. Once a machine has more than one port, the strip shows a single
`devbox 3` chip for it instead, and clicking that chip lists its ports:

![The popover for "workstation": five forwarded ports with a stop button each, and one in red because localhost:4999 is taken here](docs/images/popover.png)

On this computer:

```sh
curl -I http://localhost:5173   # HTTP/1.0 200 OK
```

### 3. Open it

Click the `:5173` chip in the strip (or its row in the machine's popover), or Cmd-click (Ctrl-click on Linux) the URL your dev server
prints, like `http://localhost:5173/`. Either opens it in your browser here.

### 4. Stop and resume

Click **stop** on a port's row in the popover (or right-click the port) to stop forwarding it. It turns
grey and stays stopped while the server runs. Click **resume** to forward it again. The machine chip
then counts only the ports still forwarded, like `devbox 2/3`. Once the remote port closes, it's forgotten.

### 5. Stop the server

Press Ctrl-C on `devbox`. The forward is removed within one scan, with a toast:
**Stopped forwarding devbox:5173**.

### 6. When a port is already taken

If something on this computer already listens on that port, say your own app on `:3000`, the remote
`:3000` is skipped. A warning toast names the program holding it, and a red `:3000` chip appears on
the strip next to the machine's chip. Problem ports always stay on the strip, never only in the popover.
Stop the local program and the forward happens on the next scan.

If two remote machines serve the same port, the one listed first in `priority` (see below) gets it.
Without a priority, the one forwarded first keeps it.

## Configuration

Edit `~/.config/herdr-app/mods/port-forward/config.js`. Saving reloads the mod live.

| Setting | Default | What it does |
|---|---|---|
| `intervalMs` | `3000` | How often each machine is scanned |
| `retryMs` | `300000` | After ssh to a machine fails, wait this long before trying it again |
| `machines` | `null` | Only these machines (names from `hc machine ls`); `null` = all connected |
| `priority` | `[]` | Who wins when two machines serve the same port, e.g. `["devbox", "laptop"]` |
| `minPort`, `maxPort` | `1024`, `32767` | Ports outside this range are ignored |
| `ignorePorts` | see file | Never forwarded |
| `ignoreProcesses` | see file | Never forwarded when the process name starts with one of these |

The defaults skip things you rarely want on `localhost` from another machine: AirPlay (5000, 7000),
Postgres (5432, 15432), Redis (6379), Raycast (7265), the Node inspector (9229), Ollama (11434, 11435),
Claude Code's IDE ports (high, ephemeral), and anything held by `ssh`, so a forward is never
forwarded a second time. Only processes owned by your user are considered.

To find what a machine is listening on before changing the lists:

```sh
hc exec --on devbox ss -ltnp                              # Linux
hc exec --on laptop lsof -nP -iTCP -sTCP:LISTEN           # macOS
```

## How it works

```mermaid
flowchart LR
  subgraph here["This computer (Herdr app)"]
    mod["port-forward mod<br/>scans every 3 s"]
    master["ssh master<br/>~/.ssh/hfwd-devbox"]
    browser["browser<br/>localhost:5173"]
  end
  subgraph devbox["devbox"]
    core["herdr-core"]
    app["dev server<br/>127.0.0.1:5173"]
  end
  mod -- "ss / lsof via hc exec" --> core
  mod -- "ssh -O forward -L 5173:localhost:5173" --> master
  browser --> master -- "one ssh connection" --> app
```

- **Detect.** Each scan lists listening ports on every connected machine through herdr-core
  (`ss -ltnp` on Linux, `lsof` on macOS) and filters them with `config.js`.
- **One ssh connection per machine.** The first forward starts a background master
  (`ssh -fNM -S ~/.ssh/hfwd-<machine>`). Ports are then added and removed on it with
  `ssh -O forward` and `ssh -O cancel`: no extra process per port.
- **Nothing to get out of sync.** A local port counts as forwarded from a machine only if the process
  listening on it is that machine's ssh master. Every scan rebuilds the picture from what is actually
  listening, so reloads, restarts and crashes can't leave stale state.

| File | What |
|---|---|
| `mod/port-forward/engine.js` | scanning, filtering, the ssh master and forwards |
| `mod/port-forward/main.js` | the poller and the status strip |
| `mod/port-forward/link.js` | the Cmd-click handler for `localhost` URLs |
| `mod/port-forward/config.js` | settings |
| `scripts/add-strip.py` | adds the strip and link handler to a layout |

## Troubleshooting

**No strip at the bottom.** You're on a layout without it. Press Ctrl-Shift-L until `main-ports`
shows, or run `./install.sh` again. `herdr-app status` lists mod errors.

**A port isn't forwarded and there's no toast.** It's filtered out: check its port and process name
against `config.js` with the commands above. Cmd-click its URL to forward it anyway.

**"Can't forward devbox:…", or a red chip like `devbox 3 · 3 failed` (click it: "retrying in 5 min").**
The ssh connection failed.
Run `ssh -o BatchMode=yes <user>@devbox true` and fix what it says. The mod tries that machine
again every 5 minutes (`retryMs`); Cmd-click a URL from it to retry right away.

**Tailscale SSH asks for a browser check.** Then ssh waits for the browser instead of failing.
Run `ssh <user>@devbox` once in a terminal and approve the check.

**See or close tunnels by hand:**

```sh
ssh -S ~/.ssh/hfwd-devbox -O check x     # is the master running? (x: any host name)
ssh -S ~/.ssh/hfwd-devbox -O exit x      # close it and every forward on it
```

## Uninstall

```sh
./uninstall.sh                  # remove the mod, close all tunnels, switch back to "main"
./uninstall.sh --keep-tunnels   # leave open tunnels running
```

The `main-ports` layout stays. Delete `~/.config/herdr-app/layouts/main-ports.json` if you don't want it.

## Limitations

- New ports are only detected while the Herdr app is open.
- The same port number is always used on both ends. Conflicts are skipped, never remapped.
- Only TCP ports reachable as `localhost` on the remote machine are forwarded (bound to loopback or
  all interfaces).
- A machine that needs a prompt (password, Tailscale check) is retried every 5 minutes, and each
  try can hold up the scan for up to 20 seconds.
- macOS and Linux only, for this computer and the remote machines.

## License

MIT. See [LICENSE](LICENSE).
