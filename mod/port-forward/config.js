// Edit freely: saving reloads the mod.
// install.sh never overwrites this file once it exists, so your changes survive updates.
export const config = {
  // How often each machine is scanned for listening ports.
  intervalMs: 3000,

  // After ssh to a machine fails (no key, a password or browser prompt), wait this long
  // before trying it again, so one unreachable machine doesn't slow every scan.
  retryMs: 5 * 60 * 1000,

  // Only these machines (names from `hc machine ls`); null = every connected machine.
  machines: null,

  // When two machines listen on the same port, the first here gets localhost:<port>
  // (the other is skipped with a warning). A port already forwarded keeps its machine.
  // Machines not listed come after, in name order. Example: ["devbox", "laptop"]
  priority: [],

  // Ports outside this range are ignored. Above 32767 is where Claude Code IDE
  // ports, rapportd, the Ollama app and other ephemeral listeners live.
  minPort: 1024,
  maxPort: 32767,

  // Never forwarded, whatever owns them.
  ignorePorts: [
    5000, 7000, // macOS AirPlay receiver (ControlCenter)
    5432, 15432, // postgres (local, docker)
    6379, // redis
    7265, // Raycast backend
    9229, // node inspector
    11434, 11435, // ollama
  ],

  // Never forwarded when the listening process name starts with one of these.
  // lsof cuts names to 9 chars and ss to 15, so match on prefixes.
  // ssh is here so a forward made by another machine is never forwarded again.
  ignoreProcesses: [
    "ssh", "sshd", "claude", "ControlCe", "rapportd", "Raycast", "ollama", "Ollama",
    "postgres", "redis-ser", "com.docke", "logioptio",
  ],
};
