# 标准调幅 AM｜调制与解调交互课堂

一个可直接部署到 GitHub Pages 的静态交互教学网站。

在线访问：<https://weissgg.github.io/am-teaching-web/>

页面包含：前测寻音、三重追问、学习目标、为什么解调 / 什么是解调 / 如何解调、调制与相干解调频谱动画、非相干与相干解调框图、红蓝对抗、音频挑战、参数扫描、思维导图与贯穿式信号实验台。

## 项目结构

```text
.
├── index.html                     # 页面入口
├── styles.css                     # 样式
├── app.js                         # 交互与音频逻辑
├── packing.png / courier.png      # 类比插图
├── am-wave-clean.svg              # AM 波形图
├── envelope-circuit-clean.svg     # 包络检波电路图
├── engineer.png / soldier.png     # 身份角色插图
├── am-modulated.wav               # 前测已调音频
├── audio1.wav / audio2.wav / audio3.wav                  # 三组接收音频
├── audio1-demod.wav / audio2-demod.wav / audio3-demod.wav # 解调后音频
├── audio3-demod-threshold.wav     # 音频3门限失真输出
├── *-web.mp3                      # 网页播放用的轻量音频（共约 550 KB）
├── .nojekyll                      # 让 GitHub Pages 直接按静态文件发布
├── .gitignore
└── README.md
```

无需安装依赖，无需构建。

## 性能设计

- 页面入口 `index.html` 约 62 KB，样式与脚本分离加载。
- 图片使用懒加载，滚动到相应章节时才请求。
- 音频不在首屏预加载；点击音频按钮或发起挑战时才读取对应文件。
- 网页播放使用约 550 KB 的 `*-web.mp3` 轻量版本；原始 `*.wav` 保留在仓库中供下载或再加工。`audio1/2/3-web.mp3` 为保持浏览器可听，将载波分别下移至 5.5 / 4.5 / 3.5 kHz 后压缩，时长与包络不变。
- 红蓝对抗中音频1/2/3 的波形图使用原始 WAV 的采样数据绘制，与轻量播放文件解耦，保留原来的幅度、载波疏密和噪声细节。
- 音频与图片通过 jsDelivr CDN（`gcore.jsdelivr.net`）加载，CSS/JS 仍由 GitHub Pages 提供；媒体地址中的 `weissgg/am-teaching-web@main` 需与本仓库保持一致。更新媒体后若 CDN 仍返回旧文件，可访问 `https://purge.jsdelivr.net/gh/weissgg/am-teaching-web@main/文件名` 刷新缓存。
- 各类资源采用独立文件，可被浏览器缓存，后续访问无需重复下载全部内容。

## 部署到 GitHub Pages

### 方式一：网页上传

1. 在 GitHub 新建一个**公开仓库**，例如 `am-teaching-web`。
2. 进入仓库首页，点击 **Add file → Upload files**。
3. 把本文件夹中的**全部文件**上传到仓库根目录并提交：包括 `index.html`、`styles.css`、`app.js`、全部 `.png` / `.svg` / `.wav` / `*-web.mp3` 资源，以及 `.nojekyll`、`.gitignore`、`README.md`。
4. 打开仓库 **Settings → Pages**。
5. 在 **Build and deployment** 中设置：
   - **Source**：`Deploy from a branch`
   - **Branch**：`main`
   - **文件夹**：`/ (root)`
6. 点击 **Save**，等待 1–3 分钟。

访问地址：

```text
https://<你的用户名>.github.io/<仓库名>/
```

如果仓库名恰好是 `<你的用户名>.github.io`，访问地址就是：

```text
https://<你的用户名>.github.io/
```

### 方式二：Git 命令行上传

在 GitHub 新建仓库后，在本文件夹打开终端：

```bash
git init -b main
git add .
git commit -m "Deploy AM interactive classroom"
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

推送完成后，按上面的步骤在 **Settings → Pages** 中选择 `main` 分支的 `/ (root)` 目录即可。

## 本地预览

在项目文件夹中运行：

```bash
python -m http.server 8000
```

浏览器打开：

```text
http://localhost:8000/
```

## 说明

- 请保持所有资源的文件名和相对位置不变；如果只上传 `index.html`，图片、音频和交互将无法加载。
- 浏览器可能限制自动播放声音；点击页面上的音频按钮即可播放。
- 如后续修改页面内容，请同步提交对应的 HTML、CSS、JS 或资源文件。
