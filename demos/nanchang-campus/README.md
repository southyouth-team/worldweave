# 南昌工学院 3D 校园 Demo

这是一个独立运行的 WorldWeave 校园场景展示工程，不依赖仓库根目录现有应用。

## 启动

```bash
cd demos/nanchang-campus
npm install
npm run dev
``

## 当前交互

- Three.js 实时 3D 校园场景与 OrbitControls 漫游
- 校园地标列表、点击定位与场景对象拾取
- 白昼 / 黄昏 / 夜景环境切换
- 鸟瞰 / 近地视角切换
- 地标标注、道路、绿化图层开关
- 桌面端与移动端响应式界面

## 参考资料\n\n- [南昌工学院招生信息网：美丽校园](https://zsb.ncpu.edu.cn/xiaoyuansh/meilixiaoyuan/)（地标名称与校园照片）\n- [南昌工学院校园导览地图及学校资料 PDF](https://jxxy.ncpu.edu.cn/uploadfile/2024/07/10/1720599350110118.pdf)（校园整体空间关系参考）\n- [南昌工学院图书馆：本馆简介](https://lib.ncpu.edu.cn/index/Gaikuang/gaikuang?id=1)（图书馆建筑与功能资料）\n\n## 场景数据口径

场景参考南昌工学院公开校园导览资料构建，包含图书馆、致远楼、笃行楼、望月湖、景明桥、宿舍楼群、电子信息楼、食堂、民族活动中心等校园元素。

当前建筑位置、尺寸和道路关系为演示级空间布局，不代表官方测绘坐标或真实建筑尺寸。下一阶段应通过校方总平面图、无人机正射影像或实地采集校准空间数据，并逐步替换程序化建筑模型。

## 运行说明

该 Demo 使用独立 package.json 和 Vite 配置入口，依赖仅在本目录安装。后续可将场景数据、模型资产和交互模块迁入 WorldWeave 正式产品。
