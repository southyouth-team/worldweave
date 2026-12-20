#!/usr/bin/env python3
"""Fetch an AOI extract from the Overture Maps parquet dataset over plain HTTP.

Why not the official `overturemaps download` CLI? On this network the official
CLI (pyarrow S3FileSystem) stalled; direct S3 GET throughput was ~8-10 KB/s per
connection. The Azure mirror named in the Overture STAC index was ~5-10x faster
and parallel HTTP range GETs scale, so this script reads only the parquet footer
and the row groups whose xmin/ymin/xmax/ymax statistics intersect the AOI.

It is read-only against Overture data and writes raw WGS84 GeoJSON to raw/.
Overture Maps data is published under ODbL 1.0 (see report for attribution).

Usage:
  python fetch_overture_extract.py --release 2026-12-16.0 \
      --bbox 115.735,28.598,115.780,28.625 \
      --types building,water,building_part --out-dir raw
"""
from __future__ import annotations

import argparse
import asyncio
import io
import json
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

import aiohttp
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import mapping

UA = "worldweave-campus-overture-validation/1.0"
STAC_INDEX_URL = "https://stac.overturemaps.org/{release}/collections.parquet"


# ---------------------------------------------------------------------------
# Parallel HTTP range GETs
# ---------------------------------------------------------------------------
async def _fetch_tasks(session, url, tasks, results, sem, counters):
    async def one(idx, start, end):
        async with sem:
            for attempt in range(5):
                try:
                    headers = {"Range": f"bytes={start}-{end}", "User-Agent": UA}
                    async with session.get(
                        url, headers=headers, timeout=aiohttp.ClientTimeout(total=180)
                    ) as r:
                        if r.status not in (200, 206):
                            raise RuntimeError(f"HTTP {r.status} for bytes {start}-{end}")
                        data = await r.read()
                        if len(data) != end - start + 1:
                            raise RuntimeError(
                                f"short read {len(data)} != {end - start + 1} for {start}-{end}"
                            )
                        results[idx] = data
                        counters["bytes"] += len(data)
                        return
                except Exception:  # noqa: BLE001
                    if attempt == 4:
                        raise
                    await asyncio.sleep(1.5 * (attempt + 1))

    await asyncio.gather(*(one(i, s, e) for i, (s, e) in enumerate(tasks)))


def fetch_ranges(url, ranges, chunk=262144, concurrency=16):
    """Fetch byte ranges (inclusive start/end) using chunked parallel GETs."""
    tasks = []  # (range_idx, offset_in_range, start, end)
    for ri, (s, e) in enumerate(ranges):
        pos, off = s, 0
        while pos <= e:
            end = min(pos + chunk - 1, e)
            tasks.append((ri, off, pos, end))
            off += end - pos + 1
            pos = end + 1
    results = [None] * len(tasks)
    counters = {"bytes": 0}

    async def main():
        sem = asyncio.Semaphore(concurrency)
        conn = aiohttp.TCPConnector(limit=concurrency * 2, ttl_dns_cache=300)
        async with aiohttp.ClientSession(connector=conn) as session:
            await _fetch_tasks(session, url, [(s, e) for _, _, s, e in tasks], results, sem, counters)

    t0 = time.time()
    asyncio.run(main())
    dt = time.time() - t0
    out = [bytearray() for _ in ranges]
    for (ri, off, s, e), data in zip(tasks, results):
        out[ri][off:off + len(data)] = data
    return [bytes(b) for b in out], counters["bytes"], dt


# ---------------------------------------------------------------------------
# STAC index
# ---------------------------------------------------------------------------
def load_stac_index(release: str, cache_dir: Path) -> pa.Table:
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache = cache_dir / f"stac-{release}-collections.parquet"
    if not cache.exists():
        import urllib.request

        url = STAC_INDEX_URL.format(release=release)
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=120) as r:
            cache.write_bytes(r.read())
    return pq.read_table(cache)


def stac_files(stac: pa.Table, collection: str, bbox):
    xmin, ymin, xmax, ymax = bbox
    f = stac.filter(
        (pc.field("collection") == collection)
        & (pc.field("type") == "Feature")
        & (pc.field("bbox", "xmin") < xmax)
        & (pc.field("bbox", "xmax") > xmin)
        & (pc.field("bbox", "ymin") < ymax)
        & (pc.field("bbox", "ymax") > ymin)
    )
    out = []
    for row in f.to_pylist():
        aws = row["assets"]["aws"]
        azure = row["assets"].get("azure", {})
        out.append({
            "id": row["id"],
            "collection": collection,
            "size": int(aws["file:size"]),
            "num_row_groups": int(row.get("num_row_groups") or 0),
            "aws_url": aws["href"],
            "azure_url": azure.get("href"),
            "stac_bbox": row["bbox"],
        })
    return out


# ---------------------------------------------------------------------------
# Parquet footer + row-group selection
# ---------------------------------------------------------------------------
def get_footer(url: str, size: int, cache_dir: Path, name: str):
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache = cache_dir / f"{name}.footer.bin"
    if cache.exists():
        return cache.read_bytes(), 0, 0.0
    tail, b1, t1 = fetch_ranges(url, [(size - 8, size - 1)], chunk=8, concurrency=1)
    tail = tail[0]
    assert tail[4:8] == b"PAR1", "bad parquet magic"
    footer_len = int.from_bytes(tail[0:4], "little")
    footer, b2, t2 = fetch_ranges(
        url, [(size - 8 - footer_len, size - 9)], chunk=131072, concurrency=16
    )
    footer = footer[0]
    assert len(footer) == footer_len
    cache.write_bytes(footer)
    return footer, b1 + b2, t1 + t2


def write_skeleton(path: Path, size: int, footer: bytes):
    with open(path, "wb") as f:
        f.truncate(size)
        f.seek(0)
        f.write(b"PAR1")
        f.seek(size - 8 - len(footer))
        f.write(footer)
        f.write(len(footer).to_bytes(4, "little"))
        f.write(b"PAR1")


def bbox_column_indices(md):
    names = [md.schema.column(i).name for i in range(md.num_columns)]
    return {n: names.index(n) for n in ("xmin", "ymin", "xmax", "ymax")}


def select_row_groups(md, bbox):
    """Row groups whose bbox stats (over-approximated by global min/max) intersect bbox."""
    xmin, ymin, xmax, ymax = bbox
    ix = bbox_column_indices(md)
    selected = []
    for i in range(md.num_row_groups):
        rg = md.row_group(i)
        try:
            gx0 = rg.column(ix["xmin"]).statistics.min
            gy0 = rg.column(ix["ymin"]).statistics.min
            gx1 = rg.column(ix["xmax"]).statistics.max
            gy1 = rg.column(ix["ymax"]).statistics.max
        except Exception:  # noqa: BLE001
            selected.append((i, None))
            continue
        if gx0 < xmax and gx1 > xmin and gy0 < ymax and gy1 > ymin:
            lo = min(
                (c.dictionary_page_offset if c.has_dictionary_page else c.data_page_offset)
                for c in (rg.column(ci) for ci in range(rg.num_columns))
            )
            hi = max(rg.column(ci).file_offset for ci in range(rg.num_columns))
            selected.append((i, (int(lo), int(hi), (gx0, gy0, gx1, gy1))))
    return selected


def _jsonable(v):
    if isinstance(v, dict):
        return {k: _jsonable(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_jsonable(x) for x in v]
    if isinstance(v, (bytes, bytearray)):
        return bytes(v).hex()
    if isinstance(v, (datetime,)):
        return v.isoformat()
    if isinstance(v, float) and v != v:
        return None
    return v


def extract_file(file_info, bbox, out_dir: Path, cache_dir: Path):
    coll = file_info["collection"]
    name = f"{coll}-{file_info['id']}"
    size = file_info["size"]
    url = file_info["azure_url"] or file_info["aws_url"]
    print(f"[{coll}] file {file_info['id']} size={size/1048576:.1f} MiB url={url}", flush=True)

    footer, fb, ft = get_footer(url, size, cache_dir, name)
    print(f"  footer {len(footer)/1024:.0f} KiB in {ft:.1f}s", flush=True)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        sk = Path(td) / "skel.parquet"
        write_skeleton(sk, size, footer)
        md = pq.read_metadata(sk)
        selected = select_row_groups(md, bbox)
        spans = [(lo, hi - 1) for _, sp in selected for (lo, hi, _) in ([sp] if sp else [])]
        rg_ids = [i for i, sp in selected if sp is not None]
        print(f"  rows={md.num_rows} row_groups={md.num_row_groups} selected={rg_ids}", flush=True)
        for i, sp in selected:
            if sp is None:
                raise RuntimeError(f"row group {i} has no bbox stats; cannot prune safely")
            print(f"    rg {i}: bytes {sp[0]}..{sp[1]} ({sp[2]})", flush=True)

        fetched = 0
        elapsed = 0.0
        if spans:
            chunks, fetched, elapsed = fetch_ranges(url, spans, chunk=262144, concurrency=16)
            print(f"  fetched {fetched/1048576:.2f} MiB in {elapsed:.1f}s "
                  f"({fetched/1024/max(elapsed, 1e-6):.0f} KiB/s)", flush=True)
            with open(sk, "r+b") as f:
                for (lo, hi), data in zip(spans, chunks):
                    f.seek(lo)
                    f.write(data)

            pf = pq.ParquetFile(sk, memory_map=False)
            print("  arrow schema names:", pf.schema_arrow.names, flush=True)
            xmin, ymin, xmax, ymax = bbox
            x0 = pa.scalar(xmin); y0 = pa.scalar(ymin); x1 = pa.scalar(xmax); y1 = pa.scalar(ymax)
            tables = []
            for i in rg_ids:
                t = pf.read_row_group(i)
                if "bbox" in t.column_names:
                    bb = t["bbox"]
                    c_xmin = pc.struct_field(bb, "xmin"); c_ymin = pc.struct_field(bb, "ymin")
                    c_xmax = pc.struct_field(bb, "xmax"); c_ymax = pc.struct_field(bb, "ymax")
                else:
                    c_xmin = t["xmin"]; c_ymin = t["ymin"]; c_xmax = t["xmax"]; c_ymax = t["ymax"]
                mask = pc.and_(
                    pc.and_(pc.less(c_xmin, x1), pc.greater(c_xmax, x0)),
                    pc.and_(pc.less(c_ymin, y1), pc.greater(c_ymax, y0)),
                )
                tables.append(t.filter(mask))
            table = pa.concat_tables(tables)
            pf.close()
        else:
            table = None

    features = []
    if table is not None and table.num_rows:
        geom_col = table["geometry"].to_pylist()
        other_cols = [n for n in table.column_names if n not in ("geometry", "xmin", "ymin", "xmax", "ymax")]
        cols = {n: table[n].to_pylist() for n in other_cols}
        for r in range(table.num_rows):
            g = wkb.loads(geom_col[r])
            if g.is_empty:
                continue
            props = {n: _jsonable(cols[n][r]) for n in other_cols}
            features.append({
                "type": "Feature",
                "id": table["id"][r].as_py() if "id" in table.column_names else None,
                "geometry": mapping(g),
                "properties": props,
            })
    print(f"  -> {len(features)} features inside bbox", flush=True)
    return {
        "collection": coll,
        "file_id": file_info["id"],
        "file_size_bytes": size,
        "url_used": url,
        "aws_url": file_info["aws_url"],
        "azure_url": file_info["azure_url"],
        "stac_bbox": file_info["stac_bbox"],
        "row_groups_total": md.num_row_groups,
        "row_groups_selected": rg_ids,
        "row_group_spans": [{"row_group": i, "start": sp[0], "end": sp[1], "bbox": sp[2]} for i, sp in selected if sp],
        "bytes_fetched": fetched + fb,
        "footer_bytes": len(footer),
        "features_in_bbox": len(features),
    }, features


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--release", default="2026-12-16.0")
    ap.add_argument("--bbox", default="115.735,28.598,115.780,28.625")
    ap.add_argument("--types", default="building,water,building_part")
    ap.add_argument("--out-dir", default="raw")
    args = ap.parse_args()

    bbox = tuple(float(v) for v in args.bbox.split(","))
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cache_dir = out_dir / "footer-cache"
    stac = load_stac_index(args.release, cache_dir)

    meta_path = out_dir / "overture-extract-metadata.json"
    prev_files = []
    prev_started = None
    if meta_path.exists():
        try:
            prev = json.loads(meta_path.read_text(encoding="utf-8"))
            if prev.get("release") == args.release:
                prev_files = prev.get("files", [])
                prev_started = prev.get("started_at")
        except Exception:  # noqa: BLE001
            prev_files = []
    meta_all = {
        "started_at": prev_started or datetime.now(timezone.utc).isoformat(),
        "latest_run_at": datetime.now(timezone.utc).isoformat(),
        "release": args.release,
        "bbox_wgs84": list(bbox),
        "source": "Overture Maps Foundation, buildings theme / base theme water",
        "access_method": "STAC index + parallel HTTP range GETs on Azure mirror (see fetch_overture_extract.py)",
        "license": "ODbL 1.0 (https://opendatacommons.org/licenses/odbl/) - (c) Overture Maps Foundation contributors",
        "files": [f for f in prev_files if f.get("collection") not in [t.strip() for t in args.types.split(",")]],
    }
    for coll in [t.strip() for t in args.types.split(",") if t.strip()]:
        files = stac_files(stac, coll, bbox)
        if not files:
            print(f"[{coll}] no STAC files intersect bbox")
            continue
        for fi in files:
            meta, feats = extract_file(fi, bbox, out_dir, cache_dir)
            raw_path = out_dir / f"overture-{coll}-raw-wgs84.geojson"
            fc = {
                "type": "FeatureCollection",
                "name": f"overture-{coll}-raw-wgs84-{args.release}",
                "overture_release": args.release,
                "bbox_wgs84": list(bbox),
                "license": "ODbL 1.0",
                "attribution": "© Overture Maps Foundation contributors",
                "features": feats,
            }
            raw_path.write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")
            meta["raw_geojson"] = raw_path.name
            meta_all["files"].append(meta)
            print(f"  wrote {raw_path} ({raw_path.stat().st_size/1024:.0f} KiB)", flush=True)

    meta_all["finished_at"] = datetime.now(timezone.utc).isoformat()
    (out_dir / "overture-extract-metadata.json").write_text(
        json.dumps(meta_all, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("done")


if __name__ == "__main__":
    main()
