import express from "express";
import multer from "multer";
import matter from "gray-matter";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const POSTS = path.join(ROOT, "src", "content", "blog");
const IMAGES = path.join(ROOT, "public", "images");
const HISTORY = path.join(ROOT, ".sakura-history");
const PORT = Number(process.env.SAKURA_ADMIN_PORT || 4322);
const app = express();

await fs.mkdir(POSTS, { recursive: true });
await fs.mkdir(IMAGES, { recursive: true });
await fs.mkdir(HISTORY, { recursive: true });

app.disable("x-powered-by");
app.use((req, res, next) => {
  // This editor is intentionally local-only.
  const ip = req.socket.remoteAddress || "";
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip)) {
    return res.status(403).send("Local access only");
  }
  next();
});
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(HERE, "public")));

const safeId = (id) => {
  if (typeof id !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,79}$/u.test(id)) {
    throw new Error("文章文件名只允许中文、字母、数字、下划线和连字符。");
  }
  return id;
};
const postPath = (id) => path.join(POSTS, `${safeId(id)}.md`);
const dateText = (d) => new Date(d).toISOString().slice(0, 10);
const slugify = (s) => {
  const out = String(s || "").trim().toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 70);
  return out || `post-${Date.now()}`;
};
const snapshot = async (id, content, action = "save") => {
  const dir = path.join(HISTORY, safeId(id));
  await fs.mkdir(dir, { recursive: true });
  const record = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    action,
    content
  };
  await fs.writeFile(path.join(dir, `${record.at.replace(/[:.]/g, "-")}-${record.id}.json`),
    JSON.stringify(record, null, 2), "utf8");
};
const readPost = async (id) => {
  const raw = await fs.readFile(postPath(id), "utf8");
  const parsed = matter(raw);
  return { id, raw, data: parsed.data, body: parsed.content };
};
const git = async (args) => {
  try {
    const { stdout, stderr } = await execFileAsync("git", args, { cwd: ROOT, windowsHide: true, timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (e) {
    return { ok: false, stdout: e.stdout?.trim() || "", stderr: e.stderr?.trim() || e.message };
  }
};

const managedPath = (p) => p === "src/content/blog" || p.startsWith("src/content/blog/") || p === "public/images" || p.startsWith("public/images/");

async function getGitSyncStatus({ fetchRemote = true } = {}) {
  const status = await git(["status", "--porcelain"]);
  if (!status.ok) return { isRepo: false, message: status.stderr || "当前目录不是 Git 仓库" };

  const branchResult = await git(["branch", "--show-current"]);
  const branch = branchResult.stdout;
  const remote = await git(["remote", "get-url", "origin"]);
  const upstreamResult = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
  let upstream = upstreamResult.ok ? upstreamResult.stdout : "";
  let fetchError = "";

  if (remote.ok && fetchRemote) {
    const fetch = await git(["fetch", "origin", "--prune"]);
    if (!fetch.ok) fetchError = fetch.stderr || "无法从 origin 获取最新状态";
  }

  // 即使没有设置 upstream，也尝试比较 origin/<当前分支>。
  let compareRef = upstream;
  if (!compareRef && branch) {
    const candidate = `refs/remotes/origin/${branch}`;
    const exists = await git(["show-ref", "--verify", "--quiet", candidate]);
    if (exists.ok) compareRef = `origin/${branch}`;
  }

  let ahead = 0, behind = 0, compareError = "";
  if (compareRef) {
    const counts = await git(["rev-list", "--left-right", "--count", `HEAD...${compareRef}`]);
    if (counts.ok) {
      const parts = counts.stdout.split(/\s+/).map(Number);
      ahead = parts[0] || 0;
      behind = parts[1] || 0;
    } else compareError = counts.stderr;
  } else {
    const hasOriginBranch = await git(["ls-remote", "--heads", "origin", branch]);
    if (hasOriginBranch.ok && hasOriginBranch.stdout) {
      compareError = "远程分支存在，但尚未建立 upstream；发布时会自动建立关联。";
    }
  }

  const staged = await git(["diff", "--cached", "--name-only"]);
  const unstaged = await git(["diff", "--name-only"]);
  const untracked = await git(["ls-files", "--others", "--exclude-standard"]);
  const localChanges = [staged.stdout, unstaged.stdout, untracked.stdout].filter(Boolean).join("\n");
  let state = "synced", message = "本地与 GitHub 已同步";
  if (behind > 0 && ahead > 0) { state = "diverged"; message = "本地与 GitHub 已分叉，需要先同步远程更新"; }
  else if (behind > 0) { state = "behind"; message = `GitHub 有 ${behind} 条新提交，本地需要先更新`; }
  else if (ahead > 0) { state = "ahead"; message = `有 ${ahead} 条本地提交尚未推送`; }
  else if (localChanges) { state = "changes"; message = "本地有尚未提交的文件修改"; }
  if (fetchError) { state = "fetch-error"; message = `无法检查 GitHub 最新状态：${fetchError}`; }

  return {
    isRepo: true, gitAvailable: true, branch, hasRemote: remote.ok,
    remoteUrl: remote.stdout || "", upstream, ahead, behind,
    changes: localChanges, stagedChanges: staged.stdout || "",
    state, message, fetchError, compareError
  };
}

app.get("/api/status", async (_req, res) => {
  res.json(await getGitSyncStatus());
});

app.get("/api/posts", async (_req, res) => {
  const names = (await fs.readdir(POSTS)).filter(n => n.endsWith(".md") || n.endsWith(".mdx"));
  const posts = [];
  for (const name of names) {
    try {
      const id = path.basename(name, path.extname(name));
      const raw = await fs.readFile(path.join(POSTS, name), "utf8");
      const parsed = matter(raw);
      posts.push({
        id, title: parsed.data.title || id,
        description: parsed.data.description || "",
        category: parsed.data.category || "随笔",
        pubDate: dateText(parsed.data.pubDate || (await fs.stat(path.join(POSTS, name))).mtime),
        draft: Boolean(parsed.data.draft),
        tags: parsed.data.tags || []
      });
    } catch {}
  }
  posts.sort((a, b) => b.pubDate.localeCompare(a.pubDate));
  res.json(posts);
});

app.get("/api/posts/:id", async (req, res) => {
  try { res.json(await readPost(req.params.id)); }
  catch (e) { res.status(404).json({ error: "找不到这篇文章。" }); }
});

app.post("/api/posts", async (req, res) => {
  try {
    const title = String(req.body.title || "").trim();
    if (!title) return res.status(400).json({ error: "请先填写文章标题。" });
    let id = safeId(req.body.id || slugify(title));
    let target = postPath(id);
    if (await fs.stat(target).then(() => true).catch(() => false)) {
      id = `${id}-${Date.now().toString().slice(-5)}`;
      target = postPath(id);
    }
    const content = matter.stringify("\n", {
      title, description: "", pubDate: dateText(new Date()),
      category: "随笔", tags: [], draft: true
    });
    await fs.writeFile(target, content, "utf8");
    await snapshot(id, content, "create");
    res.json({ id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.put("/api/posts/:id", async (req, res) => {
  try {
    const id = safeId(req.params.id);
    const existing = await fs.readFile(postPath(id), "utf8");
    const data = {
      title: String(req.body.title || "").trim() || id,
      description: String(req.body.description || ""),
      pubDate: dateText(req.body.pubDate || new Date()),
      category: String(req.body.category || "随笔"),
      tags: Array.isArray(req.body.tags) ? req.body.tags.map(String).filter(Boolean) : [],
      draft: Boolean(req.body.draft)
    };
    const content = matter.stringify(String(req.body.body || ""), data);
    await snapshot(id, existing, "before-save");
    await fs.writeFile(postPath(id), content, "utf8");
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.delete("/api/posts/:id", async (req, res) => {
  try {
    const id = safeId(req.params.id);
    const old = await fs.readFile(postPath(id), "utf8");
    await snapshot(id, old, "before-delete");
    await fs.unlink(postPath(id));
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get("/api/posts/:id/history", async (req, res) => {
  try {
    const dir = path.join(HISTORY, safeId(req.params.id));
    const names = await fs.readdir(dir).catch(() => []);
    const records = [];
    for (const name of names.filter(n => n.endsWith(".json")).sort().reverse()) {
      try {
        const r = JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
        records.push({ id: r.id, at: r.at, action: r.action });
      } catch {}
    }
    res.json(records);
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/api/posts/:id/restore/:version", async (req, res) => {
  try {
    const id = safeId(req.params.id);
    const dir = path.join(HISTORY, id);
    const names = await fs.readdir(dir);
    let found = null;
    for (const name of names.filter(n => n.endsWith(".json"))) {
      const record = JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
      if (record.id === req.params.version) { found = record; break; }
    }
    if (!found) return res.status(404).json({ error: "找不到这个历史版本。" });
    const current = await fs.readFile(postPath(id), "utf8").catch(() => "");
    if (current) await snapshot(id, current, "before-restore");
    await fs.writeFile(postPath(id), found.content, "utf8");
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, IMAGES),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"];
    if (!allowed.includes(ext)) return cb(new Error("仅支持 PNG、JPG、GIF、WebP、AVIF、SVG 图片。"));
    const name = path.basename(file.originalname, ext).replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 45) || "image";
    cb(null, `${Date.now()}-${name}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
app.post("/api/images", upload.single("image"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "没有收到图片。" });
  res.json({ url: `/images/${req.file.filename}`, markdown: `![图片说明](/images/${req.file.filename})` });
});

app.post("/api/preview", async (req, res) => {
  try {
    const html = await marked.parse(String(req.body.body || ""));
    const clean = sanitizeHtml(html, {
      allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2", "h3"]),
      allowedAttributes: { ...sanitizeHtml.defaults.allowedAttributes, img: ["src", "alt", "title", "width", "height"], a: ["href", "name", "target", "rel"] },
      allowedSchemes: ["http", "https", "mailto"]
    });
    res.json({ html: clean });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get("/api/git/status", async (_req, res) => {
  const result = await git(["status", "--short"]);
  res.json({ ...result, isRepo: result.ok });
});
app.post("/api/git/publish", async (_req, res) => {
  const before = await git(["status", "--porcelain"]);
  if (!before.ok) return res.status(400).json({ error: "Git 不可用或当前目录不是 Git 仓库。" });

  // 不擅自把用户手动暂存的其他项目文件混进文章发布提交。
  const alreadyStaged = await git(["diff", "--cached", "--name-only"]);
  if (!alreadyStaged.ok) return res.status(500).json({ error: alreadyStaged.stderr });
  const unrelated = alreadyStaged.stdout.split("\n").filter(Boolean).filter(p => !managedPath(p));
  if (unrelated.length) {
    return res.status(409).json({
      error: `检测到你手动暂存了非文章文件，后台为避免误提交已停止：\n${unrelated.join("\n")}\n请先自行提交这些文件，或取消暂存后再发布。`
    });
  }

  const add = await git(["add", "-A", "--", "src/content/blog", "public/images"]);
  if (!add.ok) return res.status(500).json({ error: `暂存文章和图片失败：${add.stderr}` });

  const staged = await git(["diff", "--cached", "--name-only"]);
  if (!staged.ok) return res.status(500).json({ error: staged.stderr });
  if (staged.stdout) {
    const commit = await git(["commit", "-m", "更新博客内容"]);
    if (!commit.ok) return res.status(500).json({ error: `创建提交失败：${commit.stderr}` });
  }

  const branchResult = await git(["branch", "--show-current"]);
  const branch = branchResult.stdout;
  if (!branch) return res.status(400).json({ error: "无法识别当前分支，请先创建并切换到一个分支。" });

  const remote = await git(["remote", "get-url", "origin"]);
  if (!remote.ok) return res.status(400).json({ error: "没有配置 origin 远程仓库，请先运行 git remote add origin ..." });

  const fetch = await git(["fetch", "origin", "--prune"]);
  if (!fetch.ok) return res.status(502).json({ error: `本地提交已保留，但无法检查 GitHub 最新状态：${fetch.stderr}` });

  const remoteRef = `refs/remotes/origin/${branch}`;
  const remoteBranch = await git(["show-ref", "--verify", "--quiet", remoteRef]);
  let push;
  if (remoteBranch.ok) {
    const counts = await git(["rev-list", "--left-right", "--count", `HEAD...origin/${branch}`]);
    if (!counts.ok) return res.status(500).json({ error: `无法比较本地与 GitHub：${counts.stderr}` });
    const [ahead, behind] = counts.stdout.split(/\s+/).map(Number);
    if (behind > 0) {
      return res.status(409).json({
        error: `GitHub 比本地多 ${behind} 条提交。为避免覆盖远程更新，后台没有强制推送。请先在电脑上执行 git pull --rebase origin ${branch}，解决可能的冲突后再发布。`
      });
    }
    if (ahead === 0) {
      return res.json({ ok: true, message: "已同步：没有待推送的提交。" });
    }
    push = await git(["push", "-u", "origin", branch]);
  } else {
    // 远程分支尚不存在时，首次推送并建立 upstream。
    push = await git(["push", "-u", "origin", branch]);
  }

  if (!push.ok) return res.status(502).json({ error: `本地提交已保留，但推送 GitHub 失败：${push.stderr}` });
  const after = await getGitSyncStatus();
  if (after.behind > 0 || after.ahead > 0 || after.fetchError) {
    return res.status(502).json({ error: `推送命令已完成，但复查同步状态未通过：${after.message}` });
  }
  res.json({ ok: true, message: "发布成功！本地与 GitHub 已同步，GitHub Actions 将自动部署。", sync: after });
});

app.get("/api/images/list", async (_req, res) => {
  const names = await fs.readdir(IMAGES).catch(() => []);
  res.json({ images: names.filter(n => /\\.(png|jpe?g|gif|webp|avif|svg)$/i.test(n)).sort().reverse().map(n => `/images/${n}`) });
});

app.get("*", (_req, res) => res.sendFile(path.join(HERE, "public", "index.html")));
app.listen(PORT, "127.0.0.1", () => {
  console.log(`\n🌸 Sakura Admin 已启动： http://localhost:${PORT}`);
  console.log("仅允许本机访问。按 Ctrl+C 停止。\n");
});