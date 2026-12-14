"""Serve the static workspace locally with explicit MIME types."""
from argparse import ArgumentParser
from email.utils import formatdate
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import os

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
REVIEW = ROOT / ".vault-review"
BYTE_RANGE = re.compile(r"bytes=(\d*)-(\d*)\Z", re.ASCII)


class WorkspaceHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
        ".pdf": "application/pdf",
    }
    partial_length = None

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_head(self):
        self.partial_length = None
        filename = Path(self.translate_path(self.path))
        if not filename.is_file() or self.path.endswith("/"):
            return super().send_head()

        try:
            file = filename.open("rb")
        except OSError:
            self.send_error(404, "File not found")
            return None
        try:
            stat = os.fstat(file.fileno())
            size = stat.st_size
            modified = formatdate(stat.st_mtime, usegmt=True)
            range_header = self.headers.get("Range", "")
            if self.headers.get("If-Range") not in (None, modified):
                range_header = ""
            match = BYTE_RANGE.fullmatch(range_header) if len(range_header) < 80 else None
            if match and any(match.groups()):
                first, last = match.groups()
                if first:
                    start = int(first)
                    end = min(int(last), size - 1) if last else size - 1
                else:
                    start, end = max(0, size - int(last)), size - 1
                if start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.send_header("Accept-Ranges", "bytes")
                    self.end_headers()
                    file.close()
                    return None
                self.partial_length = end - start + 1
                file.seek(start)
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            else:
                self.send_response(200)
            self.send_header("Content-Type", self.guess_type(str(filename)))
            self.send_header("Content-Length", str(self.partial_length if self.partial_length is not None else size))
            self.send_header("Last-Modified", modified)
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            return file
        except BaseException:
            file.close()
            raise

    def copyfile(self, source, outputfile):
        remaining = self.partial_length
        if remaining is None:
            return super().copyfile(source, outputfile)
        while remaining > 0:
            chunk = source.read(min(remaining, 64 * 1024))
            if not chunk:
                break
            outputfile.write(chunk)
            remaining -= len(chunk)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=8000)
    parser.add_argument("--review", action="store_true", help="Serve the local release report and candidate")
    args = parser.parse_args()
    folder = REVIEW if args.review else DIST
    if not (folder / "index.html").is_file():
        parser.error("Run npm run review first." if args.review else "Run npm run build first.")
    handler = partial(WorkspaceHandler, directory=str(folder))
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"Vault Template at http://localhost:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
