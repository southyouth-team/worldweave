# Overture 建筑数据补充流程

本目录脚本用于从 Overture Maps 获取目标区域建筑 footprint，作为 Round 6 OSM 数据的独立覆盖度校核来源。

## 执行

```bash
python -m pip install overturemaps shapely
python demos/nanchang-campus/tools/download_overture_buildings.py
python demos/nanchang-campus/tools/audit_overture_buildings.py
```

脚本会自动读取 Demo 内的 Round 6 合并校园范围候选，按 bbox 下载 `building` 与 `building_part`，再分别筛选与候选范围相交的几何。当前使用 Overture 官方 Python CLI，默认解析其最新可用 release；具体 release 和获取时间会记录在下载元数据中。

下载完成后执行审计脚本，生成逐要素复核 CSV、来源分布、重复 ID、无效几何及高度字段覆盖统计。审计报告仅用于分诊，不替代影像核验。

## 输出

- `public/data/gis/candidates/overture-buildings.geojson`
- `public/data/gis/candidates/overture-building-parts.geojson`
- `public/data/gis/overture-download-metadata.json`
- `public/data/gis/overture-qa-report.json`
- `public/data/gis/OVERTURE_QA_REPORT.md`
- `public/data/gis/overture-building-review.csv`（有候选要素时生成）

## 质量控制

- 下载 BBOX 从候选校园范围自动计算，并向外增加小幅缓冲；它不是校园边界。
- 合并 OSM 校园面仅用于空间过滤，不是官方测绘边界。
- building 与 building_part 分开保存，不能直接同时拉伸，否则可能重复建模。
- 所有下载结果都是候选数据，需影像和来源核验后才能提升为正式图层。
- 保留 Overture 原始属性；没有高度时不推算实测高度。
- 当前执行环境无法完成远端 DNS 访问，因此没有声称已获取 Overture 数据。脚本需要在可联网环境运行。

## 官方依据

- https://docs.overturemaps.org/getting-data/
- https://docs.overturemaps.org/getting-data/overturemaps-py/
- https://docs.overturemaps.org/guides/buildings/
