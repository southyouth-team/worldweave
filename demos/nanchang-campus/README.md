# 南昌工学院校园 Demo

独立运行的 WorldWeave GIS 空间核验场景。当前阶段优先验证真实空间数据的坐标、拓扑和来源，不将未经核验的数据包装成最终校园模型。

## 本地运行

```bash
cd demos/nanchang-campus
npm install
npm run dev
```

生产构建：

```bash
npm run build
npm run preview
```

## 当前展示

- Round 6 OSM 候选校园工作范围、建筑 footprint、道路、水体、运动场地及 POI。
- 可选加载 Overture `building` 与 `building_part` 候选层；未下载时不会阻断场景启动。
- WGS84 → UTM 50N → Three.js 米制局部坐标转换。
- 图层开关、轨道控制和视角重置。
- 建筑仅显示 footprint，不推断高度；候选数据不代表测绘级底图。

## 数据位置

GeoJSON 放在 `public/data/gis/candidates/`，metadata 位于 `public/data/gis/metadata.json`。当前候选图层均需 QA 后才能升级到正式 `layers/`。

## 重要限制

1. 两个相邻院校范围作为连续物理空间组织 Demo，保留原机构来源；南昌医学院九龙湖校区排除。
2. 合并 OSM 范围只是分析裁切候选，不是官方权属边界或测绘边界。
3. 六个建筑候选未逐栋影像核验。
4. 现有导览图描绘尚未通过可定位控制点与 WGS84 配准，因此本 Demo 不把候选图层伪装成已与手绘建筑布局对齐。
5. 绿地面当前为 0，仅表示数据缺口。
6. Round 3 图片错配产生的 41 个建筑包络坐标已作废。
7. Overture 建筑主题融合 OSM、Esri 和机器学习来源；部分 ML footprint 精度较低，需逐栋影像复核。`building` 与 `building_part` 是父级轮廓和分体表达，不可不经关联去重直接叠加拉伸。
8. Overture 建筑主题包含 OSM 数据，按 ODbL 发布；分发衍生数据库前必须评估 share-alike 义务。

## 数据许可

候选数据包含 OpenStreetMap 内容，遵循 ODbL。展示署名：© OpenStreetMap contributors — https://www.openstreetmap.org/copyright。分发衍生数据库前评估 ODbL share-alike 义务。
