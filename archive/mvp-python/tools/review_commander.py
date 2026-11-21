"""Serve the offline commander review workspace on loopback only."""

import argparse
import ast
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "tools" / "commander_review"
UPSTREAM = (
    "src/parser/acmi.js", "src/chunk/decompress.js", "src/replay.js",
    "src/player.js", "vendor/fflate.js",
)
ASSETS = {
    "index.html": "text/html", "style.css": "text/css", "land.json": "application/json",
    **dict.fromkeys(("app.js", "chart.js", "data.js", "acmi-worker.js"), "text/javascript"),
}
INPUTS = {
    "recording": (".acmi", ".zip", ".gz", ".txt"),
    "trace": (".jsonl",),
    "events": (".html", ".htm"),
    "session": (".html", ".htm"),
    "prompt": (".txt", ".md"),
}


def reference_prompt():
    source = ROOT / "src/sea_power_ai/terra_provider.py"
    for node in ast.parse(source.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "INSTRUCTIONS" for target in node.targets
        ):
            return ast.literal_eval(node.value)
    raise ValueError("Terra instructions not found in this checkout")


def review_routes(args):
    if not all(math.isfinite(offset) for offset in (args.terra_offset, args.game_offset)):
        raise ValueError("clock offsets must be finite seconds")
    routes = {f"/{name}": (mime, APP / name) for name, mime in ASSETS.items()}
    routes["/"] = routes["/index.html"]
    for name in UPSTREAM:
        path = args.viewer / name
        if not path.is_file():
            raise ValueError(f"ACMI Viewer checkout missing {name}; pass --viewer to locate it")
        routes[f"/acmi-viewer/{name}"] = ("text/javascript", path)
    config = {"title": args.title, "terraOffset": args.terra_offset, "gameOffset": args.game_offset}
    for role, suffixes in INPUTS.items():
        path = getattr(args, role)
        if path is None:
            continue
        if not path.is_file() or path.name.startswith(".") or path.suffix.lower() not in suffixes:
            raise ValueError(f"--{role} must be a readable {' / '.join(suffixes)} file")
        url = f"/input/{role}"
        routes[url] = ("application/octet-stream", path)
        config[role] = {"url": url, "name": path.name}
    if args.reference_prompt:
        url = "/input/prompt"
        routes[url] = ("text/plain", reference_prompt().encode("utf-8"))
        config["prompt"] = {"url": url, "name": "Terra instructions from this checkout", "reference": True}
    routes["/config.json"] = ("application/json", json.dumps(config).encode("utf-8"))
    return routes


class ReviewHandler(BaseHTTPRequestHandler):
    def __init__(self, *args, routes, **kwargs):
        self.routes = routes
        super().__init__(*args, **kwargs)

    def do_GET(self):
        port = self.server.server_port
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            self.send_error(403)
            return
        route = self.routes.get(self.path)
        if route is None:
            self.send_error(404)
            return
        mime, body = route
        try:
            if isinstance(body, Path):
                with body.open("rb") as stream:
                    self.send_headers(mime, body.stat().st_size)
                    shutil.copyfileobj(stream, self.wfile)
            else:
                self.send_headers(mime, len(body))
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except FileNotFoundError:
            self.send_error(404)

    def send_headers(self, mime, size):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        self.end_headers()

    def log_message(self, *_):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--viewer", type=Path, default=ROOT.parents[2] / "acmi-viewer.github.io",
                        help="Path to the ACMI Viewer checkout")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--title")
    for role in INPUTS:
        if role != "prompt":
            parser.add_argument(f"--{role}", type=Path)
    prompts = parser.add_mutually_exclusive_group()
    prompts.add_argument("--prompt", type=Path)
    prompts.add_argument("--reference-prompt", action="store_true", help="Show this checkout's prompt, not a historical capture")
    parser.add_argument("--terra-offset", type=float, default=0, help="Seconds to add to Terra simulation times")
    parser.add_argument("--game-offset", type=float, default=0, help="Seconds to add to native event simulation times")
    args = parser.parse_args()
    try:
        routes = review_routes(args)
        with ThreadingHTTPServer(("127.0.0.1", args.port), partial(ReviewHandler, routes=routes)) as server:
            print(f"Commander Replay: http://127.0.0.1:{server.server_port}", flush=True)
            server.serve_forever()
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
