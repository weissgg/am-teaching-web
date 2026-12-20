# 标准调幅 AM｜调制与解调交互课堂

一个可直接部署到 GitHub Pages 的单文件交互教学页面。

页面包含：前测寻音、三重追问、学习目标、为什么解调 / 什么是解调 / 如何解调、调制与相干解调频谱动画、非相干与相干解调框图、红蓝对抗、音频挑战、参数扫描、思维导图与贯穿式信号实验台。

## 项目结构

```text
.
├── index.html    # 完整教学页面（样式、脚本、图片、音频全部内嵌）
├── .nojekyll     # 让 GitHub Pages 直接按静态文件发布
├── .gitignore
└── README.md
```

无需安装依赖，无需构建，也无需额外资源目录。

## 部署到 GitHub Pages

### 方式一：网页上传

1. 在 GitHub 新建一个**公开仓库**，例如 `am-demod-class`。
2. 进入仓库首页，点击 **Add file → Upload files**。
3. 把本文件夹中的 `index.html`、`.nojekyll`、`.gitignore`、`README.md` 上传到仓库根目录并提交。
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

- 页面是自包含的：图片、音频、CSS 与 JavaScript 均已内嵌，直接打开 `index.html` 也能完整运行。
- 浏览器可能限制自动播放声音；点击页面上的音频按钮即可播放。
- 如后续修改页面内容，可直接替换并提交 `index.html`。
