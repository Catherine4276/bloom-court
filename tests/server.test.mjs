import assert from "node:assert/strict";
import test from "node:test";
import { chooseBotAction, legalActionsFor } from "../engine.js";
import { createBloomServer } from "../server.mjs";

async function withServer(callback) {
  const server = createBloomServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await callback(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function jsonRequest(url, method = "GET", body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  return { response, payload };
}

test("静态首页与健康检查可访问", async () => {
  await withServer(async (base) => {
    const health = await jsonRequest(`${base}/api/health`);
    assert.equal(health.response.status, 200);
    assert.equal(health.payload.ok, true);

    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /花庭/);
  });
});

test("两位玩家可以创建、加入、开局并完成一次合法落子", async () => {
  await withServer(async (base) => {
    const host = await jsonRequest(`${base}/api/rooms`, "POST", { name: "兰" });
    assert.equal(host.response.status, 201);
    assert.match(host.payload.code, /^[A-Z]{5}$/);

    const guest = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/join`,
      "POST",
      { name: "竹" },
    );
    assert.equal(guest.response.status, 200);

    const started = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/start`,
      "POST",
      { playerToken: host.payload.playerToken },
    );
    assert.equal(started.response.status, 200);
    assert.equal(started.payload.started, true);
    assert.equal(started.payload.players.length, 2);
    assert.equal("token" in started.payload.players[0], false);

    const game = started.payload.game;
    const active = game.players[game.activeIndex];
    const token =
      active.id === host.payload.playerId
        ? host.payload.playerToken
        : guest.payload.playerToken;
    const action = legalActionsFor(game)[0];
    const moved = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/action`,
      "POST",
      {
        playerToken: token,
        action,
        expectedVersion: game.currentVersion,
      },
    );
    assert.equal(moved.response.status, 200);
    assert.equal(moved.payload.game.currentVersion, game.currentVersion + 1);
    assert.notEqual(moved.payload.game.activeIndex, game.activeIndex);
  });
});

test("服务端拒绝非当前玩家落子", async () => {
  await withServer(async (base) => {
    const host = await jsonRequest(`${base}/api/rooms`, "POST", { name: "山" });
    const guest = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/join`,
      "POST",
      { name: "月" },
    );
    const started = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/start`,
      "POST",
      { playerToken: host.payload.playerToken },
    );
    const game = started.payload.game;
    const active = game.players[game.activeIndex];
    const otherToken =
      active.id === host.payload.playerId
        ? guest.payload.playerToken
        : host.payload.playerToken;

    const rejected = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/action`,
      "POST",
      {
        playerToken: otherToken,
        action: legalActionsFor(game)[0],
        expectedVersion: game.currentVersion,
      },
    );
    assert.equal(rejected.response.status, 400);
    assert.match(rejected.payload.error, /还没轮到/);
  });
});

test("好友房完成终局后，房主可以在原房间再开一局", async () => {
  await withServer(async (base) => {
    const host = await jsonRequest(`${base}/api/rooms`, "POST", { name: "鹤" });
    const guest = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/join`,
      "POST",
      { name: "松" },
    );
    const tokens = new Map([
      [host.payload.playerId, host.payload.playerToken],
      [guest.payload.playerId, guest.payload.playerToken],
    ]);
    let room = (
      await jsonRequest(
        `${base}/api/rooms/${host.payload.code}/start`,
        "POST",
        { playerToken: host.payload.playerToken },
      )
    ).payload;
    let game = room.game;
    let steps = 0;

    while (game.phase === "drafting" && steps < 300) {
      const active = game.players[game.activeIndex];
      const action = chooseBotAction(game, game.activeIndex, "smart");
      const moved = await jsonRequest(
        `${base}/api/rooms/${host.payload.code}/action`,
        "POST",
        {
          playerToken: tokens.get(active.id),
          action,
          expectedVersion: game.currentVersion,
        },
      );
      assert.equal(moved.response.status, 200);
      game = moved.payload.game;
      room = moved.payload;
      steps += 1;
    }

    assert.equal(game.phase, "finished");
    assert.equal(room.finished, true);

    const rematch = await jsonRequest(
      `${base}/api/rooms/${host.payload.code}/start`,
      "POST",
      { playerToken: host.payload.playerToken },
    );
    assert.equal(rematch.response.status, 200);
    assert.equal(rematch.payload.started, true);
    assert.equal(rematch.payload.finished, false);
    assert.equal(rematch.payload.game.phase, "drafting");
    assert.equal(rematch.payload.game.players.length, 2);
  });
});
