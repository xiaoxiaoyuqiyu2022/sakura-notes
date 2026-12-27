# 春日手帖 · Astro 个人博客

一个极简日系、樱花粉配色的轻量个人博客。使用 Astro 静态生成，文章通过 Markdown 管理，支持 GitHub Pages 自动部署。

## 本地运行

需要安装 Node.js 22 或更新版本。

```bash
npm install
npm run dev
```

终端会显示本地预览地址，通常是 `http://localhost:4321`。

## 写文章

在 `src/content/blog/` 新建 Markdown 文件，例如 `my-first-post.md`：

```md
---
title: "文章标题"
description: "文章摘要"
pubDate: 2026-12-27
category: "随笔"
tags: ["生活", "记录"]
draft: false
---

这里写正文。支持 Markdown 标题、列表、链接、图片和引用。
```

保存后，文章会自动出现在首页和文章列表中。`draft: true` 的文章不会公开生成。

## 部署到 GitHub Pages

1. 在 GitHub 新建一个仓库，例如 `my-blog`。
2. 修改 `astro.config.mjs`：
   - `site` 改成 `https://你的用户名.github.io`
   - `base` 改成 `/my-blog`（仓库名必须一致）。
3. 如果仓库名是 `你的用户名.github.io`，将 `base` 改成 `/`。
4. 将项目文件推送到仓库的 `main` 分支。
5. 打开仓库 **Settings → Pages**，在 **Build and deployment → Source** 选择 **GitHub Actions**。
6. 推送代码后，Actions 会自动构建并部署。完成后访问 `https://你的用户名.github.io/my-blog/`。

## 推送命令

```bash
git init
git add .
git commit -m "初始博客"
git branch -M main
git remote add origin https://github.com/你的用户名/你的仓库名.git
git push -u origin main
```

## 性能说明

- Astro 默认静态生成页面，文章内容无需浏览器端框架运行。
- 动画使用 CSS transition 和 IntersectionObserver，没有引入动画库。
- 支持 `prefers-reduced-motion`，尊重系统减少动态效果设置。
- 没有自动播放视频或大型背景图，保持首屏轻量。
- Google Fonts 为可选远程字体；如需完全自托管，可下载字体文件放入 `public/fonts/` 并修改布局中的字体声明。

## 发布前请替换

- `astro.config.mjs` 中的 GitHub 用户名和仓库名。
- 首页、关于页中的个人介绍和站点名称。
- `src/content/blog/hello-world.md` 示例文章。


## 可视化管理后台（新增）

在项目根目录双击 `启动博客管理后台.bat`，或在 PowerShell 执行：

```powershell
npm install
npm run admin
```

浏览器打开 http://localhost:4322。管理后台支持文章编辑、Markdown 实时预览、自动保存、历史版本恢复和图片上传。

首次安装依赖后，建议先将管理工具本身的改动提交到 GitHub：

```powershell
git add .
git commit -m "添加本地博客管理后台"
git push
```

之后日常写文章只需在管理后台点击“发布到 GitHub”。
