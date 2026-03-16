/**
 * Pure shuffle/deck/wall utilities.
 * No game-engine or rule dependencies.
 */
(function attachShuffleUtils(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const api = factory();
  root.MahjongUtils = root.MahjongUtils || {};
  root.MahjongUtils.Shuffle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function shuffleUtilsFactory() {
  'use strict';

  const ALL_TILE_IDS = Object.freeze([
    '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
    '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
    '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
    'ew', 'sw', 'ww', 'nw',
    'rd', 'gd', 'wd'
  ]);

  /**
   * @param {string} id
   * @returns {{suit: string, rank: number|string}}
   */
  function parseTileId(id) {
    const suit = id.slice(-1);
    if (suit === 'm' || suit === 'p' || suit === 's') {
      return { suit: suit, rank: parseInt(id.charAt(0), 10) };
    }
    return { suit: suit, rank: id };
  }

  /**
   * Convert mixed seed input into a uint32.
   * @param {number|string|bigint|boolean|null|undefined} seed
   * @returns {number|null}
   */
  function normalizeSeed(seed) {
    if (seed === null || typeof seed === 'undefined') {
      return null;
    }

    if (typeof seed === 'number') {
      if (!Number.isFinite(seed)) {
        throw new Error('Seed must be a finite number.');
      }
      return (seed >>> 0);
    }

    if (typeof seed === 'bigint') {
      return Number(seed & 0xffffffffn);
    }

    const text = String(seed);
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0);
  }

  /**
   * Create a deterministic RNG in [0,1).
   * If seed is null/undefined, falls back to Math.random.
   * @param {number|string|bigint|boolean|null|undefined} seed
   * @returns {() => number}
   */
  function createSeededRandom(seed) {
    const normalized = normalizeSeed(seed);
    if (normalized === null) {
      return Math.random;
    }

    let state = normalized >>> 0;
    return function nextRandom() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Create a full 136-tile deck.
   * @param {{tileIds?: string[], copiesPerTile?: number}} [options]
   * @returns {{id: string, suit: string, rank: number|string, isDragon: boolean, uid: string, source: null}[]}
   */
  function createTileDeck(options) {
    const payload = options || {};
    const tileIds = Array.isArray(payload.tileIds) && payload.tileIds.length > 0
      ? payload.tileIds.slice()
      : ALL_TILE_IDS.slice();
    const copiesPerTile = Number.isInteger(payload.copiesPerTile) && payload.copiesPerTile > 0
      ? payload.copiesPerTile
      : 4;
    const deck = [];

    for (let i = 0; i < tileIds.length; i += 1) {
      const id = tileIds[i];
      if (typeof id !== 'string' || id.length < 2) {
        throw new Error('Invalid tile id at index ' + i + ': ' + String(id));
      }
      const parsed = parseTileId(id);
      for (let copy = 0; copy < copiesPerTile; copy += 1) {
        deck.push({
          id: id,
          suit: parsed.suit,
          rank: parsed.rank,
          isDragon: false,
          uid: id + '_' + copy,
          source: null
        });
      }
    }

    return deck;
  }

  /**
   * Fisher-Yates shuffle (pure: returns a new array).
   * @template T
   * @param {T[]} input
   * @param {{seed?: number|string|bigint|boolean|null, random?: () => number}} [options]
   * @returns {T[]}
   */
  function fisherYatesShuffle(input, options) {
    if (!Array.isArray(input)) {
      throw new Error('fisherYatesShuffle expects an array.');
    }

    const payload = options || {};
    const random = typeof payload.random === 'function'
      ? payload.random
      : createSeededRandom(payload.seed);
    const out = input.slice();

    for (let i = out.length - 1; i > 0; i -= 1) {
      const rand = random();
      if (typeof rand !== 'number' || rand < 0 || rand >= 1) {
        throw new Error('Random function must return a number in [0, 1).');
      }
      const j = Math.floor(rand * (i + 1));
      const temp = out[i];
      out[i] = out[j];
      out[j] = temp;
    }

    return out;
  }

  /**
   * Convert a flat deck into wall piles.
   * @param {Object[]} deck
   * @returns {{index: number, tiles: Object[], isSkipped: boolean, topTaken: boolean, bottomTaken: boolean}[]}
   */
  function createWallPiles(deck) {
    if (!Array.isArray(deck)) {
      throw new Error('createWallPiles expects an array.');
    }
    if (deck.length % 2 !== 0) {
      throw new Error('Wall requires an even number of tiles, got ' + deck.length + '.');
    }

    const piles = [];
    for (let i = 0; i < deck.length; i += 2) {
      piles.push({
        index: i / 2,
        tiles: [deck[i], deck[i + 1]],
        isSkipped: false,
        topTaken: false,
        bottomTaken: false
      });
    }

    return piles;
  }

  /**
   * Build wall snapshot object.
   * @param {Object[]} deck
   * @param {{skipIndex?: number, currentDrawIndex?: number, reserveEndIndex?: number}} [options]
   * @returns {{piles: Object[], skipIndex: number, currentDrawIndex: number, reserveEndIndex: number, remainingCount: number}}
   */
  function createWall(deck, options) {
    const payload = options || {};
    const piles = createWallPiles(deck);
    const pileCount = piles.length;
    const skipIndex = Number.isInteger(payload.skipIndex) && payload.skipIndex >= 0 && payload.skipIndex < pileCount
      ? payload.skipIndex
      : -1;

    if (skipIndex >= 0) {
      piles[skipIndex].isSkipped = true;
    }

    const currentDrawIndex = Number.isInteger(payload.currentDrawIndex)
      ? payload.currentDrawIndex
      : 0;
    const reserveEndIndex = Number.isInteger(payload.reserveEndIndex)
      ? payload.reserveEndIndex
      : (pileCount - 1);

    const remainingCount = piles.reduce(function countRemaining(total, pile) {
      if (pile.isSkipped) {
        return total;
      }
      return total + pile.tiles.length;
    }, 0);

    return {
      piles: piles,
      skipIndex: skipIndex,
      currentDrawIndex: currentDrawIndex,
      reserveEndIndex: reserveEndIndex,
      remainingCount: remainingCount
    };
  }

  /**
   * One-shot helper:
   * 1) create 136-tile deck
   * 2) shuffle with Fisher-Yates (supports seed)
   * 3) build wall snapshot (2 tiles per pile by default)
   * @param {{
   *   seed?: number|string|bigint|boolean|null,
   *   random?: () => number,
   *   deckOptions?: {tileIds?: string[], copiesPerTile?: number},
   *   wallOptions?: {skipIndex?: number, currentDrawIndex?: number, reserveEndIndex?: number}
   * }} [options]
   * @returns {{deck: Object[], shuffledDeck: Object[], wall: Object}}
   */
  function buildShuffledWall(options) {
    const payload = options || {};
    const deck = createTileDeck(payload.deckOptions);
    const shuffledDeck = fisherYatesShuffle(deck, payload);
    const wall = createWall(shuffledDeck, payload.wallOptions);
    return {
      deck: deck,
      shuffledDeck: shuffledDeck,
      wall: wall
    };
  }

  return Object.freeze({
    ALL_TILE_IDS: ALL_TILE_IDS,
    normalizeSeed: normalizeSeed,
    createSeededRandom: createSeededRandom,
    createTileDeck: createTileDeck,
    fisherYatesShuffle: fisherYatesShuffle,
    createWallPiles: createWallPiles,
    createWall: createWall,
    buildShuffledWall: buildShuffledWall
  });
});
