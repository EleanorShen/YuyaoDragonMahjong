/**
 * Pure player data model.
 * No engine/rules/ui dependencies.
 */
(function attachPlayerModel(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const api = factory();
  root.MahjongModel = root.MahjongModel || {};
  root.MahjongModel.Player = api;
  root.MahjongModel.Seat = api.Seat;
  root.MahjongModel.MeldType = api.MeldType;
  root.MahjongModel.KongType = api.KongType;
})(typeof globalThis !== 'undefined' ? globalThis : this, function playerModelFactory() {
  'use strict';

  /**
   * Player seat enum.
   * @readonly
   * @enum {string}
   */
  const Seat = Object.freeze({
    BOTTOM: 'bottom',
    RIGHT: 'right',
    TOP: 'top',
    LEFT: 'left'
  });

  /**
   * Exposed meld type enum.
   * @readonly
   * @enum {string}
   */
  const MeldType = Object.freeze({
    PONG: 'PONG',
    KONG: 'KONG'
  });

  /**
   * Kong subtype enum.
   * @readonly
   * @enum {string}
   */
  const KongType = Object.freeze({
    STEAL_KONG: 'STEAL_KONG',
    BRIGHT_KONG: 'BRIGHT_KONG',
    ADDED_KONG: 'ADDED_KONG'
  });

  /**
   * @typedef {'STEAL_KONG'|'BRIGHT_KONG'|'ADDED_KONG'|null} KongTypeValue
   */

  /**
   * @typedef {Object} ExposedMeld
   * @property {'PONG'|'KONG'} type - Meld category.
   * @property {KongTypeValue} kongType - Kong subtype, only valid when type is "KONG".
   * @property {Tile[]} tiles - Exposed tiles (3 or 4 items).
   * @property {string|null} fromPlayer - Source player id for pong/steal-kong.
   */

  /**
   * @typedef {Object} PlayerHand
   * @property {string} playerId - Owner player id.
   * @property {Tile[]} tiles - Concealed hand tiles (usually 13 or 14).
   * @property {ExposedMeld[]} exposed - Exposed melds.
   * @property {Tile[]} river - Discard pile in order.
   * @property {boolean} isDealer - Whether this player is dealer.
   * @property {boolean} isReadyHand - Whether this player is in ready hand status.
   * @property {string[]|null} waitingTiles - Waiting tile ids if ready hand, otherwise null.
   * @property {boolean} isPaoDragon - Whether this player is in pao-dragon status.
   */

  /**
   * @typedef {Object} PlayerScore
   * @property {string} playerId - Owner player id.
   * @property {string} name - Display name.
   * @property {number} score - Current score.
   * @property {boolean} isDealer - Dealer flag snapshot for score board.
   * @property {number} dealerStreak - Current dealer streak.
   * @property {number} totalWins - Total wins.
   * @property {number} totalLosses - Total losses.
   */

  /**
   * @typedef {Object} Player
   * @property {string} id - Player id.
   * @property {string} name - Player name.
   * @property {'bottom'|'right'|'top'|'left'} seat - Seat on table.
   * @property {boolean} isHuman - Human or AI.
   * @property {PlayerHand} hand - Hand data.
   * @property {PlayerScore} score - Score data.
   */

  /**
   * @param {*} value
   * @returns {*}
   */
  function deepClone(value) {
    if (Array.isArray(value)) {
      return value.map(deepClone);
    }
    if (!value || typeof value !== 'object') {
      return value;
    }
    const out = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      out[keys[i]] = deepClone(value[keys[i]]);
    }
    return out;
  }

  /**
   * @param {ExposedMeld} meld
   * @returns {ExposedMeld}
   */
  function cloneExposedMeld(meld) {
    return {
      type: meld.type === MeldType.KONG ? MeldType.KONG : MeldType.PONG,
      kongType: meld.kongType === KongType.STEAL_KONG || meld.kongType === KongType.BRIGHT_KONG || meld.kongType === KongType.ADDED_KONG
        ? meld.kongType
        : null,
      tiles: Array.isArray(meld.tiles) ? deepClone(meld.tiles) : [],
      fromPlayer: typeof meld.fromPlayer === 'string' ? meld.fromPlayer : null
    };
  }

  /**
   * @param {{playerId: string, tiles?: Tile[], exposed?: ExposedMeld[], river?: Tile[], isDealer?: boolean, isReadyHand?: boolean, waitingTiles?: string[]|null, isPaoDragon?: boolean}} input
   * @returns {PlayerHand}
   */
  function createPlayerHand(input) {
    const payload = input || {};
    return {
      playerId: payload.playerId,
      tiles: Array.isArray(payload.tiles) ? deepClone(payload.tiles) : [],
      exposed: Array.isArray(payload.exposed) ? payload.exposed.map(cloneExposedMeld) : [],
      river: Array.isArray(payload.river) ? deepClone(payload.river) : [],
      isDealer: !!payload.isDealer,
      isReadyHand: !!payload.isReadyHand,
      waitingTiles: Array.isArray(payload.waitingTiles) ? payload.waitingTiles.slice() : null,
      isPaoDragon: !!payload.isPaoDragon
    };
  }

  /**
   * @param {{playerId: string, name: string, score?: number, isDealer?: boolean, dealerStreak?: number, totalWins?: number, totalLosses?: number}} input
   * @returns {PlayerScore}
   */
  function createPlayerScore(input) {
    const payload = input || {};
    return {
      playerId: payload.playerId,
      name: payload.name,
      score: typeof payload.score === 'number' ? payload.score : 0,
      isDealer: !!payload.isDealer,
      dealerStreak: typeof payload.dealerStreak === 'number' ? payload.dealerStreak : 0,
      totalWins: typeof payload.totalWins === 'number' ? payload.totalWins : 0,
      totalLosses: typeof payload.totalLosses === 'number' ? payload.totalLosses : 0
    };
  }

  /**
   * @param {{id: string, name: string, seat?: 'bottom'|'right'|'top'|'left', isHuman?: boolean, hand?: Partial<PlayerHand>, score?: Partial<PlayerScore>}} input
   * @returns {Player}
   */
  function createPlayer(input) {
    const payload = input || {};
    const seat = payload.seat === Seat.BOTTOM || payload.seat === Seat.RIGHT || payload.seat === Seat.TOP || payload.seat === Seat.LEFT
      ? payload.seat
      : Seat.BOTTOM;

    return {
      id: payload.id,
      name: payload.name,
      seat: seat,
      isHuman: !!payload.isHuman,
      hand: createPlayerHand({
        playerId: payload.id,
        tiles: payload.hand && payload.hand.tiles,
        exposed: payload.hand && payload.hand.exposed,
        river: payload.hand && payload.hand.river,
        isDealer: payload.hand && payload.hand.isDealer,
        isReadyHand: payload.hand && payload.hand.isReadyHand,
        waitingTiles: payload.hand && payload.hand.waitingTiles,
        isPaoDragon: payload.hand && payload.hand.isPaoDragon
      }),
      score: createPlayerScore({
        playerId: payload.id,
        name: payload.name,
        score: payload.score && payload.score.score,
        isDealer: payload.score && payload.score.isDealer,
        dealerStreak: payload.score && payload.score.dealerStreak,
        totalWins: payload.score && payload.score.totalWins,
        totalLosses: payload.score && payload.score.totalLosses
      })
    };
  }

  /**
   * @param {Player} player
   * @returns {Player}
   */
  function clonePlayer(player) {
    return createPlayer(player);
  }

  /**
   * @param {Player[]} players
   * @returns {Player[]}
   */
  function clonePlayers(players) {
    if (!Array.isArray(players)) {
      return [];
    }
    return players.map(clonePlayer);
  }

  /**
   * @param {Player} player
   * @returns {Player}
   */
  function serializePlayer(player) {
    return clonePlayer(player);
  }

  /**
   * @param {Player} raw
   * @returns {Player}
   */
  function deserializePlayer(raw) {
    return createPlayer(raw);
  }

  /**
   * @param {Player} a
   * @param {Player} b
   * @returns {boolean}
   */
  function isSamePlayer(a, b) {
    if (!a || !b) {
      return false;
    }
    return JSON.stringify(serializePlayer(a)) === JSON.stringify(serializePlayer(b));
  }

  /**
   * @param {Player} a
   * @param {Player} b
   * @returns {boolean}
   */
  function isSamePlayerIdentity(a, b) {
    if (!a || !b) {
      return false;
    }
    return a.id === b.id;
  }

  return Object.freeze({
    Seat: Seat,
    MeldType: MeldType,
    KongType: KongType,
    createPlayer: createPlayer,
    createPlayerHand: createPlayerHand,
    createPlayerScore: createPlayerScore,
    clonePlayer: clonePlayer,
    clonePlayers: clonePlayers,
    serializePlayer: serializePlayer,
    deserializePlayer: deserializePlayer,
    isSamePlayer: isSamePlayer,
    isSamePlayerIdentity: isSamePlayerIdentity
  });
});
