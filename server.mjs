import { randomBytes, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AVATARS, applyAction, createGame } from "./engine.js";

const PUBLIC_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "0.0.0.0";
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 1000;
const MAX_BODY_BYTES = 64 * 1024;
const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const rooms = new Map();
const roomCreation = new Map();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

export function createBloomServer() {
  const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      const status = Number.isInteger(error.status) ? error.status : 500;
      if (status >= 500) console.error(error);
      if (!response.headersSent) {
        sendJSON(response, status, {
          error:
            status >= 500 ? "花庭服务暂时遇到一点问题" : error.message,
        });
      } else {
        response.end();
      }
    });
  });

  const cleanup = setInterval(cleanupRooms, 10 * 60 * 1000);
  cleanup.unref();
  server.on("close", () => clearInterval(cleanup));
  return server;
}

async function handleRequest(request, response) {
  const base = `http://${request.headers.host || "localhost"}`;
  const url = new URL(request.url || "/", base);
  setSecurityHeaders(response);

  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      Allow: "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    });
    response.end();
    return;
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    sendJSON(response, 200, {
      ok: true,
      rooms: rooms.size,
      time: new Date().toISOString(),
    });
    return;
  }

  if (url.pathname === "/api/rooms" && request.method === "POST") {
    assertRateLimit(request);
    const body = await readJSON(request);
    const name = cleanName(body.name);
    const room = createRoom(name);
    const host = room.players[0];
    sendJSON(response, 201, {
      code: room.code,
      playerId: host.id,
      playerToken: host.token,
    });
    return;
  }

  const joinMatch = /^\/api\/rooms\/([A-Z]{5})\/join$/.exec(url.pathname);
  if (joinMatch && request.method === "POST") {
    const body = await readJSON(request);
    const room = requireRoom(joinMatch[1]);
    if (room.state && room.state.phase !== "finished") {
      throw httpError(409, "这席花局已经开局");
    }
    if (room.players.length >= 4) throw httpError(409, "这席花局已经坐满");

    const name = cleanName(body.name);
    if (room.players.some((player) => player.name === name)) {
      throw httpError(409, "这个入席之名已被使用，请换一个");
    }
    const player = makeRoomPlayer(name, room.players.length);
    room.players.push(player);
    touchRoom(room);
    sendJSON(response, 200, {
      code: room.code,
      playerId: player.id,
      playerToken: player.token,
    });
    return;
  }

  const startMatch = /^\/api\/rooms\/([A-Z]{5})\/start$/.exec(url.pathname);
  if (startMatch && request.method === "POST") {
    const body = await readJSON(request);
    const room = requireRoom(startMatch[1]);
    const player = requireRoomPlayer(room, body.playerToken);
    if (player.id !== room.hostId) throw httpError(403, "只有房主可以开局");
    if (room.state && room.state.phase !== "finished") {
      throw httpError(409, "这席花局已经开局");
    }
    if (room.players.length < 2) throw httpError(409, "至少需要两位玩家");

    room.state = createGame(
      room.players.map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        avatar: candidate.avatar,
        isBot: false,
      })),
      { seed: Date.now() },
    );
    touchRoom(room);
    sendJSON(response, 200, publicRoom(room));
    return;
  }

  const actionMatch = /^\/api\/rooms\/([A-Z]{5})\/action$/.exec(url.pathname);
  if (actionMatch && request.method === "POST") {
    const body = await readJSON(request);
    const room = requireRoom(actionMatch[1]);
    const player = requireRoomPlayer(room, body.playerToken);
    if (!room.state) throw httpError(409, "这席花局还没有开局");
    if (
      Number.isInteger(body.expectedVersion) &&
      body.expectedVersion !== room.state.currentVersion
    ) {
      throw httpError(409, "局面已经更新，请刷新后落子");
    }

    const result = applyAction(room.state, body.action, player.id);
    if (!result.ok) throw httpError(400, result.error);
    room.state = result.state;
    touchRoom(room);
    sendJSON(response, 200, publicRoom(room));
    return;
  }

  const roomMatch = /^\/api\/rooms\/([A-Z]{5})$/.exec(url.pathname);
  if (roomMatch && request.method === "GET") {
    const room = requireRoom(roomMatch[1]);
    const player = requireRoomPlayer(room, url.searchParams.get("token"));
    if (!room.players.some((candidate) => candidate.id === player.id)) {
      throw httpError(403, "你不在这一席花局中");
    }
    touchRoom(room);
    sendJSON(response, 200, publicRoom(room));
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    throw httpError(404, "没有这席花局");
  }

  await serveStatic(url.pathname, request, response);
}

function createRoom(name) {
  if (rooms.size >= MAX_ROOMS) {
    cleanupRooms();
    if (rooms.size >= MAX_ROOMS) throw httpError(503, "花庭满座，请稍后再试");
  }

  let code = createRoomCode();
  while (rooms.has(code)) code = createRoomCode();
  const player = makeRoomPlayer(name, 0);
  const now = Date.now();
  const room = {
    code,
    hostId: player.id,
    players: [player],
    state: null,
    createdAt: now,
    updatedAt: now,
  };
  rooms.set(code, room);
  return room;
}

function makeRoomPlayer(name, seat) {
  return {
    id: `p_${randomUUID()}`,
    name,
    avatar: AVATARS[seat % AVATARS.length],
    token: randomBytes(32).toString("base64url"),
    joinedAt: Date.now(),
  };
}

function createRoomCode() {
  const bytes = randomBytes(5);
  let code = "";
  for (const byte of bytes) code += ROOM_ALPHABET[byte % ROOM_ALPHABET.length];
  return code;
}

function requireRoom(code) {
  const room = rooms.get(String(code).toUpperCase());
  if (!room) throw httpError(404, "没有这席花局");
  if (Date.now() - room.updatedAt > ROOM_TTL_MS) {
    rooms.delete(room.code);
    throw httpError(404, "这席花局已经散场");
  }
  return room;
}

function requireRoomPlayer(room, token) {
  if (!token || typeof token !== "string") throw httpError(401, "缺少入席凭证");
  const player = room.players.find((candidate) => candidate.token === token);
  if (!player) throw httpError(403, "入席凭证无效");
  return player;
}

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    players: room.players.map(({ id, name, avatar, joinedAt }) => ({
      id,
      name,
      avatar,
      joinedAt,
    })),
    started: Boolean(room.state),
    finished: room.state?.phase === "finished",
    game: room.state,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function touchRoom(room) {
  room.updatedAt = Date.now();
}

function cleanupRooms() {
  const cutoff = Date.now() - ROOM_TTL_MS;
  for (const [code, room] of rooms) {
    if (room.updatedAt < cutoff) rooms.delete(code);
  }
}

function assertRateLimit(request) {
  const address =
    request.headers["x-forwarded-for"]?.toString().split(",")[0].trim() ||
    request.socket.remoteAddress ||
    "unknown";
  const now = Date.now();
  const bucket = roomCreation.get(address);
  if (!bucket || bucket.resetAt < now) {
    roomCreation.set(address, { count: 1, resetAt: now + 60_000 });
    return;
  }
  bucket.count += 1;
  if (bucket.count > 12) throw httpError(429, "开席太频繁，请稍后再试");
}

async function serveStatic(pathname, request, response) {
  if (!["GET", "HEAD"].includes(request.method)) {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end();
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw httpError(400, "路径格式不正确");
  }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const absolute = path.resolve(PUBLIC_DIR, relative);
  if (!absolute.startsWith(`${PUBLIC_DIR}${path.sep}`) || relative.split("/").some((part) => part.startsWith("."))) {
    throw httpError(404, "页面不存在");
  }

  let file;
  try {
    const info = await stat(absolute);
    if (!info.isFile()) throw new Error("not a file");
    file = await readFile(absolute);
  } catch {
    throw httpError(404, "页面不存在");
  }

  const extension = path.extname(absolute).toLowerCase();
  const noCache = relative === "sw.js" || relative === "index.html";
  response.writeHead(200, {
    "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
    "Content-Length": file.length,
    "Cache-Control": noCache ? "no-cache" : "public, max-age=3600",
  });
  if (request.method === "HEAD") response.end();
  else response.end(file);
}

async function readJSON(request) {
  if (!request.headers["content-type"]?.includes("application/json")) {
    throw httpError(415, "请求必须使用 JSON");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, "请求内容过大");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw httpError(400, "请求内容无法解析");
  }
}

function cleanName(value) {
  const name = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 10);
  if (name.length < 1) throw httpError(400, "请留下入席之名");
  return name;
}

function setSecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
}

function sendJSON(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createBloomServer();
  server.listen(PORT, HOST, () => {
    const displayHost = HOST === "0.0.0.0" ? "localhost" : HOST;
    console.log(`花庭已开席：http://${displayHost}:${PORT}`);
    if (HOST === "0.0.0.0") {
      console.log("同一局域网可访问本机 IP 对应端口；公网联机请部署此 Node 服务。");
    }
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}
