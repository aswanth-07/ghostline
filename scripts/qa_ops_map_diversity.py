"""Audit Operations map geometry, walkability, startup safety and encounters."""
from __future__ import annotations
from collections import Counter
import argparse, hashlib, json, math
from statistics import median
from time import perf_counter
import numpy as np
from ghostline.generation import world_to_tile
from ghostline.ops_simulation import GhostlineOpsSimulation
from ghostline.types import Action, Tile

def grid_hash(grid):
    """Unlabeled cropped floor silhouette, quotient by 8 orthogonal symmetries."""
    ys, xs = np.where(grid)
    crop = grid[min(ys):max(ys)+1, min(xs):max(xs)+1]
    shapes = [np.rot90(view, k) for view in (crop, np.fliplr(crop)) for k in range(4)]
    value = min(f"{a.shape[0]}:{a.shape[1]}:".encode()+np.packbits(a,axis=None).tobytes() for a in shapes)
    return hashlib.sha256(value).hexdigest()[:16]

def room_hash(level):
    """Bounded WL profile: counts unlabeled topology, not literal room IDs."""
    adj = level.adjacency
    names = {k: str(len(v)) for k,v in adj.items()}
    for _ in range(5):
        names = {k: hashlib.sha256(repr((names[k],sorted(names[n] for n in v))).encode()).hexdigest()[:12] for k,v in adj.items()}
    return hashlib.sha256(repr(sorted(names.values())).encode()).hexdigest()[:16]

def bfs(grid,start,forbidden=None):
    h,w = grid.shape
    x,y = start
    if not (0<=x<w and 0<=y<h and grid[y,x]) or start==forbidden:
        return {}
    nodes=[start]; distance={start:0}
    for a,b in nodes:
        for nxt in ((a+1,b),(a-1,b),(a,b+1),(a,b-1)):
            x,y=nxt
            if nxt not in distance and nxt!=forbidden and 0<=x<w and 0<=y<h and grid[y,x]:
                distance[nxt]=distance[(a,b)]+1
                nodes.append(nxt)
    return distance

def quota_paths(walk,start,exit,terminals,quota):
    points=[p for p,v in terminals]
    vals=[v for p,v in terminals]
    if len(vals)>13: return None, None
    fields=[bfs(walk,p) for p in [start,*points]]
    paths={}
    first=[fields[0].get(u) for u in points]
    for i, d in enumerate(first):
        if d is not None: paths[1<<i,i]=d
    quickest=0 if quota<=0 and start==exit else None
    fewest=None
    for mask in range(1,1<<len(vals)):
        total=sum(v for i,v in enumerate(vals) if mask & (1<<i))
        for i in range(len(vals)):
            cost=paths.get((mask,i))
            if cost is None: continue
            field=fields[i+1]
            if total>=quota and exit in field:
                cost+=field[exit]
                quickest=cost if quickest is None else min(cost,quickest)
                fewest=mask.bit_count() if fewest is None else min(mask.bit_count(),fewest)
                continue
            for j,target in enumerate(points):
                if not (mask & (1<<j)) and target in field:
                    key=(mask | (1<<j),j)
                    d=cost+field[target]
                    paths[key]=min(d,paths.get(key,d))
    return quickest, fewest

def evaluate(seed,tier,neutral):
    sim=GhostlineOpsSimulation(seed=seed,tier=tier)
    level=sim.level
    floor=level.grid!=Tile.WALL
    walk=floor.copy()
    for p in level.props:
        if p.blocking: walk[p.tile_y:p.tile_y+p.height,p.tile_x:p.tile_x+p.width]=False
    start,exit=world_to_tile(level.spawn),world_to_tile(level.extraction)
    terms=[(world_to_tile(t.position),t.value) for t in level.terminals]
    d=bfs(walk,start)
    quota_reach=sum(v for p,v in terms if p in d)
    cut_maps=[bfs(walk,start,door.tile) for door in level.doors] if tier>1 else []
    route=all(exit in reachable for reachable in cut_maps)
    quota_cut_safe=all(sum(v for p,v in terms if p in reachable)>=level.quota for reachable in cut_maps)
    quickest,nkeys=quota_paths(walk,start,exit,terms,level.quota)
    guards=[world_to_tile(g.position) for g in level.guards]
    patrol_blocked=sum(world_to_tile(q) not in d for g in level.guards for q in g.patrol)
    guard_pauses=Counter(g.grade.name for g in level.guards)
    if neutral:
        sim.advance(Action(),ticks=neutral)
    alarm_events=Counter(e.kind for e in sim.pop_events())
    floor_layout=grid_hash(floor)
    return {
        "seed":seed,"tier":tier,"floor":floor_layout,"shell":grid_hash((level.grid!=Tile.DOOR)&floor),"walk":grid_hash(walk),
        "room":room_hash(level),"doctrine":getattr(level,"doctrine",None),
        "family":getattr(level,"layout_archetype",getattr(level,"family",getattr(level,"layout_family",None))),
        "loop_count":len(level.doors)-len(level.rooms)+1,
        "branch_nodes":sum(len(v)>=3 for v in level.adjacency.values()),
        "guards":len(guards),"cameras":len(level.cameras),"roles":dict(guard_pauses),
        "floor_tiles":int(walk.sum()),"path_to_exit":d.get(exit),
        "path_to_quota_exit":quickest,"min_terminal_count":nkeys,
        "door_cut_safe":route,"quota_cut_safe":quota_cut_safe,"quota_reachable":quota_reach>=level.quota,
        "unreached_tiles":int(walk.sum())-len(d),
        "guard_overlap":len(guards)!=len(set(guards)),"patrol_blocked":patrol_blocked,
        "idle_detections":sim.detections,"idle_damage":sim.damage_taken,
        "idle_trace":sim.max_trace,"idle_events":dict(alarm_events),
        "attempt":getattr(level,"attempt",None),
    }

def main():
    arg=argparse.ArgumentParser()
    arg.add_argument("--per-tier",type=int,default=60)
    arg.add_argument("--neutral",type=int,default=120)
    arg.add_argument("--raw",action="store_true")
    args=arg.parse_args()
    t0=perf_counter()
    result=[]
    for tier in range(1,7):
        for i in range(args.per_tier):
            seed=528_910_003+1009*i
            try: result.append(evaluate(seed,tier,args.neutral))
            except Exception as exc: result.append({"seed":seed,"tier":tier,"error":repr(exc)})
        group=[r for r in result if r["tier"]==tier and "error" not in r]
        bad=[r for r in result if r["tier"]==tier and ("error" in r or
            not r["quota_reachable"] or r["path_to_exit"] is None or r["path_to_quota_exit"] is None or
            not r["door_cut_safe"] or r["guard_overlap"] or r["patrol_blocked"] or r["idle_detections"] or
            r["idle_damage"] or (tier==1 and (r["guards"] or r["cameras"])))]
        if group:
            report=dict(
                tier=tier,n=len(group),unique_floor=len({r["floor"] for r in group}),
                unique_shell_without_door_cells=len({r["shell"] for r in group}),
                unique_walk=len({r["walk"] for r in group}),unique_graph=len({r["room"] for r in group}),
                floor_range=[min(r["floor_tiles"] for r in group),max(r["floor_tiles"] for r in group)],
                med_quota_exit_path=median([r["path_to_quota_exit"] for r in group if r["path_to_quota_exit"] is not None]),
                family=dict(Counter(r["family"] for r in group)),
                doctrine=dict(Counter(r["doctrine"] for r in group)),
                family_profiles={str(f):{"n":len(rows),
                                       "unique_graph":len({r["room"] for r in rows}),
                                       "mean_loops": round(sum(r["loop_count"] for r in rows)/len(rows),2),
                                       "mean_junctions": round(sum(r["branch_nodes"] for r in rows)/len(rows),2)}
                                 for f in {r["family"] for r in group}
                                 if (rows:=[r for r in group if r["family"]==f])},
                total_idle_detections=sum(r["idle_detections"] for r in group),
                total_idle_damage=sum(r["idle_damage"] for r in group),
                quota_cut_affected_cases=sum(not r["quota_cut_safe"] for r in group),
                unseen_tiles_cases=sum(r["unreached_tiles"]>0 for r in group),
                failures=[{k:v for k,v in r.items() if k not in ["floor","walk","room"]} for r in bad[:5]],failure_count=len(bad),
                max_attempt=max(r["attempt"] for r in group if r["attempt"] is not None),
                seconds=round(perf_counter()-t0,2),
            )
        else: report=dict(tier=tier,failures=bad)
        print(json.dumps(report,default=str),flush=True)
    if args.raw: print(json.dumps({"rows":result},default=str),flush=True)
if __name__=="__main__":main()
