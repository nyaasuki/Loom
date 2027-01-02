"""The console's files, served without a proxy. Starlette hands over paths with the system's own separator."""

import gzip
from pathlib import Path

from starlette.applications import Starlette
from starlette.routing import Mount
from starlette.testclient import TestClient

from loom_server.console import CONSOLE_PATH, ConsoleFiles


def _client(directory: Path) -> TestClient:
    assets = directory / "assets"
    assets.mkdir()
    (directory / "index.html").write_text("<title>Loom</title>", encoding="utf-8")
    (assets / "index.js").write_text("loom()", encoding="utf-8")
    (assets / "index.js.gz").write_bytes(gzip.compress(b"loom()"))
    console = Mount(CONSOLE_PATH, ConsoleFiles(directory=directory, html=True))
    return TestClient(Starlette(routes=[console]), base_url=f"http://testserver{CONSOLE_PATH}")


def test_a_compressed_asset_says_so(tmp_path: Path) -> None:
    asset = _client(tmp_path).get("assets/index.js", headers={"accept-encoding": "gzip"})
    assert asset.headers["content-encoding"] == "gzip"
    assert asset.headers["content-type"] == "text/javascript; charset=utf-8"
    assert "immutable" in asset.headers["cache-control"]
    assert asset.text == "loom()"


def test_only_pages_fall_back_to_the_console(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert client.get("admin/channels").text == "<title>Loom</title>"
    assert client.get("assets/gone.js").status_code == 404
