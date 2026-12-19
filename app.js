import {
  AVATARS,
  COLOR_META,
  COLORS,
  ROW_NAMES,
  applyAction,
  calculateFloorPenalty,
  chooseBotAction,
  createGame,
  legalActionsFor,
  patternCapacity,
  totalWallTiles,
  wallColor,
} from "./engine.js";

const SESSION_KEY = "bloom-court-online-v1";
const SETUP_KEY = "bloom-court-setup-v1";
const root = document.querySelector("#app");
const toastRegion = document.querySelector("#toast-region");
const savedSetup = readStorage(SETUP_KEY, {});
const savedSession = readStorage(SESSION_KEY, null);
const inviteCode = (new URLSearchParams(location.search).get("room") || "")
  .toUpperCase()
  .replace(/[^A-Z]/g, "")
  .slice(0, 5);

const app = {
  view: "home",
  mode: "ai",
  game: null,
  selection: null,
  modal: null,
  botPending: false,
  botTimer: null,
  setup: {
    mode: "ai",
    playerCount: savedSetup.playerCount || 2,
    difficulty: savedSetup.difficulty || "smart",
    names: savedSetup.names || ["你", "青禾", "抱月", "听松"],
  },
  online: {
    name: savedSession?.name || savedSetup.names?.[0] || "游园客",
    session: savedSession,
    room: null,
    error: "",
    pollTimer: null,
    pollEpoch: 0,
    lastGameVersion: -1,
    lastGameId: "",
    inviteCode,
  },
};

document.addEventListener("click", handleClick);
document.addEventListener("input", handleInput);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && app.modal) {
    app.modal = null;
    render();
  }
});

render();
if (inviteCode.length === 5) {
  app.view = "online";
  render();
}

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

if (new URLSearchParams(location.search).get("demo") === "1") {
  app.setup = {
    mode: "ai",
    playerCount: 3,
    difficulty: "smart",
    names: ["你", "青禾", "抱月", "听松"],
  };
  startLocalGame();
}

function render() {
  let content = "";
  if (app.view === "home") content = renderHome();
  if (app.view === "setup") content = renderSetup();
  if (app.view === "online") content = renderOnline();
  if (app.view === "lobby") content = renderLobby();
  if (app.view === "game") content = renderGame();

  root.innerHTML = `${content}${app.modal === "rules" ? renderRulesModal() : ""}`;
}

function renderHome() {
  const heroTiles = [
    "plum",
    "jade",
    "ochre",
    "indigo",
    "ink",
    "plum",
    "jade",
    "ochre",
    "ochre",
    "indigo",
    "plum",
    "jade",
    "indigo",
    "ink",
    "ochre",
    "plum",
  ]
    .map((color) => tileHTML(color))
    .join("");

  return `
    <main class="screen home-screen screen-enter">
      <header class="topbar">
        <div class="brand">
          <span class="brand-seal">花</span>
          <span class="brand-name">花庭</span>
        </div>
        <button class="quiet-button" type="button" data-action="rules">玩法</button>
      </header>

      <section class="home-hero">
        <div class="hero-copy">
          <p class="eyebrow">Bloom Court · 花砖雅集</p>
          <h1 class="hero-title">花庭</h1>
          <p class="hero-subtitle">
            拾一色花砖，铺一方庭院。<br />
            在取舍之间，留下一庭春色。
          </p>
          <div class="hero-actions">
            <button class="primary-button" type="button" data-action="open-setup" data-mode="ai">
              开始一局
            </button>
            <button class="secondary-button" type="button" data-action="show-online">
              好友联机
            </button>
          </div>
        </div>
        <div class="hero-board" aria-hidden="true">${heroTiles}</div>
      </section>

      <footer class="home-footnote">
        <div class="mode-row">
          <button class="mode-link" type="button" data-action="open-setup" data-mode="local">
            同屏轮流
          </button>
          <button class="mode-link" type="button" data-action="rules">规则 40 秒读懂</button>
        </div>
        <span>2–4 人 · 人机对弈 · 在线房间</span>
      </footer>
    </main>
  `;
}

function renderSetup() {
  const isAI = app.setup.mode === "ai";
  const players = Array.from({ length: app.setup.playerCount }, (_, index) => {
    const name = app.setup.names[index] || (isAI && index > 0 ? ["青禾", "抱月", "听松"][index - 1] : `玩家${index + 1}`);
    const isBot = isAI && index > 0;
    return `
      <label class="player-setup">
        <span class="avatar">${escapeHTML(AVATARS[index])}</span>
        <input
          type="text"
          maxlength="10"
          value="${escapeHTML(name)}"
          data-player-name="${index}"
          aria-label="玩家 ${index + 1} 名称"
          ${isBot ? "readonly" : ""}
        />
        <span class="role-badge ${isBot ? "" : "host-role"}">${isBot ? "花灵 AI" : index === 0 ? "你" : "玩家"}</span>
      </label>
    `;
  }).join("");

  return `
    <main class="screen inner-screen screen-enter">
      ${renderBackHeader("对局设置")}
      <h1 class="screen-heading">${isAI ? "与花灵对弈" : "一机同游"}</h1>
      <p class="screen-description">
        ${isAI ? "选择人数与花灵棋力。你会先执花，后续轮次依花印顺延。" : "2–4 人共用一台设备轮流落子，每位玩家的花格都会在回合切换时呈现。"}
      </p>

      <section class="setup-card">
        <div class="field-group">
          <div class="field-label">
            <span>游戏方式</span>
          </div>
          <div class="segmented">
            <button class="segment" type="button" data-action="set-mode" data-mode="ai" aria-pressed="${isAI}">人机对弈</button>
            <button class="segment" type="button" data-action="set-mode" data-mode="local" aria-pressed="${!isAI}">同屏轮流</button>
          </div>
        </div>

        <div class="field-group">
          <div class="field-label">
            <span>庭中人数</span>
            <span class="field-hint">越多花架越丰盛</span>
          </div>
          <div class="segmented">
            ${[2, 3, 4]
              .map(
                (count) => `
                  <button class="segment" type="button" data-action="set-count" data-count="${count}" aria-pressed="${app.setup.playerCount === count}">
                    ${count} 人
                  </button>
                `,
              )
              .join("")}
          </div>
        </div>

        ${
          isAI
            ? `
              <div class="field-group">
                <div class="field-label">
                  <span>花灵棋力</span>
                  <span class="field-hint">花灵会推演相邻花色</span>
                </div>
                <div class="segmented">
                  <button class="segment" type="button" data-action="set-difficulty" data-difficulty="easy" aria-pressed="${app.setup.difficulty === "easy"}">初春</button>
                  <button class="segment" type="button" data-action="set-difficulty" data-difficulty="smart" aria-pressed="${app.setup.difficulty === "smart"}">盛花</button>
                </div>
              </div>
            `
            : ""
        }

        <div class="field-group">
          <div class="field-label">
            <span>落座之名</span>
            <span class="field-hint">最多 10 个字</span>
          </div>
          <div class="player-setup-list">${players}</div>
        </div>

        <div class="setup-actions">
          <span class="text-note">一局约 8–12 分钟<br />完成后整行花墙即进入终局结算</span>
          <button class="primary-button" type="button" data-action="begin-game">铺开花庭</button>
        </div>
      </section>
    </main>
  `;
}

function renderOnline() {
  const saved = app.online.session;
  return `
    <main class="screen online-screen screen-enter">
      ${renderBackHeader("好友联机")}
      <section class="online-intro">
        <div>
          <p class="eyebrow">Turn-based room</p>
          <h1 class="screen-heading">隔庭共赏</h1>
          <p class="screen-description">创建房间，把五位房号发给朋友。支持 2–4 人，轮流落子，掉线后可凭同一浏览器回到房间。</p>
        </div>
        <div class="online-flower" aria-hidden="true">月</div>
      </section>

      ${app.online.error ? `<div class="error-panel">${escapeHTML(app.online.error)}</div>` : ""}

      ${
        saved
          ? `
            <div class="error-panel" style="border-color: rgba(79,139,120,.2); background: rgba(79,139,120,.07); color: var(--ink);">
              上次的好友房还在：<strong>${escapeHTML(saved.code)}</strong>
              <button class="mode-link" type="button" data-action="resume-online">继续入座</button>
            </div>
          `
          : ""
      }

      <div class="online-grid">
        <section class="setup-card online-pane">
          <h2>开一席花局</h2>
          <p>你将成为房主，可邀请 1–3 位朋友。至少两人到席即可开始。</p>
          <input
            class="text-field"
            type="text"
            maxlength="10"
            value="${escapeHTML(app.online.name)}"
            data-online-name
            placeholder="你的名字"
            autocomplete="nickname"
          />
          <button class="primary-button" type="button" data-action="create-online">创建好友房</button>
        </section>

        <section class="setup-card online-pane">
          <h2>赴一场花约</h2>
          <p>输入朋友发来的五位房号。房号不区分大小写。</p>
          <input
            class="text-field code-input"
            type="text"
            maxlength="5"
            value="${escapeHTML(app.online.inviteCode || "")}"
            data-room-code
            placeholder="花局码"
            autocapitalize="characters"
            autocomplete="off"
          />
          <button class="secondary-button" type="button" data-action="join-online">加入房间</button>
        </section>
      </div>

      <div class="connection-note">
        <span class="connection-dot"></span>
        在线房间通过同一服务器的轮询同步，不要求双方处于同一 Wi‑Fi。
      </div>
    </main>
  `;
}

function renderLobby() {
  const room = app.online.room;
  if (!room) {
    app.view = "online";
    return renderOnline();
  }

  const session = app.online.session;
  const isHost = room.hostId === session?.playerId;
  const players = room.players || [];
  const hasFinished = Boolean(room.finished);
  const seats = Array.from({ length: 4 }, (_, index) => {
    const player = players[index];
    if (player) {
      return `
        <div class="lobby-player">
          <span class="avatar">${escapeHTML(AVATARS[index] || "客")}</span>
          <strong>${escapeHTML(player.name)}${player.id === session?.playerId ? " · 你" : ""}</strong>
        </div>
      `;
    }
    return `
      <div class="lobby-player open">
        <span class="avatar">＋</span>
        <strong>虚席以待</strong>
      </div>
    `;
  }).join("");

  return `
    <main class="screen inner-screen lobby-screen screen-enter">
      ${renderBackHeader("好友房")}
      <section class="setup-card lobby-card">
        <div class="lobby-title">
          <div>
            <h2>花局已开，静候知音</h2>
            <p>房号可点击复制，朋友加入后列表会自动刷新。</p>
          </div>
          <span class="role-badge ${isHost ? "host-role" : ""}">${isHost ? "房主" : "来客"}</span>
        </div>
        <button class="room-code" type="button" data-action="copy-room" aria-label="复制花局码">
          ${escapeHTML(room.code)}
          <span aria-hidden="true">⧉</span>
        </button>

        <div class="lobby-players">${seats}</div>

        <div class="lobby-actions">
          ${
            isHost
              ? `<button class="primary-button" type="button" data-action="start-online" ${players.length < 2 ? "disabled" : ""}>
                  ${
                    players.length < 2
                      ? "等待朋友入席"
                      : hasFinished
                        ? "再开一局"
                        : `以 ${players.length} 人开局`
                  }
                </button>`
              : `<button class="primary-button" type="button" disabled>${hasFinished ? "等待房主再开一局" : "等待房主开局"}</button>`
          }
          <button class="secondary-button" type="button" data-action="share-room">分享</button>
          <button class="quiet-button" type="button" data-action="leave-lobby">离席</button>
        </div>

        <div class="lobby-status">
          ${hasFinished ? "上局花墙已定 · " : ""}${players.length} / 4 人已入席 · 每 1 秒同步一次
        </div>
      </section>
    </main>
  `;
}

function renderGame() {
  const game = app.game;
  if (!game) {
    app.view = "home";
    return renderHome();
  }

  const activePlayer = game.players[game.activeIndex];
  const canAct = currentUserCanAct();
  const selectedActions = selectedLegalActions();
  const activeCard = renderActiveCourt(game, activePlayer, canAct, selectedActions);
  const playerPills = game.players
    .map(
      (player, index) => `
        <div class="player-pill ${index === game.activeIndex && game.phase !== "finished" ? "active" : ""}">
          <span class="avatar">${escapeHTML(player.avatar)}</span>
          <span class="player-pill-copy">
            <strong>${escapeHTML(player.name)}${player.isBot ? " · 花灵" : ""}</strong>
            <span>${player.score} 分 · ${player.wall.flat().filter(Boolean).length} 砖</span>
          </span>
        </div>
      `,
    )
    .join("");

  const opponents = game.players
    .filter((_, index) => index !== game.activeIndex)
    .map((player) => {
      const filled = totalWallTiles(player);
      return `
        <div class="mini-board">
          <span class="avatar">${escapeHTML(player.avatar)}</span>
          <div class="mini-board-copy">
            <strong>${escapeHTML(player.name)}</strong>
            <span class="mini-progress" aria-label="花墙进度 ${filled}/25">
              ${Array.from({ length: 5 }, (_, index) => `<i class="${filled > index * 5 ? "filled" : ""}"></i>`).join("")}
            </span>
          </div>
          <span class="mini-score">${player.score} 分</span>
        </div>
      `;
    })
    .join("");

  return `
    <main class="screen game-screen screen-enter">
      <header class="game-topbar">
        <div class="topbar">
          <div class="game-title">
            <button class="icon-button" type="button" data-action="leave-game" aria-label="返回">
              ${iconBack()}
            </button>
            <strong>花庭</strong>
            <span class="round-chip">第 ${game.round} 局</span>
          </div>
          <div style="display:flex; gap:7px; align-items:center;">
            <span class="turn-chip ${canAct ? "live" : ""}">
              ${game.phase === "finished" ? "终局" : canAct ? "轮到你" : `${escapeHTML(activePlayer.name)}落子`}
            </span>
            <button class="icon-button" type="button" data-action="rules" aria-label="查看规则">?</button>
          </div>
        </div>
      </header>

      <div class="players-rail">${playerPills}</div>

      <div class="game-layout">
        ${renderMarket(canAct)}
        ${activeCard}
        <section class="status-card">
          <span class="status-dot ${canAct ? "" : "waiting"}"></span>
          <span>${gameStatus(activePlayer, canAct)}</span>
        </section>
        ${opponents ? `<div class="mini-boards">${opponents}</div>` : ""}
        ${renderLog(game)}
      </div>

      ${game.phase === "finished" ? renderEndOverlay(game) : ""}
    </main>
  `;
}

function renderMarket(canAct) {
  const game = app.game;
  const factories = game.factories
    .map((tiles, factoryIndex) => {
      const source = `factory-${factoryIndex}`;
      const contents = tiles.length
        ? tiles
            .map((color) => {
              const selected = isSelectedTile(source, color);
              const muted = isMutedTile(source, color);
              return tileHTML(color, {
                interactive: canAct,
                action: "pick-tile",
                source,
                selected,
                muted,
                label: `从花架 ${factoryIndex + 1} 拾取${COLOR_META[color].name}花砖`,
              });
            })
            .join("")
        : `<span class="empty-note">空</span>`;
      return `
        <div class="factory ${tiles.length ? "" : "is-empty"}" aria-label="花架 ${factoryIndex + 1}">
          <div class="factory-tiles">${contents}</div>
        </div>
      `;
    })
    .join("");

  const centerTiles = game.center
    .map((color) => {
      const selected = isSelectedTile("center", color);
      const muted = isMutedTile("center", color);
      return tileHTML(color, {
        interactive: canAct,
        action: "pick-tile",
        source: "center",
        selected,
        muted,
        label: `从茶盘拾取${COLOR_META[color].name}花砖`,
      });
    })
    .join("");

  return `
    <section class="market-card" aria-labelledby="market-title">
      <div class="section-kicker">
        <h2 id="market-title">今日花市</h2>
        <p>${canAct ? "点花砖 → 点花格" : "候友落子"}</p>
      </div>
      <div class="factory-grid">${factories}</div>
      <div class="center-tray">
        <span class="center-label">共用茶盘</span>
        ${game.markerInCenter ? `<span class="first-marker" title="花印：从茶盘取砖者获得，计 -2 分，下局先手">花</span>` : ""}
        <div class="center-tiles">
          ${centerTiles || `<span class="empty-note">茶凉，花未至</span>`}
        </div>
      </div>
      ${
        app.selection
          ? `
            <div class="selection-banner">
              <strong>已拾${COLOR_META[app.selection.color].name} ×${app.selection.count}，请选择花格或花阶</strong>
              <button type="button" data-action="clear-selection">重选</button>
            </div>
          `
          : ""
      }
    </section>
  `;
}

function renderActiveCourt(game, player, canAct, selectedActions) {
  const places = new Set(selectedActions.map((action) => action.destination));
  const patternRows = Array.from({ length: 5 }, (_, row) => {
    const line = player.patternLines[row];
    const capacity = patternCapacity(row);
    const canPlace = Boolean(app.selection) && places.has(`line-${row}`);
    const slots = Array.from({ length: 5 }, (_, index) => {
      if (index >= capacity) return `<span class="slot inactive"></span>`;
      if (index < line.length) return `<span class="slot">${tileHTML(line[index])}</span>`;
      return `<span class="slot"></span>`;
    }).join("");
    const className = `pattern-row ${canPlace ? "can-place" : ""}`;
    const inner = `<span class="row-number">${["一", "二", "三", "四", "五"][row]}</span><span class="line-slots">${slots}</span>`;
    return canPlace
      ? `<button class="${className}" type="button" data-action="place-tile" data-destination="line-${row}" aria-label="放入${ROW_NAMES[row]}花格">${inner}</button>`
      : `<div class="${className}">${inner}</div>`;
  }).join("");

  const wallRows = Array.from({ length: 5 }, (_, row) => {
    const cells = Array.from({ length: 5 }, (_, col) => {
      const color = wallColor(row, col);
      const filled = player.wall[row][col] === color;
      return `<span class="wall-cell ${filled ? "filled" : ""}" style="--ghost-color:${COLOR_META[color].hex}">${motifSVG(color)}</span>`;
    }).join("");
    return `<div class="wall-row">${cells}</div>`;
  }).join("");

  const floorCanPlace = Boolean(app.selection) && places.has("floor");
  const floorTiles = Array.from({ length: 7 }, (_, index) => {
    const color = player.floor[index];
    if (color) return `<span class="floor-slot">${tileHTML(color)}</span>`;
    return `<span class="floor-slot">${[-1, -1, -2, -2, -2, -3, -3][index]}</span>`;
  }).join("");
  const floorPenalty = calculateFloorPenalty(player.floor, player.hasFirstMarker);

  return `
    <section class="court-card" aria-labelledby="court-owner-name">
      <div class="court-owner">
        <span class="avatar">${escapeHTML(player.avatar)}</span>
        <div class="court-owner-copy">
          <strong id="court-owner-name">${escapeHTML(player.name)}的庭院</strong>
          <span>${player.isBot ? "花灵推演中" : canAct ? "花印在你手中" : "观花候局"} · 花阶计分 ${floorPenalty}</span>
        </div>
        <div class="court-score">
          <strong>${player.score}</strong>
          <span>花庭积分</span>
        </div>
      </div>

      <div class="board-labels">
        <span>待嵌花格 · 点选落花</span>
        <span>花墙 · 相邻成线得分</span>
      </div>
      <div class="board-layout">
        <div class="pattern-panel">${patternRows}</div>
        <div class="wall-panel">${wallRows}</div>
      </div>

      ${
        floorCanPlace
          ? `<button class="floor-row can-place" type="button" data-action="place-tile" data-destination="floor" aria-label="将花砖放入花阶">
              <span class="floor-label">花阶</span><span class="floor-slots">${floorTiles}</span>
            </button>`
          : `<div class="floor-row">
              <span class="floor-label">花阶</span><span class="floor-slots">${floorTiles}</span>
            </div>`
      }
    </section>
  `;
}

function renderLog(game) {
  const lines = game.history
    .slice(-9)
    .reverse()
    .map((entry) => `<span class="log-line">${escapeHTML(entry.text)}</span>`)
    .join("");
  return `
    <details class="log-card">
      <summary>花庭札记 · ${escapeHTML(game.lastAction?.playerName || "开局")}</summary>
      <div class="log-list">${lines}</div>
    </details>
  `;
}

function renderEndOverlay(game) {
  const ordered = [...game.players].sort((left, right) => right.score - left.score);
  const winners = ordered.filter((player) => game.winnerIds.includes(player.id));
  const winnerNames = winners.map((player) => player.name).join("、");
  const ranking = ordered
    .map(
      (player, index) => `
        <div class="ranking-row">
          <span class="ranking-number">${index + 1}</span>
          <span class="avatar">${escapeHTML(player.avatar)}</span>
          <strong>${escapeHTML(player.name)}</strong>
          <span class="ranking-score">${player.score}</span>
        </div>
      `,
    )
    .join("");

  return `
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="end-title">
      <section class="end-panel screen-enter">
        <div class="winner-mark">春</div>
        <p class="eyebrow" style="justify-content:center;">庭成 · 花满</p>
        <h1 id="end-title">${winners.length > 1 ? "花落两家" : `${escapeHTML(winnerNames || "游园客")}胜出`}</h1>
        <p>${escapeHTML(game.endReason)}，满墙花影已定。</p>
        <div class="final-ranking">${ranking}</div>
        <div class="end-actions">
          ${
            app.mode === "online"
              ? `<button class="primary-button" type="button" data-action="online-lobby">返回好友房</button>`
              : `<button class="primary-button" type="button" data-action="replay">再开一局</button>`
          }
          <button class="secondary-button" type="button" data-action="home">回到庭前</button>
        </div>
      </section>
    </div>
  `;
}

function renderRulesModal() {
  return `
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rules-title" data-action="close-modal">
      <section class="modal rules-card screen-enter" data-modal-panel>
        <div class="modal-head">
          <div>
            <p class="eyebrow">Bloom Court</p>
            <h2 id="rules-title">花庭玩法</h2>
            <p>拾色、取舍、成线。下面是完整规则。</p>
          </div>
          <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭规则">×</button>
        </div>
        <div class="rules-body">
          <section class="rule-section">
            <span class="rule-number">壹</span>
            <div>
              <h3>从花架取色</h3>
              <p>点击任意花架中的一枚花砖，你只能取走该花架中所有同色花砖；其余颜色会落入共用茶盘。也可以从茶盘取一色，此时会获得花印。</p>
            </div>
          </section>
          <section class="rule-section">
            <span class="rule-number">贰</span>
            <div>
              <h3>放入同色花格</h3>
              <p>每行花格只能放一种颜色。第一行容纳 1 枚、第五行容纳 5 枚。放不下的花砖会落入花阶，花阶末端惩罚更重；花印额外计 −2 分。</p>
            </div>
          </section>
          <section class="rule-section">
            <span class="rule-number">叁</span>
            <div>
              <h3>嵌进花墙</h3>
              <p>一轮结束时，每行填满的花格会把一枚花砖嵌入固定花墙对应位置，并获得横、纵连续花砖分数。单独一枚得 1 分，连成多枚时按整条线的长度计分。</p>
            </div>
          </section>
          <section class="rule-section">
            <span class="rule-number">肆</span>
            <div>
              <h3>终局花满</h3>
              <p>任意玩家完成一整行花墙，或花砖耗尽，即进入终局。完整行、完整列各加 3 分，每收集完整一色再加 5 分。总分最高者胜出。</p>
            </div>
          </section>
          <section class="rule-section">
            <span class="rule-number">伍</span>
            <div>
              <h3>五色花签</h3>
              <div class="color-legend">
                ${COLORS.map(
                  (color) => `
                    <span class="legend-item">
                      ${tileHTML(color)}
                      <span>${COLOR_META[color].name} · ${COLOR_META[color].motif}</span>
                    </span>
                  `,
                ).join("")}
              </div>
            </div>
          </section>
        </div>
        <div class="setup-actions">
          <span class="text-note">花庭原创玩法原型 · 当前无需登录</span>
          <button class="primary-button" type="button" data-action="close-modal">明白花意</button>
        </div>
      </section>
    </div>
  `;
}

function renderBackHeader(title) {
  return `
    <header class="topbar">
      <button class="icon-button" type="button" data-action="home" aria-label="返回首页">${iconBack()}</button>
      <span class="brand-name">${escapeHTML(title)}</span>
      <button class="icon-button" type="button" data-action="rules" aria-label="查看规则">?</button>
    </header>
  `;
}

function handleClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const { action } = target.dataset;

  if (action === "rules") {
    app.modal = "rules";
    render();
    return;
  }
  if (action === "close-modal") {
    if (target.classList.contains("modal-backdrop") && event.target.closest("[data-modal-panel]")) return;
    app.modal = null;
    render();
    return;
  }
  if (action === "home") {
    goHome();
    return;
  }
  if (action === "open-setup") {
    app.setup.mode = target.dataset.mode === "local" ? "local" : "ai";
    app.view = "setup";
    render();
    return;
  }
  if (action === "set-mode") {
    app.setup.mode = target.dataset.mode;
    render();
    return;
  }
  if (action === "set-count") {
    app.setup.playerCount = Number(target.dataset.count);
    render();
    return;
  }
  if (action === "set-difficulty") {
    app.setup.difficulty = target.dataset.difficulty;
    render();
    return;
  }
  if (action === "begin-game") {
    startLocalGame();
    return;
  }
  if (action === "pick-tile") {
    selectTile(target.dataset.source, target.dataset.color);
    return;
  }
  if (action === "clear-selection") {
    app.selection = null;
    render();
    return;
  }
  if (action === "place-tile") {
    placeSelectedTile(target.dataset.destination);
    return;
  }
  if (action === "replay") {
    replayGame();
    return;
  }
  if (action === "leave-game") {
    if (app.mode === "online") {
      stopPolling();
      app.view = "online";
      app.game = null;
      app.online.room = null;
      render();
      return;
    }
    goHome();
    return;
  }
  if (action === "show-online") {
    app.view = "online";
    app.online.error = "";
    render();
    return;
  }
  if (action === "create-online") {
    createOnlineRoom();
    return;
  }
  if (action === "join-online") {
    joinOnlineRoom();
    return;
  }
  if (action === "resume-online") {
    resumeOnline();
    return;
  }
  if (action === "copy-room") {
    copyRoomCode();
    return;
  }
  if (action === "share-room") {
    shareRoom();
    return;
  }
  if (action === "start-online") {
    startOnlineRoom();
    return;
  }
  if (action === "leave-lobby") {
    leaveLobby();
    return;
  }
  if (action === "online-lobby") {
    app.view = "lobby";
    render();
  }
}

function handleInput(event) {
  if (event.target.matches("[data-player-name]")) {
    const index = Number(event.target.dataset.playerName);
    app.setup.names[index] = event.target.value;
  }
  if (event.target.matches("[data-online-name]")) {
    app.online.name = event.target.value;
  }
  if (event.target.matches("[data-room-code]")) {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5);
    app.online.inviteCode = event.target.value;
  }
}

function startLocalGame() {
  const isAI = app.setup.mode === "ai";
  const players = Array.from({ length: app.setup.playerCount }, (_, index) => {
    const defaultName =
      isAI && index > 0
        ? ["青禾", "抱月", "听松"][index - 1]
        : `玩家${index + 1}`;
    return {
      id: `local-${index}-${Date.now().toString(36)}`,
      name: app.setup.names[index]?.trim() || defaultName,
      avatar: AVATARS[index],
      isBot: isAI && index > 0,
    };
  });

  app.mode = isAI ? "ai" : "local";
  app.game = createGame(players, {
    seed: Date.now(),
    startIndex: isAI ? 0 : undefined,
  });
  app.selection = null;
  app.modal = null;
  app.view = "game";
  writeStorage(SETUP_KEY, app.setup);
  finishTurnLifecycle();
}

function replayGame() {
  const previous = app.game;
  if (!previous) {
    goHome();
    return;
  }
  const players = previous.players.map((player, index) => ({
    id: `local-${index}-${Date.now().toString(36)}`,
    name: player.name,
    avatar: player.avatar,
    isBot: player.isBot,
  }));
  app.game = createGame(players, {
    seed: Date.now() + 47,
    startIndex: 0,
  });
  app.selection = null;
  app.view = "game";
  finishTurnLifecycle();
}

function selectTile(source, color) {
  if (!currentUserCanAct()) {
    toast("现在还不到你落子", true);
    return;
  }
  const actions = legalActionsFor(app.game, app.game.activeIndex).filter(
    (action) => action.source === source && action.color === color,
  );
  if (!actions.length) {
    toast("这色花砖暂时无处可落", true);
    return;
  }
  app.selection = {
    source,
    color,
    count: actions[0].count,
  };
  render();
}

async function placeSelectedTile(destination) {
  if (!app.selection || !currentUserCanAct()) return;
  const action = {
    source: app.selection.source,
    color: app.selection.color,
    destination,
  };

  if (app.mode === "online") {
    await sendOnlineAction(action);
    return;
  }
  applyLocalAction(action);
}

function applyLocalAction(action) {
  const actor = app.game.players[app.game.activeIndex];
  const result = applyAction(app.game, action, actor.id);
  if (!result.ok) {
    toast(result.error, true);
    return false;
  }

  app.game = result.state;
  app.selection = null;
  if (result.roundEnded) {
    toast(
      result.gameOver
        ? "花砖已尽，正在终局结算"
        : `第 ${Math.max(1, app.game.round - 1)} 局完成，花墙重新抽枝`,
    );
  }
  finishTurnLifecycle();
  return true;
}

function finishTurnLifecycle() {
  clearTimeout(app.botTimer);
  app.botTimer = null;
  const active = app.game?.players?.[app.game.activeIndex];
  app.botPending = Boolean(
    app.game?.phase === "drafting" &&
      active?.isBot &&
      (app.mode === "ai" || app.mode === "local"),
  );
  render();

  if (app.botPending) {
    const gameId = app.game.id;
    const expectedVersion = app.game.currentVersion;
    app.botTimer = setTimeout(() => {
      if (
        !app.game ||
        app.game.id !== gameId ||
        app.game.currentVersion !== expectedVersion ||
        !app.botPending
      ) {
        return;
      }
      app.botPending = false;
      const playerIndex = app.game.activeIndex;
      const action = chooseBotAction(app.game, playerIndex, app.setup.difficulty);
      if (action) applyLocalAction(action);
    }, 780 + Math.min(420, app.game.currentVersion * 35));
  }
}

function currentUserCanAct() {
  if (!app.game || app.game.phase !== "drafting") return false;
  const active = app.game.players[app.game.activeIndex];
  if (!active) return false;
  if (app.mode === "online") {
    return Boolean(
      app.online.session &&
        active.id === app.online.session.playerId &&
        app.online.room?.started,
    );
  }
  return !active.isBot;
}

function selectedLegalActions() {
  if (!app.selection || !app.game) return [];
  return legalActionsFor(app.game, app.game.activeIndex).filter(
    (action) =>
      action.source === app.selection.source &&
      action.color === app.selection.color,
  );
}

function isSelectedTile(source, color) {
  return app.selection?.source === source && app.selection?.color === color;
}

function isMutedTile(source, color) {
  return Boolean(app.selection && app.selection.source === source && app.selection.color !== color);
}

function gameStatus(activePlayer, canAct) {
  if (app.game.phase === "finished") return "花庭终局，花墙已定。";
  if (app.mode === "online" && !canAct) {
    return `等待 <strong>${escapeHTML(activePlayer.name)}</strong> 落子，房间会自动刷新。`;
  }
  if (app.botPending || activePlayer.isBot) {
    return `<strong>${escapeHTML(activePlayer.name)}</strong> 正在推演相邻花色 <span class="thinking"><i></i><i></i><i></i></span>`;
  }
  if (app.selection) {
    return `已拾 <strong>${COLOR_META[app.selection.color].name} ×${app.selection.count}</strong>，点亮的花格可以落子。`;
  }
  return `<strong>${escapeHTML(activePlayer.name)}</strong>，请从花架或茶盘拾取一色花砖。`;
}

function goHome() {
  stopPolling();
  app.game = null;
  app.selection = null;
  app.modal = null;
  app.view = "home";
  app.botPending = false;
  clearTimeout(app.botTimer);
  render();
}

async function createOnlineRoom() {
  app.online.error = "";
  const name = cleanOnlineName();
  if (!name) return;
  setOnlineBusy(true);
  try {
    const data = await apiRequest("./api/rooms", {
      method: "POST",
      body: { name },
    });
    activateOnlineSession(data);
  } catch (error) {
    app.online.error = onlineErrorMessage(error);
    render();
  } finally {
    setOnlineBusy(false);
  }
}

async function joinOnlineRoom() {
  app.online.error = "";
  const name = cleanOnlineName();
  const codeInput = document.querySelector("[data-room-code]");
  const code = codeInput?.value.trim().toUpperCase();
  if (!name) return;
  if (!code || code.length !== 5) {
    app.online.error = "请输入完整的五位花局码。";
    render();
    return;
  }
  setOnlineBusy(true);
  try {
    const data = await apiRequest(`./api/rooms/${encodeURIComponent(code)}/join`, {
      method: "POST",
      body: { name },
    });
    activateOnlineSession(data);
  } catch (error) {
    app.online.error = onlineErrorMessage(error);
    render();
  } finally {
    setOnlineBusy(false);
  }
}

function resumeOnline() {
  if (!app.online.session) return;
  app.online.error = "";
  app.view = "lobby";
  app.online.room = null;
  render();
  pollRoom(true);
}

function cleanOnlineName() {
  const name = app.online.name.trim().slice(0, 10);
  if (!name) {
    app.online.error = "先留下一个入席之名。";
    render();
    return "";
  }
  app.online.name = name;
  return name;
}

function activateOnlineSession(data) {
  const session = {
    code: data.code,
    playerId: data.playerId,
    playerToken: data.playerToken,
    name: app.online.name,
  };
  app.online.session = session;
  app.online.lastGameVersion = -1;
  app.online.lastGameId = "";
  app.online.error = "";
  app.view = "lobby";
  writeStorage(SESSION_KEY, session);
  pollRoom(true);
}

async function startOnlineRoom() {
  const session = app.online.session;
  if (!session) return;
  try {
    const data = await apiRequest(`./api/rooms/${session.code}/start`, {
      method: "POST",
      body: { playerToken: session.playerToken },
    });
    if (applyRoomPayload(data)) render();
  } catch (error) {
    app.online.error = onlineErrorMessage(error);
    toast(app.online.error, true);
    render();
  }
}

async function sendOnlineAction(action) {
  const session = app.online.session;
  if (!session || !currentUserCanAct()) return;
  try {
    const data = await apiRequest(`./api/rooms/${session.code}/action`, {
      method: "POST",
      body: {
        playerToken: session.playerToken,
        action,
        expectedVersion: app.game.currentVersion,
      },
    });
    app.selection = null;
    app.online.lastGameVersion = data.game.currentVersion;
    app.online.lastGameId = data.game.id;
    app.game = data.game;
    if (data.game.phase === "finished") {
      toast("花庭终局，花墙已定");
    }
    render();
  } catch (error) {
    app.selection = null;
    app.online.error = onlineErrorMessage(error);
    toast(app.online.error, true);
    pollRoom(true);
  }
}

function pollRoom(immediate = false) {
  clearTimeout(app.online.pollTimer);
  app.online.pollTimer = null;
  const session = app.online.session;
  if (!session) return;
  const epoch = ++app.online.pollEpoch;

  const run = async () => {
    if (epoch !== app.online.pollEpoch || !app.online.session) return;
    try {
      const data = await apiRequest(
        `./api/rooms/${session.code}?token=${encodeURIComponent(session.playerToken)}`,
        { method: "GET" },
      );
      if (epoch !== app.online.pollEpoch) return;
      app.online.error = "";
      const changed = applyRoomPayload(data);
      if (app.view === "lobby" || app.view === "game") {
        if (changed || immediate) render();
      }
    } catch (error) {
      if (epoch !== app.online.pollEpoch) return;
      app.online.error = onlineErrorMessage(error);
      if (app.view === "lobby" || app.view === "online") render();
    }
    if (epoch === app.online.pollEpoch && app.online.session) {
      app.online.pollTimer = setTimeout(run, 1000);
    }
  };

  if (immediate) run();
  else app.online.pollTimer = setTimeout(run, 1000);
}

function applyRoomPayload(payload) {
  const room = {
    code: payload.code,
    hostId: payload.hostId,
    players: payload.players,
    started: payload.started,
    finished: payload.finished,
    createdAt: payload.createdAt,
    updatedAt: payload.updatedAt,
  };
  const previousVersion = app.online.lastGameVersion;
  const previousGameId = app.online.lastGameId;
  const previousPlayers = JSON.stringify(app.online.room?.players || []);
  const playersChanged = previousPlayers !== JSON.stringify(room.players);
  app.online.room = room;

  if (payload.started && payload.game) {
    const versionChanged =
      payload.game.currentVersion !== previousVersion ||
      payload.game.id !== previousGameId;
    app.online.lastGameVersion = payload.game.currentVersion;
    app.online.lastGameId = payload.game.id;
    app.game = payload.game;
    app.mode = "online";
    if (payload.finished && app.view === "lobby") {
      app.game = payload.game;
      return versionChanged || playersChanged;
    }
    if (app.view !== "game") {
      app.view = "game";
      app.selection = null;
      return true;
    }
    if (versionChanged) app.selection = null;
    return versionChanged || playersChanged;
  }

  app.game = null;
  if (app.view === "game") app.view = "lobby";
  else if (app.view === "online" || app.view === "lobby") app.view = "lobby";
  return playersChanged || app.view !== "lobby";
}

function stopPolling() {
  app.online.pollEpoch += 1;
  clearTimeout(app.online.pollTimer);
  app.online.pollTimer = null;
}

function leaveLobby() {
  stopPolling();
  app.online.session = null;
  app.online.room = null;
  app.online.error = "";
  removeStorage(SESSION_KEY);
  app.view = "online";
  render();
}

function copyRoomCode() {
  const code = app.online.room?.code;
  if (!code) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(code)
      .then(() => toast(`花局码 ${code} 已复制`))
      .catch(() => toast(`花局码：${code}`));
  } else {
    toast(`花局码：${code}`);
  }
}

async function shareRoom() {
  const code = app.online.room?.code;
  if (!code) return;
  const shareData = {
    title: "花庭 · 好友房",
    text: `来花庭下一局花砖棋，花局码：${code}`,
    url: `${location.href.split("?")[0]}?room=${code}`,
  };
  if (navigator.share) {
    try {
      await navigator.share(shareData);
    } catch (error) {
      if (error.name !== "AbortError") copyRoomCode();
    }
  } else {
    copyRoomCode();
  }
}

async function apiRequest(path, options = {}) {
  if (location.protocol === "file:") {
    throw new Error("请通过 npm start 打开应用，好友房间需要 Node 服务。");
  }
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const error = new Error(payload.error || `服务暂时没有回应（${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function onlineErrorMessage(error) {
  if (error?.status === 404) return "这席花局已散，或房号不对。";
  if (error?.status === 409) return "局面刚刚更新，请再看一眼再落子。";
  if (error?.message?.includes("fetch")) return "连接不到联机服务，请确认服务已启动或已部署。";
  return error?.message || "联机暂时遇到一点问题。";
}

function setOnlineBusy(busy) {
  document.querySelectorAll("[data-action='create-online'], [data-action='join-online']").forEach((button) => {
    button.disabled = busy;
  });
  if (busy) {
    document.querySelectorAll("[data-action='create-online'], [data-action='join-online']").forEach((button) => {
      button.dataset.label = button.textContent;
      button.textContent = "正在寻花…";
    });
  }
}

function tileHTML(
  color,
  {
    interactive = false,
    action = "",
    source = "",
    selected = false,
    muted = false,
    label = "",
  } = {},
) {
  const classes = `tile tile-${color} ${selected ? "selected" : ""} ${muted ? "source-muted" : ""}`;
  if (interactive) {
    return `
      <button
        class="${classes}"
        type="button"
        data-action="${action}"
        data-source="${source}"
        data-color="${color}"
        aria-label="${escapeHTML(label || COLOR_META[color].name)}"
        ${selected ? 'aria-pressed="true"' : ""}
      >${motifSVG(color)}</button>
    `;
  }
  return `<span class="${classes}" aria-hidden="true">${motifSVG(color)}</span>`;
}

function motifSVG(color) {
  const motifs = {
    plum: `
      <g stroke-width="2.4">
        <circle cx="32" cy="15" r="8"/>
        <circle cx="50" cy="27" r="8"/>
        <circle cx="43" cy="48" r="8"/>
        <circle cx="21" cy="48" r="8"/>
        <circle cx="14" cy="27" r="8"/>
        <circle cx="32" cy="32" r="4"/>
      </g>
    `,
    indigo: `
      <g stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M8 25c6-9 14-9 20 0 5-8 14-9 20-1 4 4 5 8 5 12"/>
        <path d="M13 43c7-10 15-9 22 0 7-9 15-9 22 0"/>
        <path d="M23 18c-4-5-3-10 0-13 4 4 5 9 2 14"/>
      </g>
    `,
    jade: `
      <g stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M32 49c-9-8-15-17-11-25 4-7 11-6 11 4 0-10 7-11 11-4 4 8-2 17-11 25Z"/>
        <path d="M18 40c-7-2-11-7-10-14 8-1 14 3 16 10M46 40c7-2 11-7 10-14-8-1-14 3-16 10"/>
        <path d="M32 49v10M32 57c-8-5-15-4-19 1M32 57c8-5 15-4 19 1"/>
      </g>
    `,
    ochre: `
      <g stroke-width="2.4" stroke-linecap="round">
        <circle cx="32" cy="32" r="5"/>
        <path d="M32 23V9M32 41v14M23 32H9M41 32h14M26 26 16 16M38 38l10 10M38 26 48 16M26 38 16 48"/>
        <path d="m28 20-4 2M36 20l4 2M28 44l-4-2M36 44l4-2"/>
      </g>
    `,
    ink: `
      <g stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M7 22c8-8 15-8 23 0s16 8 27-1"/>
        <path d="M7 34c8-8 15-8 23 0s16 8 27-1"/>
        <path d="M7 46c8-8 15-8 23 0s16 8 27-1"/>
      </g>
    `,
  };
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${motifs[color]}</svg>`;
}

function iconBack() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6"/>
    </svg>
  `;
}

function toast(message, isError = false) {
  const element = document.createElement("div");
  element.className = `toast ${isError ? "error" : ""}`;
  element.textContent = message;
  toastRegion.append(element);
  setTimeout(() => {
    element.style.opacity = "0";
    element.style.transform = "translateY(8px)";
    element.style.transition = "opacity 180ms ease, transform 180ms ease";
    setTimeout(() => element.remove(), 190);
  }, 2500);
}

function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing can disable storage; the current game still works.
  }
}

function removeStorage(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage failures.
  }
}
