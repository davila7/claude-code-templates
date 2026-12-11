#!/usr/bin/env python3
"""Read-only inventory of a Claude Managed Agents account.

Calls only `list` endpoints and writes inventory.json to a temp directory
outside any git repository. The inventory holds every agent's system prompt in
plain text, so it must never be written into a project.

Usage:
    python3 collect.py [--out-dir DIR]

The API key is read from ANTHROPIC_API_KEY. It is never printed or stored.
"""
import argparse
import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

# (inventory key, attribute on client.beta, keyword arguments for list())
RESOURCES = [
    ("agents", "agents", {"include_archived": True, "limit": 100}),
    ("environments", "environments", {"include_archived": True, "limit": 100}),
    ("sessions", "sessions", {"include_archived": True, "limit": 100}),
    ("vaults", "vaults", {"include_archived": True, "limit": 100}),
    ("files", "files", {"limit": 100}),
    ("skills", "skills", {"limit": 100}),
    ("memory_stores", "memory_stores", {"include_archived": True, "limit": 100}),
    ("deployments", "deployments", {"include_archived": True, "limit": 100}),
]

SKIPPED = {"webhooks": "client.beta.webhooks has no list method in the SDK"}


def inside_git_repo(path: Path) -> bool:
    path = path.resolve()
    return any((p / ".git").exists() for p in [path, *path.parents])


def describe_error(exc: Exception) -> str:
    """Class name and HTTP status only: error bodies can carry account details."""
    status = getattr(exc, "status_code", None)
    return f"{type(exc).__name__}" + (f" (HTTP {status})" if status else "")


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--out-dir",
        help="directory for inventory.json (default: a new private temp directory). "
        "Must be outside any git repository.",
    )
    args = parser.parse_args()

    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ANTHROPIC_API_KEY is not set in the environment.", file=sys.stderr)
        return 2

    try:
        import anthropic
    except ImportError:
        print('The anthropic package is missing: pip install "anthropic>=2.19"', file=sys.stderr)
        return 2

    if args.out_dir:
        out_dir = Path(args.out_dir).expanduser()
        if inside_git_repo(out_dir):
            print(
                f"Refusing to write the inventory inside a git repository: {out_dir}\n"
                "It contains system prompts in plain text. Choose a directory outside any repo.",
                file=sys.stderr,
            )
            return 2
        if not out_dir.exists():  # tighten only a directory this script creates
            out_dir.mkdir(parents=True, mode=0o700)
    else:
        out_dir = Path(tempfile.mkdtemp(prefix="cma-orphaned-resources-"))
        if inside_git_repo(out_dir):
            print(f"The temp directory is inside a git repository: {out_dir}. Pass --out-dir.", file=sys.stderr)
            return 2

    out_path = out_dir / "inventory.json"
    inventory = {
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "sdk_version": getattr(anthropic, "__version__", "unknown"),
        "resources": {},
        "errors": {},
        "skipped": dict(SKIPPED),
    }

    try:
        beta = anthropic.Anthropic().beta
        for key, attr, kwargs in RESOURCES:
            items = []
            try:
                # Iterating a list result auto-paginates.
                for item in getattr(beta, attr).list(**kwargs):
                    items.append(item.model_dump(mode="json"))
                inventory["resources"][key] = items
                print(f"{key}: {len(items)}")
            except Exception as exc:  # one failing type must not lose the rest
                inventory["errors"][key] = describe_error(exc)
                if items:
                    inventory["resources"][key] = items
                    inventory["errors"][key] += f"; partial list of {len(items)} kept"
                print(f"{key}: FAILED ({inventory['errors'][key]})")
    finally:
        fd = os.open(out_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.fchmod(fd, 0o600)  # also when the file already existed with wider permissions
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(inventory, fh, indent=1)
        print(f"\nInventory written to {out_path}")
        print("It contains system prompts in plain text: keep it out of any repository.")

    return 1 if inventory["errors"] else 0


if __name__ == "__main__":
    sys.exit(main())
