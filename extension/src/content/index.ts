let lastIdentity = "";
let pendingSeek: { time: number; bvid: string; page: number } | null = null;
function identity() {
  const u = new URL(location.href);
  return `${u.pathname}?p=${u.searchParams.get("p") || "1"}`;
}
function notifyNavigation() {
  const current = identity();
  if (current === lastIdentity) return;
  lastIdentity = current;
  window.dispatchEvent(new CustomEvent("bili-summarizer-video-changed"));
  chrome.runtime
    .sendMessage({ type: "VIDEO_NAVIGATED", url: location.href })
    .catch(() => {});
  document.getElementById("bili-summarizer-btn")?.remove();
  if (!/^\/video\/BV\w+/.test(location.pathname)) return;
  const button = document.createElement("button");
  button.id = "bili-summarizer-btn";
  button.textContent = "📝 总结";
  button.style.cssText =
    "position:fixed;right:20px;bottom:20px;z-index:2147483645;background:#fb7299;color:white;border:0;border-radius:8px;padding:10px 24px;cursor:pointer";
  button.onclick = () =>
    window.dispatchEvent(new CustomEvent("bili-summarizer-open"));
  document.body.appendChild(button);
}
function seek() {
  if (!pendingSeek) return;
  const u = new URL(location.href);
  if (
    !u.pathname.includes(`/video/${pendingSeek.bvid}`) ||
    Number(u.searchParams.get("p") || 1) !== pendingSeek.page
  ) {
    pendingSeek = null;
    return;
  }
  const video = document.querySelector("video");
  if (video && video.readyState >= 1) {
    video.currentTime = pendingSeek.time;
    video.play().catch(() => {});
    pendingSeek = null;
  }
}
chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (msg.type === "VIDEO_CONTEXT")
    window.dispatchEvent(new CustomEvent("bili-summarizer-video-changed"));
  if (msg.type === "SEEK_VIDEO") {
    pendingSeek = msg.payload;
    seek();
    respond({ ok: true });
  }
});
window.addEventListener("popstate", notifyNavigation);
document.addEventListener("loadedmetadata", seek, true);
setInterval(() => {
  notifyNavigation();
  seek();
}, 500);
notifyNavigation();
