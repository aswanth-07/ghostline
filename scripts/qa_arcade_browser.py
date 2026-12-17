"""Smoke-test a prebuilt Ghostline arcade over a private loopback static server.

Requires Playwright and Chromium. This script is deliberately not a production
dependency. It drives the shipped page and records results locally only.
"""
from __future__ import annotations

import argparse
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import threading
from urllib.parse import urlencode, urlparse

from playwright.sync_api import Browser, BrowserContext, Frame, Page, sync_playwright


class ArcadeHandler(SimpleHTTPRequestHandler):
    """Serve the release unmodified, plus a controlled portfolio parent fixture."""

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/__qa_parent__":
            # Both iframe and listener are installed by the test. The shipped
            # game must not require any dedicated server-side application.
            body = b"""<!doctype html><title>QA portfolio fixture</title>
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style>
<script>window.received = [];
window.addEventListener("message", event => window.received.push(event.data));</script>
<iframe id="game" title="Ghostline"></iframe>"""
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()

    def log_message(self, *_args: object) -> None:
        pass


def wait_ready(page: Page | Frame) -> None:
    page.wait_for_function("Boolean(window.ghostline?.scene)")


def snapshot(page: Page | Frame) -> dict[str, object]:
    return page.evaluate("""() => {
        const app = ghostline, scene = app.scene, session = scene.session;
        const sim = session.sim, {grid} = sim.level;
        let hash = 2166136261;
        for (const cell of grid.cells) hash = Math.imul(hash ^ cell, 16777619);
        return {
            seed: session.seed, tier: session.tier, floor: hash >>> 0,
            player: Array.from(sim.player), ticks: sim.elapsedTicks,
            tactical: Boolean(scene.tactical), heist: Boolean(sim.level.heist),
            controller: session.controller, ruleset: sim.ruleset ?? null,
            family: sim.level.layoutArchetype ?? null,
        };
    }""")


def start_briefing(page: Page | Frame, *, touch: bool = False, preview_map: bool = True) -> None:
    briefing = page.locator(".briefing")
    briefing.wait_for()
    begin = briefing.locator("button[data-action=brief-go]")
    if begin.count():
        preview = briefing.get_by_role("button", name="Preview map")
        if preview_map and preview.count() and not touch:
            preview.focus()
            preview.press("Enter")
            page.wait_for_function("ghostline.shell.panel?.type === 'map'")
            assert snapshot(page)["ticks"] == 0, "preview consumed mission time"
            page.locator(".sheet-map [data-action=close-panel]").click()
            briefing.wait_for()
        if touch:
            begin.tap()
        else:
            begin.focus()
            begin.press("Enter")
    elif touch:
        briefing.tap()
    else:
        briefing.click()
    briefing.wait_for(state="hidden")


def instrument(context: BrowserContext, origin: str) -> tuple[list[str], list[str]]:
    requests: list[str] = []
    errors: list[str] = []

    def route_request(route):
        url = route.request.url
        requests.append(url)
        if not url.startswith(origin + "/"):
            errors.append(f"unexpected non-loopback request: {url}")
            route.abort()
        else:
            route.continue_()

    context.route("**/*", route_request)
    context.on("page", lambda page: page.on("pageerror", lambda error: errors.append(str(error))))
    return requests, errors


def check_policy_lazy(requests: list[str]) -> None:
    assert not any("/policy." in r or "/worker." in r for r in requests), requests


def verify_keyboard(page: Page, map_key: str) -> float:
    initial = snapshot(page)
    for key in ("ArrowRight", "ArrowUp", "ArrowLeft", "ArrowDown"):
        page.keyboard.down(key)
        page.wait_for_timeout(180)
        page.keyboard.up(key)
        moved = math.dist(initial["player"], snapshot(page)["player"])
        if moved > 8:
            break
    else:
        raise AssertionError(f"no direction moved the runner: {initial}")
    page.keyboard.press("Escape")
    page.wait_for_function("ghostline.shell.panel?.type === 'pause'")
    paused = snapshot(page)
    page.wait_for_timeout(220)
    assert paused["ticks"] == snapshot(page)["ticks"], "pause consumed mission time"
    page.locator("[data-action=resume]").click()
    page.wait_for_function("!ghostline.scene.paused && !ghostline.shell.panel")
    page.keyboard.press(map_key)
    page.wait_for_function("ghostline.shell.panel?.type === 'map'")
    if map_key != "Tab":
        page.keyboard.press("Tab")
        assert page.evaluate("ghostline.shell.panel?.type === 'map'"), "Tab closed the keyboard modal"
    page.keyboard.press("Escape")
    page.wait_for_function("!ghostline.shell.panel")
    page.evaluate("window.qaPreviousSession = ghostline.scene.session")
    page.keyboard.press("r")
    page.wait_for_function("ghostline.scene.session !== window.qaPreviousSession")
    restarted = snapshot(page)
    for key in ("seed", "tier", "floor", "tactical", "ruleset", "family"):
        assert restarted[key] == initial[key], f"retry changed {key}"
    assert restarted["ticks"] < 90, restarted
    assert math.dist(restarted["player"], page.evaluate("Array.from(ghostline.scene.session.sim.level.spawn)")) < 1
    assert not page.locator(".briefing").is_visible(), "retry unexpectedly replays briefing"
    return round(moved, 2)


def browser_interaction(browser: Browser, origin: str, ops_layout: str | None, output: Path) -> dict:
    results = {}
    for label, query, expected_tactical in [
        ("tactical", {"map": "skyline", "mode": "play"}, True),
        ("classic", {"map": "skyline", "mode": "play", "layout": "v1"}, False),
        *([("ops", {"level": 6, "seed": 424242, "mode": "play", "layout": ops_layout}, False)]
          if ops_layout else []),
    ]:
        with browser.new_context(viewport={"width": 1366, "height": 850}, reduced_motion="reduce") as context:
            requests, errors = instrument(context, origin)
            page = context.new_page()
            page.goto(f"{origin}/?{urlencode(query)}", wait_until="domcontentloaded")
            wait_ready(page)
            page.wait_for_function("ghostline.sceneName === 'game'")
            assert page.locator("html").evaluate("(el) => el.classList.contains('reduce-motion')")
            assert page.locator("#screen").is_visible()
            scene = snapshot(page)
            assert scene["heist"] == scene["tactical"] == expected_tactical, scene
            assert scene["controller"] == "human", scene
            assert (scene["ruleset"] == "ops") == (label == "ops"), scene
            page.locator(".briefing").wait_for()
            map_key = "q" if page.locator(".briefing button[data-action=brief-go]").count() else "Tab"
            assert scene["ticks"] == 0, scene
            page.screenshot(path=output / f"{label}-briefing.png")
            start_briefing(page)
            page.wait_for_function("ghostline.scene.session.sim.elapsedTicks > 0")
            page.screenshot(path=output / f"{label}-mission.png")
            if label == "ops":
                # Run the old hotkeys without letting them silently load a v1
                # model on a new ruleset. Check both direct UI and keyboard.
                for button in ("Let AI Play", "Ghost", "Inspector"):
                    matches = page.get_by_role("button", name=button, exact=True)
                    assert not matches.count() or not matches.first.is_enabled(), button
                for key in ("t", "g", "i"):
                    page.keyboard.press(key)
                assert snapshot(page)["controller"] == "human"
            moved = verify_keyboard(page, map_key)
            check_policy_lazy(requests)
            assert not errors, errors
            results[label] = {"seed": scene["seed"], "tier": scene["tier"], "layoutDigest": scene["floor"],
                              "keyboardMovementPx": moved, "humanPolicyFetched": False}
    return results


def touch_interaction(browser: Browser, origin: str, output: Path, ops_layout: str | None = None) -> dict:
    with browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True,
                             is_mobile=True, device_scale_factor=2, reduced_motion="reduce") as context:
        requests, errors = instrument(context, origin)
        page = context.new_page()
        query = {"map": "skyline", "mode": "play"}
        if ops_layout:
            query = {"level": 4, "seed": 841002, "mode": "play", "layout": ops_layout}
        page.goto(f"{origin}/?{urlencode(query)}", wait_until="domcontentloaded")
        wait_ready(page)
        page.wait_for_function("ghostline.sceneName === 'game'")
        start_briefing(page, touch=True)
        stick = page.get_by_role("group", name="Movement stick")
        stick.wait_for()
        assert page.get_by_role("button", name="Hold to dash").is_visible()
        assert page.get_by_role("button", name="Use disruption pulse").is_visible()
        box = stick.bounding_box()
        assert box, "touch stick has no interactive rectangle"
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        cdp = context.new_cdp_session(page)
        initial = snapshot(page)
        assert (initial["ruleset"] == "ops") == (ops_layout is not None), initial
        for dx, dy in ((30, 0), (0, -30), (-30, 0), (0, 30)):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            cdp.send("Input.dispatchTouchEvent",
                     {"type": "touchMove", "touchPoints": [{"x": x + dx, "y": y + dy}]})
            page.wait_for_timeout(230)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            page.wait_for_function("ghostline.shell.touch.move === 0")
            if math.dist(initial["player"], snapshot(page)["player"]) > 8:
                break
        else:
            raise AssertionError("real touch gestures do not move the runner")
        page.screenshot(path=output / ("ops-touch-portrait-mission.png" if ops_layout else "touch-portrait-mission.png"))
        check_policy_lazy(requests)
        assert not errors, errors
        return {"viewport": [390, 844], "moved": True, "released": True}


def watch_classic(browser: Browser, origin: str) -> dict:
    # Non-debug mode exercises the actual normal Web Worker and binary request;
    # canonical Node tests independently exercise complete seed-to-end playback.
    with browser.new_context(viewport={"width": 1350, "height": 830}, reduced_motion="reduce") as context:
        requests, errors = instrument(context, origin)
        page = context.new_page()
        page.goto(f"{origin}/?map=skyline&mode=watch&layout=v1", wait_until="domcontentloaded")
        wait_ready(page)
        page.wait_for_function("ghostline.scene.session.decisions >= 5", timeout=30_000)
        scene = snapshot(page)
        assert scene["controller"] == "agent" and scene["heist"] is False, scene
        assert any("/policy." in r for r in requests), requests
        assert any("/worker." in r for r in requests), requests
        assert not errors, errors
        return {"worker_policy_requested": True,
                "decisions": page.evaluate("ghostline.scene.session.decisions")}


def ops_title_launch(browser: Browser, origin: str) -> dict:
    with browser.new_context(viewport={"width": 1240, "height": 800}, reduced_motion="reduce") as context:
        requests, errors = instrument(context, origin)
        page = context.new_page()
        page.goto(f"{origin}/", wait_until="domcontentloaded")
        wait_ready(page)
        assert not any("/ops." in r for r in requests), requests
        page.locator(".title-menu [data-action=operations]").click()
        picker = page.locator(".sheet-sectors")
        picker.wait_for()
        assert picker.locator("[data-action=layout-ops]").get_attribute("aria-pressed") == "true"
        assert picker.locator("[data-action^='watch:']:visible").count() == 0
        picker.locator("[data-action='play:greenhouse']").click()
        page.wait_for_function("ghostline.scene?.session?.sim?.ruleset === 'ops'")
        started = snapshot(page)
        assert started["tier"] == 3 and started["ticks"] == 0, started
        assert any("/ops." in r for r in requests), requests
        check_policy_lazy(requests)
        assert not errors, errors
        return {"tier": started["tier"], "seed": started["seed"], "lazyOps": True}


def ops_record_isolation(browser: Browser, origin: str, ops_layout: str, version: int = 1) -> dict:
    with browser.new_context(viewport={"width": 1240, "height": 800}, reduced_motion="reduce") as context:
        requests, errors = instrument(context, origin)
        page = context.new_page()
        # An isolated QA storage profile on the loopback origin.
        preset = {
            '2:1171:v1': {"seconds": 45, "score": 1000, "rank": "B"},
            '2:1171:heist-1-custom': {"seconds": 57, "score": 1120, "rank": "A"},
        }
        if version > 1:
            preset['2:1171:ops-1-custom'] = {"seconds": 63, "score": 804, "rank": "C"}
        saved = json.dumps({"best": preset})
        page.add_init_script(f"localStorage.setItem('ghostline.studio.v2', {json.dumps(saved)})")
        query = urlencode({"level": 2, "seed": 1171, "mode": "play", "layout": ops_layout})
        page.goto(f"{origin}/?{query}", wait_until="domcontentloaded")
        page.wait_for_function("ghostline.scene?.session?.sim?.ruleset === 'ops'")
        start_briefing(page)
        # Scripted QA endpoint setup only; the live frame generates the win
        # and both localStorage routing and the real debrief are exercised.
        page.evaluate("""() => {
            const sim = ghostline.scene.session.sim;
            sim.data = sim.level.quota;
            sim.player.set(sim.level.extraction);
        }""")
        page.wait_for_function("ghostline.shell.panel?.type === 'results'")
        assert page.locator(".sheet-results").get_attribute("data-success") == "true"
        assert page.locator(".sheet-results").get_by_text("Operations", exact=False).count()
        best = page.evaluate("JSON.parse(localStorage.getItem('ghostline.studio.v2')).best")
        assert all(best.get(key) == value for key, value in preset.items()), best
        assert f'2:1171:ops-{version}-custom' in best, best
        check_policy_lazy(requests)
        assert not errors, errors
        return {"keys": sorted(best), "oldRecordsPreserved": True}


def layout_wave(browser: Browser, origin: str, ops_layout: str, output: Path) -> dict:
    checked = {}
    for seed in (35, 179):
        with browser.new_context(viewport={"width": 1280, "height": 800}, reduced_motion="reduce") as context:
            requests, errors = instrument(context, origin)
            page = context.new_page()
            query = urlencode({"level": 6, "seed": seed, "mode": "play", "layout": ops_layout})
            page.goto(f"{origin}/?{query}", wait_until="domcontentloaded")
            page.wait_for_function("ghostline.scene?.session?.sim?.ruleset === 'ops'")
            state = snapshot(page)
            family = state["family"]
            assert family in ("circuit", "switchback", "hub"), state
            briefing = page.locator(".briefing")
            assert briefing.get_by_text(family.capitalize()+".", exact=True).is_visible()
            briefing.get_by_role("button", name="Preview map").click()
            page.wait_for_function("ghostline.shell.panel?.type === 'map'")
            assert snapshot(page)["ticks"] == 0
            assert page.locator(".sheet-map").get_by_text(family.capitalize(), exact=False).first.is_visible()
            page.screenshot(path=output / f"ops-blueprint-{seed}.png")
            page.locator(".sheet-map [data-action=close-panel]").click()
            start_briefing(page, preview_map=False)
            assert verify_keyboard(page, "q") > 8
            checked[str(seed)] = {"family": family, "floor": state["floor"]}
            assert not errors, errors
            check_policy_lazy(requests)
    assert len({r["family"] for r in checked.values()}) == 2, checked
    assert len({r["floor"] for r in checked.values()}) == 2, checked
    return checked


def framed_result(browser: Browser, origin: str, layout: str) -> dict:
    with browser.new_context(viewport={"width": 1240, "height": 800}, reduced_motion="reduce") as context:
        requests, errors = instrument(context, origin)
        page = context.new_page()
        page.goto(f"{origin}/__qa_parent__")
        query = urlencode({"level": 2, "seed": 1171, "mode": "play", "layout": layout, "embed": 1})
        page.locator("#game").evaluate("(iframe, src) => iframe.src = src", f"{origin}/?{query}")
        iframe = page.locator("#game").element_handle()
        assert iframe is not None
        frame = iframe.content_frame()
        assert frame is not None
        wait_ready(frame)
        is_classic = layout == "v1"
        if not is_classic and frame.evaluate("ghostline.sceneName === 'title'"):
            # A framed Ops request should never quietly route to another
            # scored game. An unavailable/manual title is allowed.
            assert not frame.locator(".title-menu [data-action=operations]").is_visible()
            messages = [m for m in page.evaluate("window.received")
                        if isinstance(m, dict) and m.get("source") == "ghostline"]
            assert not any(m["type"] == "run-complete" for m in messages), messages
            assert not any("/ops." in r for r in requests), requests
            return {"emitted": [m["type"] for m in messages], "explicitlyBlocked": True}
        started = snapshot(frame)
        assert (started["ruleset"] == "ops") == (not is_classic), (
            f"framed {layout!r} redirected into a different ruleset: {started}"
        )
        start_briefing(frame)
        # Bound test duration by moving the clock to its final simulation tick
        # through the test driver; the game itself still handles loss, debrief,
        # local score routing, and any message sent to the external parent.
        frame.evaluate("""() => {
            const sim = ghostline.scene.session.sim;
            sim.elapsedTicks = Math.ceil(sim.level.missionSeconds * 60) - 1;
        }""")
        frame.wait_for_function("ghostline.shell.panel?.type === 'results'")
        messages = [m for m in page.evaluate("window.received")
                    if isinstance(m, dict) and m.get("source") == "ghostline"]
        if is_classic:
            assert [m["type"] for m in messages] == ["ready", "run-complete"], messages
            event = messages[-1]
            assert event["seed"] == 1171 and event["tier"] == 2 and not event["success"], event
        else:
            assert not any(m["type"] == "run-complete" for m in messages), messages
        check_policy_lazy(requests)
        assert not errors, errors
        return {"emitted": [m["type"] for m in messages], "runCompletesAllowed": is_classic}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, default=Path(".web-build/arcade"))
    parser.add_argument("--chromium", help="explicit executable; otherwise use Playwright's Chromium")
    parser.add_argument("--ops-layout", help="opt in to the Ops launch/iframe checks using its layout ID")
    parser.add_argument("--ops-record-version", type=int, default=1)
    parser.add_argument("--output", type=Path, default=Path("artifacts/qa-browser"))
    args = parser.parse_args()
    build = args.build.resolve()
    if not (build / "index.html").is_file():
        parser.error(f"build not found: {build}; run node web/arcade/build.mjs first")
    args.output.mkdir(parents=True, exist_ok=True)
    handler = functools.partial(ArcadeHandler, directory=build)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()
        try:
            origin = f"http://127.0.0.1:{server.server_port}"
            with sync_playwright() as playwright:
                with playwright.chromium.launch(executable_path=args.chromium) as browser:
                    result = {
                        "browser": browser.version,
                        "keyboard": browser_interaction(browser, origin, args.ops_layout, args.output),
                        "touch": touch_interaction(browser, origin, args.output),
                        "watch": watch_classic(browser, origin),
                        "embed_v1": framed_result(browser, origin, "v1"),
                    }
                    if args.ops_layout:
                        result["ops_title"] = ops_title_launch(browser, origin)
                        result["ops_record_isolation"] = ops_record_isolation(browser, origin, args.ops_layout, args.ops_record_version)
                        if args.ops_record_version > 1:
                            result["map_wave"] = layout_wave(browser, origin, args.ops_layout, args.output)
                        result["touch_ops"] = touch_interaction(browser, origin, args.output, args.ops_layout)
                        result["embed_ops"] = framed_result(browser, origin, args.ops_layout)
        finally:
            server.shutdown()
            server_thread.join()
    text = json.dumps(result, indent=2)
    (args.output / "result.json").write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
