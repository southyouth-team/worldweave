<p align="center"><img src="public/brand-logo.png" alt="Worldweave logo" width="96" /></p>

# Worldweave · 织界

<p>
  <img alt="License: CC BY-NC-SA 4.0" src="https://img.shields.io/badge/license-CC%20BY--NC--SA%204.0-lightgrey" />
  <img alt="Vue 3" src="https://img.shields.io/badge/Vue-3-42b883" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-r180-black" />
  <img alt="NestJS" src="https://img.shields.io/badge/NestJS-11-e0234e" />
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-16%2B%20%7C%20PostGIS-336791" />
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20.19%2B-339933" />
  <a href="https://github.com/southyouth-team/worldweave/actions/workflows/frontend-ci.yml"><img alt="Frontend CI" src="https://github.com/southyouth-team/worldweave/actions/workflows/frontend-ci.yml/badge.svg?branch=main" /></a>
  <a href="https://github.com/southyouth-team/worldweave/actions/workflows/backend-ci.yml"><img alt="Backend CI" src="https://github.com/southyouth-team/worldweave/actions/workflows/backend-ci.yml/badge.svg?branch=main" /></a>
</p>

**源码公开的 AI 世界构建器。**
Worldweave 不是地图查看器，而是一个世界构建器：从一个地块开始，扩展边界、铺设道路、放置或生成建筑，调节这个世界的环境时间，然后把完成的版本发布成别人可以走进去探索的 3D 世界。校园只是内置示例场景——同一个工作台可以用于园区、展场、乐园或任何等距世界。

> Source-available AI world builder. Start with a plot, shape a world, give it time, and publish it for others to explore.

> 本项目使用 **CC BY-NC-SA 4.0**：允许非商业使用、修改和分发，要求署名并以相同协议共享；禁止商业用途。它不是 OSI 认证的开源许可证。商业使用需单独授权。

## 什么是 Worldweave

Worldweave 把「搭建、生成、拥有时间、发布与协作」放在同一个工作台里：

- **搭建**：从一块地块开始扩展世界，铺路、放置模型、编辑占地轮廓和地块边界。
- **生成**：用对话和参考图让 AI 分阶段生成建筑与场景模型，部件可继续局部微调。
- **世界时间**：每个世界有自己的环境时间——时刻决定日出日落与光照，天气、风力和人工照明可以独立调整。
- **发布**：成员提交冻结版本，管理员用 3D 视图审核模型与位置，通过后首页切换成这份世界，访客可以直接走进去探索。

> 当前“世界时间”是可调的环境时间（时刻 / 天气 / 光照 / 风），不是完整的历史或事件模拟；季节循环、昼夜自动推进和事件脚本在路线图中。

## 界面预览

| 首页 | 世界沙盒 |
| --- | --- |
| ![首页](docs/screenshots/homepage.png) | ![世界沙盒](docs/screenshots/sandbox.png) |
| 只渲染管理员审核通过的世界版本 | 地块、道路、模型与环境编辑 |

| 发布审核（3D 预览） | AI 模型工作台 |
| --- | --- |
| ![发布审核](docs/screenshots/publish-review.png) | ![AI 模型工作台](docs/screenshots/model-editor.png) |
| 直接查看提交快照中的模型和位置 | 对话式生成、部件选择与视觉质检 |

| 管理后台 | 站点设置 |
| --- | --- |
| ![管理后台](docs/screenshots/admin.png) | ![站点设置](docs/screenshots/site-settings.png) |
| 加入申请 / 发布审核 / 成员 / 设置 | 品牌、标题、SEO、logo 与浏览器预览 |

> 截图使用 demo 数据，仅用于展示界面。

## 目录

- [什么是 Worldweave](#什么是-worldweave)
- [功能](#功能)
- [架构](#架构)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [生产部署](docs/PRODUCTION_DEPLOYMENT.md)
- [环境变量](#环境变量)
- [项目结构](#项目结构)
- [数据与存储](#数据与存储)
- [API 概览](#api-概览)
- [开发与测试](#开发与测试)
- [安全部署](#安全部署)
- [当前协作边界](#当前协作边界)
- [路线图](#路线图)
- [常见问题](#常见问题)
- [贡献与致谢](#贡献与致谢)
- [许可证](#许可证)

## 功能

### 世界编辑

- 2.5D 等距与 3D 透视双视图；总览、角色跟随、第一人称。
- 地块化世界：区块扩建/回收、边界、占地轮廓。
- 道路绘制、端点拉伸、断点拐弯、路口自然过渡、道路中心线。
- 模型放置、移动、旋转、缩放、复制、删除；碰撞与可通行性检查。
- 时间、天气、风、人工照明与天空运行时。

### AI 建模

- spec-first 分阶段生成：blockout → structure → material。
- 每阶段视觉质检；单张多视角对比表；失败自动重试。
- 修改前截图作为复检基线；修改/修复闭环。
- 部件选择与局部编辑；可编辑文字牌（`userData.textSpec`）。
- 角色生成同样进入工作台，支持应用到玩家。
- 管理员专属「全局 AI 管理助手」：开放动作框架 + 规范治理——统一识别资产实例/树/参考要素/程序化模型/GLB 及道路中心线/校门/校园范围，支持自然语言生成新模型资产（AI/源码/参数化后备）、引用资产沿路径批量放置实例、变换/复制/删除实例与程序化源码修改；管理员确认后执行，提供进度/取消/重试、实例级验收警告与整批撤销（详见 [docs/GLOBAL_AI_ASSISTANT_ACTIONS.md](docs/GLOBAL_AI_ASSISTANT_ACTIONS.md)）。

### 发布与协作

- 服务端共享工作区：沙盒快照保存在后端，按地块记录版本，不再依赖某个成员的浏览器。
- 地块租约锁 + 心跳续租：同一地块被占用时第二名成员会收到明确提示；断线后锁自动过期，管理员可强制解锁。
- 在线成员列表：显示当前在线成员与正在查看的地块；编辑器内可打开「协作」面板查看锁和最近同步状态。
- 按地块保存：不同地块可以同时编辑，服务端只合并本次改动的地块；同一地块用 `expectedVersions` 拦截覆盖，冲突返回 409 并提示刷新。
- 已发布模型可以继续修改：编辑先进入共享工作区，首页仍显示已发布版本；只有重新提交发布申请并通过审核后才会上线。
- 邮件通知：独立配置 SMTP、管理员收件人与通知开关；新加入申请、新发布申请通知管理员，审核通过/驳回/过期通知提交人。
- 成员提交发布申请：冻结快照 + 说明 + 720px 缩略图。
- 发布快照按内容哈希去重：与当前首页版本相同、或与上次提交内容相同会直接拒绝，避免重复待审。
- 管理员在后台用 **3D 视图** 查看提交快照；右侧列出相对当前首页版本的新增/修改/删除模型。
- 改动模型在预览中高亮，点击可定位；每项支持单独打开 3D 详情和前后字段对比。
- 通过后切换全局首页版本；旧的待审申请自动标记为未发布（已过期），不会被一起发布。
- 驳回可填写原因，成员在沙盒中能看到审核意见。

### 账号与管理

- 管理员 / 团队成员两种角色；未登录只能浏览首页。
- 加入申请（含通知邮箱）→ 管理员审核 → 自动创建账号 + 一次性临时密码。
- 审核结果通过邮件发送给申请人；管理员可在团队成员页维护成员邮箱。
- 首次登录强制改密；成员可自行改密。
- 成员启停用、角色调整、重置密码、登录失败限流。
- 管理员可在编辑台打开「全局 AI 管理助手」，用自然语言完成场景级创作（例如沿校园外围道路内侧生成并批量放置围墙、批量变换/复制/删除任意场景对象、修改程序化模型源码）；所有执行需管理员确认，执行结果需检查后手动保存并支持整批撤销。

### 站点系统

- 品牌名、副标题、首页/沙盒/设置页标题。
- description / keywords / author / OG 信息、主题色。
- logo 上传与浏览器窗口实时预览。
- 首页、登录页、后台、沙盒共享同一份站点配置。

## 架构

```mermaid
flowchart LR
  U[管理员 / 团队成员 / 访客] --> W[Vue 3 前端]
  W --> T[Three.js / Rapier]
  W --> A[NestJS API]
  A --> P[(PostgreSQL + PostGIS)]
  A --> F[(ASSET_STORAGE_DIR)]
  A --> AI[AI 图像 / 视觉服务]
  A --> S[会话 / 角色 / 审核]
```

发布审核流程：

```mermaid
sequenceDiagram
  participant M as 团队成员
  participant E as 世界沙盒
  participant A as 管理员
  participant H as 首页
  M->>E: 编辑模型、地块、道路
  M->>A: 提交发布申请 + 冻结快照
  A->>A: 3D 预览模型与位置
  alt 审核通过
    A->>H: 切换全局发布版本
    A->>M: 其他待审版本标记过期
  else 审核驳回
    A->>M: 审核意见
  end
```

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | Vue 3、Vite、Three.js、Rapier |
| 后端 | NestJS、TypeORM、PostgreSQL / PostGIS |
| 数据库 | 版本化 migration；角色、会话、申请、发布请求 |
| 存储 | 本地文件系统（可通过 `ASSET_STORAGE_DIR` 挂载持久卷） |
| AI | 兼容 OpenAI 风格的图像 / 视觉模型服务 |

## 快速开始

### 环境要求

- Node.js 20.19+（推荐 24 LTS）
- npm 10+
- PostgreSQL 16+，PostGIS 3.4+
- 可选：AI 图像/视觉模型服务

### 前端

```bash
npm install
npm run dev
```

打开 <http://localhost:5173/>。

### 后端

```bash
cd server
cp .env.example .env
# 修改 .env 中的数据库连接
npm install
npm run db:migrate
npm run start:dev
```

后端默认监听 <http://localhost:3001>，API 前缀 `/api/v1`，开发环境 Swagger 在 <http://localhost:3001/api/docs>。

开发环境首次启动会自动创建管理员 `admin / Admin@12345`，并强制首次登录改密。**生产环境必须设置 `ADMIN_USERNAME` / `ADMIN_PASSWORD`。**

### Docker Compose（本地开发体验）

```bash
docker compose up --build
```

打开 <http://localhost:8080/>，默认管理员 `admin / Admin@12345`（可通过 `ADMIN_PASSWORD` 覆盖）。数据库和上传目录使用 Compose volumes 持久化。

> 这条命令是本地开发/演示用的，`NODE_ENV=development`，会使用默认密码并自动执行迁移。**不要用它部署公网生产环境。**

### 生产部署

生产环境不要用 `docker compose up --build`，使用独立的 `docker-compose.prod.yml`、Caddy HTTPS 和 GHCR 镜像。

GHCR 镜像构建成功后，服务器满足以下条件即可一行部署：

- 已安装 Docker / Docker Compose
- 域名 A 记录指向服务器
- 开放 `22`、`80`、`443`
- GHCR 镜像 public，或服务器已 `docker login ghcr.io`

```bash
curl -fsSL https://raw.githubusercontent.com/southyouth-team/worldweave/main/scripts/install-prod.sh | sudo bash -s -- world.example.com
```

这会下载生产 Compose/Caddyfile、生成 `.env.production`、拉取 GHCR 镜像并启动。

仓库还包含：

- `docker-compose.prod.yml`：Caddy + web + server + PostGIS
- `Caddyfile`：自动 HTTPS、`/api` 反向代理、30MB 请求体上限
- `.env.production.example`：域名、数据库、管理员和 AI Key 模板
- `scripts/setup-prod-env.sh`：只询问域名，其余自动推断并生成强密码
- `scripts/install-prod.sh`：一键拉取 GHCR 镜像并部署
- `scripts/backup-prod.sh`：备份数据库和上传目录，默认保留 14 天
- `.github/workflows/deploy.yml`：测试、构建 GHCR 镜像并通过 SSH 部署

完整步骤、GHCR 权限、备份和回滚见 [docs/PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md)。

### 主要入口

| 地址 | 说明 |
| --- | --- |
| `/` | 首页：只渲染管理员审核通过的世界版本 |
| `/world-sandbox-mvp` | 世界沙盒编辑器（需登录） |
| `/admin` | 管理后台：加入申请、发布审核、成员、站点设置 |
| `/admin?view=settings` | 管理后台 · 站点设置 |
| `/join` | 申请加入团队 |
| `/login` | 登录 |

## 环境变量

完整配置见 `server/.env.example`。

| 变量 | 说明 |
| --- | --- |
| `NODE_ENV` | `development` / `production` |
| `PORT` / `API_PREFIX` | 后端端口与 API 前缀 |
| `CORS_ORIGIN` | 允许的前端来源，多个用逗号分隔 |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | PostgreSQL 连接 |
| `DB_SSL` / `DB_LOGGING` | 数据库 SSL 与 SQL 日志 |
| `ASSET_STORAGE_DIR` | 上传、发布快照的持久化目录 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `ADMIN_DISPLAY_NAME` | 初始管理员（生产必填） |
| `AUTH_ALLOW_DEV_HEADER` | 是否允许开发用 `X-Dev-User-Id` 兼容层；生产建议 `false` |
| `IMAGE_API_KEY` / `IMAGE_API_BASE_URL` / `IMAGE_MODEL` | AI 图像/模型生成服务（站点默认） |
| `VISION_API_KEY` / `VISION_API_BASE_URL` / `VISION_MODEL` | 视觉/文本模型服务（站点默认；图片生成未单独配置时复用其鉴权与 Base URL） |
| `AI_SETTINGS_ENCRYPTION_KEY` | 可选：加密用户自带 AI API Key 的密钥（AES-256-GCM）。未配置时按 `ASSET_TOKEN_SECRET` → `VISION_API_KEY` 顺序派生；修改后已保存的用户 Key 需重新填写 |
| `ASSET_TOKEN_SECRET` | 可选：服务端签名密钥（同时作为用户 AI Key 加密密钥的次级回退来源）；不随用户凭证变化 |
| `VITE_API_BASE_URL` | 前端访问的后端地址 |

### 用户自带 AI API Key

登录用户在编辑台顶栏点击「AI 设置」可填写自己的 AI 凭证，分别配置「文本 / 视觉模型」（模型生成与修改、识图、建筑参数设计、视觉质检、全局 AI 助手）和可选的「图像生成模型」。对应类别的 AI 请求会优先使用该用户自己的凭证；未配置的类别回退到站点环境变量默认配置，只配置文本/视觉模型不会改变图像生成使用的凭证。

- API Key 只保存在服务端 `user_ai_settings` 表，使用 AES-256-GCM（随机 IV）加密，接口与前端只显示掩码，不写日志，不写入浏览器存储。
- 加密密钥按 `AI_SETTINGS_ENCRYPTION_KEY` → `ASSET_TOKEN_SECRET` → `VISION_API_KEY` 顺序解析；三者都未配置时无法保存用户凭证。
- 该功能依赖登录会话（生产环境 `AUTH_ALLOW_DEV_HEADER=false`），接口为 `/api/v1/me/ai-settings`。

## 项目结构

```text
src/
  App.vue                 首页、路由与全局壳
  components/
    WorldSandboxMvp.vue   世界沙盒编辑器
    ProceduralModelEditor.vue  AI 模型工作台
    AdminConsolePage.vue  管理后台（侧边菜单）
    SiteSettingsPage.vue  站点设置（可嵌入后台）
    EmailSettingsPage.vue 邮件通知配置（可嵌入后台）
    SnapshotPreview3D.vue 发布快照 3D 预览
    Auth*.vue             登录 / 申请 / 改密
  three/                  场景引擎、相机、物理、程序化资产
  site/                   站点配置与文档 meta
  auth/                   会话与角色 API
  publish/                发布申请 API
server/
  src/modules/auth/       账号、会话、申请、成员
  src/modules/publish-requests/ 发布申请与审核
  src/modules/site-settings/    站点品牌配置
  src/modules/email-notifications/ SMTP 配置与审核通知
  src/modules/assets/     资产、底图、AI 生成
  src/database/migrations/
docs/                     架构、数据契约、历史规划与截图
public/                   favicon、manifest、静态数据
```

## 数据与存储

- `ASSET_STORAGE_DIR/homepage-snapshots/`：审核通过的全局首页快照（`__published__.json`）。
- `ASSET_STORAGE_DIR/publish-requests/`：成员提交的冻结快照文件。
- `ASSET_STORAGE_DIR/campus-*/`：底图、建筑模板、视觉资产与程序化资产。
- PostgreSQL：账号、会话、加入申请、发布请求、校园/地图/场景数据。
- 运行期上传和快照默认不进入 Git；生产环境请使用持久卷并定期备份。

## API 概览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/v1/auth/login` | 用户名密码登录，写入 httpOnly 会话 Cookie |
| `POST` | `/api/v1/auth/logout` | 退出并销毁服务端会话 |
| `GET` | `/api/v1/auth/me` | 当前登录账号 |
| `POST` | `/api/v1/auth/change-password` | 修改密码并注销其他会话 |
| `POST` | `/api/v1/auth/join-applications` | 提交加入申请（公开） |
| `GET` | `/api/v1/site-settings` | 读取全局站点配置（公开） |
| `PUT` / `DELETE` | `/api/v1/site-settings` | 保存 / 重置站点配置（管理员） |
| `GET` | `/api/v1/collab/workspace` | 读取共享世界快照、地块版本、锁与在线成员 |
| `GET` | `/api/v1/collab/status` | 轮询协作状态（不含完整快照） |
| `POST` | `/api/v1/collab/presence` | 上报在线状态与当前地块 |
| `POST` | `/api/v1/collab/locks` | 获取地块租约锁（冲突返回 409） |
| `POST` | `/api/v1/collab/locks/heartbeat` | 续租地块锁 |
| `POST` | `/api/v1/collab/locks/release` | 主动释放地块锁 |
| `POST` | `/api/v1/collab/workspace` | 按改动地块保存共享世界（版本冲突返回 409） |
| `POST` | `/api/v1/admin/collab/force-unlock` | 管理员强制解锁并写审计日志 |
| `POST` | `/api/v1/admin/scene-assistant/plan` | 管理员全局 AI 规划：开放动作 schema（生成资产/放置/变换/复制/删除/实例覆盖/改源码/查询）与规范校验（仅规划，不直接写入场景） |
| `POST` | `/api/v1/admin/scene-assistant/execute` | 管理员确认后执行动作：`create_asset` 生成/入库模型资产，`modify_model` 返回候选源码供前端隔离构建；场景实例动作由编辑台引擎执行 |
| `GET` / `PUT` / `DELETE` | `/api/v1/me/ai-settings` | 读取 / 保存 / 清除当前登录用户自己的 AI 凭证配置（API Key 仅返回掩码） |
| `GET` / `PUT` | `/api/v1/admin/email-settings` | 读取 / 保存邮件通知配置（密码不回传） |
| `POST` | `/api/v1/admin/email-settings/test` | 发送测试邮件 |
| `GET` | `/api/v1/admin/email-settings/log` | 最近邮件发送记录 |

邮件通知的字段、事件、测试流程和常见 SMTP 问题见 [docs/EMAIL_NOTIFICATIONS.md](docs/EMAIL_NOTIFICATIONS.md)。
| `POST` | `/api/v1/publish-requests` | 成员提交发布申请 |
| `GET` | `/api/v1/publish-requests/mine` | 自己的发布申请记录 |
| `GET` | `/api/v1/admin/publish-requests` | 管理员查看发布申请 |
| `GET` | `/api/v1/admin/publish-requests/:id/snapshot` | 管理员读取冻结快照 |
| `POST` | `/api/v1/admin/publish-requests/:id/approve` | 通过并写入首页 |
| `POST` | `/api/v1/admin/publish-requests/:id/reject` | 驳回发布申请 |
| `GET` | `/api/v1/published-homepage` | 公开读取当前首页版本 |
| `GET` | `/api/v1/admin/join-applications` | 管理员查看加入申请 |
| `POST` | `/api/v1/admin/join-applications/:id/approve` | 通过并创建成员账号 |
| `GET` / `PATCH` | `/api/v1/admin/users`、`/api/v1/admin/users/:id` | 成员列表与角色/状态管理 |
| `POST` | `/api/v1/admin/users/:id/reset-password` | 重置成员密码 |

## 开发与测试

```bash
# 前端
npm test
npm run build

# 后端
cd server
npm test
npm run build
```

后端测试使用 Jest，前端使用 Vitest；当前前端 1335 项、后端 197 项测试通过。

## 安全部署

- `NODE_ENV=production`
- 设置强随机 `ADMIN_PASSWORD`，首次登录立即改密
- `AUTH_ALLOW_DEV_HEADER=false`，关闭开发身份兼容层
- 严格配置 `CORS_ORIGIN`，使用 HTTPS
- `ASSET_STORAGE_DIR` 使用持久化卷并限制目录访问权限
- 数据库使用最小权限账号，定期备份
- 登录、加入申请与 AI 生成接口在反向代理层增加限流
- 不要把 `.env`、数据库导出、用户密码、上传快照或未授权的校园数据提交到仓库

详见 [SECURITY.md](SECURITY.md)。

## 当前协作边界

已经具备：账号/角色、加入申请审批、成员管理、发布申请与 3D 审核、站点设置、服务端共享世界、地块版本与租约锁、在线成员、409 冲突处理、已发布模型只读保护与审计日志。

仍在路线图中：WebSocket 实时推送（当前在线状态与锁通过轮询刷新）、更完整的历史版本回滚、邮件模板可视化编辑。发布审核仍然提交提交时冻结的快照，审核期间的新修改不会自动进入待审版本。

## 路线图

详细计划见 [ROADMAP.md](ROADMAP.md)。

- 虚拟时间系统：世界时钟自动推进、昼夜循环、季节与天气周期、事件调度
- 服务端共享工作区 + 区块锁（租约/心跳/管理员强制解锁）+ 在线成员状态
- 已发布实体对普通成员只读的服务端强制与审计日志
- 发布快照的只读沙盒预览与版本对比
- 学校统一身份认证（CAS / OAuth2 / OIDC）
- AI 生成队列、成本限额与更细的接口限流

## 常见问题

**这是 OSI 开源项目吗？**
不是。CC BY-NC-SA 4.0 禁止商业使用，因此本项目属于 **source-available / 源码公开**，不是 OSI 认证的开源许可证。

**可以商用吗？**
不可以直接商用；需要单独获得商业授权。依赖库仍遵循各自许可证。

**管理员为什么不能编辑模型？**
当前角色按职责拆分：管理员负责成员、发布审核和站点设置；团队成员负责世界编辑和提交发布申请。

**发布后首页没变化？**
发布需要管理员在「发布审核」中通过；通过后首页读取的是全局 `__published__` 快照。

**上传的文件在哪里？**
默认在 `server/uploads/`，可通过 `ASSET_STORAGE_DIR` 改为持久化目录；这些运行期文件默认不纳入 Git。

**如何新增一个校园或世界？**
使用世界沙盒编辑地块、道路和模型，然后提交发布申请；项目本身不绑定某一所学校。

## 贡献与致谢

欢迎提交 Issue 和 Pull Request；请先跑通前后端测试，不要提交密钥、`.env`、上传快照或未授权的校园数据。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

感谢 Vue、Three.js、NestJS、TypeORM、Rapier、polygon-clipping 以及所有开源依赖的作者。

[![Star History Chart](https://api.star-history.com/svg?repos=southyouth-team/worldweave&type=Date)](https://star-history.com/#southyouth-team/worldweave&Date)

## 许可证

[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](LICENSE) © 2026 Worldweave contributors

- 允许：非商业使用、修改、分发；必须署名，衍生作品需以相同协议共享。
- 禁止：任何商业用途；商业使用需要单独获得授权。
- 本项目属于 **source-available / 源码公开**，不是 OSI 认证的开源项目。
- Creative Commons 不建议将 CC 许可用于软件；本项目选择它是因为“禁止商用”优先。依赖库仍遵循各自许可证。
- 示例校园数据、校名与校徽不在授权范围内。

许可证全文：<https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode>

## 示例数据与商标

南昌工学院相关的名称、校徽、平面图、扫描数据和演示模型仅用于展示与技术验证，**本项目不是学校官方项目**。代码许可证不授予这些商标、校名或数据的使用权；使用真实校园数据前请先取得授权，并在发布内容中注明来源。
