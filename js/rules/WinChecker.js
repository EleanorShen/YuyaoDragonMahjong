/**
 * Win checker module.
 * Pure snapshot computation only: no engine/controller/ui dependencies.
 */
(function attachWinChecker(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const api = factory();
  root.WinChecker = api;
  root.MahjongRules = root.MahjongRules || {};
  root.MahjongRules.WinChecker = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function winCheckerFactory() {
  'use strict';

  const HONOR_SUITS = Object.freeze(['w', 'd']);
  const SEQUENCE_SUITS = Object.freeze(['m', 'p', 's']);
  const HONOR_IDS = Object.freeze(['ew', 'sw', 'ww', 'nw', 'rd', 'gd', 'wd']);
  const ALL_TILE_IDS = Object.freeze([
    '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
    '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
    '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
    'ew', 'sw', 'ww', 'nw',
    'rd', 'gd', 'wd'
  ]);

  function normalizeTiles(tiles) {
    if (!Array.isArray(tiles)) {
      return [];
    }

    return tiles
      .filter(function keepValid(tile) {
        return tile && typeof tile.id === 'string' && tile.id.length > 0;
      })
      .map(function cloneTile(tile, index) {
        return {
          id: tile.id,
          isDragon: !!tile.isDragon,
          uid: typeof tile.uid === 'string' && tile.uid.length > 0 ? tile.uid : tile.id + '#' + String(index),
          source: tile.source === 'WALL' || tile.source === 'KONG_END' ? tile.source : null
        };
      });
  }

  function tileSuit(tileId) {
    if (typeof tileId !== 'string' || tileId.length < 2) {
      return null;
    }
    return tileId.slice(-1);
  }

  function tileNumValue(tileId) {
    const suit = tileSuit(tileId);
    if (SEQUENCE_SUITS.indexOf(suit) < 0) {
      return null;
    }
    const value = parseInt(tileId.charAt(0), 10);
    return Number.isFinite(value) ? value : null;
  }

  function countById(tiles) {
    const map = {};
    for (let i = 0; i < tiles.length; i += 1) {
      const id = tiles[i].id;
      map[id] = (map[id] || 0) + 1;
    }
    return map;
  }

  function removeByUids(tiles, uidSet) {
    return tiles.filter(function keep(tile) {
      return !uidSet.has(tile.uid);
    });
  }

  function removeByIndexes(arr, indexesToRemove) {
    const removeSet = new Set(indexesToRemove);
    const out = [];
    for (let i = 0; i < arr.length; i += 1) {
      if (!removeSet.has(i)) {
        out.push(arr[i]);
      }
    }
    return out;
  }

  function sortTilesById(tiles) {
    return tiles.slice().sort(function compare(a, b) {
      if (a.id < b.id) {
        return -1;
      }
      if (a.id > b.id) {
        return 1;
      }
      if (a.uid < b.uid) {
        return -1;
      }
      if (a.uid > b.uid) {
        return 1;
      }
      return 0;
    });
  }

  /**
   * Rule 6: hand type entry.
   * Priority: normal > seven pairs > thirteen-not-fit.
   *
   * @param {Array<{id:string,isDragon?:boolean,uid?:string,source?:string|null}>} tiles
   * @returns {{valid:boolean,type:string,isSevenWinds?:boolean}}
   */
  function checkWinPattern(tiles) {
    const hand = normalizeTiles(tiles);
    if (hand.length % 3 !== 2) {
      return { valid: false, type: 'NONE' };
    }

    const normal = checkNormal(hand);
    if (normal.valid) {
      return normal;
    }

    const sevenPairs = checkSevenPairs(hand);
    if (sevenPairs.valid) {
      return sevenPairs;
    }

    const thirteen = checkThirteenNotFit(hand);
    if (thirteen.valid) {
      return thirteen;
    }

    return { valid: false, type: 'NONE' };
  }

  /**
   * Rule 6.1: normal hand = 1 pair + 4 melds.
   * Dragon tiles can substitute any tile.
   */
  function checkNormal(tiles) {
    const hand = normalizeTiles(tiles);
    const dragonCount = hand.filter(function pick(tile) { return tile.isDragon; }).length;

    if (dragonCount === 0) {
      return checkNormalNoDragon(hand);
    }

    // The previous greedy dragon-expansion could miss valid hands because the best use of a dragon
    // depends on whether a non-dragon pair should be kept as the eye. Use a small backtracking solver
    // instead (dragon count is small, max 4).
    if (canNormalWithDragons(hand)) {
      return { valid: true, type: 'NORMAL' };
    }

    return { valid: false, type: 'NORMAL' };
  }

  function buildTileCounts(tiles) {
    const counts = {};
    for (let i = 0; i < tiles.length; i += 1) {
      const id = tiles[i] && tiles[i].id ? tiles[i].id : null;
      if (!id) {
        continue;
      }
      counts[id] = (counts[id] || 0) + 1;
    }
    return counts;
  }

  function serializeCounts(counts) {
    // Keep stable order for memoization.
    // Each tile count is 0..4; string key is small (34 chars).
    return ALL_TILE_IDS.map(function map(id) {
      const value = counts[id] || 0;
      return value > 9 ? String(value) : String(value);
    }).join('');
  }

  function firstNonZeroId(counts) {
    for (let i = 0; i < ALL_TILE_IDS.length; i += 1) {
      const id = ALL_TILE_IDS[i];
      if ((counts[id] || 0) > 0) {
        return id;
      }
    }
    return null;
  }

  function sumCounts(counts) {
    let total = 0;
    for (let i = 0; i < ALL_TILE_IDS.length; i += 1) {
      total += (counts[ALL_TILE_IDS[i]] || 0);
    }
    return total;
  }

  function isSequenceSuit(suit) {
    return suit === 'm' || suit === 'p' || suit === 's';
  }

  function canFormMeldsWithDragons(counts, dragons, meldsNeeded, memo) {
    if (meldsNeeded <= 0) {
      return true;
    }
    if (dragons < 0) {
      return false;
    }

    // Fast prune: we must be able to partition *all* remaining tiles into exactly meldsNeeded melds.
    // (Within hand tiles, melds are 3 tiles; declared KONGs are exposed and not part of this check.)
    if ((sumCounts(counts) + dragons) !== meldsNeeded * 3) {
      return false;
    }

    const nextId = firstNonZeroId(counts);
    if (!nextId) {
      return dragons === meldsNeeded * 3;
    }

    const key = meldsNeeded + '|' + dragons + '|' + serializeCounts(counts);
    if (memo && Object.prototype.hasOwnProperty.call(memo, key)) {
      return memo[key];
    }

    const suit = tileSuit(nextId);
    const value = tileNumValue(nextId);

    // Option 1: make a triplet around nextId, using dragons to fill missing copies.
    const c = counts[nextId] || 0;
    if (c >= 3) {
      counts[nextId] -= 3;
      if (canFormMeldsWithDragons(counts, dragons, meldsNeeded - 1, memo)) {
        counts[nextId] += 3;
        if (memo) { memo[key] = true; }
        return true;
      }
      counts[nextId] += 3;
    } else if (c === 2 && dragons >= 1) {
      counts[nextId] -= 2;
      if (canFormMeldsWithDragons(counts, dragons - 1, meldsNeeded - 1, memo)) {
        counts[nextId] += 2;
        if (memo) { memo[key] = true; }
        return true;
      }
      counts[nextId] += 2;
    } else if (c === 1 && dragons >= 2) {
      counts[nextId] -= 1;
      if (canFormMeldsWithDragons(counts, dragons - 2, meldsNeeded - 1, memo)) {
        counts[nextId] += 1;
        if (memo) { memo[key] = true; }
        return true;
      }
      counts[nextId] += 1;
    }

    // Option 2: make a sequence that includes nextId (as first/middle/last), using dragons as needed.
    if (value !== null && isSequenceSuit(suit)) {
      const starts = [value - 2, value - 1, value];
      for (let i = 0; i < starts.length; i += 1) {
        const start = starts[i];
        if (start < 1 || start > 7) {
          continue;
        }
        const id0 = String(start) + suit;
        const id1 = String(start + 1) + suit;
        const id2 = String(start + 2) + suit;

        const have0 = (counts[id0] || 0) > 0;
        const have1 = (counts[id1] || 0) > 0;
        const have2 = (counts[id2] || 0) > 0;
        const needDragons = (have0 ? 0 : 1) + (have1 ? 0 : 1) + (have2 ? 0 : 1);
        if (needDragons > dragons) {
          continue;
        }

        if (have0) { counts[id0] -= 1; }
        if (have1) { counts[id1] -= 1; }
        if (have2) { counts[id2] -= 1; }

        if (canFormMeldsWithDragons(counts, dragons - needDragons, meldsNeeded - 1, memo)) {
          if (have0) { counts[id0] += 1; }
          if (have1) { counts[id1] += 1; }
          if (have2) { counts[id2] += 1; }
          if (memo) { memo[key] = true; }
          return true;
        }

        if (have0) { counts[id0] += 1; }
        if (have1) { counts[id1] += 1; }
        if (have2) { counts[id2] += 1; }
      }
    }

    if (memo) { memo[key] = false; }
    return false;
  }

  function canNormalWithDragonsForMelds(tiles, meldsNeeded) {
    const wantedMelds = Number.isFinite(meldsNeeded) ? meldsNeeded : 4;
    if (wantedMelds < 0) {
      return false;
    }

    const hand = normalizeTiles(tiles);
    const dragons = hand.filter(function pick(tile) { return tile.isDragon; });
    const nonDragons = hand.filter(function pick(tile) { return !tile.isDragon; });
    const dragonCount = dragons.length;
    const counts = buildTileCounts(nonDragons);

    // Choose the "eye" (pair) first, then test if remaining tiles can form wantedMelds melds.
    const memo = {};

    // Option A: pair involves at least one non-dragon tile id (common).
    for (let i = 0; i < ALL_TILE_IDS.length; i += 1) {
      const id = ALL_TILE_IDS[i];
      const c = counts[id] || 0;
      if (c >= 2) {
        const countsCopy = Object.assign({}, counts);
        countsCopy[id] -= 2;
        if (canFormMeldsWithDragons(countsCopy, dragonCount, wantedMelds, memo)) {
          return true;
        }
      } else if (c === 1 && dragonCount >= 1) {
        const countsCopy = Object.assign({}, counts);
        countsCopy[id] -= 1;
        if (canFormMeldsWithDragons(countsCopy, dragonCount - 1, wantedMelds, memo)) {
          return true;
        }
      }
    }

    // Option B: pair is two dragons (rare). Consider last for efficiency.
    if (dragonCount >= 2) {
      const countsCopy = Object.assign({}, counts);
      if (canFormMeldsWithDragons(countsCopy, dragonCount - 2, wantedMelds, memo)) {
        return true;
      }
    }

    return false;
  }

  function canNormalWithDragons(tiles) {
    return canNormalWithDragonsForMelds(tiles, 4);
  }

  function countExposedMelds(exposed) {
    if (!Array.isArray(exposed)) {
      return 0;
    }
    let count = 0;
    for (let i = 0; i < exposed.length; i += 1) {
      const meld = exposed[i];
      const type = meld && typeof meld.type === 'string' ? meld.type.toUpperCase() : '';
      if (type === 'PONG' || type === 'KONG') {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Win check for hands that already have exposed melds (PONG/KONG).
   * Exposed melds count towards the 4 melds, but their tiles are not part of the concealed tiles array.
   *
   * This path only supports NORMAL hands; special hands (seven pairs / thirteen not fit) require 14 concealed tiles.
   *
   * @param {Array<{id:string,isDragon?:boolean,uid?:string,source?:string|null}>} tiles
   * @param {Array<{type?:string,tiles?:Array<{id:string}>}>} exposed
   */
  function checkWinPatternWithExposed(tiles, exposed) {
    const hand = normalizeTiles(tiles);
    const exposedCount = countExposedMelds(exposed);
    if (exposedCount <= 0) {
      return checkWinPattern(hand);
    }

    if (hand.length < 2 || (hand.length - 2) % 3 !== 0) {
      return { valid: false, type: 'NONE' };
    }

    const meldsNeeded = (hand.length - 2) / 3;
    if (exposedCount + meldsNeeded !== 4) {
      return { valid: false, type: 'NONE' };
    }

    if (canNormalWithDragonsForMelds(hand, meldsNeeded)) {
      return { valid: true, type: 'NORMAL' };
    }

    return { valid: false, type: 'NONE' };
  }

  function checkNormalNoDragon(tiles) {
    const hand = normalizeTiles(tiles);
    const counts = countById(hand);
    const ids = Object.keys(counts);

    for (let i = 0; i < ids.length; i += 1) {
      const pairId = ids[i];
      if (counts[pairId] < 2) {
        continue;
      }

      let removed = 0;
      const rest = hand.filter(function keep(tile) {
        if (tile.id === pairId && removed < 2) {
          removed += 1;
          return false;
        }
        return true;
      });

      if (canFormMelds(rest, 4)) {
        return { valid: true, type: 'NORMAL' };
      }
    }

    return { valid: false, type: 'NORMAL' };
  }

  function canFormMelds(tiles, expectedMelds) {
    if (expectedMelds === 0) {
      return tiles.length === 0;
    }
    if (tiles.length < 3) {
      return false;
    }

    const sorted = sortTilesById(tiles);
    const first = sorted[0];
    const rest = sorted.slice(1);

    const sameIndexes = [];
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i].id === first.id) {
        sameIndexes.push(i);
        if (sameIndexes.length === 2) {
          break;
        }
      }
    }
    if (sameIndexes.length === 2) {
      const removedTriplet = removeByIndexes(rest, sameIndexes);
      if (canFormMelds(removedTriplet, expectedMelds - 1)) {
        return true;
      }
    }

    const suit = tileSuit(first.id);
    const value = tileNumValue(first.id);
    if (value !== null && HONOR_SUITS.indexOf(suit) < 0) {
      let idx1 = -1;
      let idx2 = -1;
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i].id === String(value + 1) + suit && idx1 < 0) {
          idx1 = i;
          continue;
        }
        if (rest[i].id === String(value + 2) + suit && idx2 < 0) {
          idx2 = i;
        }
      }
      if (idx1 >= 0 && idx2 >= 0) {
        const removedSequence = removeByIndexes(rest, [idx1, idx2]);
        if (canFormMelds(removedSequence, expectedMelds - 1)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Rule 8.5.1 support: check "4 melds + 2 leftovers" path for pao-dragon.
   */
  function checkNormalWithRemaining(tiles) {
    const hand = normalizeTiles(tiles);
    const expansions = expandDragonTiles(hand);
    if (!expansions.length) {
      return { melds: 0, remaining: hand.length, remainingTiles: hand };
    }

    const best = expansions.reduce(function pick(a, b) {
      const aPairBias = a.pair ? 1 : 0;
      const bPairBias = b.pair ? 1 : 0;
      const aScore = a.meldCount * 100 - a.remaining.length * 5 + aPairBias;
      const bScore = b.meldCount * 100 - b.remaining.length * 5 + bPairBias;
      return bScore > aScore ? b : a;
    });

    return {
      melds: best.meldCount,
      remaining: best.remaining.length,
      remainingTiles: best.remaining.slice()
    };
  }

  /**
   * Rule 6.2.1: seven pairs.
   * Rule 8.4.2: clean seven pairs means seven-pairs with zero dragon tiles.
   */
  function checkSevenPairs(tiles) {
    const hand = normalizeTiles(tiles);
    if (hand.length !== 14) {
      return { valid: false, type: 'SEVEN_PAIRS' };
    }

    const dragons = hand.filter(function pick(tile) { return tile.isDragon; });
    const nonDragons = hand.filter(function pick(tile) { return !tile.isDragon; });
    const counts = countById(nonDragons);

    let pairCount = 0;
    let singleCount = 0;
    const ids = Object.keys(counts);
    for (let i = 0; i < ids.length; i += 1) {
      const c = counts[ids[i]];
      pairCount += Math.floor(c / 2);
      if (c % 2 === 1) {
        singleCount += 1;
      }
    }

    const dragonCount = dragons.length;
    const usedForSingles = Math.min(singleCount, dragonCount);
    const leftoverDragons = dragonCount - usedForSingles;
    pairCount += usedForSingles;
    pairCount += Math.floor(leftoverDragons / 2);

    if (pairCount >= 7) {
      return { valid: true, type: dragonCount === 0 ? 'CLEAN_SEVEN_PAIRS' : 'SEVEN_PAIRS' };
    }

    return { valid: false, type: 'SEVEN_PAIRS' };
  }

  function checkCleanSevenPairs(tiles) {
    const res = checkSevenPairs(tiles);
    if (res.valid && res.type === 'CLEAN_SEVEN_PAIRS') {
      return res;
    }
    return { valid: false, type: 'CLEAN_SEVEN_PAIRS' };
  }

  /**
   * Rule 8.5.1 support: check "6 pairs + dragon + trash" path for pao-dragon.
   */
  function countPairsWithRemaining(tiles) {
    const hand = normalizeTiles(tiles);
    const dragons = hand.filter(function pick(tile) { return tile.isDragon; });
    const nonDragons = hand.filter(function pick(tile) { return !tile.isDragon; });
    const groups = {};

    for (let i = 0; i < nonDragons.length; i += 1) {
      const tile = nonDragons[i];
      if (!groups[tile.id]) {
        groups[tile.id] = [];
      }
      groups[tile.id].push(tile);
    }

    let pairCount = 0;
    const singles = [];
    const ids = Object.keys(groups);
    for (let i = 0; i < ids.length; i += 1) {
      const list = groups[ids[i]];
      pairCount += Math.floor(list.length / 2);
      if (list.length % 2 === 1) {
        singles.push(list[list.length - 1]);
      }
    }

    const dragonQueue = dragons.slice();
    const leftovers = [];
    for (let i = 0; i < singles.length; i += 1) {
      if (dragonQueue.length > 0) {
        pairCount += 1;
        dragonQueue.shift();
      } else {
        leftovers.push(singles[i]);
      }
    }

    while (dragonQueue.length >= 2) {
      pairCount += 1;
      dragonQueue.shift();
      dragonQueue.shift();
    }

    const remainingTiles = leftovers.concat(dragonQueue);
    return { pairs: pairCount, remaining: remainingTiles.length, remainingTiles: remainingTiles.slice() };
  }

  /**
   * Rule 6.2.2: thirteen-not-fit.
   * Rule 8.4.4: seven-winds addon.
   */
  function checkThirteenNotFit(tiles) {
    const hand = normalizeTiles(tiles);
    if (hand.length !== 14) {
      return { valid: false, type: 'THIRTEEN_NOT_FIT', isSevenWinds: false };
    }

    const dragons = hand.filter(function pick(tile) { return tile.isDragon; });
    const nonDragons = hand.filter(function pick(tile) { return !tile.isDragon; });
    const counts = countById(nonDragons);
    const ids = Object.keys(counts);

    for (let i = 0; i < ids.length; i += 1) {
      if (counts[ids[i]] > 1) {
        return { valid: false, type: 'THIRTEEN_NOT_FIT', isSevenWinds: false };
      }
    }

    for (let s = 0; s < SEQUENCE_SUITS.length; s += 1) {
      const suit = SEQUENCE_SUITS[s];
      const values = nonDragons
        .filter(function ofSuit(tile) { return tileSuit(tile.id) === suit; })
        .map(function toValue(tile) { return tileNumValue(tile.id); })
        .sort(function asc(a, b) { return a - b; });

      for (let i = 0; i < values.length - 1; i += 1) {
        if (values[i + 1] - values[i] < 3) {
          return { valid: false, type: 'THIRTEEN_NOT_FIT', isSevenWinds: false };
        }
      }
    }

    const isSevenWinds = checkSevenWinds(nonDragons, dragons);
    return { valid: true, type: 'THIRTEEN_NOT_FIT', isSevenWinds: isSevenWinds };
  }

  function checkSevenWinds(nonDragons, dragons) {
    const honorCount = {};
    for (let i = 0; i < HONOR_IDS.length; i += 1) {
      honorCount[HONOR_IDS[i]] = 0;
    }

    const all = nonDragons.concat(dragons);
    for (let i = 0; i < all.length; i += 1) {
      const id = all[i].id;
      if (Object.prototype.hasOwnProperty.call(honorCount, id)) {
        honorCount[id] += 1;
      }
    }

    for (let i = 0; i < HONOR_IDS.length; i += 1) {
      if (honorCount[HONOR_IDS[i]] !== 1) {
        return false;
      }
    }
    return true;
  }

  /**
   * Rule 8.5.1: pao-dragon trigger check.
   *
   * A: 4 melds + 1 dragon + 1 trash.
   * B: 6 pairs + 1 dragon + 1 trash.
   */
  function checkPaoDragonCondition(tiles) {
    const hand = normalizeTiles(tiles);
    const dragonCount = hand.filter(function pick(tile) { return tile.isDragon; }).length;
    if (dragonCount === 0 || hand.length !== 14) {
      return { canPao: false, discardTile: null };
    }

    function canFormPairsWithDragons(counts, dragons, pairsNeeded, memo) {
      if (pairsNeeded <= 0) {
        return true;
      }
      if (dragons < 0) {
        return false;
      }
      if ((sumCounts(counts) + dragons) !== pairsNeeded * 2) {
        return false;
      }

      const nextId = firstNonZeroId(counts);
      if (!nextId) {
        return dragons === pairsNeeded * 2;
      }

      const key = pairsNeeded + '|' + dragons + '|P|' + serializeCounts(counts);
      if (memo && Object.prototype.hasOwnProperty.call(memo, key)) {
        return memo[key];
      }

      const c = counts[nextId] || 0;
      // Option A: natural pair of non-dragon (common).
      if (c >= 2) {
        counts[nextId] -= 2;
        if (canFormPairsWithDragons(counts, dragons, pairsNeeded - 1, memo)) {
          counts[nextId] += 2;
          if (memo) { memo[key] = true; }
          return true;
        }
        counts[nextId] += 2;
      }
      // Option B: one non-dragon + one dragon (common when dragon exists).
      if (c >= 1 && dragons >= 1) {
        counts[nextId] -= 1;
        if (canFormPairsWithDragons(counts, dragons - 1, pairsNeeded - 1, memo)) {
          counts[nextId] += 1;
          if (memo) { memo[key] = true; }
          return true;
        }
        counts[nextId] += 1;
      }
      // Option C: two dragons as a pair (rare). Consider last for efficiency.
      if (dragons >= 2) {
        if (canFormPairsWithDragons(counts, dragons - 2, pairsNeeded - 1, memo)) {
          if (memo) { memo[key] = true; }
          return true;
        }
      }

      if (memo) { memo[key] = false; }
      return false;
    }

    // Exact check: enumerate a non-dragon discard that leaves:
    // - A: 4 melds + 1 dragon, OR
    // - B: 6 pairs + 1 dragon.
    const discardCandidates = hand.filter(function keep(tile) {
      return tile && !tile.isDragon;
    });

    for (let i = 0; i < discardCandidates.length; i += 1) {
      const discardTile = discardCandidates[i];

      let removed = false;
      const afterDiscard = hand.filter(function keep(tile) {
        if (!removed && tile.uid === discardTile.uid) {
          removed = true;
          return false;
        }
        return true;
      });

      const dragonsAfterDiscard = afterDiscard.filter(function pick(tile) { return tile.isDragon; }).length;
      if (dragonsAfterDiscard <= 0) {
        continue;
      }

      // Reserve 1 dragon as the "single dragon" after discarding the trash.
      const dragonsForSolve = dragonsAfterDiscard - 1;
      const nonDragons = afterDiscard.filter(function pick(tile) { return !tile.isDragon; });
      const counts = buildTileCounts(nonDragons);

      // A) 4 melds + 1 dragon
      if (canFormMeldsWithDragons(Object.assign({}, counts), dragonsForSolve, 4, {})) {
        return { canPao: true, discardTile: discardTile };
      }

      // B) 6 pairs + 1 dragon
      if (canFormPairsWithDragons(Object.assign({}, counts), dragonsForSolve, 6, {})) {
        return { canPao: true, discardTile: discardTile };
      }
    }

    return { canPao: false, discardTile: null };
  }

  /**
   * Pao-dragon condition when player already has exposed melds.
   * Rule 8.5.1: after draw, total melds (including exposed) already equals 4, and the remaining 2 tiles are
   * exactly 1 dragon + 1 trash (non-dragon). Player can discard the trash to enter pao-dragon state.
   *
   * This implementation is exact (backtracking on meld formation) and reuses the meld solver.
   *
   * @param {Array<{id:string,isDragon?:boolean,uid?:string,source?:string|null}>} tiles
   * @param {Array<{type?:string,tiles?:Array<{id:string}>}>} exposed
   * @returns {{canPao:boolean, discardTile: {id:string,uid:string,isDragon:boolean,source?:string|null}|null}}
   */
  function checkPaoDragonConditionWithExposed(tiles, exposed) {
    const hand = normalizeTiles(tiles);
    const exposedCount = countExposedMelds(exposed);
    const meldsNeeded = 4 - exposedCount;

    if (meldsNeeded < 0) {
      return { canPao: false, discardTile: null };
    }

    const dragonCount = hand.filter(function pick(tile) { return tile.isDragon; }).length;
    if (dragonCount === 0) {
      return { canPao: false, discardTile: null };
    }

    // For a turn right after draw, concealed size should match remaining meld requirement.
    // If not, still attempt (we only need a robust predicate for UI).
    const expectedSize = meldsNeeded * 3 + 2;
    if (hand.length !== expectedSize) {
      // fall through; no early return
    }

    const discardCandidates = hand.filter(function keep(tile) {
      return !tile.isDragon;
    });

    for (let i = 0; i < discardCandidates.length; i += 1) {
      const discardTile = discardCandidates[i];

      let removed = false;
      const afterDiscard = hand.filter(function keep(tile) {
        if (!removed && tile.uid === discardTile.uid) {
          removed = true;
          return false;
        }
        return true;
      });

      const dragonsAfterDiscard = afterDiscard.filter(function pick(tile) { return tile.isDragon; }).length;
      if (dragonsAfterDiscard <= 0) {
        continue;
      }

      // Reserve 1 dragon as the "single dragon" that remains after discarding the trash.
      const dragonsForMelds = dragonsAfterDiscard - 1;
      const nonDragonsForMelds = afterDiscard.filter(function pick(tile) { return !tile.isDragon; });
      const counts = buildTileCounts(nonDragonsForMelds);

      if (canFormMeldsWithDragons(counts, dragonsForMelds, meldsNeeded, {})) {
        return { canPao: true, discardTile: discardTile };
      }
    }

    return { canPao: false, discardTile: null };
  }

  /**
   * Rule 6.4 design: enumerate ready-hand plans after discarding one tile.
   */
  function calcReadyHandPlans(tiles, dragonTileValue) {
    const hand = normalizeTiles(tiles);
    const plans = [];
    const seenDiscardIds = new Set();

    const discardCandidates = hand.filter(function keep(tile) {
      return !tile.isDragon;
    });

    for (let i = 0; i < discardCandidates.length; i += 1) {
      const discardTile = discardCandidates[i];
      if (seenDiscardIds.has(discardTile.id)) {
        continue;
      }
      seenDiscardIds.add(discardTile.id);

      let removed = false;
      const remaining = hand.filter(function keep(tile) {
        if (!removed && tile.uid === discardTile.uid) {
          removed = true;
          return false;
        }
        return true;
      });

      const waitingTiles = [];
      let firstWinType = 'NONE';
      for (let j = 0; j < ALL_TILE_IDS.length; j += 1) {
        const waitId = ALL_TILE_IDS[j];
        const hypothetical = remaining.concat([{
          id: waitId,
          isDragon: waitId === dragonTileValue,
          uid: '__hypo__' + waitId,
          source: 'WALL'
        }]);

        const win = checkWinPattern(hypothetical);
        if (win.valid) {
          waitingTiles.push(waitId);
          if (firstWinType === 'NONE') {
            firstWinType = win.type;
          }
        }
      }

      if (waitingTiles.length > 0) {
        plans.push({
          discardTile: discardTile,
          waitingTiles: waitingTiles,
          handType: firstWinType,
          waitCount: waitingTiles.length
        });
      }
    }

    return plans;
  }

  /**
   * Ready-hand planning when player already has exposed melds.
   * We only consider NORMAL wins in this path.
   *
   * @param {Array<{id:string,isDragon?:boolean,uid?:string,source?:string|null}>} tiles
   * @param {Array<{type?:string,tiles?:Array<{id:string}>}>} exposed
   * @param {string} dragonTileValue
   */
  function calcReadyHandPlansWithExposed(tiles, exposed, dragonTileValue) {
    const hand = normalizeTiles(tiles);
    const plans = [];
    const seenDiscardIds = new Set();

    const discardCandidates = hand.filter(function keep(tile) {
      return !tile.isDragon;
    });

    for (let i = 0; i < discardCandidates.length; i += 1) {
      const discardTile = discardCandidates[i];
      if (seenDiscardIds.has(discardTile.id)) {
        continue;
      }
      seenDiscardIds.add(discardTile.id);

      let removed = false;
      const remaining = hand.filter(function keep(tile) {
        if (!removed && tile.uid === discardTile.uid) {
          removed = true;
          return false;
        }
        return true;
      });

      const waitingTiles = [];
      let firstWinType = 'NONE';
      for (let j = 0; j < ALL_TILE_IDS.length; j += 1) {
        const waitId = ALL_TILE_IDS[j];
        const hypothetical = remaining.concat([{
          id: waitId,
          isDragon: waitId === dragonTileValue,
          uid: '__hypo__' + waitId,
          source: 'WALL'
        }]);

        const win = checkWinPatternWithExposed(hypothetical, exposed || []);
        if (win.valid) {
          waitingTiles.push(waitId);
          if (firstWinType === 'NONE') {
            firstWinType = win.type;
          }
        }
      }

      if (waitingTiles.length > 0) {
        plans.push({
          discardTile: discardTile,
          waitingTiles: waitingTiles,
          handType: firstWinType,
          waitCount: waitingTiles.length
        });
      }
    }

    return plans;
  }

  /**
   * Enumerate all currently valid hand forms for this hand.
   * Useful for AI or settlement diagnostics.
   */
  function enumerateWinForms(tiles) {
    const hand = normalizeTiles(tiles);
    const forms = [];

    const normal = checkNormal(hand);
    if (normal.valid) {
      forms.push({ type: 'NORMAL' });
    }

    const seven = checkSevenPairs(hand);
    if (seven.valid) {
      forms.push({ type: seven.type });
    }

    const thirteen = checkThirteenNotFit(hand);
    if (thirteen.valid) {
      forms.push({ type: thirteen.type, isSevenWinds: !!thirteen.isSevenWinds });
      if (thirteen.isSevenWinds) {
        forms.push({ type: 'SEVEN_WINDS' });
      }
    }

    return forms;
  }

  /**
   * Rule 8 scoring fan calculator.
   *
   * @param {{
   *   tiles:Array<{id:string,isDragon?:boolean,uid?:string,source?:string|null}>,
   *   dealerStreak?:number,
   *   isPaoDragonWin?:boolean
   * }} options
   * @returns {{
   *   valid:boolean,
   *   handType:string,
   *   isSevenWinds:boolean,
   *   dragonCount:number,
   *   dragonBonus:number,
   *   dealerStreak:number,
   *   specialFan:number,
   *   baseFan:number,
   *   finalFan:number,
   *   paoMultiplier:number
   * }}
   */
  function calculateFan(options) {
    const payload = options || {};
    const hand = normalizeTiles(payload.tiles);
    const dealerStreak = Number.isFinite(payload.dealerStreak) ? payload.dealerStreak : 0;
    const isPaoDragonWin = !!payload.isPaoDragonWin;
    const win = checkWinPattern(hand);

    if (!win.valid) {
      return {
        valid: false,
        handType: 'NONE',
        isSevenWinds: false,
        dragonCount: hand.filter(function pick(tile) { return tile.isDragon; }).length,
        dragonBonus: 0,
        dealerStreak: dealerStreak,
        specialFan: 0,
        baseFan: 0,
        finalFan: 0,
        paoMultiplier: 1
      };
    }

    const dragonCount = hand.filter(function pick(tile) { return tile.isDragon; }).length;
    const dragonBonus = dragonCount > 0 ? dragonCount : 2;

    let specialFan = 0;
    if (win.type === 'SEVEN_PAIRS') {
      specialFan += 1;
    } else if (win.type === 'CLEAN_SEVEN_PAIRS') {
      specialFan += 2;
    } else if (win.type === 'THIRTEEN_NOT_FIT') {
      specialFan += 1;
      if (win.isSevenWinds) {
        specialFan += 1;
      }
    }

    const baseFan = 1 + dragonBonus + dealerStreak + specialFan;
    const paoMultiplier = isPaoDragonWin ? 2 : 1;
    const finalFan = baseFan * paoMultiplier;

    return {
      valid: true,
      handType: win.type,
      isSevenWinds: !!win.isSevenWinds,
      dragonCount: dragonCount,
      dragonBonus: dragonBonus,
      dealerStreak: dealerStreak,
      specialFan: specialFan,
      baseFan: baseFan,
      finalFan: finalFan,
      paoMultiplier: paoMultiplier
    };
  }

  /**
   * Dragon substitution expansion for normal-hand path.
   * Rule 3.4: dragon tile can substitute any tile value.
   */
  function expandDragonTiles(tiles) {
    const hand = normalizeTiles(tiles);
    const dragons = hand.filter(function pick(tile) { return tile.isDragon; });
    const nonDragons = hand.filter(function pick(tile) { return !tile.isDragon; });

    const locked = extractCompleteMelds(nonDragons);
    const gaps = analyzeGaps(locked.remaining);

    const availableDragons = dragons.slice();
    const filledMelds = locked.melds.slice();
    const usedUids = new Set();
    const gapQueue = gaps.kanchan.concat(gaps.sequential, gaps.pairGaps);

    for (let i = 0; i < gapQueue.length; i += 1) {
      if (!availableDragons.length || filledMelds.length >= 4) {
        break;
      }
      const gap = gapQueue[i];
      const dragon = availableDragons.shift();
      filledMelds.push({
        type: 'DRAGON_FILLED',
        tiles: gap.tiles.concat([{
          id: dragon.id,
          isDragon: true,
          uid: dragon.uid,
          source: dragon.source,
          representsId: gap.missingId
        }])
      });
      for (let g = 0; g < gap.tiles.length; g += 1) {
        usedUids.add(gap.tiles[g].uid);
      }
    }

    const leftovers = locked.remaining.filter(function keep(tile) {
      return !usedUids.has(tile.uid);
    });

    const results = [];
    if (filledMelds.length === 4 && availableDragons.length > 0 && leftovers.length > 0) {
      for (let i = 0; i < leftovers.length; i += 1) {
        const single = leftovers[i];
        results.push({
          melds: filledMelds.slice(),
          pair: [single, availableDragons[0]],
          remaining: leftovers.filter(function keep(tile) {
            return tile.uid !== single.uid;
          }),
          meldCount: filledMelds.length
        });
      }
    } else {
      results.push({
        melds: filledMelds.slice(),
        pair: null,
        remaining: leftovers.concat(availableDragons),
        meldCount: filledMelds.length
      });
    }

    return results;
  }

  function extractCompleteMelds(nonDragons) {
    const tiles = normalizeTiles(nonDragons);
    const melds = [];
    const groups = {};
    const usedUids = new Set();

    for (let i = 0; i < tiles.length; i += 1) {
      const tile = tiles[i];
      if (!groups[tile.id]) {
        groups[tile.id] = [];
      }
      groups[tile.id].push(tile);
    }

    const ids = Object.keys(groups);
    for (let i = 0; i < ids.length; i += 1) {
      const group = groups[ids[i]];
      if (group.length >= 3) {
        const triplet = group.slice(0, 3);
        melds.push({ type: 'TRIPLET', tiles: triplet });
        for (let t = 0; t < triplet.length; t += 1) {
          usedUids.add(triplet[t].uid);
        }
      }
    }

    for (let s = 0; s < SEQUENCE_SUITS.length; s += 1) {
      const suit = SEQUENCE_SUITS[s];
      const avail = tiles
        .filter(function keep(tile) {
          return tileSuit(tile.id) === suit && !usedUids.has(tile.uid);
        })
        .sort(function asc(a, b) {
          return tileNumValue(a.id) - tileNumValue(b.id);
        });

      let found = true;
      while (found && avail.length >= 3) {
        found = false;
        for (let i = 0; i < avail.length; i += 1) {
          const first = avail[i];
          const firstValue = tileNumValue(first.id);
          let i1 = -1;
          let i2 = -1;
          for (let j = i + 1; j < avail.length; j += 1) {
            const v = tileNumValue(avail[j].id);
            if (i1 < 0 && v === firstValue + 1) {
              i1 = j;
              continue;
            }
            if (i2 < 0 && v === firstValue + 2) {
              i2 = j;
            }
          }
          if (i1 >= 0 && i2 >= 0) {
            const trio = [avail[i], avail[i1], avail[i2]];
            melds.push({ type: 'SEQUENCE', tiles: trio });
            usedUids.add(avail[i].uid);
            usedUids.add(avail[i1].uid);
            usedUids.add(avail[i2].uid);
            const next = [];
            for (let k = 0; k < avail.length; k += 1) {
              if (k !== i && k !== i1 && k !== i2) {
                next.push(avail[k]);
              }
            }
            while (avail.length) {
              avail.pop();
            }
            for (let k = 0; k < next.length; k += 1) {
              avail.push(next[k]);
            }
            found = true;
            break;
          }
        }
      }
    }

    return {
      melds: melds,
      remaining: tiles.filter(function keep(tile) {
        return !usedUids.has(tile.uid);
      })
    };
  }

  function analyzeGaps(tiles) {
    const normalized = normalizeTiles(tiles);
    const sequential = [];
    const kanchan = [];
    const pairGaps = [];
    const usedUids = new Set();
    const groups = {};

    for (let i = 0; i < normalized.length; i += 1) {
      const tile = normalized[i];
      if (!groups[tile.id]) {
        groups[tile.id] = [];
      }
      groups[tile.id].push(tile);
    }

    const ids = Object.keys(groups);
    for (let i = 0; i < ids.length; i += 1) {
      const group = groups[ids[i]];
      if (group.length === 2) {
        pairGaps.push({ tiles: group.slice(), missingId: group[0].id });
        usedUids.add(group[0].uid);
        usedUids.add(group[1].uid);
      }
    }

    for (let s = 0; s < SEQUENCE_SUITS.length; s += 1) {
      const suit = SEQUENCE_SUITS[s];
      const suitTiles = normalized
        .filter(function keep(tile) {
          return tileSuit(tile.id) === suit && !usedUids.has(tile.uid);
        })
        .sort(function asc(a, b) {
          return tileNumValue(a.id) - tileNumValue(b.id);
        });

      for (let i = 0; i < suitTiles.length; i += 1) {
        const tile = suitTiles[i];
        if (usedUids.has(tile.uid)) {
          continue;
        }
        const value = tileNumValue(tile.id);

        let next = null;
        for (let j = i + 1; j < suitTiles.length; j += 1) {
          if (!usedUids.has(suitTiles[j].uid) && tileNumValue(suitTiles[j].id) === value + 1) {
            next = suitTiles[j];
            break;
          }
        }
        if (next) {
          if (value - 1 >= 1) {
            sequential.push({ tiles: [tile, next], missingId: String(value - 1) + suit });
          }
          if (value + 2 <= 9) {
            sequential.push({ tiles: [tile, next], missingId: String(value + 2) + suit });
          }
          usedUids.add(tile.uid);
          usedUids.add(next.uid);
          continue;
        }

        let skip = null;
        for (let j = i + 1; j < suitTiles.length; j += 1) {
          if (!usedUids.has(suitTiles[j].uid) && tileNumValue(suitTiles[j].id) === value + 2) {
            skip = suitTiles[j];
            break;
          }
        }
        if (skip) {
          kanchan.push({ tiles: [tile, skip], missingId: String(value + 1) + suit });
          usedUids.add(tile.uid);
          usedUids.add(skip.uid);
        }
      }
    }

    return {
      sequential: sequential,
      kanchan: kanchan,
      pairGaps: pairGaps
    };
  }

  function createWinChecker() {
    return Object.freeze({
      checkWinPattern: checkWinPattern,
      checkWinPatternWithExposed: checkWinPatternWithExposed,
      checkNormal: checkNormal,
      checkNormalWithRemaining: checkNormalWithRemaining,
      checkSevenPairs: checkSevenPairs,
      checkCleanSevenPairs: checkCleanSevenPairs,
      checkThirteenNotFit: checkThirteenNotFit,
      checkPaoDragonCondition: checkPaoDragonCondition,
      checkPaoDragonConditionWithExposed: checkPaoDragonConditionWithExposed,
      calcReadyHandPlans: calcReadyHandPlans,
      calcReadyHandPlansWithExposed: calcReadyHandPlansWithExposed,
      enumerateWinForms: enumerateWinForms,
      calculateFan: calculateFan
    });
  }

  function WinChecker() {}

  WinChecker.prototype.checkWinPattern = function checkWinPatternMethod(tiles) {
    return checkWinPattern(tiles);
  };
  WinChecker.prototype.checkWinPatternWithExposed = function checkWinPatternWithExposedMethod(tiles, exposed) {
    return checkWinPatternWithExposed(tiles, exposed);
  };
  WinChecker.prototype.checkNormal = function checkNormalMethod(tiles) {
    return checkNormal(tiles);
  };
  WinChecker.prototype.checkNormalWithRemaining = function checkNormalWithRemainingMethod(tiles) {
    return checkNormalWithRemaining(tiles);
  };
  WinChecker.prototype.checkSevenPairs = function checkSevenPairsMethod(tiles) {
    return checkSevenPairs(tiles);
  };
  WinChecker.prototype.checkCleanSevenPairs = function checkCleanSevenPairsMethod(tiles) {
    return checkCleanSevenPairs(tiles);
  };
  WinChecker.prototype.checkThirteenNotFit = function checkThirteenNotFitMethod(tiles) {
    return checkThirteenNotFit(tiles);
  };
  WinChecker.prototype.checkPaoDragonCondition = function checkPaoDragonConditionMethod(tiles) {
    return checkPaoDragonCondition(tiles);
  };
  WinChecker.prototype.checkPaoDragonConditionWithExposed = function checkPaoDragonConditionWithExposedMethod(tiles, exposed) {
    return checkPaoDragonConditionWithExposed(tiles, exposed);
  };
  WinChecker.prototype.calcReadyHandPlans = function calcReadyHandPlansMethod(tiles, dragonTileValue) {
    return calcReadyHandPlans(tiles, dragonTileValue);
  };
  WinChecker.prototype.calcReadyHandPlansWithExposed = function calcReadyHandPlansWithExposedMethod(tiles, exposed, dragonTileValue) {
    return calcReadyHandPlansWithExposed(tiles, exposed, dragonTileValue);
  };
  WinChecker.prototype.enumerateWinForms = function enumerateWinFormsMethod(tiles) {
    return enumerateWinForms(tiles);
  };
  WinChecker.prototype.calculateFan = function calculateFanMethod(options) {
    return calculateFan(options);
  };

  return Object.freeze({
    ALL_TILE_IDS: ALL_TILE_IDS,
    HONOR_IDS: HONOR_IDS,
    checkWinPattern: checkWinPattern,
    checkWinPatternWithExposed: checkWinPatternWithExposed,
    checkNormal: checkNormal,
    checkNormalWithRemaining: checkNormalWithRemaining,
    checkSevenPairs: checkSevenPairs,
    checkCleanSevenPairs: checkCleanSevenPairs,
    checkThirteenNotFit: checkThirteenNotFit,
    checkPaoDragonCondition: checkPaoDragonCondition,
    checkPaoDragonConditionWithExposed: checkPaoDragonConditionWithExposed,
    calcReadyHandPlans: calcReadyHandPlans,
    calcReadyHandPlansWithExposed: calcReadyHandPlansWithExposed,
    enumerateWinForms: enumerateWinForms,
    calculateFan: calculateFan,
    expandDragonTiles: expandDragonTiles,
    extractCompleteMelds: extractCompleteMelds,
    analyzeGaps: analyzeGaps,
    tileSuit: tileSuit,
    tileNumValue: tileNumValue,
    createWinChecker: createWinChecker,
    WinChecker: WinChecker
  });
});
