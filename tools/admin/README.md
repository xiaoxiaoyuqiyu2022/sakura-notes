# Sakura Admin（本地博客管理后台）

## 启动

在项目根目录打开 PowerShell：

```powershell
npm install
npm run admin
```

浏览器访问 http://localhost:4322

停止：回到终端按 `Ctrl + C`。

## 功能

- Markdown 文章新建、编辑、删除
- Markdown 实时预览（服务端渲染并清理 HTML）
- 自动保存（输入停止约 0.9 秒后保存）
- 历史快照与恢复（保存在本地 `.sakura-history/`，不会推送到网站）
- 图片上传到 `public/images/`，并复制 Markdown 引用
- 发布前确认，然后只暂存 `src/content/blog` 和 `public/images`，执行 Git commit / push

## 注意

- 服务只绑定 `127.0.0.1`，仅本机可访问。
- 发布功能要求项目已经是 Git 仓库，并配置好 GitHub remote 和认证。
- 第一次使用时，如果项目还没有 Git 仓库，请在项目根目录先执行：

```powershell
git init
git branch -M main
git remote add origin https://github.com/你的用户名/你的仓库名.git
git add .
git commit -m "初始化博客"
git push -u origin main
```

- 若 GitHub 仓库已存在且本地项目尚未关联，请先确认远程仓库状态，避免覆盖已有提交。
- 自动保存会写入 Markdown 文件；只有点击“发布到 GitHub”才会推送。
- 删除文章前会自动留存历史快照，但恢复功能针对内容恢复，不会自动重建 Git 提交历史。
- 请勿把本地管理后台端口暴露到公网。


## Git 同步检测（修复版）

管理后台会在状态检查时 fetch `origin`，并比较当前分支与远程跟踪分支：

- 已同步：本地与 GitHub 没有领先/落后差异。
- 待推送：本地存在尚未推送的提交，包括在终端手动 commit 的提交。
- 待更新：GitHub 有本地尚未包含的提交。
- 本地有修改：工作区或暂存区有未提交变更。
- 分叉：本地和远程各自有独立提交。

发布时只暂存 `src/content/blog` 与 `public/images`。若用户已经暂存了其他路径，后台会停止并提示，避免把无关文件混入文章提交。发布前会 fetch 并比较远程；如果 GitHub 有本地没有的提交，后台会拒绝推送，不会强制覆盖。此时请先在项目目录运行 `git pull --rebase origin main`（将 main 替换为实际分支），解决冲突后再发布。
