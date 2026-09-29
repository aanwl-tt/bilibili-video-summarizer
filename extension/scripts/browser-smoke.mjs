// Real extension smoke test in isolated Chrome/Edge profiles; no real API keys or requests.
// Set PLAYWRIGHT_MODULE to a Playwright module URL/path when it is not installed locally.
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const output = resolve("output/playwright");
// A local silent WAV gives the real HTML media element a seekable timeline.
const wav = Buffer.alloc(44 + 8000 * 40, 128);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(8000, 28);
wav.writeUInt16LE(1, 32);
wav.writeUInt16LE(8, 34);
wav.write("data", 36);
wav.writeUInt32LE(wav.length - 44, 40);
const media = "data:audio/wav;base64," + wav.toString("base64");
mkdirSync(output, { recursive: true });
let modelCalls = 0;
const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "content-type",
    });
    res.end();
    return;
  }
  let raw = "";
  for await (const part of req) raw += part;
  const body = JSON.parse(raw);
  modelCalls++;
  const content = body.messages.at(-1).content;
  const system = body.messages[0]?.content || "";
  const sourceId =
    (content.split("本次正文：")[1] || content).match(
      /\[(s[\d.]+) [\d.]+-[\d.]+秒\]/,
    )?.[1] || "s1";
  const reviewing = system.includes("字幕笔记的复核助手");
  const repairing = system.includes("根据复核疑点修正笔记");
  const range = content.match(/时间戳必须在 ([\d.]+) 到 ([\d.]+) 秒/);
  const from = Number(range?.[1] || 0),
    to = Number(range?.[2] || 30);
  const payload = reviewing
    ? {
        issues: [
          {
            kind: "other",
            target: "模拟章节",
            description: "本地测试疑点，用于验证一次修正流程",
            source_ids: [sourceId],
          },
        ],
      }
    : range
      ? {
          overall_summary: "本地模拟摘要",
          tags: ["模拟"],
          chapters: [
            {
              title: "模拟章节",
              start_time: from,
              end_time: to,
              summary: repairing ? "模拟章节内容（修正）" : "模拟章节内容",
              key_points: [
                { text: "模拟要点", timestamp: from, source_ids: [sourceId] },
              ],
            },
          ],
        }
      : { overall_summary: "合并模拟摘要", tags: ["模拟"] };
  res.writeHead(200, {
    "content-type": "application/x-ndjson",
    "Access-Control-Allow-Origin": "*",
  });
  res.flushHeaders();
  // Header arrives immediately, content is deliberately delayed to exercise navigation/cancel.
  const timer = setTimeout(() => {
    res.end(
      JSON.stringify({
        message: { content: JSON.stringify(payload) },
        done: true,
        done_reason: "stop",
        prompt_eval_count: 100,
        eval_count: 40,
      }) + "\n",
    );
  }, 2000);
  res.on("close", () => clearTimeout(timer));
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(11434, "127.0.0.1", resolve);
});
const port = server.address().port;
const report = [];
async function waitFor(fn, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Timed out");
}
try {
  for (const channel of (process.env.SMOKE_CHANNELS || "chrome,msedge").split(
    ",",
  )) {
    const profile = mkdtempSync(resolve(output, `profile-${channel}-`));
    const launch = () =>
      chromium.launchPersistentContext(profile, {
        channel,
        headless: true,
        acceptDownloads: true,
        downloadsPath: resolve(profile, "downloads"),
        viewport: { width: 1280, height: 900 },
        args: ["--enable-unsafe-extension-debugging"],
        ignoreDefaultArgs: ["--disable-extensions"],
      });
    let context = await launch();
    try {
      const cdp = await context.browser().newBrowserCDPSession();
      const { id } = await cdp.send("Extensions.loadUnpacked", {
        path: resolve("dist"),
      });
      const worker =
        context.serviceWorkers().find((w) => w.url().includes(id)) ||
        (await context.waitForEvent("serviceworker"));
      const installMocks = ({ port }) => {
        const original = globalThis.fetch;
        globalThis.fetch = async (input, init) => {
          const url = String(input);
          const json = (data) =>
            new Response(JSON.stringify(data), {
              headers: { "content-type": "application/json" },
            });
          if (url.includes("/x/web-interface/view"))
            return json({
              code: 0,
              data: {
                title: "模拟视频",
                aid: 1,
                owner: { name: "测试作者" },
                pages: [
                  { page: 1, cid: 11, part: "第一部分", duration: 30 },
                  { page: 2, cid: 22, part: "第二部分", duration: 30 },
                ],
              },
            });
          if (url.includes("/x/web-interface/nav"))
            return json({
              code: 0,
              data: {
                wbi_img: {
                  img_url:
                    "https://i.test/7cd084941338484aae1ad9425b84077c.png",
                  sub_url:
                    "https://i.test/4932caff0ff746eab6f01bf08b70ac45.png",
                },
              },
            });
          if (url.includes("/x/player/"))
            return json({
              code: 0,
              data: {
                subtitle: {
                  subtitles: [
                    {
                      lan: "zh-cn",
                      subtitle_url: "https://i.hdslb.com/mock-subtitle.json",
                    },
                  ],
                },
              },
            });
          if (url.includes("mock-subtitle.json"))
            return json({
              body: [
                { from: 0, to: 15, content: "测试字幕。".repeat(140) },
                { from: 15, to: 30, content: "更多字幕。".repeat(140) },
              ],
            });
          // Only the local model endpoint is permitted to reach the network in this test.
          if (url.startsWith(`http://localhost:${port}/`))
            return original(input, init);
          throw new Error("Unexpected network request: " + new URL(url).origin);
        };
        return chrome.storage.local.set({
          settings: {
            activeProvider: "ollama",
            activeModel: "mock-model",
            defaultDepth: "brief",
            autoSummarize: false,
            customProviders: [],
            providers: {
              ollama: {
                apiKey: "",
                baseUrl: `http://localhost:${port}`,
                defaultModel: "mock-model",
                enabled: true,
                chunkChars: 1000,
                maxTokens: 4096,
              },
            },
          },
        });
      };
      await worker.evaluate(installMocks, { port });
      const mockPage = (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html><head><meta charset="utf-8"><title>模拟 Bilibili</title></head><body><h1>本地模拟视频页</h1><video controls muted src="${media}"></video></body></html>`,
        });
      await context.route("https://www.bilibili.com/**", mockPage);
      let page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.goto("https://www.bilibili.com/video/BVtest/?p=1");
      await page.getByRole("button", { name: "📝 总结", exact: true }).click();
      await page
        .getByRole("button", { name: "开始总结", exact: true })
        .waitFor();
      await page.getByRole("button", { name: "开始总结", exact: true }).click();
      await page.getByText("分块总结", { exact: true }).waitFor();
      await page.evaluate(() => history.pushState({}, "", "?p=2"));
      await page.getByText("模拟视频 · P2 第二部分", { exact: true }).waitFor();
      await new Promise((r) => setTimeout(r, 7000));
      assert.equal(
        await page.getByText("模拟章节", { exact: true }).count(),
        0,
        "old task must not render in P2",
      );
      await page.getByRole("button", { name: "历史", exact: true }).click();
      await page.getByText("模拟视频 · P1 第一部分", { exact: true }).waitFor();
      await page.getByRole("button", { name: "摘要", exact: true }).click();
      await page.getByRole("button", { name: "开始总结", exact: true }).click();
      await page.getByText("分块总结", { exact: true }).waitFor();
      await page.getByRole("button", { name: "取消任务", exact: true }).click();
      await page.getByText("已取消", { exact: true }).waitFor();
      const callsAtCancel = modelCalls;
      await new Promise((r) => setTimeout(r, 2200));
      assert.equal(modelCalls, callsAtCancel);
      await page.getByRole("button", { name: "恢复任务", exact: true }).click();
      await page.getByRole("heading", { name: /已完成章节/ }).waitFor();
      const partialDownload = page.waitForEvent("download");
      await page
        .getByRole("button", { name: "下载文件", exact: false })
        .click();
      const partialPath = resolve(output, `${channel}-partial.md`);
      await (await partialDownload).saveAs(partialPath);
      assert.match(readFileSync(partialPath, "utf8"), /未完成总结/);
      const firstTitle = page.getByText("模拟章节", { exact: true }).first();
      await firstTitle.click();
      const firstCard = firstTitle.locator("..").locator("..");
      await firstCard.evaluate((node) => {
        node.dataset.smokeIdentity = "stable";
      });
      await page
        .getByText("已完成", { exact: true })
        .waitFor({ timeout: 20000 });
      assert.equal(
        await firstCard.getAttribute("data-smoke-identity"),
        "stable",
      );
      assert.equal(
        await firstCard.getByText("模拟章节内容", { exact: true }).count(),
        0,
      );
      const completeDownload = page.waitForEvent("download");
      await page
        .getByRole("button", { name: "下载文件", exact: false })
        .click();
      const completePath = resolve(output, `${channel}-complete.md`);
      await (await completeDownload).saveAs(completePath);
      assert.match(readFileSync(completePath, "utf8"), /\?p=2&t=15/);
      await page.screenshot({
        path: resolve(output, `${channel}-completed.png`),
      });
      await page.getByRole("button", { name: "关闭", exact: true }).click();
      await page.getByRole("button", { name: "📝 总结", exact: true }).click();
      await page.getByText("已完成", { exact: true }).waitFor();
      // Exercise optional review using the same local model and a shared budget.
      await worker.evaluate(async () => {
        const { settings } = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({
          settings: { ...settings, reviewEnabled: true, reviewBudget: 3 },
        });
      });
      await page.bringToFront();
      await page
        .getByRole("button", { name: "重新总结", exact: true })
        .waitFor();
      const beforeReview = modelCalls;
      await page.getByRole("button", { name: "重新总结", exact: true }).click();
      await page.getByText("分块总结", { exact: true }).waitFor();
      await page
        .getByText("已完成", { exact: true })
        .waitFor({ timeout: 30000 });
      assert.equal(
        modelCalls - beforeReview,
        6,
        "two summary chunks + three extra calls + one merge",
      );
      await page.getByText("已修正，未再次复核", { exact: true }).waitFor();
      await page.getByText("预算不足，疑点尚未修正", { exact: true }).waitFor();
      await page.getByText("查看修改前内容", { exact: true }).click();
      await page.getByText("查看原文", { exact: true }).first().click();
      assert.match(
        await page.locator("blockquote").first().innerText(),
        /测试字幕/,
      );
      const reviewedDownload = page.waitForEvent("download");
      await page
        .getByRole("button", { name: "下载文件", exact: false })
        .click();
      const reviewedPath = resolve(output, `${channel}-reviewed.md`);
      await (await reviewedDownload).saveAs(reviewedPath);
      assert.match(readFileSync(reviewedPath, "utf8"), /已修正，未再次复核/);
      assert.match(readFileSync(reviewedPath, "utf8"), /原文/);
      await page.getByRole("button", { name: "历史", exact: true }).click();
      await page
        .getByText("模拟视频 · P2 第二部分", { exact: true })
        .nth(1)
        .click();
      await page.getByText("查看原文", { exact: true }).first().click();
      assert.match(
        await page.locator("blockquote").first().innerText(),
        /测试字幕/,
      );
      await page.screenshot({
        path: resolve(output, `${channel}-reviewed-history.png`),
      });
      await page.getByRole("button", { name: "摘要", exact: true }).click();
      await worker.evaluate(async () => {
        const { settings } = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({
          settings: { ...settings, reviewEnabled: false },
        });
      });
      // Restart the entire isolated browser after a durable chunk.
      await page.getByRole("button", { name: "重新总结", exact: true }).click();
      await page.getByText(/分块 1\/2/).waitFor({ timeout: 20000 });
      await page.getByRole("button", { name: "关闭", exact: true }).click();
      await page.close();
      await context.close();
      context = await launch();
      await context.route("https://www.bilibili.com/**", mockPage);
      const restartCdp = await context.browser().newBrowserCDPSession();
      await restartCdp.send("Extensions.loadUnpacked", {
        path: resolve("dist"),
      });
      const admin = await context.newPage();
      await admin.goto(`chrome-extension://${id}/popup/index.html`);
      await admin.evaluate(() =>
        chrome.runtime.sendMessage({ type: "GET_HISTORY" }),
      );
      const restarted =
        context.serviceWorkers().find((w) => w.url().includes(id)) ||
        (await context.waitForEvent("serviceworker"));
      await restarted.evaluate(installMocks, { port });
      await admin.close();
      page = await context.newPage();
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.goto("https://www.bilibili.com/video/BVtest/?p=2");
      await page.bringToFront();
      await page.getByRole("button", { name: "📝 总结", exact: true }).click();
      await page.getByText("已中断", { exact: true }).waitFor();
      assert.equal(await page.getByText(/分块 1\/2/).count(), 1);
      const beforeResume = modelCalls;
      await page.getByRole("button", { name: "恢复任务", exact: true }).click();
      await page.getByRole("button", { name: "最小化", exact: true }).click();
      await page
        .getByRole("button", { name: "恢复总结（已完成）", exact: true })
        .waitFor({ timeout: 20000 });
      await page
        .getByRole("button", { name: "恢复总结（已完成）", exact: true })
        .click();
      await page
        .getByText("已完成", { exact: true })
        .waitFor({ timeout: 20000 });
      assert.equal(
        modelCalls - beforeResume,
        2,
        "resume must call only the remaining chunk and merge",
      );
      await page.getByRole("button", { name: "历史", exact: true }).click();
      await page.getByText("模拟视频 · P1 第一部分", { exact: true }).click();
      await page.getByText("00:15", { exact: true }).first().click();
      await page.waitForURL("**/?p=1");
      await waitFor(() =>
        page.evaluate(() => {
          const v = document.querySelector("video");
          return v && v.currentTime >= 15 && v.currentTime < 19;
        }),
      );
      // Check the sidepanel entry tracks active video tabs as well as rendering settings.
      const panel = await context.newPage();
      // A real side panel remains visible while another video tab is active.
      await panel.addInitScript(() =>
        Object.defineProperty(document, "hidden", { get: () => false }),
      );
      await panel.goto(`chrome-extension://${id}/sidepanel/index.html`);
      await page.bringToFront();
      await panel
        .getByText("模拟视频 · P1 第一部分", { exact: true })
        .waitFor();
      const other = await context.newPage();
      await other.goto("https://www.bilibili.com/video/BVtest/?p=2");
      await other.bringToFront();
      await panel
        .getByText("模拟视频 · P2 第二部分", { exact: true })
        .waitFor();
      await page.bringToFront();
      await panel
        .getByText("模拟视频 · P1 第一部分", { exact: true })
        .waitFor();
      await panel.getByRole("button", { name: "设置", exact: true }).click();
      await panel.getByText("默认总结深度", { exact: true }).waitFor();
      await panel.evaluate(() =>
        Promise.all(
          document.getAnimations().map((a) => a.finished.catch(() => {})),
        ),
      );
      await panel.screenshot({
        path: resolve(output, `${channel}-settings.png`),
      });
      await panel
        .getByPlaceholder("http://localhost:11434")
        .fill("https://custom-model.example/v1");
      const permissionPagePromise = context.waitForEvent("page");
      await panel.getByRole("button", { name: /保存设置/ }).click();
      const permissionPage = await permissionPagePromise;
      await permissionPage
        .getByRole("heading", { name: "允许访问模型接口" })
        .waitFor();
      const savedUrl = await panel.evaluate(
        async () =>
          (await chrome.storage.local.get("settings")).settings.providers.ollama
            .baseUrl,
      );
      assert.equal(
        savedUrl,
        `http://localhost:${port}`,
        "unapproved endpoint must not overwrite settings",
      );
      await permissionPage.close();
      assert.deepEqual(pageErrors, []);
      report.push({
        channel,
        status: "passed",
        checks: [
          "extension-load",
          "floating-ui",
          "P1-to-P2-isolation",
          "background-completion",
          "history",
          "cancel",
          "resume",
          "reopen",
          "worker-restart-checkpoint",
          "sidepanel-settings",
          "history-seek",
          "active-tab-switch",
          "permission-entry",
          "partial-reading-and-export",
          "chapter-state-preserved",
          "complete-markdown-download",
          "minimized-completion-badge",
          "grounded-history-evidence",
          "optional-review-budget",
          "one-time-repair-and-original",
          "reviewed-markdown-download",
        ],
        modelCalls,
      });
    } catch (e) {
      for (const [i, p] of context.pages().entries()) {
        await p
          .screenshot({ path: resolve(output, `${channel}-failure-${i}.png`) })
          .catch(() => {});
        console.log(
          "PAGE",
          p.url(),
          await p
            .locator("html")
            .innerText()
            .catch(() => ""),
        );
      }
      report.push({ channel, status: "failed", error: e.message });
      throw e;
    } finally {
      await context.close();
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  writeFileSync(
    resolve(output, "smoke-report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
