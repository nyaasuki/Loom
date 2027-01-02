"""Stand-ins for the services Loom calls: a mail server and a web server that remember what they receive.

The proxy must be able to reach this machine. Set LOOM_TEST_HOST when it runs in a container.
"""

import json
import os
import socketserver
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from email import message_from_bytes, policy
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = os.getenv("LOOM_TEST_HOST", "127.0.0.1")


@contextmanager
def _running(server: socketserver.TCPServer) -> Iterator[int]:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield server.server_address[1]
    finally:
        server.shutdown()
        server.server_close()


@contextmanager
def mail_server() -> Iterator[tuple[int, list[EmailMessage]]]:
    """Speaks just enough SMTP for smtplib, without encryption or a password."""
    received: list[EmailMessage] = []

    class Session(socketserver.StreamRequestHandler):
        def handle(self) -> None:
            self.wfile.write(b"220 test\r\n")
            for line in self.rfile:
                command = line[:4].upper()
                if command == b"DATA":
                    self.wfile.write(b"354 go on\r\n")
                    lines = iter(self.rfile.readline, b".\r\n")
                    received.append(message_from_bytes(b"".join(lines), policy=policy.default))
                self.wfile.write(b"221 bye\r\n" if command == b"QUIT" else b"250 ok\r\n")
                if command == b"QUIT":
                    return

    with _running(socketserver.ThreadingTCPServer(("0.0.0.0", 0), Session)) as port:  # noqa: S104
        yield port, received


@contextmanager
def web_server(
    answer: Callable[[str, str, bytes], object] = lambda *_: {}, port: int = 0
) -> Iterator[tuple[str, list[dict]]]:
    """An answer in bytes is sent as a stream of events, and any other as JSON."""
    received: list[dict] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            body = self.rfile.read(int(self.headers["Content-Length"] or 0))
            received.append({"path": self.path, "headers": dict(self.headers), "body": body})
            said = answer(self.command, self.path, body)
            reply = said if isinstance(said, bytes) else json.dumps(said).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream" if isinstance(said, bytes) else "application/json")
            self.send_header("Content-Length", str(len(reply)))
            self.end_headers()
            self.wfile.write(reply)

        do_GET = do_POST

        def log_message(self, *_: object) -> None: ...

    with _running(ThreadingHTTPServer(("0.0.0.0", port), Handler)) as chosen:  # noqa: S104
        yield f"http://{HOST}:{chosen}", received
