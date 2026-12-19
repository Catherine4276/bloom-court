export const COLORS = ["plum", "indigo", "jade", "ochre", "ink"];

export const COLOR_META = {
  plum: { name: "胭脂", motif: "梅", hex: "#bd5361", ink: "#6f2531" },
  indigo: { name: "靛青", motif: "云", hex: "#436a8d", ink: "#203d56" },
  jade: { name: "松绿", motif: "荷", hex: "#4f8b78", ink: "#285346" },
  ochre: { name: "秋香", motif: "菊", hex: "#d6a546", ink: "#75551a" },
  ink: { name: "乌檀", motif: "水", hex: "#364844", ink: "#172824" },
};

export const AVATARS = ["兰", "竹", "月", "鹤", "荷", "山"];
export const ROW_NAMES = ["一径", "双枝", "三叠", "四序", "五福"];
export const FLOOR_PENALTIES = [-1, -1, -2, -2, -2, -3, -3];

const BAG_COPIES = 20;
const FLOOR_LIMIT = 7;
const SAVE_VERSION = 1;

export function patternCapacity(row) {
  return row + 1;
}

export function wallColor(row, col) {
  return COLORS[(row + col) % COLORS.length];
}

export function wallColumnForColor(row, color) {
  const colorIndex = COLORS.indexOf(color);
  if (row < 0 || colorIndex < 0) return -1;
  return (colorIndex - row + COLORS.length) % COLORS.length;
}

export function makePlayer({ id, name, avatar = "兰", isBot = false }) {
  return {
    id,
    name,
    avatar,
    isBot,
    score: 0,
    patternLines: Array.from({ length: 5 }, () => []),
    wall: Array.from({ length: 5 }, () => Array(5).fill(null)),
    floor: [],
    hasFirstMarker: false,
    completedRows: 0,
    roundDelta: 0,
  };
}

export function createGame(players, options = {}) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 4) {
    throw new Error("花庭需要 2–4 位玩家");
  }

  const seed = normalizeSeed(options.seed ?? Date.now());
  const normalizedPlayers = players.map((player, index) =>
    makePlayer({
      id: player.id ?? `player-${index + 1}`,
      name: player.name?.trim() || `游园客 ${index + 1}`,
      avatar: player.avatar || AVATARS[index % AVATARS.length],
      isBot: Boolean(player.isBot),
    }),
  );

  let shuffled = shuffle(createBag(), seed);
  const factoryCount = normalizedPlayers.length + 3;
  const factories = [];

  for (let index = 0; index < factoryCount; index += 1) {
    factories.push(shuffled.items.splice(0, 4));
  }

  const requestedStart = Number(options.startIndex);
  const startIndex = Number.isInteger(requestedStart)
    ? ((requestedStart % normalizedPlayers.length) + normalizedPlayers.length) %
      normalizedPlayers.length
    : Math.abs(seed) % normalizedPlayers.length;
  return {
    version: SAVE_VERSION,
    id: `game-${seed.toString(36)}`,
    seed: shuffled.seed,
    phase: "drafting",
    round: 1,
    playerCount: normalizedPlayers.length,
    players: normalizedPlayers,
    activeIndex: startIndex,
    startingPlayerIndex: startIndex,
    nextStartingPlayerIndex: startIndex,
    factories,
    center: [],
    markerInCenter: true,
    bag: shuffled.items,
    currentVersion: 0,
    winnerIds: [],
    endReason: "",
    history: [
      {
        type: "start",
        text: `${normalizedPlayers[startIndex].name}执花先手，花庭第 1 局开始`,
      },
    ],
    lastAction: null,
  };
}

export function cloneGame(game) {
  return typeof globalThis.structuredClone === "function"
    ? globalThis.structuredClone(game)
    : JSON.parse(JSON.stringify(game));
}

export function sourceTiles(game, sourceId) {
  if (sourceId === "center") return game.center;
  const match = /^factory-(\d+)$/.exec(sourceId);
  if (!match) return [];
  return game.factories[Number(match[1])] || [];
}

export function availableSources(game) {
  const sources = [];
  game.factories.forEach((tiles, index) => {
    if (tiles.length > 0) sources.push(`factory-${index}`);
  });
  if (game.center.length > 0) sources.push("center");
  return sources;
}

export function colorsInSource(game, sourceId) {
  return [...new Set(sourceTiles(game, sourceId))];
}

export function countColor(game, sourceId, color) {
  return sourceTiles(game, sourceId).filter((tile) => tile === color).length;
}

export function legalActionsFor(game, playerIndex = game.activeIndex) {
  if (game.phase !== "drafting") return [];
  const player = game.players[playerIndex];
  if (!player) return [];
  const actions = [];

  for (const source of availableSources(game)) {
    for (const color of colorsInSource(game, source)) {
      const count = countColor(game, source, color);
      for (let row = 0; row < 5; row += 1) {
        const line = player.patternLines[row];
        if (line.length >= patternCapacity(row)) continue;
        if (line.length > 0 && line[0] !== color) continue;
        actions.push({
          source,
          color,
          destination: `line-${row}`,
          count,
          row,
        });
      }
      actions.push({
        source,
        color,
        destination: "floor",
        count,
      });
    }
  }

  return actions;
}

export function canPlaceInLine(player, row, color) {
  if (!player || row < 0 || row > 4) return false;
  const line = player.patternLines[row];
  return (
    line.length < patternCapacity(row) &&
    (line.length === 0 || line[0] === color)
  );
}

export function applyAction(game, action, actorId = null) {
  if (!game || game.phase !== "drafting") {
    return failure("这局花庭已经结束");
  }

  const player = game.players[game.activeIndex];
  if (actorId && actorId !== player.id) {
    return failure("还没轮到这位玩家");
  }

  const source = action?.source;
  const color = action?.color;
  const destination = action?.destination;
  const tiles = sourceTiles(game, source);

  if (!COLORS.includes(color) || !tiles.includes(color)) {
    return failure("这个花盘里没有所选花砖");
  }

  let row = null;
  if (destination !== "floor") {
    const match = /^line-(\d)$/.exec(destination);
    row = match ? Number(match[1]) : -1;
    if (!canPlaceInLine(player, row, color)) {
      return failure("这个花格不能放入所选花砖");
    }
  }

  const next = cloneGame(game);
  const nextPlayer = next.players[next.activeIndex];
  const sourceBefore = [...sourceTiles(next, source)];
  const taken = sourceBefore.filter((tile) => tile === color);
  const remainder = sourceBefore.filter((tile) => tile !== color);
  let discards = 0;

  if (source === "center") {
    next.center = remainder;
    if (next.markerInCenter) {
      next.markerInCenter = false;
      next.nextStartingPlayerIndex = next.activeIndex;
      nextPlayer.hasFirstMarker = true;
    }
  } else {
    const factoryIndex = Number(source.split("-")[1]);
    next.factories[factoryIndex] = [];
    next.center.push(...remainder);
  }

  let placedCount = 0;
  let overflow = 0;
  if (destination === "floor") {
    overflow = taken.length;
  } else {
    const capacity = patternCapacity(row);
    const openSlots = capacity - nextPlayer.patternLines[row].length;
    placedCount = Math.min(openSlots, taken.length);
    nextPlayer.patternLines[row].push(...taken.slice(0, placedCount));
    overflow = taken.length - placedCount;
  }

  if (overflow > 0) {
    const openFloor = Math.max(0, FLOOR_LIMIT - nextPlayer.floor.length);
    const kept = Math.min(openFloor, overflow);
    nextPlayer.floor.push(...taken.slice(taken.length - overflow, taken.length - overflow + kept));
    discards = overflow - kept;
  }

  next.currentVersion += 1;
  const sourceLabel = source === "center" ? "茶盘" : `花架 ${Number(source.split("-")[1]) + 1}`;
  const destinationLabel =
    destination === "floor" ? "花阶" : `${ROW_NAMES[row]}花格`;
  const actionText =
    `${nextPlayer.name}从${sourceLabel}拾取${COLOR_META[color].name}花砖 ×${taken.length}，` +
    `放入${destinationLabel}` +
    (overflow > 0 ? `，${overflow} 枚落至花阶` : "");

  next.lastAction = {
    playerId: nextPlayer.id,
    playerName: nextPlayer.name,
    source,
    color,
    destination,
    count: taken.length,
    text: actionText,
  };
  pushHistory(next, actionText);

  if (availableSources(next).length === 0) {
    const scored = scoreRound(next);
    const gameOver =
      scored._completedRow ||
      collectedTiles(scored) < next.factories.length * 4;
    delete scored._completedRow;

    if (gameOver) {
      finishGame(
        scored,
        scored.completedRow ? "有玩家完成了整行花墙" : "花囊中的花砖已经用尽",
      );
    } else {
      startNextRound(scored);
    }
    return {
      ok: true,
      state: scored,
      roundEnded: true,
      gameOver: scored.phase === "finished",
      discards,
      message: actionText,
    };
  }

  next.activeIndex = (next.activeIndex + 1) % next.players.length;
  return {
    ok: true,
    state: next,
    roundEnded: false,
    gameOver: false,
    discards,
    message: actionText,
  };
}

export function getLeaderIds(game) {
  if (!game?.players?.length) return [];
  const highScore = Math.max(...game.players.map((player) => player.score));
  return game.players.filter((player) => player.score === highScore).map((player) => player.id);
}

export function chooseBotAction(game, playerIndex = game.activeIndex, difficulty = "smart") {
  const actions = legalActionsFor(game, playerIndex);
  if (actions.length === 0) return null;
  if (difficulty === "easy") {
    const offset = (game.currentVersion + playerIndex * 3) % actions.length;
    return actions[offset];
  }

  const playerId = game.players[playerIndex].id;
  let best = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  actions.forEach((action, index) => {
    const result = applyAction(game, action, playerId);
    if (!result.ok) return;
    const player = result.state.players.find((candidate) => candidate.id === playerId);
    let score = player.score * 10;

    if (action.destination !== "floor") {
      const row = action.row;
      const line = player.patternLines[row];
      const fillRatio = line.length / patternCapacity(row);
      score += fillRatio * fillRatio * 24;

      if (line.length === patternCapacity(row)) {
        const col = wallColumnForColor(row, action.color);
        score += adjacencyScore(player.wall, row, col) * 12 + 14;
      }

      const immediateTarget = wallColumnForColor(action.row, action.color);
      if (player.wall[action.row][immediateTarget]) {
        score -= 20;
      }
    }

    const floorPenalty = calculateFloorPenalty(player.floor, player.hasFirstMarker);
    score += floorPenalty * 6;
    score += Math.min(action.count, 4) * 0.6;
    score -= index * 0.001;

    if (score > bestScore) {
      bestScore = score;
      best = action;
    }
  });

  return best || actions[0];
}

export function calculateFloorPenalty(floor, hasFirstMarker = false) {
  const visibleTiles = Math.min(floor.length, FLOOR_PENALTIES.length);
  let penalty = 0;
  for (let index = 0; index < visibleTiles; index += 1) {
    penalty += FLOOR_PENALTIES[index];
  }
  if (hasFirstMarker) penalty -= 2;
  return penalty;
}

export function isRowComplete(player, row) {
  return player.wall[row].every(Boolean);
}

export function isColumnComplete(player, col) {
  return player.wall.every((line) => Boolean(line[col]));
}

export function isColorComplete(player, color) {
  let found = 0;
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      if (player.wall[row][col] === color) found += 1;
    }
  }
  return found === 5;
}

export function totalWallTiles(player) {
  return player.wall.reduce(
    (total, row) => total + row.filter(Boolean).length,
    0,
  );
}

export function serializeGame(game) {
  return JSON.stringify(game);
}

export function deserializeGame(raw) {
  const game = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!game || game.version !== SAVE_VERSION) {
    throw new Error("存档版本不兼容");
  }
  return game;
}

function scoreRound(game) {
  let completedRow = false;
  const next = cloneGame(game);
  next.phase = "roundScoring";

  next.players.forEach((player) => {
    let roundDelta = 0;
    const floorPenalty = calculateFloorPenalty(player.floor, player.hasFirstMarker);
    player.score += floorPenalty;
    roundDelta += floorPenalty;

    for (let row = 0; row < 5; row += 1) {
      const line = player.patternLines[row];
      if (line.length !== patternCapacity(row)) continue;

      const color = line[0];
      const col = wallColumnForColor(row, color);
      if (col >= 0 && !player.wall[row][col]) {
        player.wall[row][col] = color;
        const gained = adjacencyScore(player.wall, row, col);
        player.score += gained;
        roundDelta += gained;
      }
      player.patternLines[row] = [];
    }

    player.floor = [];
    player.hasFirstMarker = false;
    player.roundDelta = roundDelta;
    const rows = player.wall.filter((line) => line.every(Boolean)).length;
    if (rows > player.completedRows) {
      player.completedRows = rows;
      completedRow = true;
    }
  });

  pushHistory(next, "花庭进入结算：完成花格的花砖被嵌入花墙");
  next.phase = "drafting";
  next.activeIndex = next.nextStartingPlayerIndex;
  next.currentVersion += 1;
  next.lastRound = {
    number: next.round,
    deltas: Object.fromEntries(next.players.map((player) => [player.id, player.roundDelta])),
  };
  return { ...next, _completedRow: completedRow };
}

function startNextRound(game) {
  game.round += 1;
  game.phase = "drafting";
  game.factories = Array.from({ length: game.factories.length }, () => []);

  for (const factory of game.factories) {
    factory.push(...game.bag.splice(0, 4));
  }

  game.center = [];
  game.markerInCenter = true;
  game.startingPlayerIndex = game.nextStartingPlayerIndex;
  game.activeIndex = game.startingPlayerIndex;
  game.currentVersion += 1;
  pushHistory(game, `第 ${game.round} 局开始，花囊重新盛开花砖`);
}

function finishGame(game, reason) {
  game.phase = "finished";
  game.endReason = reason;
  const bonusLines = [];

  game.players.forEach((player) => {
    let bonus = 0;
    for (let row = 0; row < 5; row += 1) {
      if (isRowComplete(player, row)) bonus += 3;
    }
    for (let col = 0; col < 5; col += 1) {
      if (isColumnComplete(player, col)) bonus += 3;
    }
    for (const color of COLORS) {
      if (isColorComplete(player, color)) bonus += 5;
    }
    player.score += bonus;
    if (bonus > 0) {
      bonusLines.push(`${player.name}获得花墙终局加分 +${bonus}`);
    }
  });

  game.winnerIds = getLeaderIds(game);
  game.currentVersion += 1;
  game.history.push(...bonusLines.map((text) => ({ type: "bonus", text })));
  pushHistory(game, `花庭终局：${reason}`);
}

function adjacencyScore(wall, row, col) {
  let horizontal = 1;
  for (let cursor = col - 1; cursor >= 0 && wall[row][cursor]; cursor -= 1) {
    horizontal += 1;
  }
  for (let cursor = col + 1; cursor < 5 && wall[row][cursor]; cursor += 1) {
    horizontal += 1;
  }
  if (horizontal === 1) horizontal = 0;

  let vertical = 1;
  for (let cursor = row - 1; cursor >= 0 && wall[cursor][col]; cursor -= 1) {
    vertical += 1;
  }
  for (let cursor = row + 1; cursor < 5 && wall[cursor][col]; cursor += 1) {
    vertical += 1;
  }
  if (vertical === 1) vertical = 0;

  return horizontal + vertical || 1;
}

function collectedTiles(game) {
  return (
    game.bag.length +
    game.center.length +
    game.factories.reduce((total, factory) => total + factory.length, 0)
  );
}

function createBag() {
  const bag = [];
  for (const color of COLORS) {
    for (let count = 0; count < BAG_COPIES; count += 1) bag.push(color);
  }
  return bag;
}

function shuffle(items, seed) {
  const result = [...items];
  let state = seed >>> 0;
  for (let index = result.length - 1; index > 0; index -= 1) {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    const random = ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    const target = Math.floor(random * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return { items: result, seed: state >>> 0 };
}

function normalizeSeed(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number >>> 0 || 1 : 1;
}

function pushHistory(game, text) {
  game.history.push({ type: "move", text });
  if (game.history.length > 18) game.history.shift();
}

function failure(error) {
  return { ok: false, error };
}
