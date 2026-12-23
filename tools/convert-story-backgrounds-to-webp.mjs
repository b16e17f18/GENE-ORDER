import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFile, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const storyRoot = path.join(repoRoot, "asset", "story");
const backgroundRoot = path.join(storyRoot, "background");
const quality = 0.85;
const force = process.argv.includes("--force");
const dryRun = process.argv.includes("--dry-run");
const textExtensions = new Set([".csv", ".css", ".html", ".js", ".json", ".md", ".mjs", ".svg", ".txt", ".xml", ".yaml", ".yml"]);
const ignoredDirectories = new Set([".git", "node_modules"]);

function formatOf(bytes) {
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  return null;
}

async function walk(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(full));
    else if (entry.isFile()) output.push(full);
  }
  return output;
}

function relativeSlash(file) {
  return path.relative(repoRoot, file).split(path.sep).join("/");
}

async function inventory() {
  const rows = [];
  for (const source of (await walk(backgroundRoot)).sort()) {
    const bytes = await readFile(source);
    const format = formatOf(bytes);
    if (!format) continue;
    const extension = path.extname(source).toLowerCase();
    if (format === "webp" && ![".webp", ".png", ".jpg", ".jpeg"].includes(extension)) continue;
    if (format !== "webp" && ![".png", ".jpg", ".jpeg"].includes(extension)) {
      throw new Error(`背景画像の拡張子と形式が一致しません。確認してください。 ${relativeSlash(source)} (${format})`);
    }
    const output = path.join(path.dirname(source), `${path.basename(source, path.extname(source))}.webp`);
    const outputIsSource = path.resolve(output) === path.resolve(source);
    const outputExists = existsSync(output);
    if (outputExists && !outputIsSource && !force) {
      const outputFormat = formatOf(await readFile(output));
      if (outputFormat !== "webp") throw new Error(`出力先がWebPではないため停止しました。 ${relativeSlash(output)}`);
    }
    const shouldWrite = force && !outputIsSource || !outputExists;
    rows.push({
      source,
      sourceRel: relativeSlash(source),
      output,
      outputRel: relativeSlash(output),
      format,
      sourceBytes: bytes.length,
      shouldWrite,
      outputIsSource,
      outputExists,
    });
  }
  const duplicate = rows.find((row, index) => rows.findIndex(other => other.outputRel === row.outputRel) !== index);
  if (duplicate) throw new Error(`同じWebP出力名になる背景が複数あります。 ${duplicate.outputRel}`);
  return rows;
}

async function findEdge() {
  const candidates = [process.env.EDGE_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  const edge = candidates.find(existsSync);
  if (!edge) throw new Error("Microsoft Edge が見つかりません。EDGE_PATH に msedge.exe の絶対パスを指定してください。");
  return edge;
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

function closeServer(server) {
  return new Promise(resolve => server.close(() => resolve()));
}

async function cdpConnect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    let message;
    try { message = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8")); }
    catch { return; }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  return {
    send(method, params = {}) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { try { socket.close(); } catch {} },
  };
}

async function waitForTarget(port, profile, browser) {
  const portFile = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const lines = (await readFile(portFile, "utf8")).trim().split(/\r?\n/);
      const devtoolsPort = Number(lines[0]);
      if (devtoolsPort) {
        const targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json`)).json();
        const target = targets.find(item => item.type === "page");
        if (target?.webSocketDebuggerUrl) return { devtoolsPort, target, browserWebSocketUrl: `ws://127.0.0.1:${devtoolsPort}${lines[1]}` };
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Edge の開発用接続を開始できませんでした。詳細は ${port} を確認してください。`);
}

async function updateReferences(mappings) {
  if (!mappings.length) return [];
  const changes = [];
  const files = await walk(repoRoot);
  for (const file of files) {
    const extension = path.extname(file).toLowerCase();
    if (!textExtensions.has(extension) || path.relative(repoRoot, file).split(path.sep).some(part => ignoredDirectories.has(part))) continue;
    let text = await readFile(file, "utf8");
    let replacements = 0;
    for (const mapping of mappings) {
      for (const [from, to] of [
        [mapping.sourceRel, mapping.outputRel],
        [mapping.sourceRel.replaceAll("/", "\\"), mapping.outputRel.replaceAll("/", "\\")],
      ]) {
        let index = 0;
        while ((index = text.indexOf(from, index)) !== -1) {
          text = text.slice(0, index) + to + text.slice(index + from.length);
          index += to.length;
          replacements += 1;
        }
      }
    }
    if (replacements) {
      await writeFile(file, text, "utf8");
      changes.push({ file: relativeSlash(file), replacements });
    }
  }
  return changes;
}

async function main() {
  const rows = await inventory();
  const raster = rows.filter(row => row.format !== "webp");
  const mislabeledWebp = rows.filter(row => row.format === "webp" && path.extname(row.source).toLowerCase() !== ".webp");
  const sourceBytes = rows.reduce((sum, row) => sum + row.sourceBytes, 0);
  console.log(`背景画像 ${rows.length} 件を検出。PNG/JPEG ${raster.length} 件、既存WebP ${rows.length - raster.length} 件（拡張子補正 ${mislabeledWebp.length} 件）。`);
  console.log(`PNG/JPEG 変換品質 ${Math.round(quality * 100)}。元画像は削除しません。入力合計 ${(sourceBytes / 1048576).toFixed(2)} MiB。`);
  if (dryRun) {
    for (const row of rows) console.log(`${row.format.padEnd(4)} ${row.sourceRel} -> ${row.outputRel}${row.outputExists && !row.outputIsSource ? " (既存WebPを再利用)" : ""}`);
    return;
  }
  if (!rows.length) {
    console.log("対象のPNG/JPEG/WebP背景はありません。");
    return;
  }

  const staging = await mkdtemp(path.join(tmpdir(), "gene-order-story-webp-"));
  const allowedInputs = new Set(rows.map(row => row.sourceRel));
  const outputRows = new Map(rows.map(row => [row.outputRel, row]));
  const stagedPaths = new Map();
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end("<!doctype html><meta charset=utf-8><title>Local WebP conversion</title>");
        return;
      }
      if (request.method === "GET" && url.pathname === "/__image") {
        const relative = url.searchParams.get("file");
        if (!allowedInputs.has(relative)) { response.writeHead(403); response.end(); return; }
        const row = rows.find(item => item.sourceRel === relative);
        const bytes = await readFile(row.source);
        response.writeHead(200, { "content-type": `image/${row.format}`, "content-length": bytes.length, "cache-control": "no-store" });
        response.end(bytes);
        return;
      }
      if (request.method === "GET" && url.pathname === "/__existing") {
        const relative = url.searchParams.get("file");
        const row = outputRows.get(relative);
        if (!row || !row.outputExists || !existsSync(row.output)) { response.writeHead(403); response.end(); return; }
        const bytes = await readFile(row.output);
        response.writeHead(200, { "content-type": "image/webp", "content-length": bytes.length, "cache-control": "no-store" });
        response.end(bytes);
        return;
      }
      if (request.method === "POST" && url.pathname === "/__save") {
        const relative = url.searchParams.get("file");
        const row = outputRows.get(relative);
        if (!row || !row.shouldWrite) { response.writeHead(403); response.end(); return; }
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        if (formatOf(bytes) !== "webp") throw new Error(`WebPとして保存できませんでした。 ${relative}`);
        const temporary = path.join(staging, `${stagedPaths.size}.webp`);
        await writeFile(temporary, bytes);
        stagedPaths.set(relative, temporary);
        response.writeHead(204); response.end();
        return;
      }
      response.writeHead(404); response.end();
    } catch (error) {
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end(error.stack ?? String(error));
    }
  });

  const port = await listen(server);
  const profile = await mkdtemp(path.join(tmpdir(), "gene-order-edge-profile-"));
  const edgePath = await findEdge();
  const browser = spawn(edgePath, ["--headless=new", "--no-first-run", "--disable-gpu", "--remote-allow-origins=*",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, `http://127.0.0.1:${port}/`],
  { stdio: "ignore", windowsHide: true });
  let cdp;
  try {
    const { target } = await waitForTarget(port, profile, browser);
    cdp = await cdpConnect(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await new Promise(resolve => setTimeout(resolve, 250));
    await cdp.send("Runtime.enable");
    const jobs = rows.map(row => ({ sourceRel: row.sourceRel, outputRel: row.outputRel,
      format: row.format, shouldWrite: row.shouldWrite, outputExists: row.outputExists && !row.outputIsSource }));
    const expression = `(async()=>{const base="http://127.0.0.1:${port}";const jobs=${JSON.stringify(jobs)};const results=[];for(const job of jobs){const inputPath=job.outputExists?"/__existing?file=":"/__image?file=";const response=await fetch(base+inputPath+encodeURIComponent(job.outputExists?job.outputRel:job.sourceRel),{cache:"no-store"});if(!response.ok)throw new Error("画像を読み込めません: "+job.sourceRel);const input=await response.blob();const bitmap=await createImageBitmap(input);const width=bitmap.width,height=bitmap.height;let output=input;if(job.shouldWrite&&job.format!=="webp"){const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;canvas.getContext("2d").drawImage(bitmap,0,0);output=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("WebPエンコードに失敗: "+job.sourceRel)),"image/webp",0.85));}const check=await createImageBitmap(output);if(check.width!==width||check.height!==height)throw new Error("解像度が変化しました: "+job.sourceRel);check.close();bitmap.close();if(job.shouldWrite){const saved=await fetch(base+"/__save?file="+encodeURIComponent(job.outputRel),{method:"POST",body:output});if(!saved.ok)throw new Error("WebPを保存できません: "+job.outputRel);}results.push({sourceRel:job.sourceRel,outputRel:job.outputRel,width,height,inputBytes:input.size,outputBytes:output.size});}return results;})()`;
    const evaluation = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (evaluation.exceptionDetails) throw new Error(evaluation.exceptionDetails.exception?.description ?? evaluation.exceptionDetails.text);
    const verified = evaluation.result?.value;
    if (!Array.isArray(verified) || verified.length !== rows.length) throw new Error("ブラウザー検証結果が不完全です。");

    for (const row of rows) {
      if (row.shouldWrite) {
        const staged = stagedPaths.get(row.outputRel);
        if (!staged) throw new Error(`出力ファイルがありません。 ${row.outputRel}`);
        if (existsSync(row.output) && !force) throw new Error(`処理中に出力先が作られました。確認してください。 ${row.outputRel}`);
        await copyFile(staged, row.output);
      }
    }
    const changedPaths = rows.filter(row => row.sourceRel !== row.outputRel);
    const references = await updateReferences(changedPaths);
    const afterRows = await Promise.all(rows.map(async row => ({ ...row, outputBytes: (await stat(row.output)).size })));
    const outputBytes = afterRows.reduce((sum, row) => sum + row.outputBytes, 0);
    const delta = sourceBytes - outputBytes;
    const reduction = sourceBytes ? delta / sourceBytes * 100 : 0;
    const increased = afterRows.filter(row => row.outputBytes > row.sourceBytes);
    console.log(`変換完了。PNG/JPEGをWebP化 ${raster.filter(row => row.shouldWrite).length} 件、拡張子補正を含む出力 ${rows.filter(row => row.shouldWrite).length} 件。`);
    console.log(`元画像合計 ${(sourceBytes / 1048576).toFixed(2)} MiB、WebP合計 ${(outputBytes / 1048576).toFixed(2)} MiB、差分 ${(delta / 1048576).toFixed(2)} MiB（${reduction.toFixed(1)}%削減）。`);
    console.log(`参照更新 ${references.length} ファイル、${references.reduce((sum, item) => sum + item.replacements, 0)} 箇所。`);
    if (increased.length) {
      console.log("容量が増えた画像:");
      for (const row of increased) console.log(`  ${row.sourceRel}: ${(row.sourceBytes / 1048576).toFixed(2)} -> ${(row.outputBytes / 1048576).toFixed(2)} MiB`);
    } else console.log("容量が増えた画像はありません。");
    console.log("元のPNG/JPEGファイルは保持しています。");
  } finally {
    if (cdp) {
      try { await cdp.send("Browser.close"); } catch {}
      cdp.close();
    }
    if (browser.exitCode === null) browser.kill();
    await closeServer(server);
    await rm(staging, { recursive: true, force: true });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try { await rm(profile, { recursive: true, force: true }); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 200)); }
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(error.stack ?? error);
  process.exitCode = 1;
}
