import { API_ENDPOINTS } from "../shared/constants/bilibili";
import { getWbiKeys, signWbi } from "./wbi";
import { combinedSignal } from "./llm";
import type { SubtitleSegment, VideoMetadata } from "../shared/types/video";
export type { SubtitleSegment } from "../shared/types/video";
export interface SubtitleResult {
  subtitleUrl: string | null;
  segments: SubtitleSegment[];
  totalSegments: number;
  totalDuration: number;
  textContent: string;
}
async function biliJson(url: string, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "include",
      signal: combinedSignal(signal, 15000),
    });
  } catch (e) {
    signal?.throwIfAborted();
    throw new Error(
      e instanceof DOMException && e.name === "TimeoutError"
        ? "字幕请求超时，请重试"
        : "字幕网络请求失败，请检查连接",
    );
  }
  if ([401, 403, 412].includes(response.status))
    throw new Error("字幕访问受限，请在 Bilibili 登录或稍后重试");
  if (!response.ok) throw new Error(`字幕接口请求失败 (${response.status})`);
  const data = await response.json();
  if (data.code && data.code !== 0)
    throw new Error(
      `Bilibili 接口拒绝请求 (${data.code})，请检查登录状态或稍后重试`,
    );
  return data;
}
export function selectPage(
  pages: Array<{ cid: number; page?: number }>,
  page = 1,
) {
  if (!Number.isInteger(page) || page < 1 || page > pages.length)
    throw new Error("该分 P 不存在");
  const selected = pages.find((p) => p.page === page) || pages[page - 1];
  if (!Number.isSafeInteger(selected?.cid) || selected.cid <= 0)
    throw new Error("该分 P 缺少有效 CID");
  return selected;
}
export async function getCid(bvid: string, page = 1): Promise<number> {
  const data = await biliJson(
    `${API_ENDPOINTS.PAGELIST}?bvid=${encodeURIComponent(bvid)}`,
  );
  return selectPage(data.data || [], page).cid;
}
export function parseVideoUrl(url: string) {
  const u = new URL(url),
    m = u.pathname.match(/^\/video\/(BV\w+)/);
  if (!/(^|\.)bilibili\.com$/.test(u.hostname) || !m) return null;
  const page = Number(u.searchParams.get("p") || "1");
  if (!Number.isInteger(page) || page < 1) throw new Error("该分 P 不存在");
  return { bvid: m[1], page };
}
export async function resolveVideo(url: string): Promise<VideoMetadata | null> {
  const info = parseVideoUrl(url);
  if (!info) return null;
  const data = await biliJson(
    `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(info.bvid)}`,
  );
  const v = data.data,
    p = selectPage(v?.pages || [], info.page) as {
      cid: number;
      part: string;
      duration: number;
    };
  return {
    bvid: info.bvid,
    cid: p.cid,
    page: info.page,
    aid: v.aid || 0,
    title:
      v.pages.length > 1 ? `${v.title} · P${info.page} ${p.part}` : v.title,
    author: v.owner?.name || "",
    duration: p.duration || 0,
    coverUrl: v.pic || "",
    hasSubtitles: false,
  };
}
export async function fetchSubtitles(
  bvid: string,
  cid?: number,
  page = 1,
  signal?: AbortSignal,
): Promise<SubtitleResult | null> {
  signal?.throwIfAborted();
  if (!cid) cid = await getCid(bvid, page);
  let url = `${API_ENDPOINTS.SUBTITLE_GET}?bvid=${encodeURIComponent(bvid)}&cid=${cid}`;
  try {
    const [img, sub] = await getWbiKeys(signal);
    signal?.throwIfAborted();
    url = `${API_ENDPOINTS.PLAYER_WBI_V2}?${new URLSearchParams(Object.entries(signWbi({ bvid, cid }, img, sub)).map(([k, v]) => [k, String(v)]))}`;
  } catch {
    signal?.throwIfAborted();
  }
  const data = await biliJson(url, signal);
  const subtitles =
    (data.data?.subtitle?.subtitles as Array<{
      lan: string;
      subtitle_url: string;
    }>) || [];
  const selected =
    subtitles.find((s) =>
      ["zh-cn", "zh-hans", "zh"].includes(s.lan.toLowerCase()),
    ) ||
    subtitles.find((s) => ["ai-zh", "ai-cn"].includes(s.lan.toLowerCase())) ||
    subtitles[0];
  if (!selected) return null;
  const subtitleUrl = selected.subtitle_url.startsWith("//")
    ? "https:" + selected.subtitle_url
    : selected.subtitle_url;
  const sub = await biliJson(subtitleUrl, signal);
  const segments: SubtitleSegment[] = (sub.body || []).filter(
    (s: SubtitleSegment) => s.content?.trim(),
  );
  if (!segments.length) return null;
  if (
    segments.some(
      (s) =>
        !Number.isFinite(s.from) ||
        !Number.isFinite(s.to) ||
        s.from < 0 ||
        s.to < s.from,
    )
  )
    throw new Error("字幕时间戳格式无效");
  segments.sort((a, b) => a.from - b.from);
  return {
    subtitleUrl,
    segments,
    totalSegments: segments.length,
    totalDuration: Math.max(...segments.map((s) => s.to)),
    textContent: segments.map((s) => `[${s.from}] ${s.content}`).join("\n"),
  };
}
