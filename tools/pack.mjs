#!/usr/bin/env node
/**
 * 打服务器离线部署包。
 *
 * 产物是一个自包含的 tar.gz：解压就能跑，服务器上不需要 npm install、
 * 不需要联网装依赖（项目本身零运行时依赖，Node 只用作 HTTP + WebSocket）。
 *
 * 用法：
 *   node tools/pack.mjs                    # 输出到 ./dist/
 *   node tools/pack.mjs D:/out             # 指定输出目录
 *   node tools/pack.mjs D:/out v1.2.0      # 指定输出目录 + 版本标签
 *
 * 默认落在仓库内的 dist/（已在 .gitignore 里），这样打完包直接
 *   scp dist/cyberfps-mp-deploy-*.tar.gz root@IP:/tmp/
 * 就能用，不需要先 cd 到别处。
 *
 * 排除项说明：
 *   .git/       仓库历史，服务器上没用，也占体积
 *   node_modules/  项目零依赖，有这个目录纯属本地残留
 *   tools/      开发调试脚本（CDP 探针、补丁工具），线上不需要
 *   dist/       上一轮的产物，别打进来
 *   *.tar.gz    避免把旧包打进新包
 */
import { execFileSync } from "node:child_process";
import { statSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PARENT = dirname(ROOT);
const NAME = basename(ROOT);

const outDir = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, "dist");
const tag = process.argv[3] || "";
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

const stamp = new Date()
    .toISOString()
    .slice(0, 16)
    .replace(/[-:T]/g, "")
    .slice(0, 12);
const outName = `${NAME}-deploy${tag ? "-" + tag : ""}-${stamp}.tar.gz`;
const outPath = join(outDir, outName);

const EXCLUDES = [
    "--exclude=.git",
    "--exclude=node_modules",
    "--exclude=tools",
    "--exclude=dist",
    "--exclude=*.tar.gz",
    "--exclude=*.zip",
    "--exclude=.DS_Store",
    "--exclude=Thumbs.db",
];

console.log(`打包 ${NAME}`);
console.log(`  源    ${ROOT}`);
console.log(`  输出  ${outPath}`);

const args = ["-czf", outPath, ...EXCLUDES, "-C", PARENT, NAME];
execFileSync("tar", args, { stdio: "inherit" });

const size = statSync(outPath).size;

// 数一下包内文件数（tar -tzf 比解压快得多）
let count = 0;
try {
    const listing = execFileSync("tar", ["-tzf", outPath], {
        maxBuffer: 64 * 1024 * 1024,
        encoding: "utf-8",
    });
    count = listing.split("\n").filter((l) => l && !l.endsWith("/")).length;
} catch {
    count = -1;
}

// 从 server.mjs 里读构建号，方便核对服务器上跑的是不是这个版本
let build = "(未找到)";
try {
    const src = readFileSync(join(ROOT, "server.mjs"), "utf-8");
    const m = src.match(/const\s+BUILD\s*=\s*["'`]([^"'`]+)["'`]/);
    if (m) build = m[1];
} catch { /* 读不到就算了，不阻塞打包 */ }

const mb = (size / 1024 / 1024).toFixed(1);

console.log("");
console.log("────────────────────────────────────");
console.log(`  ${outName}`);
console.log(`  大小  ${mb} MB   (${size} 字节)`);
console.log(`  文件  ${count} 个`);
console.log(`  构建  ${build}`);
console.log("────────────────────────────────────");
console.log("");
console.log("上传并部署：");
console.log(`  scp ${outPath} root@YOUR_SERVER_IP:/tmp/`);
console.log("  见 DEPLOY.md 第 2 节");
