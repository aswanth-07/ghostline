"""Replay an observation-only reference through the actual browser controls."""
from __future__ import annotations

import argparse
import functools
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import threading
from urllib.parse import urlencode

from playwright.sync_api import sync_playwright
from ghostline.ops_env import GhostlineOpsEnv
from ghostline.policies import ObservationTeacherPolicy
from qa_arcade_browser import ArcadeHandler, instrument, snapshot, start_briefing


def actions(seed: int, tier: int, maximum: int):
    env = GhostlineOpsEnv(seed=seed,tier=tier)
    brain = ObservationTeacherPolicy()
    try:
        obs,_ = env.reset(seed=seed)
        stream = []
        for _ in range(maximum):
            action = brain.act(obs)
            obs,_,done,timeout,_=env.step(action)
            if done or timeout:
                stream.append(action)
                break
            stream.append(action)
        return stream, {
            "success": bool(env.sim.extracted),
            "ticks": int(env.sim.elapsed_ticks),
            "hacks": int(env.sim.hacks_completed),
            "data": int(env.sim.data),
            "quota": int(env.sim.level.quota),
        }
    finally:
        env.close()


REPLAY = """stream => {
  const app = ghostline;
  const { sim } = app.scene.session;
  const moves = [
    [], ['ArrowUp'], ['ArrowUp','ArrowRight'], ['ArrowRight'],
    ['ArrowDown','ArrowRight'], ['ArrowDown'], ['ArrowDown','ArrowLeft'],
    ['ArrowLeft'], ['ArrowUp','ArrowLeft'],
  ];
  for (let action of stream) {
    if (app.scene.session.done) break;
    const mask = sim.actionMask();
    if (!mask[action]) action %= 9;
    const keys = [...moves[action % 9]];
    if ((action / 9 | 0) & 1) keys.push('ShiftLeft');
    if (action >= 18) keys.push('Space');
    for (const code of keys) window.dispatchEvent(new KeyboardEvent('keydown',{code}));
    for (let j=0; j<6 && !app.scene.session.done; j++) app.scene.update(1/60);
    for (const code of keys) window.dispatchEvent(new KeyboardEvent('keyup',{code}));
    app.input.endFrame();
  }
  if (app.scene.session.done) {
    for(let i=0;i<60 && !app.scene.debrief;i++) app.step(1/60);
  }
  return {
    success: sim.extracted, ticks: sim.elapsedTicks, hacks: sim.hacksCompleted,
    data: sim.data, quota: sim.level.quota,
    debrief: Boolean(app.scene.debrief), agent: app.agent.state,
    controller: app.scene.session.controller,
  };
}"""


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--build', type=Path, required=True)
    p.add_argument('--chromium', required=True)
    p.add_argument('--case', action='append', help='tier:seed, repeatable')
    p.add_argument('--max-decisions', type=int, default=2250)
    p.add_argument('--output', type=Path)
    args=p.parse_args()
    cases=[tuple(map(int,a.split(':'))) for a in (args.case or ['1:35','3:179','6:35'])]
    handler=functools.partial(ArcadeHandler,directory=args.build.resolve())
    report=[]
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server:
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        try:
            origin=f'http://127.0.0.1:{server.server_port}'
            with sync_playwright() as pw, pw.chromium.launch(executable_path=args.chromium) as browser:
                for tier, seed in cases:
                    stream,python=actions(seed,tier,args.max_decisions)
                    with browser.new_context(reduced_motion='reduce',viewport={"width":1280,"height":800}) as context:
                        requests,errors=instrument(context,origin)
                        page=context.new_page()
                        query=urlencode(dict(layout='ops',level=tier,seed=seed,mode='play'))
                        page.goto(f'{origin}/?{query}',wait_until='domcontentloaded')
                        page.wait_for_function("ghostline.scene?.session?.sim?.ruleset === 'ops'")
                        before=snapshot(page)
                        # Deterministic test clock, not a different simulation, and no
                        # changes to the game state. Dispatch all controls to Input.
                        page.evaluate("() => { ghostline.frame = () => {} }")
                        start_briefing(page,preview_map=False)
                        javascript=page.evaluate(REPLAY,stream)
                        assert javascript["controller"] == 'human' and javascript["agent"] != 'ready', javascript
                        assert not any('/policy.' in r or '/worker.' in r for r in requests)
                        assert not errors, errors
                        same=all(javascript[k] == v for k,v in python.items())
                        assert not javascript['success'] or javascript['debrief'], javascript
                        row=dict(tier=tier,seed=seed,family=before['family'],python=python,browser=javascript,exact=same)
                        report.append(row)
                        print(json.dumps(row),flush=True)
                        if args.output and javascript['success']:
                            args.output.mkdir(parents=True,exist_ok=True)
                            page.screenshot(path=args.output/f'real-ops-debrief-tier-{tier}-{seed}.png')
        finally:
            server.shutdown()
            worker.join()
    if not all(row['exact'] for row in report) or not any(row['browser']['success'] for row in report):
        raise SystemExit(1)


if __name__=='__main__':
    main()
