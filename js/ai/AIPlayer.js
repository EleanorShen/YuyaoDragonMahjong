
(function attachAIPlayer(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const AIPlayer = factory();
  root.AIPlayer = AIPlayer;
  root.MahjongAI = root.MahjongAI || {};
  root.MahjongAI.AIPlayer = AIPlayer;
})(typeof globalThis !== 'undefined' ? globalThis : this, function aiPlayerFactory() {
  'use strict';

  const DIFFICULTY = Object.freeze({
    RANDOM: 'random',
    HEURISTIC: 'heuristic'
  });

  const ACTION = Object.freeze({
    DRAW: 'DRAW',
    DISCARD: 'DISCARD',
    PASS: 'PASS',
    PONG: 'PONG',
    KONG: 'KONG',
    WIN: 'WIN',
    PAO_DRAGON: 'PAO_DRAGON',
    SETTLE: 'SETTLE'
  });

  const HONOR_IDS = Object.freeze(['ew', 'sw', 'ww', 'nw', 'rd', 'gd', 'wd']);

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function upper(value) {
    return typeof value === 'string' ? value.trim().toUpperCase() : '';
  }

  function normalizeDifficulty(value) {
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (normalized === DIFFICULTY.RANDOM) {
      return DIFFICULTY.RANDOM;
    }
    return DIFFICULTY.HEURISTIC;
  }

  function resolveRng(options) {
    return options && typeof options.rng === 'function' ? options.rng : Math.random;
  }

  function randomIndex(length, rng) {
    if (!length || length <= 0) {
      return -1;
    }
    const value = Number(rng());
    if (!Number.isFinite(value)) {
      return 0;
    }
    const normalized = value >= 0 ? value % 1 : (1 + (value % 1)) % 1;
    return Math.min(length - 1, Math.floor(normalized * length));
  }

  function pickRandom(items, rng) {
    if (!Array.isArray(items) || items.length === 0) {
      return null;
    }
    return items[randomIndex(items.length, rng)];
  }

  function compareTile(a, b) {
    const idA = a && typeof a.id === 'string' ? a.id : '';
    const idB = b && typeof b.id === 'string' ? b.id : '';
    if (idA !== idB) {
      return idA < idB ? -1 : 1;
    }
    const uidA = a && typeof a.uid === 'string' ? a.uid : '';
    const uidB = b && typeof b.uid === 'string' ? b.uid : '';
    if (uidA === uidB) {
      return 0;
    }
    return uidA < uidB ? -1 : 1;
  }

  function pickBest(scored, rng) {
    if (!Array.isArray(scored) || scored.length === 0) {
      return null;
    }
    let bestScore = scored[0].score;
    for (let i = 1; i < scored.length; i += 1) {
      if (scored[i].score < bestScore) {
        bestScore = scored[i].score;
      }
    }
    const bestItems = scored.filter(function keep(item) {
      return item.score === bestScore;
    });
    bestItems.sort(function compare(a, b) {
      return compareTile(a.tile, b.tile);
    });
    return pickRandom(bestItems, rng) || bestItems[0];
  }

  function findPlayer(snapshot, playerId) {
    if (!snapshot || !Array.isArray(snapshot.players)) {
      return null;
    }
    for (let i = 0; i < snapshot.players.length; i += 1) {
      if (snapshot.players[i] && snapshot.players[i].id === playerId) {
        return snapshot.players[i];
      }
    }
    return null;
  }

  function clonePublicHand(hand, includeTiles) {
    const payload = hand && typeof hand === 'object' ? hand : {};
    const tiles = Array.isArray(payload.tiles) ? payload.tiles : [];
    return {
      playerId: typeof payload.playerId === 'string' ? payload.playerId : null,
      tiles: includeTiles ? clone(tiles) : new Array(tiles.length).fill(null),
      concealedCount: tiles.length,
      exposed: Array.isArray(payload.exposed) ? clone(payload.exposed) : [],
      river: Array.isArray(payload.river) ? clone(payload.river) : [],
      isDealer: !!payload.isDealer,
      isReadyHand: includeTiles ? !!payload.isReadyHand : false,
      waitingTiles: includeTiles && Array.isArray(payload.waitingTiles) ? payload.waitingTiles.slice() : null,
      isPaoDragon: includeTiles ? !!payload.isPaoDragon : false
    };
  }

  function createPublicSnapshot(snapshot, viewerId) {
    const state = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const players = Array.isArray(state.players) ? state.players.map(function mapPlayer(player) {
      const includeTiles = !!(player && player.id === viewerId);
      return {
        id: player && typeof player.id === 'string' ? player.id : null,
        name: player && typeof player.name === 'string' ? player.name : '',
        seat: player && typeof player.seat === 'string' ? player.seat : '',
        isHuman: !!(player && player.isHuman),
        hand: clonePublicHand(player && player.hand, includeTiles),
        score: player && player.score ? clone(player.score) : null
      };
    }) : [];

    const out = clone(state) || {};
    out.players = players;
    return out;
  }

  function getActionsForPlayer(legalActions, playerId) {
    if (!legalActions || typeof legalActions !== 'object') {
      return [];
    }
    if (Array.isArray(legalActions)) {
      return clone(legalActions);
    }
    const actionsByPlayer = legalActions.actionsByPlayer && typeof legalActions.actionsByPlayer === 'object'
      ? legalActions.actionsByPlayer
      : {};
    return Array.isArray(actionsByPlayer[playerId]) ? clone(actionsByPlayer[playerId]) : [];
  }

  function inferPlayerId(legalActions, options) {
    if (options && typeof options.playerId === 'string' && options.playerId) {
      return options.playerId;
    }
    const map = legalActions && legalActions.actionsByPlayer && typeof legalActions.actionsByPlayer === 'object'
      ? legalActions.actionsByPlayer
      : null;
    if (!map) {
      return null;
    }
    const keys = Object.keys(map);
    return keys.length === 1 ? keys[0] : null;
  }

  function hasAction(actions, type) {
    return Array.isArray(actions) && actions.some(function some(item) {
      return upper(item && item.type) === upper(type);
    });
  }

  function findActions(actions, type) {
    return Array.isArray(actions) ? actions.filter(function filter(item) {
      return upper(item && item.type) === upper(type);
    }) : [];
  }

  function tileId(tile) {
    return tile && typeof tile.id === 'string' ? tile.id : '';
  }

  function tileNumValue(value) {
    if (typeof value !== 'string' || value.length < 2) {
      return null;
    }
    const num = Number(value.charAt(0));
    if (!Number.isInteger(num) || num < 1 || num > 9) {
      return null;
    }
    const suit = value.charAt(value.length - 1);
    return suit === 'm' || suit === 'p' || suit === 's' ? num : null;
  }

  function tileSuit(value) {
    if (typeof value !== 'string' || value.length < 2) {
      return '';
    }
    const numeric = tileNumValue(value);
    if (numeric == null) {
      return HONOR_IDS.indexOf(value) >= 0 ? 'honor' : '';
    }
    return value.charAt(value.length - 1);
  }

  function isDragonTile(tile) {
    return !!(tile && tile.isDragon);
  }

  function isHonorTileId(value) {
    return tileSuit(value) === 'honor';
  }

  function countTileAppearances(tileValue, gameState) {
    if (typeof tileValue !== 'string' || !gameState || !Array.isArray(gameState.players)) {
      return 0;
    }
    let count = 0;
    for (let i = 0; i < gameState.players.length; i += 1) {
      const player = gameState.players[i] || {};
      const hand = player.hand || {};
      const river = Array.isArray(hand.river) ? hand.river : [];
      const exposed = Array.isArray(hand.exposed) ? hand.exposed : [];
      count += river.filter(function match(tile) { return tile && tile.id === tileValue; }).length;
      for (let j = 0; j < exposed.length; j += 1) {
        const meld = exposed[j];
        const tiles = meld && Array.isArray(meld.tiles) ? meld.tiles : [];
        count += tiles.filter(function match(tile) { return tile && tile.id === tileValue; }).length;
      }
    }
    return count;
  }

  function calcTileDanger(tileValue, gameState) {
    if (typeof tileValue !== 'string' || !gameState || !Array.isArray(gameState.players)) {
      return 4;
    }
    for (let i = 0; i < gameState.players.length; i += 1) {
      const hand = gameState.players[i] && gameState.players[i].hand ? gameState.players[i].hand : null;
      const exposed = hand && Array.isArray(hand.exposed) ? hand.exposed : [];
      for (let j = 0; j < exposed.length; j += 1) {
        const meld = exposed[j];
        if (meld && Array.isArray(meld.tiles) && meld.tiles.some(function has(tile) { return tile && tile.id === tileValue; })) {
          return 0;
        }
      }
    }
    return Math.max(0, 4 - countTileAppearances(tileValue, gameState));
  }

  function buildTileGroups(tiles) {
    const groups = {};
    const list = Array.isArray(tiles) ? tiles : [];
    for (let i = 0; i < list.length; i += 1) {
      const tile = list[i];
      if (!tile || typeof tile.id !== 'string') {
        continue;
      }
      groups[tile.id] = groups[tile.id] || [];
      groups[tile.id].push(tile);
    }
    return groups;
  }

  function hasAvailableTile(group, assigned) {
    if (!Array.isArray(group)) {
      return false;
    }
    for (let i = 0; i < group.length; i += 1) {
      const tile = group[i];
      const key = tile && typeof tile.uid === 'string' ? tile.uid : tileId(tile) + '#' + i;
      if (!assigned.has(key)) {
        return true;
      }
    }
    return false;
  }

  function analyzeHandStructure(tiles) {
    const list = Array.isArray(tiles) ? tiles : [];
    const groups = buildTileGroups(list);
    const isolated = [];
    const kanchan = [];
    const sequential = [];
    const pairs = [];
    const assigned = new Set();
    const ids = Object.keys(groups);

    for (let i = 0; i < ids.length; i += 1) {
      const group = groups[ids[i]];
      if (group.length >= 2) {
        pairs.push([group[0], group[1]]);
        assigned.add(group[0] && group[0].uid ? group[0].uid : ids[i] + '#0');
        assigned.add(group[1] && group[1].uid ? group[1].uid : ids[i] + '#1');
      }
    }

    for (let i = 0; i < list.length; i += 1) {
      const tile = list[i];
      if (!tile || typeof tile.id !== 'string') {
        continue;
      }
      const key = typeof tile.uid === 'string' ? tile.uid : tile.id + '#' + i;
      if (assigned.has(key)) {
        continue;
      }

      const value = tileNumValue(tile.id);
      const suit = tileSuit(tile.id);
      if (value == null || !suit || suit === 'honor') {
        isolated.push(tile);
        assigned.add(key);
        continue;
      }

      const prev = String(value - 1) + suit;
      const next = String(value + 1) + suit;
      const prev2 = String(value - 2) + suit;
      const next2 = String(value + 2) + suit;

      if (hasAvailableTile(groups[prev], assigned) || hasAvailableTile(groups[next], assigned)) {
        sequential.push(tile);
        assigned.add(key);
        continue;
      }

      if (hasAvailableTile(groups[prev2], assigned) || hasAvailableTile(groups[next2], assigned)) {
        kanchan.push(tile);
        assigned.add(key);
        continue;
      }

      isolated.push(tile);
      assigned.add(key);
    }

    return {
      isolated: isolated,
      kanchan: kanchan,
      sequential: sequential,
      pairs: pairs
    };
  }
  function detectPlayStyle(tiles) {
    const list = Array.isArray(tiles) ? tiles : [];
    const groups = buildTileGroups(list);
    const pairCount = Object.keys(groups).filter(function filter(id) {
      return groups[id].length >= 2;
    }).length;

    if (pairCount >= 5) {
      return 'SEVEN_PAIRS';
    }

    let isolatedLike = 0;
    for (let i = 0; i < list.length; i += 1) {
      const tile = list[i];
      const value = tileNumValue(tileId(tile));
      const suit = tileSuit(tileId(tile));
      if (value == null || suit === 'honor') {
        isolatedLike += 1;
        continue;
      }
      const prev2 = groups[String(value - 2) + suit] || [];
      const prev1 = groups[String(value - 1) + suit] || [];
      const next1 = groups[String(value + 1) + suit] || [];
      const next2 = groups[String(value + 2) + suit] || [];
      if (prev2.length === 0 && prev1.length === 0 && next1.length === 0 && next2.length === 0) {
        isolatedLike += 1;
      }
    }

    if (isolatedLike >= 9 && pairCount <= 1) {
      return 'THIRTEEN_NOT_FIT';
    }

    return 'NORMAL';
  }

  function pickIsolatedByPriority(isolated, rng) {
    const tier1 = isolated.filter(function filter(tile) {
      const value = tileNumValue(tile.id);
      return isHonorTileId(tile.id) || value === 1 || value === 9;
    });
    if (tier1.length > 0) {
      return pickRandom(tier1, rng);
    }

    const tier2 = isolated.filter(function filter(tile) {
      const value = tileNumValue(tile.id);
      return value === 2 || value === 8;
    });
    if (tier2.length > 0) {
      return pickRandom(tier2, rng);
    }

    return pickRandom(isolated, rng);
  }

  function pickIsolatedByRiverWeight(isolated, gameState, rng) {
    const scored = isolated.map(function map(tile) {
      const danger = calcTileDanger(tile.id, gameState);
      let score = danger;
      const value = tileNumValue(tile.id);
      if (danger >= 3) {
        score += 100;
      }
      if (isHonorTileId(tile.id) || value === 1 || value === 9) {
        score -= 2;
      } else if (value === 2 || value === 8) {
        score -= 1;
      }
      return { tile: tile, score: score };
    });
    const best = pickBest(scored, rng);
    return best ? best.tile : null;
  }

  function pickKanchanByRiverWeight(kanchan, gameState, rng) {
    const scored = kanchan.map(function map(tile) {
      const value = tileNumValue(tile.id);
      const suit = tileSuit(tile.id);
      const gap1 = value != null ? countTileAppearances(String(value - 1) + suit, gameState) : 0;
      const gap2 = value != null ? countTileAppearances(String(value + 1) + suit, gameState) : 0;
      return { tile: tile, score: 4 - Math.max(gap1, gap2) };
    });
    const best = pickBest(scored, rng);
    return best ? best.tile : null;
  }

  function pickSequentialByRiverWeight(sequential, gameState, rng) {
    const scored = sequential.map(function map(tile) {
      const value = tileNumValue(tile.id);
      const suit = tileSuit(tile.id);
      const ext1 = value != null ? countTileAppearances(String(value - 2) + suit, gameState) : 0;
      const ext2 = value != null ? countTileAppearances(String(value + 2) + suit, gameState) : 0;
      return { tile: tile, score: 8 - (ext1 + ext2) };
    });
    const best = pickBest(scored, rng);
    return best ? best.tile : null;
  }

  function pickDiscardTileRandom(tiles, options) {
    const rng = resolveRng(options);
    const candidates = Array.isArray(tiles) ? tiles.filter(function filter(tile) { return !isDragonTile(tile); }) : [];
    return pickRandom(candidates.length > 0 ? candidates : (Array.isArray(tiles) ? tiles : []), rng);
  }

  function pickDiscardTileHeuristic(hand, publicSnapshot, options) {
    const rng = resolveRng(options);
    const tiles = hand && Array.isArray(hand.tiles) ? hand.tiles : [];
    const nonDragonTiles = tiles.filter(function filter(tile) {
      return !isDragonTile(tile);
    });
    const candidates = nonDragonTiles.length > 0 ? nonDragonTiles : tiles;
    if (candidates.length === 0) {
      return null;
    }

    const structure = analyzeHandStructure(candidates);
    const route = detectPlayStyle(tiles);

    if (route === 'THIRTEEN_NOT_FIT') {
      const pairedTiles = structure.sequential.concat([].concat.apply([], structure.pairs));
      if (pairedTiles.length > 0) {
        return pickRandom(pairedTiles, rng);
      }
    }

    if (structure.isolated.length > 0) {
      return pickIsolatedByRiverWeight(structure.isolated, publicSnapshot, rng);
    }
    if (structure.kanchan.length > 0) {
      return pickKanchanByRiverWeight(structure.kanchan, publicSnapshot, rng);
    }
    if (structure.sequential.length > 0) {
      return pickSequentialByRiverWeight(structure.sequential, publicSnapshot, rng);
    }
    if (structure.pairs.length > 0) {
      const chosenPair = pickRandom(structure.pairs, rng);
      return chosenPair ? pickRandom(chosenPair, rng) : null;
    }
    return pickIsolatedByPriority(candidates, rng) || pickRandom(candidates, rng);
  }

  function scoreConcealedHand(tiles, publicSnapshot) {
    const structure = analyzeHandStructure(tiles);
    const pairCount = structure.pairs.length;
    const isolatedPenalty = structure.isolated.reduce(function reduce(total, tile) {
      return total + calcTileDanger(tile.id, publicSnapshot);
    }, 0);
    return (pairCount * 3) + (structure.kanchan.length * 1) + (structure.sequential.length * 2) - isolatedPenalty;
  }

  function removeTilesById(tiles, targetId, count) {
    const source = Array.isArray(tiles) ? tiles.slice() : [];
    let need = count;
    const out = [];
    for (let i = 0; i < source.length; i += 1) {
      const tile = source[i];
      if (need > 0 && tile && tile.id === targetId) {
        need -= 1;
        continue;
      }
      out.push(tile);
    }
    return out;
  }

  function evaluatePongAction(action, ownPlayer, publicSnapshot) {
    const hand = ownPlayer && ownPlayer.hand ? ownPlayer.hand : {};
    const tiles = Array.isArray(hand.tiles) ? hand.tiles : [];
    if (!action || typeof action.tileId !== 'string' || hand.isReadyHand) {
      return -Infinity;
    }
    const before = scoreConcealedHand(tiles, publicSnapshot);
    const afterTiles = removeTilesById(tiles, action.tileId, 2);
    const after = scoreConcealedHand(afterTiles, publicSnapshot);
    const remaining = publicSnapshot && publicSnapshot.wall && typeof publicSnapshot.wall.remainingCount === 'number'
      ? publicSnapshot.wall.remainingCount
      : 0;
    return (after - before) + 3 + (remaining > 20 ? 1 : 0) - calcTileDanger(action.tileId, publicSnapshot);
  }

  function evaluateKongAction(action, ownPlayer, publicSnapshot, isResponse) {
    const hand = ownPlayer && ownPlayer.hand ? ownPlayer.hand : {};
    const tiles = Array.isArray(hand.tiles) ? hand.tiles : [];
    if (!action || typeof action.tileId !== 'string') {
      return -Infinity;
    }
    if (isResponse && hand.isReadyHand) {
      return -Infinity;
    }
    const before = scoreConcealedHand(tiles, publicSnapshot);
    const removeCount = isResponse ? 3 : (upper(action.kongType) === 'ADDED_KONG' ? 1 : 4);
    const afterTiles = removeTilesById(tiles, action.tileId, removeCount);
    let score = (scoreConcealedHand(afterTiles, publicSnapshot) - before) + 4;
    const remaining = publicSnapshot && publicSnapshot.wall && typeof publicSnapshot.wall.remainingCount === 'number'
      ? publicSnapshot.wall.remainingCount
      : 0;
    if (upper(action.kongType) === 'ADDED_KONG') {
      score += 2;
    }
    if (upper(action.kongType) === 'BRIGHT_KONG') {
      score += 1;
    }
    if (remaining > 12) {
      score += 1;
    } else if (remaining <= 6) {
      score -= 3;
    }
    if (calcTileDanger(action.tileId, publicSnapshot) >= 3) {
      score -= 2;
    }
    return score;
  }

  function isHighRiskOpponent(player) {
    const hand = player && player.hand ? player.hand : {};
    const exposedCount = Array.isArray(hand.exposed) ? hand.exposed.length : 0;
    const concealedCount = Array.isArray(hand.tiles) ? hand.tiles.length : 0;
    const riverCount = Array.isArray(hand.river) ? hand.river.length : 0;
    return (exposedCount >= 2 && concealedCount <= 5) || (riverCount >= 8 && concealedCount <= 4);
  }

  function shouldPaoDragon(publicSnapshot, ownPlayer, difficulty, options) {
    if (difficulty === DIFFICULTY.RANDOM) {
      const remainingRandom = publicSnapshot && publicSnapshot.wall && typeof publicSnapshot.wall.remainingCount === 'number'
        ? publicSnapshot.wall.remainingCount
        : 0;
      const rngRandom = resolveRng(options);
      return rngRandom() < (remainingRandom > 10 ? 0.85 : 0.15);
    }

    const remaining = publicSnapshot && publicSnapshot.wall && typeof publicSnapshot.wall.remainingCount === 'number'
      ? publicSnapshot.wall.remainingCount
      : 0;
    let probability = 0;
    if (remaining > 20) {
      probability = 0.7;
    } else if (remaining > 10) {
      probability = ((remaining - 10) / 10) * 0.7;
    }
    const ownPlayerId = ownPlayer && typeof ownPlayer.id === 'string' ? ownPlayer.id : null;
    const opponents = publicSnapshot && Array.isArray(publicSnapshot.players)
      ? publicSnapshot.players.filter(function filter(player) { return player && player.id !== ownPlayerId; })
      : [];
    if (opponents.some(isHighRiskOpponent)) {
      probability *= 0.5;
    }
    return resolveRng(options)() < probability;
  }

  function buildDiscardAction(playerId, tile) {
    if (!tile || typeof tile.id !== 'string') {
      return null;
    }
    return {
      type: ACTION.DISCARD,
      playerId: playerId,
      tileId: tile.id,
      tileUid: typeof tile.uid === 'string' ? tile.uid : undefined,
      tile: clone(tile)
    };
  }

  function buildPaoDragonAction(playerId, action, fallbackTile) {
    const suggested = action && action.discardTile && typeof action.discardTile.id === 'string'
      ? action.discardTile
      : fallbackTile;
    return {
      type: ACTION.PAO_DRAGON,
      playerId: playerId,
      tileId: suggested && suggested.id ? suggested.id : '',
      tileUid: suggested && suggested.uid ? suggested.uid : undefined,
      tile: suggested ? clone(suggested) : null
    };
  }

  function buildActionFromLegal(legalAction, playerId) {
    if (!legalAction || typeof legalAction.type !== 'string') {
      return null;
    }
    const out = clone(legalAction);
    out.type = upper(legalAction.type);
    out.playerId = playerId;
    return out;
  }

  function decideSelfTurnAction(snapshot, legalActions, ownPlayer, difficulty, options) {
    const playerId = ownPlayer && ownPlayer.id;
    const publicSnapshot = createPublicSnapshot(snapshot, playerId);
    const rng = resolveRng(options);

    const winActions = findActions(legalActions, ACTION.WIN);
    if (winActions.length > 0) {
      return buildActionFromLegal(winActions[0], playerId);
    }

    const discardTile = difficulty === DIFFICULTY.RANDOM
      ? pickDiscardTileRandom(ownPlayer.hand && ownPlayer.hand.tiles, options)
      : pickDiscardTileHeuristic(ownPlayer.hand || {}, publicSnapshot, options);

    if (difficulty === DIFFICULTY.RANDOM) {
      const weighted = [];
      const kongActions = findActions(legalActions, ACTION.KONG);
      const paoAction = findActions(legalActions, ACTION.PAO_DRAGON)[0] || null;
      for (let i = 0; i < kongActions.length; i += 1) {
        weighted.push(buildActionFromLegal(kongActions[i], playerId));
      }
      if (paoAction) {
        weighted.push(buildPaoDragonAction(playerId, paoAction, discardTile));
      }
      const discardAction = buildDiscardAction(playerId, discardTile);
      if (discardAction) {
        weighted.push(discardAction);
        weighted.push(discardAction);
        weighted.push(discardAction);
      }
      return pickRandom(weighted, rng) || discardAction;
    }

    const kongActions = findActions(legalActions, ACTION.KONG);
    let bestKong = null;
    for (let i = 0; i < kongActions.length; i += 1) {
      const score = evaluateKongAction(kongActions[i], ownPlayer, publicSnapshot, false);
      if (!bestKong || score > bestKong.score) {
        bestKong = { action: kongActions[i], score: score };
      }
    }
    if (bestKong && bestKong.score >= 2) {
      return buildActionFromLegal(bestKong.action, playerId);
    }

    const paoAction = findActions(legalActions, ACTION.PAO_DRAGON)[0] || null;
    if (paoAction && shouldPaoDragon(publicSnapshot, ownPlayer, difficulty, options)) {
      return buildPaoDragonAction(playerId, paoAction, discardTile);
    }

    return buildDiscardAction(playerId, discardTile);
  }
  function decideResponseAction(snapshot, legalActions, ownPlayer, difficulty, options) {
    const playerId = ownPlayer && ownPlayer.id;
    const publicSnapshot = createPublicSnapshot(snapshot, playerId);
    const rng = resolveRng(options);
    const winActions = findActions(legalActions, ACTION.WIN);
    if (winActions.length > 0) {
      return buildActionFromLegal(winActions[0], playerId);
    }

    const passAction = findActions(legalActions, ACTION.PASS)[0] || { type: ACTION.PASS, playerId: playerId };
    const kongActions = findActions(legalActions, ACTION.KONG);
    const pongActions = findActions(legalActions, ACTION.PONG);

    if (difficulty === DIFFICULTY.RANDOM) {
      const aggressive = kongActions.concat(pongActions).map(function map(item) {
        return buildActionFromLegal(item, playerId);
      });
      if (aggressive.length === 0) {
        return buildActionFromLegal(passAction, playerId);
      }
      if (rng() < 0.35) {
        return buildActionFromLegal(passAction, playerId);
      }
      return pickRandom(aggressive, rng) || buildActionFromLegal(passAction, playerId);
    }

    let best = { action: passAction, score: 0 };
    for (let i = 0; i < kongActions.length; i += 1) {
      const kongScore = evaluateKongAction(kongActions[i], ownPlayer, publicSnapshot, true);
      if (kongScore > best.score) {
        best = { action: kongActions[i], score: kongScore };
      }
    }
    for (let i = 0; i < pongActions.length; i += 1) {
      const pongScore = evaluatePongAction(pongActions[i], ownPlayer, publicSnapshot);
      if (pongScore > best.score) {
        best = { action: pongActions[i], score: pongScore };
      }
    }
    if (best.score <= 0) {
      return buildActionFromLegal(passAction, playerId);
    }
    return buildActionFromLegal(best.action, playerId);
  }

  function decideAction(snapshot, legalActionSet, options) {
    const settings = options || {};
    const playerId = inferPlayerId(legalActionSet, settings);
    if (!playerId) {
      return null;
    }
    const ownPlayer = findPlayer(snapshot, playerId);
    if (!ownPlayer) {
      return null;
    }

    const actions = getActionsForPlayer(legalActionSet, playerId);
    if (actions.length === 0) {
      return null;
    }

    if (hasAction(actions, ACTION.DRAW)) {
      return { type: ACTION.DRAW, playerId: playerId };
    }
    if (hasAction(actions, ACTION.SETTLE)) {
      return { type: ACTION.SETTLE, playerId: playerId };
    }

    const difficulty = normalizeDifficulty(settings.difficulty || ownPlayer.aiDifficulty || ownPlayer.difficulty || ownPlayer.level);
    const phase = snapshot && typeof snapshot.phase === 'string' ? upper(snapshot.phase) : '';
    if (phase === 'WAIT_RESPONSE' || hasAction(actions, ACTION.PASS)) {
      return decideResponseAction(snapshot, actions, ownPlayer, difficulty, settings);
    }
    return decideSelfTurnAction(snapshot, actions, ownPlayer, difficulty, settings);
  }

  function submitDecision(controller, decision) {
    if (!controller || !decision || typeof decision.type !== 'string') {
      return null;
    }
    const type = upper(decision.type);
    const playerId = typeof decision.playerId === 'string' ? decision.playerId : null;
    if (type === ACTION.DRAW && typeof controller.playerDraw === 'function') {
      return controller.playerDraw(playerId, decision);
    }
    if (type === ACTION.DISCARD && typeof controller.playerDiscard === 'function') {
      return controller.playerDiscard(playerId, decision, decision);
    }
    if (type === ACTION.PASS && typeof controller.playerPass === 'function') {
      return controller.playerPass(playerId, decision);
    }
    if (type === ACTION.PONG && typeof controller.playerPong === 'function') {
      return controller.playerPong(playerId, decision);
    }
    if (type === ACTION.KONG && typeof controller.playerKong === 'function') {
      return controller.playerKong(playerId, decision);
    }
    if (type === ACTION.WIN && typeof controller.playerWin === 'function') {
      return controller.playerWin(playerId, decision);
    }
    if (type === ACTION.PAO_DRAGON && typeof controller.playerPaoDragon === 'function') {
      return controller.playerPaoDragon(playerId, decision);
    }
    if (type === ACTION.SETTLE && typeof controller.settleRound === 'function') {
      return controller.settleRound(decision);
    }
    if (typeof controller.dispatchAction === 'function') {
      return controller.dispatchAction(decision);
    }
    return null;
  }

  function createDecisionSignature(snapshot, legalActions, playerId) {
    const actions = getActionsForPlayer(legalActions, playerId);
    const serialized = actions.map(function map(action) {
      return [
        upper(action && action.type),
        action && action.tileId ? action.tileId : '',
        action && action.kongType ? upper(action.kongType) : '',
        action && action.discardTile && action.discardTile.id ? action.discardTile.id : ''
      ].join(':');
    }).sort().join('|');
    const lastDiscard = snapshot && snapshot.lastDiscard && snapshot.lastDiscard.tile ? snapshot.lastDiscard.tile.id : '';
    const currentDraw = snapshot && snapshot.currentDrawnTile ? snapshot.currentDrawnTile.uid || snapshot.currentDrawnTile.id || '' : '';
    const phase = snapshot && snapshot.phase ? upper(snapshot.phase) : '';
    return [phase, playerId || '', snapshot && snapshot.currentPlayerId ? snapshot.currentPlayerId : '', lastDiscard, currentDraw, serialized].join('~');
  }

  function createAIPlayer(options) {
    return new AIPlayer(options || {});
  }

  function AIPlayer(options) {
    const payload = options || {};
    this.options = clone(payload);
    this.defaultDifficulty = normalizeDifficulty(payload.defaultDifficulty);
    this.playerDifficulties = clone(payload.playerDifficulties || payload.levels || payload.profiles || {});
    this.delayMin = typeof payload.delayMin === 'number' ? Math.max(0, payload.delayMin) : 250;
    this.delayMax = typeof payload.delayMax === 'number' ? Math.max(this.delayMin, payload.delayMax) : 700;
    this.controller = null;
    this.pending = {};
    this.unsubscribers = [];
  }

  AIPlayer.prototype.getDifficulty = function getDifficulty(playerId, snapshot) {
    const configured = playerId && Object.prototype.hasOwnProperty.call(this.playerDifficulties, playerId)
      ? this.playerDifficulties[playerId]
      : null;
    if (configured) {
      return normalizeDifficulty(configured);
    }
    const player = findPlayer(snapshot, playerId);
    if (!player) {
      return this.defaultDifficulty;
    }
    return normalizeDifficulty(player.aiDifficulty || player.difficulty || player.level || this.defaultDifficulty);
  };

  AIPlayer.prototype.isAIPlayer = function isAIPlayer(playerId, snapshot) {
    const player = findPlayer(snapshot, playerId);
    return !!(player && !player.isHuman);
  };

  AIPlayer.prototype._clearPending = function _clearPending(playerId) {
    const entry = this.pending[playerId];
    if (!entry) {
      return;
    }
    clearTimeout(entry.timer);
    delete this.pending[playerId];
  };

  AIPlayer.prototype._thinkDelay = function _thinkDelay() {
    const span = Math.max(0, this.delayMax - this.delayMin);
    const rng = resolveRng(this.options);
    return this.delayMin + Math.floor(rng() * (span + 1));
  };

  AIPlayer.prototype._runDecision = function _runDecision(playerId, expectedSignature) {
    delete this.pending[playerId];
    if (!this.controller) {
      return null;
    }

    const snapshot = typeof this.controller.getSnapshot === 'function' ? this.controller.getSnapshot() : null;
    const legalActions = typeof this.controller.getLegalActions === 'function' ? this.controller.getLegalActions() : null;
    const currentSignature = createDecisionSignature(snapshot, legalActions, playerId);
    if (currentSignature !== expectedSignature) {
      return null;
    }

    const decision = decideAction(snapshot, legalActions, {
      playerId: playerId,
      difficulty: this.getDifficulty(playerId, snapshot),
      rng: this.options && this.options.rng
    });
    if (!decision) {
      return null;
    }
    return submitDecision(this.controller, decision);
  };

  AIPlayer.prototype._scheduleDecision = function _scheduleDecision(playerId, snapshot, legalActions) {
    const signature = createDecisionSignature(snapshot, legalActions, playerId);
    const current = this.pending[playerId];
    if (current && current.signature === signature) {
      return;
    }
    this._clearPending(playerId);
    const ai = this;
    this.pending[playerId] = {
      signature: signature,
      timer: setTimeout(function fire() {
        ai._runDecision(playerId, signature);
      }, this._thinkDelay())
    };
  };
  AIPlayer.prototype.evaluate = function evaluate() {
    if (!this.controller) {
      return this;
    }
    const snapshot = typeof this.controller.getSnapshot === 'function' ? this.controller.getSnapshot() : null;
    const legalActions = typeof this.controller.getLegalActions === 'function' ? this.controller.getLegalActions() : null;
    const actionsByPlayer = legalActions && legalActions.actionsByPlayer && typeof legalActions.actionsByPlayer === 'object'
      ? legalActions.actionsByPlayer
      : {};
    const playerIds = Object.keys(actionsByPlayer);
    const active = {};

    if (typeof console !== 'undefined' && console.log) {
      console.log('[AIPlayer] evaluate - playerIds:', playerIds, 'phase:', snapshot && snapshot.phase);
    }

    for (let i = 0; i < playerIds.length; i += 1) {
      const playerId = playerIds[i];
      active[playerId] = true;
      if (!this.isAIPlayer(playerId, snapshot)) {
        this._clearPending(playerId);
        continue;
      }
      if (typeof console !== 'undefined' && console.log) {
        console.log('[AIPlayer] scheduling decision for AI player:', playerId);
      }
      this._scheduleDecision(playerId, snapshot, legalActions);
    }

    const pendingIds = Object.keys(this.pending);
    for (let i = 0; i < pendingIds.length; i += 1) {
      if (!active[pendingIds[i]]) {
        this._clearPending(pendingIds[i]);
      }
    }

    return this;
  };

  AIPlayer.prototype.bindController = function bindController(controller) {
    this.destroy();
    this.controller = controller || null;
    if (!this.controller || typeof this.controller.on !== 'function') {
      return this;
    }
    this.unsubscribers.push(this.controller.on('LEGAL_ACTIONS_UPDATED', this.evaluate.bind(this)));
    this.unsubscribers.push(this.controller.on('SNAPSHOT_CHANGED', this.evaluate.bind(this)));
    this.evaluate();
    return this;
  };

  AIPlayer.prototype.destroy = function destroy() {
    const pendingIds = Object.keys(this.pending);
    for (let i = 0; i < pendingIds.length; i += 1) {
      this._clearPending(pendingIds[i]);
    }
    for (let i = 0; i < this.unsubscribers.length; i += 1) {
      if (typeof this.unsubscribers[i] === 'function') {
        this.unsubscribers[i]();
      }
    }
    this.unsubscribers = [];
    this.controller = null;
    return this;
  };

  AIPlayer.prototype.decideAction = function decideActionMethod(snapshot, legalActions, options) {
    return decideAction(snapshot, legalActions, Object.assign({}, options || {}, {
      difficulty: options && options.difficulty ? options.difficulty : undefined,
      rng: options && options.rng ? options.rng : (this.options && this.options.rng)
    }));
  };

  AIPlayer.prototype.submitDecision = function submitDecisionMethod(controller, decision) {
    return submitDecision(controller, decision);
  };

  AIPlayer.DIFFICULTY = DIFFICULTY;
  AIPlayer.ACTION = ACTION;
  AIPlayer.createAIPlayer = createAIPlayer;
  AIPlayer.createPublicSnapshot = createPublicSnapshot;
  AIPlayer.decideAction = decideAction;
  AIPlayer.submitDecision = submitDecision;
  AIPlayer.calcTileDanger = calcTileDanger;
  AIPlayer.analyzeHandStructure = analyzeHandStructure;
  AIPlayer.detectPlayStyle = detectPlayStyle;
  AIPlayer.pickDiscardTileRandom = pickDiscardTileRandom;
  AIPlayer.pickDiscardTileHeuristic = pickDiscardTileHeuristic;

  return AIPlayer;
});
