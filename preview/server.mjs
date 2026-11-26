#!/usr/bin/env node
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { createGzip } from "node:zlib";
import { extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PREVIEW_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const ANNOTATIONS_DIR = resolve(PREVIEW_ROOT, "annotations");
const ANNOTATIONS_JSON = resolve(ANNOTATIONS_DIR, "review_notes.json");
const REPO_ROOT = resolve(PREVIEW_ROOT, "..");
const RUNTIME_ROOT = resolve(REPO_ROOT, "runtime-core");
const MODEL_ROOT = resolve(REPO_ROOT, "model");
const RENDERS_ROOT = resolve(REPO_ROOT, "artwork/renders/telegram");
const ARTWORK_SOURCE_ROOT = resolve(REPO_ROOT, "artwork/source");

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "0.0.0.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".gif": "image/gif",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".vrm": "model/gltf-binary",
  ".vrma": "model/gltf-binary",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json; charset=utf-8",
};

function readJsonSync(relPath) {
  return JSON.parse(readFileSync(resolve(MODEL_ROOT, relPath), "utf8"));
}

function buildModelBundle() {
  const contract = readJsonSync("input_contract.json");
  const parameterDefinitions = readJsonSync("parameters.json").parameters;
  const rigSpec = readJsonSync("rig_spec.json");
  const motionsIndex = readJsonSync("motions.json");
  const expressionsIndex = readJsonSync("expressions.json");

  const motions = Object.fromEntries(
    motionsIndex.clips.map(({ id, file }) => [id, readJsonSync(file)]),
  );
  const expressions = Object.fromEntries(
    expressionsIndex.expressions.map(({ name, file }) => [name, readJsonSync(file)]),
  );
  const wardrobe = readJsonSync("wardrobe.json");
  const poses = readJsonSync("poses.json");
  const hitZones = readJsonSync("hit_zones.json");

  return {
    contract,
    parameterDefinitions,
    physicsGroups: rigSpec.physicsGroups,
    motionsIndex: motionsIndex.clips,
    expressionsIndex: expressionsIndex.expressions,
    motions,
    expressions,
    wardrobe,
    poses,
    hitZones,
  };
}

function safeJoin(baseDir, reqPathname) {
  const decoded = decodeURIComponent(reqPathname);
  const cleaned = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, "");
  const full = resolve(baseDir, "." + (cleaned.startsWith("/") ? cleaned : "/" + cleaned));
  if (!full.startsWith(baseDir)) return null;
  return full;
}

function readBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on("data", (ch) => {
      total += ch.length;
      if (total > maxBytes) {
        rejectBody(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(ch);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    if (pathname === "/api/client-log" && req.method === "POST") {
      const rawLog = await readBody(req, 64 * 1024);
      console.error("[CLIENT-LOG]", rawLog);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end('{"ok":true}');
      return;
    }

    if (pathname === "/api/annotations") {
      await mkdir(ANNOTATIONS_DIR, { recursive: true });
      if (req.method === "GET") {
        let data = { pins: [], strokes: [], updatedAt: null };
        if (existsSync(ANNOTATIONS_JSON)) {
          try {
            data = JSON.parse(await readFile(ANNOTATIONS_JSON, "utf8"));
          } catch {
            // Reset corrupted file gracefully
          }
        }
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(data));
        return;
      }

      if (req.method === "POST") {
        const rawBody = await readBody(req);
        const parsed = JSON.parse(rawBody || "{}");
        const record = {
          updatedAt: new Date().toISOString(),
          pins: Array.isArray(parsed.pins) ? parsed.pins : [],
          strokes: Array.isArray(parsed.strokes) ? parsed.strokes : [],
          activeState: parsed.activeState || null,
        };
        await writeFile(ANNOTATIONS_JSON, JSON.stringify(record, null, 2), "utf8");

        if (typeof parsed.screenshotDataUrl === "string" && parsed.screenshotDataUrl.startsWith("data:image/png;base64,")) {
          const b64 = parsed.screenshotDataUrl.slice("data:image/png;base64,".length);
          await writeFile(resolve(ANNOTATIONS_DIR, "latest_screenshot.png"), Buffer.from(b64, "base64"));
        }

        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify({ ok: true, savedPins: record.pins.length, savedStrokes: record.strokes.length, path: "preview/annotations/review_notes.json" }));
        return;
      }

      if (req.method === "DELETE") {
        const empty = { updatedAt: new Date().toISOString(), pins: [], strokes: [] };
        await writeFile(ANNOTATIONS_JSON, JSON.stringify(empty, null, 2), "utf8");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
    }

    if (pathname === "/api/model-bundle") {
      const payload = JSON.stringify(buildModelBundle());
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      });
      res.end(payload);
      return;
    }

    let filePath = null;
    if (pathname.startsWith("/runtime-core/")) {
      filePath = safeJoin(RUNTIME_ROOT, pathname.slice("/runtime-core/".length));
    } else if (pathname.startsWith("/renders/")) {
      filePath = safeJoin(RENDERS_ROOT, pathname.slice("/renders/".length));
    } else if (pathname === "/fallback-portrait.jpg") {
      filePath = resolve(ARTWORK_SOURCE_ROOT, "ai_reference.jpg");
    } else {
      const target = pathname === "/" ? "/index.html" : pathname;
      filePath = safeJoin(PREVIEW_ROOT, target);
    }

    if (!filePath) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const etag = `W/"${fileStat.size.toString(16)}-${Math.trunc(fileStat.mtimeMs).toString(16)}"`;
    const isCodeOrHtml = ext === ".html" || ext === ".js" || ext === ".mjs" || ext === ".css" || ext === ".json";
    const cacheHeader = isCodeOrHtml
      ? "no-cache"
      : "public, max-age=3600, must-revalidate";

    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, { ETag: etag, "Cache-Control": cacheHeader });
      res.end();
      return;
    }

    const compressible = new Set([".html", ".css", ".js", ".mjs", ".json", ".svg", ".vrm", ".glb", ".vrma", ".gltf"]);
    const acceptEnc = String(req.headers["accept-encoding"] || "");
    const useGzip = req.method === "GET" && compressible.has(ext) && acceptEnc.includes("gzip") && !req.headers.range;

    if (useGzip) {
      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Encoding": "gzip",
        Vary: "Accept-Encoding",
        ETag: etag,
        "Cache-Control": cacheHeader,
      });
      const gz = createGzip({ level: ext === ".vrm" || ext === ".glb" ? 4 : 6 });
      const rs = createReadStream(filePath);
      rs.on("error", () => res.destroy());
      rs.pipe(gz).pipe(res);
      return;
    }

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": fileStat.size,
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Cache-Control": cacheHeader,
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const rs = createReadStream(filePath);
    rs.on("error", () => res.destroy());
    rs.pipe(res);
  } catch (err) {
    const status = err && err.code === "ENOENT" ? 404 : 500;
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(status === 404 ? "Not found" : `Server error: ${err.message}`);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ai Live2D Rig & Layer Preview listening on http://${HOST}:${PORT}`);
});
