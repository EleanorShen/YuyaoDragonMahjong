/**
 * Pure tile data model.
 * No engine/rules/ui dependencies.
 */
(function attachTileModel(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const api = factory();
  root.MahjongModel = root.MahjongModel || {};
  root.MahjongModel.Tile = api;
  root.MahjongModel.Suit = api.Suit;
  root.MahjongModel.TileSource = api.TileSource;
})(typeof globalThis !== 'undefined' ? globalThis : this, function tileModelFactory() {
  'use strict';

  /**
   * Tile suit enum.
   * @readonly
   * @enum {string}
   */
  const Suit = Object.freeze({
    MAN: 'm',
    PIN: 'p',
    SOU: 's',
    WIND: 'w',
    DRAGON: 'd'
  });

  /**
   * Tile source enum.
   * @readonly
   * @enum {string}
   */
  const TileSource = Object.freeze({
    WALL: 'WALL',
    KONG_END: 'KONG_END'
  });

  /**
   * Fixed tile ids (34 kinds).
   * @type {readonly string[]}
   */
  const ALL_TILE_IDS = Object.freeze([
    '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
    '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
    '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
    'ew', 'sw', 'ww', 'nw',
    'rd', 'gd', 'wd'
  ]);

  /**
   * @typedef {'WALL'|'KONG_END'|null} TileSourceType
   */

  /**
   * @typedef {Object} Tile
   * @property {string} id - Tile id, e.g. "5m" or "rd".
   * @property {string} suit - Suit code: m/p/s/w/d.
   * @property {number|string} rank - Numeric rank for m/p/s, or id for honor tiles.
   * @property {boolean} isDragon - Whether this tile is dragon (wild) in current round.
   * @property {string} uid - Global unique tile id, e.g. "5m_3".
   * @property {TileSourceType} source - Current draw source for this turn only.
   */

  /**
   * @param {string} id
   * @returns {boolean}
   */
  function isValidTileId(id) {
    return typeof id === 'string' && ALL_TILE_IDS.indexOf(id) >= 0;
  }

  /**
   * @param {string} id
   * @returns {{suit: string, rank: number|string}}
   */
  function parseTileId(id) {
    if (!isValidTileId(id)) {
      throw new Error('Invalid tile id: ' + String(id));
    }

    const suit = id.slice(-1);
    if (suit === Suit.MAN || suit === Suit.PIN || suit === Suit.SOU) {
      return { suit: suit, rank: parseInt(id.charAt(0), 10) };
    }
    return { suit: suit, rank: id };
  }

  /**
   * @param {{id: string, uid?: string, isDragon?: boolean, source?: TileSourceType}} input
   * @returns {Tile}
   */
  function createTile(input) {
    const payload = input || {};
    const parsed = parseTileId(payload.id);
    const isDragon = typeof payload.isDragon === 'boolean'
      ? payload.isDragon
      : !!(payload.flags && payload.flags.isDragon);
    const source = payload.source === TileSource.WALL || payload.source === TileSource.KONG_END
      ? payload.source
      : null;

    return {
      id: payload.id,
      suit: parsed.suit,
      rank: parsed.rank,
      isDragon: isDragon,
      uid: typeof payload.uid === 'string' && payload.uid.length > 0 ? payload.uid : payload.id + '_0',
      source: source
    };
  }

  /**
   * @param {Tile} tile
   * @returns {Tile}
   */
  function cloneTile(tile) {
    return createTile({
      id: tile.id,
      uid: tile.uid,
      isDragon: !!tile.isDragon,
      source: tile.source
    });
  }

  /**
   * @param {Tile[]} tiles
   * @returns {Tile[]}
   */
  function cloneTiles(tiles) {
    if (!Array.isArray(tiles)) {
      return [];
    }
    return tiles.map(cloneTile);
  }

  /**
   * @param {Tile} tile
   * @returns {{id: string, uid: string, isDragon: boolean, source: TileSourceType}}
   */
  function serializeTile(tile) {
    return {
      id: tile.id,
      uid: tile.uid,
      isDragon: !!tile.isDragon,
      source: tile.source === TileSource.WALL || tile.source === TileSource.KONG_END ? tile.source : null
    };
  }

  /**
   * @param {{id: string, uid?: string, isDragon?: boolean, source?: TileSourceType}} raw
   * @returns {Tile}
   */
  function deserializeTile(raw) {
    return createTile(raw);
  }

  /**
   * Compare full identity.
   * @param {Tile} a
   * @param {Tile} b
   * @returns {boolean}
   */
  function isSameTile(a, b) {
    if (!a || !b) {
      return false;
    }
    return a.id === b.id
      && a.uid === b.uid
      && !!a.isDragon === !!b.isDragon
      && a.source === b.source;
  }

  /**
   * Compare tile value only.
   * @param {Tile} a
   * @param {Tile} b
   * @returns {boolean}
   */
  function isSameTileValue(a, b) {
    if (!a || !b) {
      return false;
    }
    return a.id === b.id;
  }

  /**
   * @param {Tile} a
   * @param {Tile} b
   * @returns {number}
   */
  function compareTiles(a, b) {
    const aId = a && a.id ? a.id : '';
    const bId = b && b.id ? b.id : '';
    if (aId < bId) {
      return -1;
    }
    if (aId > bId) {
      return 1;
    }

    const aUid = a && a.uid ? a.uid : '';
    const bUid = b && b.uid ? b.uid : '';
    if (aUid < bUid) {
      return -1;
    }
    if (aUid > bUid) {
      return 1;
    }
    return 0;
  }

  return Object.freeze({
    Suit: Suit,
    TileSource: TileSource,
    ALL_TILE_IDS: ALL_TILE_IDS,
    isValidTileId: isValidTileId,
    parseTileId: parseTileId,
    createTile: createTile,
    cloneTile: cloneTile,
    cloneTiles: cloneTiles,
    serializeTile: serializeTile,
    deserializeTile: deserializeTile,
    isSameTile: isSameTile,
    isSameTileValue: isSameTileValue,
    compareTiles: compareTiles
  });
});
