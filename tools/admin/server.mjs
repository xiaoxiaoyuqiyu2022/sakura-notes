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

app.get("/api/status", async (_req, res) => {
  const status = await git(["status", "--short"]);
  const branch = await git(["branch", "--show-current"]);
  const remote = await git(["remote", "-v"]);
  res.json({
    gitAvailable: status.ok || !status.stderr.includes("not a git repository"),
    isRepo: status.ok,
    branch: branch.stdout || "",
    hasRemote: Boolean(remote.stdout),
    changes: status.stdout,
    message: status.ok ? "Git 仓库已连接" : "当前目录尚未初始化 Git 仓库"
  });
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
  const status = await git(["status", "--porcelain"]);
  if (!status.ok) return res.status(400).json({ error: "Git 不可用或当前目录不是 Git 仓库。请先配置 Git。" });
  if (!status.stdout) return res.json({ ok: true, message: "没有需要发布的文件变更。" });
  const add = await git(["add", "src/content/blog", "public/images"]);
  if (!add.ok) return res.status(500).json({ error: add.stderr });
  const commit = await git(["commit", "-m", "更新博客内容"]);
  if (!commit.ok) return res.status(500).json({ error: commit.stderr });
  const push = await git(["push"]);
  if (!push.ok) return res.status(500).json({ error: `本地提交已完成，但推送失败：${push.stderr}` });
  res.json({ ok: true, message: "发布成功！GitHub Actions 正在自动部署。" });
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