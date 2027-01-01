import runpy
from pathlib import Path
from typing import Final

SCRIPTS: Final = Path(__file__).resolve().parents[2] / "scripts"


def write(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(text)
    return root


def test_only_our_changes_reach_the_installed_package(tmp_path: Path) -> None:
    source: Final = write(
        tmp_path / "upstream",
        {
            "pyproject.toml": '[tool.maturin]\nexclude = ["litellm/ui/**", { path = "litellm/rust" }]',
            "litellm/same.py": "A = 1\n",
            "litellm/edited.py": "A = 2\n",
            "litellm/added/new.py": "A = 3\n",
            "litellm/ui/page.py": "",
            "litellm/rust/build.py": "",
        },
    )
    installed: Final = write(
        tmp_path / "installed",
        {"same.py": "A = 1\n", "edited.py": "A = 1\n", "gone.py": "", "ui/server.py": "", "_rust.abi3.so": "binary"},
    )
    apply: Final = runpy.run_path(str(SCRIPTS / "apply_upstream.py"))["apply"]
    assert apply(source, installed) == ("changed added/new.py", "changed edited.py", "removed gone.py")
    assert (installed / "edited.py").read_text() == "A = 2\n"
    assert (installed / "_rust.abi3.so").exists()
    assert (installed / "ui/server.py").exists()
    assert apply(source, installed) == ()


def test_patches_are_read_from_the_table() -> None:
    listed: Final = runpy.run_path(str(SCRIPTS / "upstream.py"))["listed_patches"]
    assert listed("| 文件 | 改动 |\n| --- | --- |\n| `litellm/a.py` | `b.py` |\n") == {"litellm/a.py"}
