import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ATLAS_DIR = path.join(ROOT, "prompt", "library", "female-appearance-atlas");
const IMAGES_DIR = path.join(ATLAS_DIR, "images");
const DATA_DIR = path.join(ATLAS_DIR, "data");
const DATA_FILE = path.join(DATA_DIR, "atlas.json");
const SITE = "https://gladosai.github.io/female-appearance-atlas/";

function fail(message) {
  throw new Error(message);
}

async function fetchBuffer(url) {
  const response = await fetch(url);
  if (!response.ok) fail(`fetch ${url} failed: ${response.status} ${response.statusText}`);
  return Buffer.from(await response.arrayBuffer());
}

function runtimeAsset(html) {
  const match = html.match(/assets\/runtime-[0-9a-f]+\.js/);
  if (!match) fail("runtime asset not found in atlas index");
  return match[0];
}

function balancedObject(source, startMarker) {
  const marker = source.indexOf(startMarker);
  if (marker < 0) fail(`${startMarker} not found`);
  const start = marker + startMarker.length;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(source.slice(start, index + 1));
    }
  }
  fail("unterminated atlas data object");
}

function stemOf(file) {
  return path.basename(file).replace(/\.(webp|png|jpe?g)$/i, "");
}

function versionOf(file) {
  const match = /-v(\d+)$/i.exec(stemOf(file));
  return match ? Number(match[1]) : 0;
}

function buildImageIndex() {
  const byBase = new Map();
  for (const file of fs.readdirSync(IMAGES_DIR)) {
    if (!/\.(png|jpe?g)$/i.test(file)) continue;
    const base = stemOf(file).replace(/-v\d+$/i, "");
    const bucket = byBase.get(base) ?? [];
    bucket.push(file);
    byBase.set(base, bucket);
  }
  return byBase;
}

async function dimensions(file) {
  const meta = await sharp(path.join(IMAGES_DIR, file)).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

async function resolveLocalBoard(index, board) {
  const stem = stemOf(board.image);
  const base = stem.replace(/-v\d+$/i, "");
  const candidates = [...(index.get(base) ?? [])].sort((left, right) => {
    const leftExact = stemOf(left) === stem ? 1 : 0;
    const rightExact = stemOf(right) === stem ? 1 : 0;
    return rightExact - leftExact || versionOf(right) - versionOf(left);
  });
  for (const file of candidates) {
    const size = await dimensions(file);
    if (size.width === board.width && size.height === board.height) return file;
  }
  return null;
}

async function downloadBoard(board) {
  const stem = stemOf(board.image);
  const target = `${stem}.png`;
  const targetPath = path.join(IMAGES_DIR, target);
  if (fs.existsSync(targetPath)) {
    const size = await dimensions(target);
    if (size.width === board.width && size.height === board.height) return target;
    fail(`existing ${target} has ${size.width}x${size.height}, expected ${board.width}x${board.height}`);
  }
  const url = new URL(board.image, SITE).toString();
  const buffer = await fetchBuffer(url);
  const png = await sharp(buffer).png().toBuffer();
  const converted = await sharp(png).metadata();
  if (converted.width !== board.width || converted.height !== board.height) {
    fail(`${stem} converted to ${converted.width}x${converted.height}, expected ${board.width}x${board.height}`);
  }
  fs.writeFileSync(targetPath, png);
  return target;
}

async function main() {
  if (!fs.existsSync(IMAGES_DIR)) fail(`missing images directory: ${IMAGES_DIR}`);
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const html = (await fetchBuffer(SITE)).toString("utf8");
  const asset = runtimeAsset(html);
  const runtime = (await fetchBuffer(new URL(asset, SITE).toString())).toString("utf8");
  const parsed = balancedObject(runtime, "window.ATLAS_WEB=");
  const data = parsed.data;
  if (!Array.isArray(data.entries) || !Array.isArray(data.boards)) {
    fail("atlas data is missing entries or boards");
  }

  const index = buildImageIndex();
  const boards = [];
  let reused = 0;
  let downloaded = 0;
  const failures = [];
  for (const board of data.boards) {
    let imageFile = await resolveLocalBoard(index, board);
    if (imageFile) {
      reused += 1;
    } else {
      try {
        imageFile = await downloadBoard(board);
        downloaded += 1;
        console.log(`downloaded ${imageFile}`);
      } catch (error) {
        failures.push(`${board.id}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
    }
    boards.push({
      id: board.id,
      imageFile,
      width: board.width,
      height: board.height,
      columns: board.columns ?? null,
      rows: board.rows ?? null,
    });
  }

  const boardIds = new Set(boards.map((board) => board.id));
  const boardById = new Map(boards.map((board) => [board.id, board]));
  const cellCrop = (board, visual) => {
    if (visual.crop) return visual.crop;
    if (
      board.columns &&
      board.rows &&
      Number.isInteger(visual.column) &&
      Number.isInteger(visual.row)
    ) {
      const left = Math.round((visual.column * board.width) / board.columns);
      const right = Math.round(((visual.column + 1) * board.width) / board.columns);
      const top = Math.round((visual.row * board.height) / board.rows);
      const bottom = Math.round(((visual.row + 1) * board.height) / board.rows);
      return { x: left, y: top, width: right - left, height: bottom - top };
    }
    return null;
  };
  const entries = data.entries.map((entry) => {
    let visual = null;
    if (entry.visual) {
      const board = boardById.get(entry.visual.board);
      visual = {
        board: entry.visual.board,
        label: entry.visual.label ?? null,
        column: Number.isInteger(entry.visual.column) ? entry.visual.column : null,
        row: Number.isInteger(entry.visual.row) ? entry.visual.row : null,
        crop: board ? cellCrop(board, entry.visual) : null,
      };
    }
    return {
      id: entry.id,
      category: entry.category,
      dimension: entry.dimension,
      name: entry.name,
      en: entry.en,
      description: entry.description ?? "",
      aliases: Array.isArray(entry.aliases) ? entry.aliases : [],
      visual,
    };
  });
  const illustrated = entries.filter(
    (entry) => entry.visual?.crop && boardIds.has(entry.visual.board),
  ).length;

  const output = {
    schema: "female-appearance-atlas-import/v1",
    source: {
      site: SITE,
      contentVersion: data.meta?.version ?? null,
      entryCount: data.meta?.entry_count ?? entries.length,
      fetchedAt: new Date().toISOString(),
    },
    boards,
    entries,
  };
  fs.writeFileSync(DATA_FILE, JSON.stringify(output, null, 2));

  console.log(
    JSON.stringify(
      {
        entries: entries.length,
        illustrated,
        boards: boards.length,
        reused,
        downloaded,
        failures: failures.length,
      },
      null,
      1,
    ),
  );
  for (const failure of failures) console.error(`FAILED ${failure}`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});