"""Compares and updates the LiteLLM source in upstream/. LITELLM_VERSION in deploy/Dockerfile names its release.

python scripts/upstream.py check            fails when PATCHES.md does not match the files changed in upstream/
python scripts/upstream.py sync v1.117.0    merges another release into upstream/ and keeps our changes
"""

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Final

ROOT: Final = Path(__file__).resolve().parents[1]
DOCKERFILE: Final = ROOT / "deploy/Dockerfile"
PATCHES: Final = ROOT / "PATCHES.md"
SOURCE: Final = "https://github.com/BerriAI/litellm.git"
VERSION_LINE: Final = re.compile(r"^(ARG LITELLM_VERSION=)(\S+)$", flags=re.MULTILINE)
# The image starts from the official one and takes only the Python package from upstream/.
NOT_IN_IMAGE: Final = ("rust", "proxy-extras", "enterprise", "ui", "deploy", "cli", "runtime")


def git(*args: str, accept: tuple[int, ...] = (0,), env: dict[str, str] | None = None) -> str:
    result: Final = subprocess.run(("git", *args), cwd=ROOT, env=env, capture_output=True, text=True)
    if result.returncode not in accept:
        sys.exit(f"git {' '.join(args)} failed:\n{result.stderr}")
    return result.stdout.strip()


def base_version() -> str:
    found: Final = VERSION_LINE.search(DOCKERFILE.read_text(encoding="utf-8"))
    if found is None:
        sys.exit("deploy/Dockerfile has no LITELLM_VERSION")
    return found[2]


def fetched(version: str) -> str:
    """Kept apart from refs/tags, so LiteLLM's releases do not mix with ours."""
    ref: Final = f"refs/upstream/{version}"
    git("fetch", "--quiet", "--depth", "1", SOURCE, f"+refs/tags/{version}:{ref}")
    return ref


def listed_patches(text: str) -> frozenset[str]:
    return frozenset(re.findall(r"^\| `([^`]+)` \|", text, flags=re.MULTILINE))


def check() -> int:
    base: Final = fetched(base_version())
    changed: Final = frozenset(git("diff", "--name-only", base, "HEAD:upstream").splitlines())
    listed: Final = listed_patches(PATCHES.read_text(encoding="utf-8"))
    for path in sorted(changed - listed):
        print(f"upstream/{path} differs from {base_version()} but is not listed in PATCHES.md")
    for path in sorted(listed - changed):
        print(f"upstream/{path} is listed in PATCHES.md but does not differ from {base_version()}")
    for path in sorted(changed):
        if path.startswith(tuple(f"litellm/{name}/" for name in NOT_IN_IMAGE)):
            print(f"Note: upstream/{path} has no effect on the image, see docs/development.md")
    return 1 if changed != listed else 0


def sync(version: str) -> int:
    if git("status", "--porcelain"):
        sys.exit("Commit or stash your changes first")
    base: Final = fetched(base_version())
    target: Final = fetched(version)
    ours: Final = git("commit-tree", "HEAD:upstream", "-p", base, "-m", "upstream/ with our changes")
    merged, *conflicts = git(
        "merge-tree",
        "--write-tree",
        "--name-only",
        "--no-messages",
        f"--merge-base={base}",
        ours,
        target,
        accept=(0, 1),
    ).splitlines()
    with tempfile.TemporaryDirectory() as scratch:
        index: Final = {**os.environ, "GIT_INDEX_FILE": str(Path(scratch) / "index")}
        git("read-tree", "HEAD", env=index)
        git("rm", "-r", "-q", "--cached", "upstream", env=index)
        git("read-tree", "--prefix=upstream/", merged, env=index)
        tree: Final = git("write-tree", env=index)
    git("read-tree", "-m", "-u", "HEAD", tree)
    DOCKERFILE.write_text(
        VERSION_LINE.sub(rf"\g<1>{version}", DOCKERFILE.read_text(encoding="utf-8")), encoding="utf-8"
    )
    print(f"upstream/ is now based on {version}. Review the changes, run the tests, then commit.")
    for path in conflicts:
        print(f"Conflict: upstream/{path}")
    return 1 if conflicts else 0


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["check"]:
            sys.exit(check())
        case ["sync", wanted]:
            sys.exit(sync(wanted))
        case _:
            sys.exit(__doc__)
