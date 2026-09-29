import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const args = process.argv.slice(2);
export function option(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
if (args.includes("--help")) {
  console.log(`默认仅运行八组样本的离线完整性检查，不读取密钥、不访问网络。
真实模型评测必须显式传入：
  --live --provider openai|claude|deepseek|ollama|custom --model MODEL --case CASE_ID|all
  非 Ollama 必须指定 --api-key-env ENV_NAME；只读取该变量，不读取任何扩展设置。
可选：--base-url URL --format openai|anthropic --mode baseline|review|both（默认both）
      --review-budget 1..20（默认3）--max-tokens 256..16000（默认4096）
每个模式独立运行。复核模式每样本额外最多指定预算次调用；长样本还会发生分块和合并调用。
输出：output/quality/ 下的报告、结果和人工复核栏。`);
  process.exit(0);
}
if (args.includes("--live")) {
  if (!option("--provider") || !option("--model") || !option("--case")) {
    console.error(
      "真实评测必须明确指定 --provider、--model 和 --case；未发送请求。",
    );
    process.exit(2);
  }
  if (option("--provider") !== "ollama" && !option("--api-key-env")) {
    console.error(
      "必须用 --api-key-env 显式选择密钥变量；未读取密钥或发送请求。",
    );
    process.exit(2);
  }
}
const { build } = await import("vite");
const outDir = resolve("output/quality/runtime");
await build({
  configFile: false,
  logLevel: "error",
  build: {
    target: "node24",
    outDir,
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: resolve("scripts/evaluate.ts"),
      formats: ["es"],
      fileName: () => "evaluate.mjs",
    },
    rollupOptions: { external: (id) => id.startsWith("node:") },
  },
});
await import(pathToFileURL(resolve(outDir, "evaluate.mjs")).href);
