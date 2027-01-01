"""Brings our changes to LiteLLM's Python code into the LiteLLM installed in this environment.

python scripts/apply_upstream.py upstream

Files that equal the installed ones are left alone, so without changes this does nothing. The Rust extension and the
installed dependencies stay as released.
"""

import filecmp
import importlib.util
import py_compile
import shutil
import sys
import tomllib
from pathlib import Path
from typing import Final

# Left out of LiteLLM's wheel by its build scripts rather than by its pyproject.toml.
ALSO_UNPACKAGED: Final = (
    "litellm/cli",
    "litellm/proxy/_new_new_secret_config.yaml",
    "litellm/proxy/_new_secret_config.yaml",
    "litellm/proxy/_super_secret_config.yaml",
)


def unpackaged(pyproject: Path) -> tuple[Path, ...]:
    entries: Final = tomllib.loads(pyproject.read_text(encoding="utf-8"))["tool"]["maturin"]["exclude"]
    paths: Final = (entry["path"] if isinstance(entry, dict) else entry for entry in entries)
    return tuple(Path(path.removesuffix("/**")) for path in (*paths, *ALSO_UNPACKAGED) if not path.startswith("**"))


def apply(source: Path, installed: Path) -> tuple[str, ...]:
    skipped: Final = unpackaged(source / "pyproject.toml")

    def packaged(name: Path) -> bool:
        return "__pycache__" not in name.parts and not any(("litellm" / name).is_relative_to(skip) for skip in skipped)

    found: Final = ((path.relative_to(source / "litellm"), path) for path in (source / "litellm").rglob("*"))
    files: Final = {name: path for name, path in found if path.is_file() and packaged(name)}
    changed: Final = [
        name
        for name, path in files.items()
        if not (installed / name).is_file() or not filecmp.cmp(path, installed / name, shallow=False)
    ]
    # The official image adds folders that the wheel leaves out, such as enterprise/. Those are not ours to remove.
    present: Final = (path.relative_to(installed) for path in installed.rglob("*.py"))
    removed: Final = [name for name in present if packaged(name) and name not in files]
    for name in changed:
        (installed / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(files[name], installed / name)
        if name.suffix == ".py":
            py_compile.compile(str(installed / name), doraise=True)
    for name in removed:
        (installed / name).unlink()
    return (*(f"changed {name}" for name in sorted(changed)), *(f"removed {name}" for name in sorted(removed)))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    package: Final = importlib.util.find_spec("litellm")
    if package is None or package.origin is None:
        sys.exit("LiteLLM is not installed in this environment")
    print("\n".join(apply(Path(sys.argv[1]), Path(package.origin).parent)) or "LiteLLM is unchanged")
