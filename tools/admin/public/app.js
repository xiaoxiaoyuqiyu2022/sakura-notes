const $ = (s) => document.querySelector(s);
let posts = [], currentId = null, saveTimer = null, saving = false;
const api = async (url, options = {}) => {
  const res = await fetch(url, { headers: options.body instanceof FormData ? {} : { "Content-Type": "application/json" }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
};
const toast = (msg) => { $("#toast").textContent = msg; $("#toast").classList.add("show"); setTimeout(() => $("#toast").classList.remove("show"), 2600); };
const escapeHtml = (s="") => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
async function refresh() {
  posts = await api("/api/posts");
  $("#total").textContent = posts.length;
  $("#published").textContent = posts.filter(p => !p.draft).length;
  $("#drafts").textContent = posts.filter(p => p.draft).length;
  renderPosts();
  const status = await api("/api/status");
  const labels = {
    synced: "已同步到 GitHub",
    ahead: `待推送 ${status.ahead} 条提交`,
    behind: `GitHub 有 ${status.behind} 条更新`,
    diverged: "本地与 GitHub 已分叉",
    changes: "本地有未提交修改",
    "fetch-error": "无法检查 GitHub 状态"
  };
  $("#git-label").textContent = status.isRepo
    ? `${status.branch || "Git"} · ${labels[status.state] || status.message}`
    : "Git 尚未初始化";
  const dot = $("#git-label").previousElementSibling;
  dot.style.background = status.state === "synced" ? "#8cbd9c" : (status.state === "fetch-error" || status.state === "diverged" ? "#d87979" : "#d8b36f");
  $("#git-label").title = status.message || "";
}
function renderPosts() {
  const q = $("#search").value.trim().toLowerCase();
  const list = posts.filter(p => `${p.title} ${p.category} ${p.description}`.toLowerCase().includes(q));
  $("#post-list").innerHTML = list.length ? list.map(p => `<div class="post-card"><div class="post-info"><b>${escapeHtml(p.title)}</b><small>${escapeHtml(p.pubDate)} · ${escapeHtml(p.category)} · ${escapeHtml(p.id)}</small></div><span class="pill ${p.draft ? "" : "live"}">${p.draft ? "草稿" : "已发布"}</span><div class="post-actions"><button data-edit="${escapeHtml(p.id)}">编辑</button><button data-delete="${escapeHtml(p.id)}">删除</button></div></div>`).join("") : `<p class="muted">没有找到文章。</p>`;
}
function showView(view) {
  $("#posts-view").classList.toggle("hidden", view !== "posts");
  $("#editor-view").classList.toggle("hidden", view !== "editor");
  $("#images-view").classList.toggle("hidden", view !== "images");
  $("#page-title").textContent = view === "editor" ? (currentId ? "编辑文章" : "新建文章") : view === "images" ? "图片素材" : "文章管理";
  $("#new-post").classList.toggle("hidden", view !== "posts");
  document.querySelectorAll(".nav").forEach(b => b.classList.toggle("active", b.dataset.view === (view === "editor" ? "posts" : view)));
}
function formData() {
  return {
    title: $("#title").value, category: $("#category").value, pubDate: $("#date").value,
    description: $("#description").value, tags: $("#tags").value.split(",").map(x=>x.trim()).filter(Boolean),
    draft: $("#draft").checked, body: $("#body").value
  };
}
function fillForm(post) {
  $("#title").value = post.data.title || "";
  $("#category").value = post.data.category || "随笔";
  $("#date").value = String(post.data.pubDate || new Date().toISOString()).slice(0,10);
  $("#description").value = post.data.description || "";
  $("#tags").value = (post.data.tags || []).join(", ");
  $("#draft").checked = post.data.draft !== false;
  $("#body").value = post.body || "";
  $("#file-name").textContent = post.id + ".md";
  updatePreview();
}
async function openPost(id) {
  currentId = id;
  const post = await api(`/api/posts/${encodeURIComponent(id)}`);
  fillForm(post); showView("editor");
}
async function createPost() {
  const title = prompt("新文章标题：");
  if (!title?.trim()) return;
  const result = await api("/api/posts", { method:"POST", body:JSON.stringify({ title }) });
  await refresh(); await openPost(result.id);
}
async function save(silent = false) {
  if (!currentId || saving) return;
  saving = true; $("#save-state").textContent = "正在保存…";
  try {
    await api(`/api/posts/${encodeURIComponent(currentId)}`, { method:"PUT", body:JSON.stringify(formData()) });
    $("#save-state").textContent = `已保存 · ${new Date().toLocaleTimeString()}`;
    if (!silent) toast("文章已保存");
    await refresh();
  } catch (e) { $("#save-state").textContent = "保存失败"; toast(e.message); }
  finally { saving = false; }
}
function scheduleSave() {
  $("#save-state").textContent = "内容已修改 · 自动保存中…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(true), 900);
}
async function updatePreview() {
  try {
    const { html } = await api("/api/preview", { method:"POST", body:JSON.stringify({ body:$("#body").value }) });
    $("#preview").innerHTML = html || '<p class="muted">开始写作，预览会显示在这里。</p>';
  } catch {}
}
async function showHistory() {
  const records = await api(`/api/posts/${encodeURIComponent(currentId)}/history`);
  $("#history-list").innerHTML = records.length ? records.map(r => `<div class="history-item"><span>${escapeHtml(new Date(r.at).toLocaleString())}<br><small class="muted">${escapeHtml(r.action)}</small></span><button data-restore="${escapeHtml(r.id)}">恢复此版本</button></div>`).join("") : '<p class="muted">还没有历史快照。保存或编辑后会自动记录。</p>';
  $("#history-dialog").showModal();
}
async function publish() {
  await save(true);
  if (!confirm("确定将博客文章和图片提交并推送到 GitHub 吗？")) return;
  $("#publish-btn").disabled = true; $("#publish-btn").textContent = "正在发布…";
  try { const r = await api("/api/git/publish", { method:"POST", body:"{}" }); toast(r.message); }
  catch(e) { toast(e.message); }
  finally { $("#publish-btn").disabled = false; $("#publish-btn").textContent = "发布到 GitHub ↑"; await refresh(); }
}
document.querySelectorAll(".nav").forEach(b => b.addEventListener("click", () => { showView(b.dataset.view); if (b.dataset.view === "images") loadImages(); }));
$("#new-post").addEventListener("click", createPost);
$("#refresh").addEventListener("click", () => refresh().catch(e=>toast(e.message)));
$("#search").addEventListener("input", renderPosts);
$("#post-list").addEventListener("click", async e => {
  const edit = e.target.closest("[data-edit]")?.dataset.edit;
  const del = e.target.closest("[data-delete]")?.dataset.delete;
  if (edit) await openPost(edit);
  if (del && confirm(`确定删除 ${del}.md 吗？删除前会保存历史快照。`)) {
    await api(`/api/posts/${encodeURIComponent(del)}`, { method:"DELETE" }); await refresh(); toast("文章已删除，可从历史快照找回内容");
  }
});
$("#back").addEventListener("click", async () => { clearTimeout(saveTimer); await save(true); showView("posts"); });
$("#save-btn").addEventListener("click", () => { clearTimeout(saveTimer); save(false); });
$("#publish-btn").addEventListener("click", publish);
$("#history-btn").addEventListener("click", showHistory);
$("#close-history").addEventListener("click", () => $("#history-dialog").close());
$("#history-list").addEventListener("click", async e => {
  const id = e.target.closest("[data-restore]")?.dataset.restore;
  if (!id || !confirm("恢复这个历史版本？当前内容会先自动备份。")) return;
  await api(`/api/posts/${encodeURIComponent(currentId)}/restore/${encodeURIComponent(id)}`, { method:"POST", body:"{}" });
  await openPost(currentId); $("#history-dialog").close(); toast("历史版本已恢复");
});
["title","category","date","description","tags","draft","body"].forEach(id => {
  $("#"+id).addEventListener("input", () => { scheduleSave(); if (id === "body") updatePreview(); });
  $("#"+id).addEventListener("change", scheduleSave);
});
$("#image-input").addEventListener("change", async e => {
  const file = e.target.files[0]; if (!file) return;
  const fd = new FormData(); fd.append("image", file);
  try {
    const result = await api("/api/images", { method:"POST", body:fd });
    $("#upload-result").innerHTML = `<p class="muted">上传成功：<code>${escapeHtml(result.url)}</code></p><button class="secondary" id="copy-image">复制 Markdown 引用</button>`;
    $("#copy-image").onclick = async () => { await navigator.clipboard.writeText(result.markdown); toast("图片引用已复制"); };
    await loadImages(); toast("图片上传成功");
  } catch(err) { toast(err.message); }
  e.target.value = "";
});
async function loadImages() {
  // Image inventory is derived from files served from the public images folder.
  const result = await api("/api/images/list");
  $("#image-list").innerHTML = result.images.map(src => `<div class="image-item"><img src="${src}" loading="lazy"><small>${escapeHtml(src.split("/").pop())}</small><button data-copy="${escapeHtml(src)}">复制图片路径</button></div>`).join("") || '<p class="muted">还没有图片。</p>';
}
$("#image-list").addEventListener("click", async e => {
  const src = e.target.closest("[data-copy]")?.dataset.copy;
  if (src) { await navigator.clipboard.writeText(`![图片说明](${src})`); toast("Markdown 图片引用已复制"); }
});
refresh().catch(e => toast(e.message));
