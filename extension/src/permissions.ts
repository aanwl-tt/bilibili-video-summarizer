export {};
const origin = new URLSearchParams(location.search).get("origin") || "";
document.getElementById("origin")!.textContent = origin;
document.getElementById("grant")!.addEventListener("click", async () => {
  const status = document.getElementById("status")!;
  try {
    const parsed = new URL(origin);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      origin !== `${parsed.origin}/*`
    )
      throw new Error("域名格式无效");
    const granted = await chrome.permissions.request({ origins: [origin] });
    status.textContent = granted
      ? "已授权。请返回原面板重新保存设置或测试接口。"
      : "未授权。该接口不可使用，可再次授权或选择其他接口。";
  } catch {
    status.textContent = "授权失败，请重新打开设置中的授权入口。";
  }
});
