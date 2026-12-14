"""Check the local launcher's MIME handling for browser JavaScript modules."""
from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import mimetypes
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from serve import DIST, WorkspaceHandler


def main():
    # Reproduce an OS MIME registry that has unsuitable module defaults.
    for suffix in (".js", ".mjs"):
        mimetypes.add_type("application/octet-stream", suffix)
    handler = partial(WorkspaceHandler, directory=str(DIST))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            client = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            for path, media_type in (
                ("/", "text/html"),
                ("/app.js", "text/javascript"),
                ("/vendor/katex.js", "text/javascript"),
                ("/vendor/js-yaml.js", "text/javascript"),
                ("/interface.css", "text/css"),
                ("/site-config.json", "application/json"),
            ):
                client.request("GET", path)
                reply = client.getresponse()
                assert reply.status == 200, (path, reply.status)
                assert reply.headers.get_content_type() == media_type, (path, reply.headers)
                assert reply.headers["Cache-Control"] == "no-store", path
                reply.read()
            client.close()
        finally:
            server.shutdown()
            worker.join()
    print("Local startup assets pass with a simulated incorrect OS MIME registry.")


def verify_ranges():
    length = int(24.5 * 1024 * 1024)
    with TemporaryDirectory() as folder:
        file = Path(folder) / "report.pdf"
        with file.open("wb") as fixture:
            fixture.write(b"%PDF-1.7\n")
            fixture.truncate(length)
            fixture.seek(length - 5)
            fixture.write(b"%%EOF")
        handler = partial(WorkspaceHandler, directory=folder)
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                client = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                client.request("GET", "/report.pdf", headers={"Range": "bytes=0-1023"})
                reply = client.getresponse()
                assert reply.status == 206
                assert reply.getheader("Content-Range") == f"bytes 0-1023/{length}"
                assert reply.read() == b"%PDF-1.7\n" + bytes(1015)
                client.request("GET", "/report.pdf", headers={"Range": "bytes=-5"})
                reply = client.getresponse()
                assert reply.status == 206 and reply.read() == b"%%EOF"
                client.request("GET", "/report.pdf", headers={"Range": f"bytes={length}-"})
                reply = client.getresponse()
                assert reply.status == 416
                assert reply.getheader("Content-Range") == f"bytes */{length}"
                assert reply.read() == b""
                client.request("HEAD", "/report.pdf")
                reply = client.getresponse()
                assert reply.status == 200 and reply.getheader("Accept-Ranges") == "bytes"
                assert int(reply.getheader("Content-Length")) == length
                assert reply.read() == b""
                client.close()
            finally:
                server.shutdown()
                worker.join()
    print("Local 24.5 MiB PDF partial requests, suffix ranges and HEAD passed.")


if __name__ == "__main__":
    main()
    verify_ranges()
