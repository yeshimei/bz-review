// scripts/build-css.mjs — 样式按域拆分，构建时聚合成根 styles.css
//
// Obsidian 每个插件只加载根目录这一个 styles.css，所以 CSS 必须在构建时拼起来。
// 源文件改动后跑 npm run dev / npm run build 重新生成，不要手改根文件。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scopeCss, findUnscopedSelectors } from "./css-scope.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = process.env.BZ_REVIEW_VAULT_DIR || "D:/ob/叫我包仔/.obsidian/plugins/bz-review";

// normalize.css 不再参与构建：它是标准的全局浏览器重置（html / body / button / a …），
// 在 Obsidian 里等于改写宿主界面。插件自己的基线走 core/reset.css，已限定在 [data-bzrv] 内。
export const SOURCES = [
  "src/core/reset.css",
  "src/core/styles.css",
  "src/core/ui/tokens.css",
  "src/core/ui/components.css",
  "src/review/styles.css",
  "src/review/analysis/styles.css",
  "src/review/ui/styles/settings-page.css",
  "src/review/ui/styles/changelog.css",
  "src/review/ui/styles/changelog-roadmap.css",
  "src/review/ui/styles/support.css",
  "src/review/ui/styles/announcement.css",
  "src/review/ui/styles/unlock.css",
];

const HEADER = [
  "/* ============================================================",
  " * Review（复习）— 构建聚合产物，请勿手改",
  " *   共享样式 → src/core/styles.css；域样式 → src/review/styles.css",
  " * 重新生成：npm run dev / npm run build（scripts/build-css.mjs）",
  " * ============================================================ */",
  "",
].join("\n");

/**
 * 孤儿 `*\/` 检测。
 *
 * 注释正文里写一个 `*\/`（比如「token 档位：ink/line → text-*\/border」）会让注释
 * 提前闭合，紧跟着的那条规则就变成「注释外面的垃圾文本」，浏览器整条丢弃——而
 * 构建、tsc、esbuild 全都不会报错。统计面板的 `.stat-cards { display:grid }` 就
 * 这么消失过一次：六张卡竖排成一列，看着像布局写错了，其实是 CSS 语法被吃掉。
 *
 * 判据：扫描时遇到**不在注释内**的 `*\/` 就是这种事故。
 */
export function findStrayCommentClose(css) {
  const hits = [];
  let inComment = false;
  let quote = null; // 当前字符串定界符 ' 或 "，null = 不在字符串里
  let escaped = false;
  let line = 1;
  for (let i = 0; i < css.length; i += 1) {
    const c = css[i];
    const n = css[i + 1];
    if (c === "\n") line += 1;
    /* 字符串字面量里的注释标记不是真的注释，必须跳过：
       否则 content 里带星号斜杠的内容会被误判成孤儿闭合导致构建失败，
       带斜杠星号的内容又会扰乱注释状态机让真正的孤儿闭合漏报。 */
    if (quote) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (!inComment && c === "/" && n === "*") {
      inComment = true;
      i += 1;
      continue;
    }
    if (inComment && c === "*" && n === "/") {
      inComment = false;
      i += 1;
      continue;
    }
    if (!inComment && c === "*" && n === "/") {
      hits.push(line);
      i += 1;
    }
  }
  return hits;
}

/**
 * 压缩聚合产物：去注释、折叠空白。
 *
 * 为什么要压：根 styles.css 每个库启动都要整份读入解析，源文件里近千行注释与空行
 * 对浏览器毫无用处（原始产物 800KB+ / 15,000 多行）。这里只做安全的那一半——
 * 不重写选择器、不合并规则、不动数值；字符串字面量原样搬运（content 里的连续空格
 * 不能被折叠），calc() 这类函数里运算符两侧的空格照样保留（`100% - 13px` 去掉空格
 * 就是非法值）。
 */
export function minifyCss(css) {
  const punct = new Set(["{", "}", ";", ",", ">"]);
  let out = "";
  let i = 0;
  const n = css.length;
  while (i < n) {
    const c = css[i];
    // 注释整段丢弃
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    // 字符串：连引号带内容原样搬运，处理转义
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = c;
      while (j < n) {
        const d = css[j];
        s += d;
        if (d === "\\") {
          s += css[j + 1] ?? "";
          j += 2;
          continue;
        }
        j += 1;
        if (d === c) break;
      }
      out += s;
      i = j;
      continue;
    }
    // 空白：折叠成一个空格；紧贴标点则整段丢弃
    if (/\s/.test(c)) {
      let j = i;
      while (j < n && /\s/.test(css[j])) j += 1;
      const prev = out[out.length - 1] ?? "";
      const next = css[j] ?? "";
      if (prev && !punct.has(prev) && !punct.has(next)) out += " ";
      i = j;
      continue;
    }
    out += c;
    i += 1;
  }
  return out.trim();
}

export function buildStyles() {
  const parts = [HEADER];
  for (const rel of SOURCES) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) throw new Error(`样式源缺失：${rel}`);
    let text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    // 注释里的 `*/` 会把注释提前闭合，紧跟的规则被静默丢弃——构建期直接拦下。
    const stray = findStrayCommentClose(text);
    if (stray.length) {
      throw new Error(
        `${rel} 第 ${stray.join("、")} 行有孤儿 \`*/\`：注释被提前闭合，后面的规则会被浏览器整条丢弃`
      );
    }
    if (!text.endsWith("\n")) text += "\n";
    parts.push(text);
  }
  // 作用域化：除「纯变量块 + @keyframes」外，所有选择器前面加 [data-bzrv]，
  // 让样式只落在本插件自己的 DOM 子树里（Obsidian 所有插件的样式共用一张表）。
  const css = scopeCss(parts.join(""));

  // 构建期硬断言：一旦有人写出裸选择器，构建直接失败，防止污染回潮。
  const bad = findUnscopedSelectors(css);
  if (bad.length) {
    throw new Error(
      `样式未作用域化（${bad.length} 条）：${bad.slice(0, 8).join(' | ')}${bad.length > 8 ? ' …' : ''}`
    );
  }

  // 压缩：见 minifyCss 的说明。压缩后的产物只保留一行来源说明，便于排障时确认版本。
  const min = `/* bz review · 构建聚合产物，请勿手改；源文件见 src/ ，重新生成 npm run build */\n${minifyCss(css)}`;

  fs.writeFileSync(path.join(ROOT, "styles.css"), min, "utf8");
  if (fs.existsSync(PLUGIN_DIR)) {
    fs.copyFileSync(path.join(ROOT, "styles.css"), path.join(PLUGIN_DIR, "styles.css"));
  }
  return min.length;
}

export function watchStyles(onChange) {
  const srcDir = path.join(ROOT, "src");
  let timer = null;
  fs.watch(srcDir, { recursive: true }, (_e, filename) => {
    if (!filename || !String(filename).endsWith(".css")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const size = buildStyles();
        console.log(`✓ styles.css rebuilt (${size} bytes)`);
        if (onChange) onChange();
      } catch (err) {
        console.error("✗ styles.css rebuild failed:", err.message);
      }
    }, 50);
  });
}

if (process.argv[1] && process.argv[1].endsWith("build-css.mjs")) {
  console.log(`✓ styles.css aggregated (${buildStyles()} bytes)`);
}
