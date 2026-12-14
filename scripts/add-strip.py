#!/usr/bin/env python3
"""Add the port-forward strip and link handler to a Herdr layout file, in place.

Usage: add-strip.py <layout.json>

Puts a 28 px `ports` block at the bottom of the layout's `work` column and adds
"port-forward" to the root's `link_handlers`. Safe to run again: it changes nothing
that is already there. Exits non-zero if the layout has no `work` column.
"""
import json
import sys

STRIP = {"id": "ports", "type": "block", "size": {"px": 28}, "content": {"mod": "port-forward"}}


def find(node, node_id):
    if isinstance(node, dict):
        if node.get("id") == node_id:
            return node
        for child in node.get("children", []):
            hit = find(child, node_id)
            if hit:
                return hit
    return None


def main(path):
    with open(path) as f:
        layout = json.load(f)

    changed = False
    if not find(layout, "ports"):
        work = find(layout, "work")
        if not work or "children" not in work:
            sys.exit(f"{path}: no 'work' column to put the strip in; add a block with "
                     f'"content": {{"mod": "port-forward"}} by hand')
        work["children"].append(STRIP)
        changed = True

    handlers = layout.setdefault("link_handlers", [])
    if "port-forward" not in handlers:
        handlers.append("port-forward")
        changed = True

    if changed:
        with open(path, "w") as f:
            json.dump(layout, f, indent=2)
            f.write("\n")
    print(f"layout {'updated' if changed else 'already has the strip'}: {path}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
