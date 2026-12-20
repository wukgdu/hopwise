#!/usr/bin/env bun
/**
 * 按 docs/rfcs/README.md 的索引下载所有被引用的 RFC 原文。
 *
 * 用法：
 *   bun scripts/download-rfcs.ts               # 仅下载缺失文件（已有文件跳过）
 *   bun scripts/download-rfcs.ts --force       # 重新下载全部文件
 *   bun scripts/download-rfcs.ts --out DIR     # 下载到指定目录（默认 docs/rfcs）
 *   bun scripts/download-rfcs.ts --delay 300   # 每次请求间隔毫秒（默认 300ms，避免给服务器造成负担）
 *
 * RFC 原文来自 https://www.rfc-editor.org/rfc/rfcNNNN.txt ，脚本只按索引下载不做修改。
 * 请求为串行（一次只下载一个文件），每次请求之间默认间隔 300ms；遇到 429/5xx 会退避重试。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const force = args.includes('--force');
const outArgIndex = args.indexOf('--out');
const outDir = outArgIndex >= 0 && args[outArgIndex + 1]
  ? resolve(args[outArgIndex + 1])
  : join(root, 'docs', 'rfcs');
const delayArgIndex = args.indexOf('--delay');
const delayMs = Math.max(0, Number(delayArgIndex >= 0 ? args[delayArgIndex + 1] : 300) || 0);
const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

const readme = readFileSync(join(root, 'docs', 'rfcs', 'README.md'), 'utf8');
const names = [...new Set([...readme.matchAll(/\[RFC \d+\]\((rfc\d+\.txt)\)/g)].map((m) => m[1]))].sort();
if (names.length === 0) {
  console.error('未在 docs/rfcs/README.md 中找到 RFC 索引');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

let downloaded = 0;
let skipped = 0;
let failed = 0;
let requestCount = 0;
for (const name of names) {
  const dest = join(outDir, name);
  if (!force && existsSync(dest)) {
    skipped++;
    continue;
  }
  const num = name.match(/rfc(\d+)\.txt/)![1];
  const url = `https://www.rfc-editor.org/rfc/rfc${num}.txt`;
  let ok = false;
  let lastError = '';
  for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
    if (requestCount > 0 && delayMs > 0) await sleep(delayMs);
    requestCount++;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Hopwise-RFC-Downloader/0.1 (https://github.com/wukgdu/hopwise)' },
      });
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after'));
        lastError = `HTTP ${res.status}`;
        if (attempt < 3) await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1500 * attempt);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length < 1000 || !/RFC|Request for Comments/i.test(text)) {
        throw new Error('响应内容不像 RFC 原文');
      }
      writeFileSync(dest, text);
      downloaded++;
      ok = true;
      console.log(`✓ ${name} (${text.length} chars)`);
    } catch (e) {
      lastError = String((e as Error).message ?? e);
      if (attempt < 3) await sleep(1000 * attempt);
    }
  }
  if (!ok) {
    failed++;
    console.error(`✗ ${name}: ${lastError}`);
  }
}

console.log(`RFC 下载完成：${outDir} · 请求 ${requestCount} 次（间隔 ${delayMs}ms）· 新下载 ${downloaded} · 跳过 ${skipped} · 失败 ${failed}`);
if (failed > 0) process.exit(1);
