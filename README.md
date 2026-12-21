# 知史识地 · 山河有迹

交互式中国史地画册：沿刘备与苏轼的足迹走过两卷十三站，结合高德开放平台数据读史料、看水系、对照古今行程、查看周边一公里配套与扫码研学。

**在线体验（GitHub Pages）：** https://lucianaib2004.github.io/shanhe-youji/

> 在线静态版默认使用基于 Natural Earth 地形与水系绘制的纸本路线图（GCJ-02 坐标）和夜读模式，不包含任何 API Key。本地预览支持按需注入高德 JS API 2.0 与 Loca 三维底图。

## 主要功能

- **两卷十三站**：《蜀汉纪 · 刘备》（8 站，161–223 年）与《东坡志 · 苏轼》（5 站，1071–1097 年），附 27 条文献引用与随堂测。
- **等距 / 按年代双模式时间轴**：支持真实年差 proportional 排布、年差间距标识、双排防重叠标签、历史阶段筛选、按年差比例自动播放与 Web Speech 语音伴读。
- **统一全图册赏画 (`#gallery`)**：收录扉页青绿山水与全部 13 站插画（共 14 幅），支持从封面 `赏画 · 全图册` 与正文 `看原画` / 插画本体进入，键盘左右键 / 触控滑动翻页，并可一键跳读对应站点。
- **空间对照与研学工具**：一公里内五类 POI 检索对照、高德千舆 JSON 本地导入（仅保存在当前浏览器）、两卷高德个人地图纯矢量二维码及单站导航/打车链接。

## 本地运行与测试

需要 Node.js（推荐 20+）；端到端冒烟测试需要 Python + Playwright（Chrome）。

```bash
# 本地启动（默认离线纸本模式；若配置 .env 则自动为回环预览注入高德 JSAPI 配置）
node scripts/serve.mjs --port 8788

# 运行全部单元与属性测试
node --test tests/deterministic-engine.test.mjs tests/engine-properties.test.mjs tests/timeline-properties.test.mjs tests/paper-map-properties.test.mjs tests/preview-server.test.mjs

# 体积与视觉门禁审计
node scripts/taste-gate.mjs

# 浏览器端到端冒烟测试
python tests/atlas_smoke.py
```

## 目录说明

- `public/`：可直接发布的纯静态站点（GitHub Pages 部署来源，全部采用相对路径，含 `.nojekyll`）。
- `src/amap-deterministic-engine.mjs`：确定性高德构建与缓存引擎（限流、重试、去重合并、离线重放、安全防泄漏）。
- `scripts/`：离线/在线构建脚本 `enrich-and-build.mjs`、本地预览服务器 `serve.mjs`、体积与设计审计门禁 `taste-gate.mjs`。
- `tests/`：数据引擎、时间轴、纸本地图布局的属性测试与 Playwright 冒烟测试。
