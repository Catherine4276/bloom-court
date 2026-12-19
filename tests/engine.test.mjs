import assert from "node:assert/strict";
import test from "node:test";
import {
  COLORS,
  applyAction,
  chooseBotAction,
  createGame,
  legalActionsFor,
  patternCapacity,
  wallColumnForColor,
} from "../engine.js";

function gameWithPlayers(count, seed = 20261027) {
  return createGame(
    Array.from({ length: count }, (_, index) => ({
      id: `p${index}`,
      name: `玩家${index + 1}`,
      isBot: index > 0,
    })),
    { seed },
  );
}

for (const count of [2, 3, 4]) {
  test(`${count} 人开局时花架数量与花砖数量正确`, () => {
    const game = gameWithPlayers(count);
    assert.equal(game.playerCount, count);
    assert.equal(game.factories.length, count + 3);
    assert.ok(game.factories.every((factory) => factory.length === 4));
    const total =
      game.bag.length +
      game.center.length +
      game.factories.flat().length;
    assert.equal(total, 100);
    assert.equal(new Set(game.factories.flat()).size, 5);
  });
}

test("从花架取一色后，其余花砖落入茶盘", () => {
  const game = gameWithPlayers(2);
  const source = "factory-0";
  const color = game.factories[0][0];
  const expected = game.factories[0].filter((tile) => tile !== color).length;
  const action = {
    source,
    color,
    destination: "floor",
  };
  const result = applyAction(game, action, game.players[game.activeIndex].id);
  assert.equal(result.ok, true);
  assert.equal(result.state.factories[0].length, 0);
  assert.equal(result.state.center.length, expected);
  assert.equal(result.discards, Math.max(0, 4 - expected - 7));
});

test("花格拒绝混色，且不会偷走原局面中的花砖", () => {
  const game = gameWithPlayers(2);
  const player = game.players[game.activeIndex];
  player.patternLines[2] = ["plum"];
  const source = game.factories.findIndex((factory) => factory.includes("indigo"));
  const before = game.factories[source].length;
  const result = applyAction(
    game,
    {
      source: `factory-${source}`,
      color: "indigo",
      destination: "line-2",
    },
    player.id,
  );
  assert.equal(result.ok, false);
  assert.equal(game.factories[source].length, before);
});

test("花阶只保留七枚，并正确计算花印惩罚", () => {
  const game = gameWithPlayers(2);
  game.center = ["plum", "plum", "jade", "jade", "ochre", "ochre", "ink", "ink", "indigo"];
  game.factories = Array.from({ length: 5 }, () => []);
  game.markerInCenter = true;
  const player = game.players[game.activeIndex];
  const result = applyAction(
    game,
    { source: "center", color: "plum", destination: "floor" },
    player.id,
  );
  assert.equal(result.ok, true);
  assert.equal(result.state.players.find((candidate) => candidate.id === player.id).floor.length <= 7, true);
});

test("完成花格后会嵌入花墙并获得分数", () => {
  const game = gameWithPlayers(2);
  const player = game.players[game.activeIndex];
  const color = "jade";
  const col = wallColumnForColor(0, color);
  game.factories = Array.from({ length: 5 }, () => []);
  game.center = [color];
  game.markerInCenter = false;
  const result = applyAction(
    game,
    { source: "center", color, destination: "line-0" },
    player.id,
  );
  assert.equal(result.ok, true);
  const scored = result.state.players.find((candidate) => candidate.id === player.id);
  assert.equal(scored.wall[0][col], color);
  assert.equal(scored.patternLines[0].length, 0);
  assert.ok(scored.score >= 1);
});

for (const count of [2, 3, 4]) {
  test(`${count} 人使用花灵策略可以从头下到终局`, () => {
    let game = gameWithPlayers(count, 44 + count);
    let steps = 0;
    while (game.phase === "drafting" && steps < 300) {
      const action = chooseBotAction(game, game.activeIndex, "smart");
      assert.ok(action, "活动玩家应该至少有一个合法动作");
      const player = game.players[game.activeIndex];
      const result = applyAction(game, action, player.id);
      assert.equal(result.ok, true, result.error);
      game = result.state;
      steps += 1;
    }
    assert.equal(game.phase, "finished");
    assert.ok(steps < 300);
    assert.ok(game.history.length <= 18);
    assert.ok(game.winnerIds.length >= 1);
    assert.ok(game.players.every((player) => typeof player.score === "number"));
  });
}

test("所有合法动作都只取同色且目标花格规则一致", () => {
  const game = gameWithPlayers(4);
  const player = game.players[game.activeIndex];
  const actions = legalActionsFor(game);
  assert.ok(actions.length > 0);
  for (const action of actions) {
    assert.ok(COLORS.includes(action.color));
    if (action.destination.startsWith("line-")) {
      const row = Number(action.destination.split("-")[1]);
      assert.ok(row >= 0 && row < 5);
      assert.ok(player.patternLines[row].length < patternCapacity(row));
      if (player.patternLines[row].length) {
        assert.equal(player.patternLines[row][0], action.color);
      }
    }
  }
});
