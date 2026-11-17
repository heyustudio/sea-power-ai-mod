"""Guarded, optional GNOME/Linux scenario-menu replay. No game API, model, install or launch.

Templates are local captured UI data and MUST stay ignored, not in Git/releases. The recipe is
operator-authored from verified interactions, never model output. Input requires explicit --live.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import struct
import time
from urllib.parse import unquote, urlparse
import uuid

SERVICE = "dev.avifenesh.ComputerUseLinux.WindowControl"
OBJECT = "/dev/avifenesh/ComputerUseLinux/WindowControl"


class UiRefused(RuntimeError):
    pass


class GnomeGameWindow:
    def __init__(self):
        # Optional desktop dependencies, not runtime requirements for the commander/service/CI.
        from gi.repository import Gio, GLib
        self.Gio, self.GLib = Gio, GLib
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.pid = None

    def call(self, method, parameters=None):
        return self.bus.call_sync(SERVICE, OBJECT, SERVICE, method, parameters, None,
                                  self.Gio.DBusCallFlags.NONE, 5000, None).unpack()

    def window(self, activate=False):
        windows = json.loads(self.call("ListWindows")[0])
        matches = [w for w in windows if w.get("title") == "Sea Power" and w.get("wm_class") == "steam_app_1286220"]
        if len(matches) != 1:
            raise UiRefused("exactly_one_game_window_required")
        window = matches[0]
        if self.pid is not None and window["pid"] != self.pid:
            raise UiRefused("game_process_changed")
        if (Path("/proc") / str(window["pid"]) / "comm").read_text().strip() != "Sea Power.exe":
            raise UiRefused("game_process_identity_failed")
        self.pid = window["pid"]
        if activate and not window["focused"]:
            ok, _ = self.call("ActivateWindow", self.GLib.Variant("(t)", (window["window_id"],)))
            if not ok:
                raise UiRefused("could_not_focus_game")
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                current = self.window()
                if current["focused"]:
                    return current
                time.sleep(0.05)
            raise UiRefused("game_focus_unverified")
        return window

    def monitors(self):
        values = json.loads(self.call("GetMonitorLayout")[0])
        if len(values) != 1 or values[0]["x"] != 0 or values[0]["y"] != 0:
            raise UiRefused("current_runner_requires_one_origin_monitor")
        return values[0]

    def capture(self):
        from PIL import Image
        window = self.window(activate=True); monitor = self.monitors(); answer = {}; loop = self.GLib.MainLoop()
        def response(connection, sender, path, interface, signal, parameters):
            if path == answer.get("request"):
                code, values = parameters.unpack(); answer.update(code=code, values=values); loop.quit()
        subscription = self.bus.signal_subscribe(None, "org.freedesktop.portal.Request", "Response", None, None,
                                                 self.Gio.DBusSignalFlags.NONE, response)
        timeout = self.GLib.timeout_add_seconds(10, lambda: (loop.quit(), False)[1])
        try:
            token = "spai_" + uuid.uuid4().hex
            answer["request"] = "/org/freedesktop/portal/desktop/request/" + self.bus.get_unique_name()[1:].replace(".", "_") + "/" + token
            options = {"interactive": self.GLib.Variant("b", False), "handle_token": self.GLib.Variant("s", token)}
            actual_request = self.bus.call_sync("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
                "org.freedesktop.portal.Screenshot", "Screenshot", self.GLib.Variant("(sa{sv})", ("", options)),
                self.GLib.VariantType("(o)"), self.Gio.DBusCallFlags.NONE, 5000, None).unpack()[0]
            answer["request"] = actual_request
            if "code" not in answer: loop.run()
            if answer.get("code") != 0:
                raise UiRefused("screenshot_not_available_or_not_consented")
            uri = urlparse(answer["values"]["uri"])
            if uri.scheme != "file" or uri.netloc:
                raise UiRefused("unexpected_screenshot_uri")
            with Image.open(unquote(uri.path)) as screen:
                sx, sy = screen.width / monitor["width"], screen.height / monitor["height"]
                if abs(sx - sy) > 0.02:
                    raise UiRefused("nonuniform_desktop_scaling")
                b = window["bounds"]
                box = tuple(round(v) for v in (b["x"] * sx, b["y"] * sy, (b["x"] + b["width"]) * sx, (b["y"] + b["height"]) * sy))
                if box[0] < 0 or box[1] < 0 or box[2] > screen.width or box[3] > screen.height:
                    raise UiRefused("game_window_off_screen")
                image = screen.crop(box).convert("RGB")
            return image, window
        finally:
            self.bus.signal_unsubscribe(subscription)
            if "code" in answer:
                self.GLib.source_remove(timeout)


class AbsoluteInput:
    """Existing /dev/uinput permission only. No package install, daemon, unsafe GNOME Eval or XWayland coordinate fallback."""
    def __init__(self, desktop):
        import fcntl
        self.fcntl = fcntl
        self.desktop = desktop
        self.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        try:
            for event in (1, 2, 3): fcntl.ioctl(self.fd, 0x40045564, event)
            for key in [0x110, 29, 42, 56, 62, 28, 1, 14, 57, *range(2, 54)]: fcntl.ioctl(self.fd, 0x40045565, key)
            fcntl.ioctl(self.fd, 0x40045566, 8)
            for axis in (0, 1): fcntl.ioctl(self.fd, 0x40045567, axis)
            fcntl.ioctl(self.fd, 0x4004556e, 0)
            maximum = [0] * 64; maximum[0] = maximum[1] = 65535
            device = struct.pack("80sHHHHI", b"SeaPowerAI guarded scenario UI", 3, 0x1209, 0x5350, 1, 0)
            device += struct.pack("64i", *maximum) + bytes(64 * 4 * 3)
            os.write(self.fd, device); fcntl.ioctl(self.fd, 0x5501)
            time.sleep(0.3)  # Kernel/compositor device registration, not a UI-state assumption.
        except BaseException:
            os.close(self.fd); raise

    def event(self, kind, code, value):
        os.write(self.fd, struct.pack("llHHi", 0, 0, kind, code, value))

    def sync(self): self.event(0, 0, 0)

    def point(self, x, y):
        window = self.desktop.window(activate=True); monitor = self.desktop.monitors(); b = window["bounds"]
        if not 0 <= x <= 1 or not 0 <= y <= 1: raise UiRefused("point_outside_window")
        self.event(3, 0, round((b["x"] + x * b["width"]) / monitor["width"] * 65535))
        self.event(3, 1, round((b["y"] + y * b["height"]) / monitor["height"] * 65535)); self.sync()

    def click(self, x, y):
        self.point(x, y); self.desktop.window(activate=True)
        self.event(1, 0x110, 1); self.sync(); time.sleep(0.06); self.event(1, 0x110, 0); self.sync()

    def key(self, name):
        self.desktop.window(activate=True)
        keys = {"escape": [1], "enter": [28], "tab": [15], "alt+f4": [56, 62], "ctrl+a": [29, 30], "backspace": [14]}
        if name not in keys: raise UiRefused("key_not_allowlisted")
        for code in keys[name]: self.event(1, code, 1)
        self.sync(); time.sleep(0.06)
        for code in reversed(keys[name]): self.event(1, code, 0)
        self.sync()

    def scroll(self, point, notches):
        if type(notches) is not int or not 1 <= abs(notches) <= 10: raise UiRefused("bounded_scroll_required")
        self.point(*point)
        for _ in range(abs(notches)):
            self.event(2, 8, 1 if notches > 0 else -1); self.sync(); time.sleep(0.06)

    def close(self):
        if self.fd is not None:
            self.fcntl.ioctl(self.fd, 0x5502); os.close(self.fd); self.fd = None


def matches(image, reference, anchors, threshold=0.07):
    from PIL import ImageChops, ImageStat, ImageFilter
    if not anchors or len(anchors) > 8: raise UiRefused("bounded_anchor_list_required")
    if abs(image.width / image.height - reference.width / reference.height) > 0.03: return False
    current = image.resize(reference.size)
    for rect in anchors:
        if len(rect) != 4 or any(type(v) not in (int, float) or not 0 <= v <= 1 for v in rect) or rect[2] <= rect[0] or rect[3] <= rect[1]:
            raise UiRefused("invalid_anchor")
        box = tuple(round(v * (reference.width if i % 2 == 0 else reference.height)) for i, v in enumerate(rect))
        left, right = current.crop(box), reference.crop(box)
        difference = ImageStat.Stat(ImageChops.difference(left, right))
        if sum(difference.mean) / (3 * 255) > threshold: return False
        # A mostly-flat dark panel must not let two different small text labels match
        # merely because their backgrounds dominate mean error. Compare text/edge support,
        # allowing one pixel of antialias/capture drift but not missing/different words.
        a = left.convert("L").filter(ImageFilter.FIND_EDGES).point(lambda v: 255 if v >= 64 else 0)
        b = right.convert("L").filter(ImageFilter.FIND_EDGES).point(lambda v: 255 if v >= 64 else 0)
        features = ImageStat.Stat(b).sum[0]
        if features >= 255 * 20:
            missing = ImageChops.multiply(b, ImageChops.invert(a.filter(ImageFilter.MaxFilter(3))))
            if ImageStat.Stat(missing).sum[0] / features > 0.25: return False
    return True


def replay(recipe_path, evidence, *, live=False, watchdog=3600):
    if not live: raise UiRefused("explicit_live_required_for_desktop_input")
    from PIL import Image
    recipe = json.loads(recipe_path.read_text())
    if recipe.get("schema") != 1 or not 1 <= len(recipe.get("steps", [])) <= 32: raise UiRefused("bounded_recipe_required")
    if recipe["steps"][-1].get("state") != "active" or recipe["steps"][-1].get("action") is not None:
        raise UiRefused("scenario_start_recipe_must_end_in_verified_active_state")
    evidence.mkdir(parents=True, exist_ok=False)
    desktop = GnomeGameWindow(); pointer = None; started = time.monotonic()
    try:
        for index, step in enumerate(recipe["steps"]):
            if step["state"] not in {"news", "menu", "scenarios", "scenario_selected", "briefing", "layout", "active", "exit_prompt"}:
                raise UiRefused("state_not_allowlisted")
            reference = Image.open(recipe_path.parent / step["reference"]).convert("RGB")
            deadline = min(started + watchdog, time.monotonic() + step.get("wait_seconds", 180))
            while True:
                image, window = desktop.capture()
                if matches(image, reference, step["anchors"]): break
                if time.monotonic() >= deadline:
                    image.save(evidence / f"{index:02d}-unexpected.png"); raise UiRefused("unexpected_ui_state_no_input_sent")
                time.sleep(0.75)  # State observations only; never retry an unverified click.
            image.save(evidence / f"{index:02d}-{step['state']}.png")
            action = step.get("action")
            if action is None: continue
            if step["state"] == "active" and action != {"key": "alt+f4"}: raise UiRefused("no_gameplay_actions_allowed")
            if pointer is None: pointer = AbsoluteInput(desktop)
            if set(action) == {"click"}: pointer.click(*action["click"])
            elif set(action) == {"key"}: pointer.key(action["key"])
            elif set(action) == {"scroll"}: pointer.scroll(action["scroll"]["point"], action["scroll"]["notches"])
            else: raise UiRefused("action_not_allowlisted")
        return {"replay_completed": True, "verified_steps": len(recipe["steps"]), "gameplay_orders": 0}
    finally:
        if pointer is not None: pointer.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__); commands = parser.add_subparsers(dest="command", required=True)
    sub = commands.add_parser("capture"); sub.add_argument("--output", type=Path, required=True)
    sub = commands.add_parser("replay"); sub.add_argument("--recipe", type=Path, required=True); sub.add_argument("--evidence-dir", type=Path, required=True); sub.add_argument("--live", action="store_true")
    args = parser.parse_args()
    if args.command == "capture":
        if args.output.exists(): raise UiRefused("refusing_existing_capture")
        image, window = GnomeGameWindow().capture(); image.save(args.output)
        print(json.dumps({"captured_game_window": True, "size": image.size, "window_id": window["window_id"]}))
    else: print(json.dumps(replay(args.recipe, args.evidence_dir, live=args.live)))


if __name__ == "__main__": main()
