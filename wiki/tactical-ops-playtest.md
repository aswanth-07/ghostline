# Ghostline Operations playtest

**Operations** is a separate procedural stealth mode. Download enough data
from amber terminal rings, then reach the green extraction relay. It doesn't
replace the scripted vault heist or the published v1 benchmark.

## Run the Windows browser preview

On the Operations preview branch, open PowerShell at the repo root with
Node.js installed (tested with Node 24). No `npm install` is needed.

```powershell
node .\web\arcade\build.mjs --serve --port 8092 --out .web-build/arcade-ops
```

Open [localhost:8092](http://localhost:8092/). Choose **Operations**, then
**Play** on any sector. In **Procedural contract** you can pick a level and
type a seed, or leave it blank for a fresh layout. The briefing's
**Preview map** doesn't start the clock; **Begin mission** does.

- Try [Level 3, Greenhouse](http://localhost:8092/?map=greenhouse&mode=play&layout=ops-2)
  for the first sweeper, or [Level 6, seed 35](http://localhost:8092/?level=6&seed=35&mode=play&layout=ops-2)
  for the full enemy roster. In the briefing, Circuit, Switchback or Hub gives
  a route-planning cue. The blueprint labels the real doors into extraction,
  not routes that are guaranteed safe.

  `layout=ops-2` identifies the revised geometry. Older unversioned
  `layout=ops` links open the latest preview, not the original floor plan.
  Earlier Operations bests are kept but don't count toward this version.
- Move with **WASD** or the arrows, **Shift** to dash, **Space** or **E** to
  pulse, and **Q** for the map. **Esc** pauses, and **R** retries the seed.
  On touch, use the stick and the Dash, Pulse and Map controls.
- Walk between cones. Dash is fast but draws attention. Plan a second door
  to the exit, and save a pulse to interrupt a close pursuit.

| What you see | What it means |
| --- | --- |
| Gray guard with an amber visor | Regular patrol. Wait for its scan or use another entrance. |
| Slim rust-red guard with an antenna | Sweeper. It roams across rooms and can follow radio or noise reports. Leave the spot it last heard or saw you. |
| Broad violet guard with a double visor line | Sentry. It watches an approach from a fixed post until it has confirmed contact. Use another door rather than baiting it away. |
| `?` or a hollow search crosshair | Suspicion or a search of the last reported area. Break sight and move away quietly. |
| `!` or three filling strike pips | Confirmed contact or a close strike about to land. Break sight or pulse. |

Operations has its own best times. **Watch AI**, **Let AI Play**, the Ghost
and the Inspector are not offered for these contracts. The old checkpoint
and its 3,000-episode audit still describe v1, not an Operations AI demo.

## Run the RL environment

In a second PowerShell window at the repo root, set up the locked packages:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --constraint requirements.lock -e .
```

From that Python environment, opt in explicitly:

```python
import gymnasium as gym
import ghostline  # Registers the environment.

env = gym.make("GhostlineOps-v0", tier=6)
observation, info = env.reset(seed=35)
observation, reward, terminated, truncated, info = env.step(0)
env.close()
```

Reproduce generator parity with
`python scripts/audit_ops_generation.py --seeds 100`. The playtest branch
matched all 600 canonical layouts in Python and Node, including 478 newly
opened bypass seams. That's a layout check, not a human playtest or a
learned-policy result. For training, matched comparisons, dedicated seed
splits and export gates, see [Ops learning lab](ops-learning.md). For the
geometry and encounter rules, see [Ops layouts](tactical-ops-layouts.md).
