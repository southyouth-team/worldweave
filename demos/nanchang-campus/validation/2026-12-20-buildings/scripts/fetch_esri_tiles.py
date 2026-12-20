"""Fetch Esri World Imagery z19 tiles covering the campus-local bbox and build a local-metre mosaic.

Tile cache + raw mosaic stay in this scratch directory only (never committed).
Source: Esri World Imagery
  https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}
"""
import json
import math
import os
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np
import requests
from PIL import Image

import geo

SCRATCH = os.environ.get("CAMPUS_IMAGERY_SCRATCH") or os.path.join(tempfile.gettempdir(), "nanchang-campus-imagery")
os.makedirs(SCRATCH, exist_ok=True)
CACHE = os.path.join(SCRATCH, "tiles", "z19")
Z = 19
URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"

# local bbox with margin around campus merged boundary (x -952..462, y -801..3)
LOCAL_BBOX = dict(xmin=-1040.0, xmax=560.0, ymin=-900.0, ymax=110.0)
GRID_STEP = 0.4  # metres per pixel of the local mosaic


def tile_bounds_for_local_bbox():
    lons, lats = [], []
    for x in (LOCAL_BBOX["xmin"], LOCAL_BBOX["xmax"]):
        for y in (LOCAL_BBOX["ymin"], LOCAL_BBOX["ymax"]):
            lon, lat = geo.local_to_wgs84(x, y)
            lons.append(lon)
            lats.append(lat)
    txs, tys = [], []
    for lon in (min(lons), max(lons)):
        for lat in (min(lats), max(lats)):
            tx, ty = geo.tile_xy(lon, lat, Z)
            txs.append(tx)
            tys.append(ty)
    return (math.floor(min(txs)), math.ceil(max(txs)), math.floor(min(tys)), math.ceil(max(tys)))


def fetch_one(tx, ty):
    d = os.path.join(CACHE, str(tx))
    path = os.path.join(d, f"{ty}.jpg")
    if os.path.exists(path) and os.path.getsize(path) > 500:
        return tx, ty, "cached", os.path.getsize(path)
    os.makedirs(d, exist_ok=True)
    url = URL.format(z=Z, y=ty, x=tx)
    last = None
    for attempt in range(4):
        try:
            r = requests.get(url, timeout=30)
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"):
                with open(path, "wb") as f:
                    f.write(r.content)
                return tx, ty, "ok", len(r.content)
            last = f"http {r.status_code} {r.headers.get('content-type')}"
        except Exception as e:  # noqa: BLE001
            last = repr(e)
        time.sleep(0.6 * (attempt + 1))
    return tx, ty, f"FAIL {last}", 0


def build_mosaic(tx0, tx1, ty0, ty1):
    w = (tx1 - tx0 + 1) * 256
    h = (ty1 - ty0 + 1) * 256
    mosaic = Image.new("RGB", (w, h), (0, 0, 0))
    missing = []
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            p = os.path.join(CACHE, str(tx), f"{ty}.jpg")
            if not os.path.exists(p):
                missing.append((tx, ty))
                continue
            try:
                im = Image.open(p).convert("RGB")
                mosaic.paste(im, ((tx - tx0) * 256, (ty - ty0) * 256))
            except Exception:  # noqa: BLE001
                missing.append((tx, ty))
    return mosaic, missing


def merc_px_to_local(px, py, tx0, ty0):
    """Mercator world pixel (z19, continuous) -> campus-local metres."""
    lon = px / (2 ** Z) * 360.0 - 180.0
    n = math.pi - 2.0 * math.pi * py / (2 ** Z)
    lat = math.degrees(math.atan(math.sinh(n)))
    return geo.wgs84_to_local(lon, lat)


def build_local_grid(mosaic, tx0, ty0):
    """Resample mercator mosaic to a campus-local metric grid via 6-param affine fit."""
    # fit affine from local (x,y) -> mosaic pixel (u,v) on a 7x7 grid
    pts_local, pts_uv = [], []
    for fx in np.linspace(LOCAL_BBOX["xmin"], LOCAL_BBOX["xmax"], 7):
        for fy in np.linspace(LOCAL_BBOX["ymin"], LOCAL_BBOX["ymax"], 7):
            lon, lat = geo.local_to_wgs84(fx, fy)
            tx, ty = geo.tile_xy(lon, lat, Z)
            u = (tx - tx0) * 256.0
            v = (ty - ty0) * 256.0
            pts_local.append((fx, fy, 1.0))
            pts_uv.append((u, v))
    A = np.array(pts_local)
    B = np.array(pts_uv)
    M, *_ = np.linalg.lstsq(A, B, rcond=None)
    resid = np.abs(A @ M - B).max()
    print(f"affine local->mosaic max residual {resid:.3f} px ({resid * 0.26:.2f} m)")

    xs = np.arange(LOCAL_BBOX["xmin"], LOCAL_BBOX["xmax"], GRID_STEP)
    ys = np.arange(LOCAL_BBOX["ymin"], LOCAL_BBOX["ymax"], GRID_STEP)
    X, Y = np.meshgrid(xs, ys)
    U = M[0, 0] * X + M[1, 0] * Y + M[2, 0]
    V = M[0, 1] * X + M[1, 1] * Y + M[2, 1]
    arr = np.asarray(mosaic)
    h, w = arr.shape[:2]
    ui = np.clip(np.round(U).astype(int), 0, w - 1)
    vi = np.clip(np.round(V).astype(int), 0, h - 1)
    out = arr[vi, ui]
    grid = Image.fromarray(out)
    return grid, M, xs, ys


def main():
    tx0, tx1, ty0, ty1 = tile_bounds_for_local_bbox()
    print("tile range x", tx0, tx1, "y", ty0, ty1, "count", (tx1 - tx0 + 1) * (ty1 - ty0 + 1))
    jobs = [(tx, ty) for tx in range(tx0, tx1 + 1) for ty in range(ty0, ty1 + 1)]
    ok = fail = cached = 0
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(fetch_one, tx, ty) for tx, ty in jobs]
        for i, fut in enumerate(as_completed(futs), 1):
            tx, ty, status, size = fut.result()
            if status == "ok":
                ok += 1
            elif status == "cached":
                cached += 1
            else:
                fail += 1
                print("  ", tx, ty, status)
            if i % 50 == 0:
                print(f"  {i}/{len(jobs)} ok={ok} cached={cached} fail={fail} {time.time() - t0:.1f}s")
    print(f"done ok={ok} cached={cached} fail={fail} in {time.time() - t0:.1f}s")
    mosaic, missing = build_mosaic(tx0, tx1, ty0, ty1)
    if missing:
        print("missing tiles:", missing[:20], "count", len(missing))
    mosaic.save(os.path.join(SCRATCH, "raw-mosaic-mercator-z19.jpg"), quality=92)
    print("raw mosaic", mosaic.size)
    grid, M, xs, ys = build_local_grid(mosaic, tx0, ty0)
    grid.save(os.path.join(SCRATCH, "mosaic-local-z19.png"))
    meta = {
        "source": "Esri World Imagery (ArcGIS REST World_Imagery MapServer)",
        "url_template": URL,
        "zoom": Z,
        "fetch_time_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "fetch_time_local": time.strftime("%Y-%m-%d %H:%M:%S %z"),
        "local_bbox": LOCAL_BBOX,
        "grid_step_m": GRID_STEP,
        "grid_shape_wh": list(grid.size),
        "grid_x_min": float(xs[0]),
        "grid_y_min": float(ys[0]),
        "tile_range": {"x": [tx0, tx1], "y": [ty0, ty1]},
        "tile_count": len(jobs),
        "tile_fail": fail,
        "tile_missing": len(missing),
        "resolution_m_per_px": 156543.03392 * math.cos(math.radians(28.61)) / (2 ** Z),
        "note": "Imagery capture date unknown (Esri World Imagery metadata not available offline); used only as local visual reference, tiles not committed to repo.",
        "affine_local_to_mosaic_px": M.tolist(),
    }
    with open(os.path.join(SCRATCH, "imagery-metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print("meta written")


if __name__ == "__main__":
    main()
