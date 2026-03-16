/**
 * Pure game-state snapshot data model.
 * No engine/rules/ui dependencies.
 */
(function attachGameStateModel(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const api = factory();
  root.MahjongModel = root.MahjongModel || {};
  root.MahjongModel.GameState = api;
  root.MahjongModel.Phase = api.Phase;
})(typeof globalThis !== 'undefined' ? globalThis : this, function gameStateModelFactory() {
  'use strict';

  /**
   * Game phase enum.
   * @readonly
   * @enum {string}
   */
  const Phase = Object.freeze({
    SHUFFLE: 'SHUFFLE',
    DEAL: 'DEAL',
    DRAW_TILE: 'DRAW_TILE',
    PLAYER_ACTION: 'PLAYER_ACTION',
    WAIT_RESPONSE: 'WAIT_RESPONSE',
    PONG: 'PONG',
    KONG: 'KONG',
    KONG_DRAW: 'KONG_DRAW',
    PAO_DRAGON: 'PAO_DRAGON',
    DISCARD: 'DISCARD',
    WIN: 'WIN',
    SETTLEMENT: 'SETTLEMENT',
    GAME_OVER: 'GAME_OVER'
  });

  /**
   * @typedef {Object} WallPile
   * @property {number} index - Pile index 0..33.
   * @property {Tile[]} tiles - Two tiles in this pile [top, bottom].
   * @property {boolean} isSkipped - Whether this pile is removed as reveal pile.
   * @property {boolean} topTaken - Whether top tile is already taken.
   * @property {boolean} bottomTaken - Whether bottom tile is already taken.
   */

  /**
   * @typedef {Object} Wall
   * @property {WallPile[]} piles - All 34 piles.
   * @property {number} skipIndex - Skipped pile index.
   * @property {number} currentDrawIndex - Front draw pointer.
   * @property {number} reserveEndIndex - End draw pointer for kong draw.
   * @property {number} remainingCount - Remaining drawable tiles.
   */

  /**
   * @typedef {Object} DragonZone
   * @property {string} revealedTile - Revealed tile id.
   * @property {string} dragonTileValue - Dragon tile value id.
   * @property {Tile[]} removedPile - Removed reveal pile tiles.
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
   * @typedef {'KONG_INSTANT'|'WIN'|'PONG_DRAGON'} TransactionType
   */

  /**
   * @typedef {Object} ScoreTransaction
   * @property {TransactionType} type - Transaction type.
   * @property {string|string[]} from - Payer player id(s).
   * @property {string} to - Receiver player id.
   * @property {number} amount - Payment per payer.
   * @property {string} reason - Human readable reason.
   */

  /**
   * @typedef {Object} Scoreboard
   * @property {{ [playerId: string]: PlayerScore }} players - Player score snapshots keyed by player id.
   * @property {ScoreTransaction[]} history - Transaction history.
   * @property {number} currentRound - Current round index.
   * @property {number} totalRounds - Configured max rounds.
   */

  /**
   * @typedef {Object} GameState
   * @property {string} phase - Current phase.
   * @property {Player[]} players - Player list snapshots.
   * @property {Wall|null} wall - Wall snapshot.
   * @property {DragonZone|null} dragonZone - Dragon zone snapshot.
   * @property {Scoreboard|null} scoreboard - Scoreboard snapshot.
   * @property {string|null} dealerId - Current dealer player id.
   * @property {string|null} currentPlayerId - Current acting player id.
   * @property {number} turnIndex - Current turn index.
   * @property {number} currentRound - Current round index snapshot.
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
   * @param {{index?: number, tiles?: Tile[], isSkipped?: boolean, topTaken?: boolean, bottomTaken?: boolean}} input
   * @returns {WallPile}
   */
  function createWallPile(input) {
    const payload = input || {};
    return {
      index: typeof payload.index === 'number' ? payload.index : 0,
      tiles: Array.isArray(payload.tiles) ? deepClone(payload.tiles) : [],
      isSkipped: !!payload.isSkipped,
      topTaken: !!payload.topTaken,
      bottomTaken: !!payload.bottomTaken
    };
  }

  /**
   * @param {{piles?: WallPile[], skipIndex?: number, currentDrawIndex?: number, reserveEndIndex?: number, remainingCount?: number}} input
   * @returns {Wall}
   */
  function createWall(input) {
    const payload = input || {};
    return {
      piles: Array.isArray(payload.piles) ? payload.piles.map(createWallPile) : [],
      skipIndex: typeof payload.skipIndex === 'number' ? payload.skipIndex : -1,
      currentDrawIndex: typeof payload.currentDrawIndex === 'number' ? payload.currentDrawIndex : 0,
      reserveEndIndex: typeof payload.reserveEndIndex === 'number' ? payload.reserveEndIndex : 0,
      remainingCount: typeof payload.remainingCount === 'number' ? payload.remainingCount : 0
    };
  }

  /**
   * @param {{revealedTile?: string, dragonTileValue?: string, removedPile?: Tile[]}} input
   * @returns {DragonZone}
   */
  function createDragonZone(input) {
    const payload = input || {};
    return {
      revealedTile: typeof payload.revealedTile === 'string' ? payload.revealedTile : '',
      dragonTileValue: typeof payload.dragonTileValue === 'string' ? payload.dragonTileValue : '',
      removedPile: Array.isArray(payload.removedPile) ? deepClone(payload.removedPile) : []
    };
  }

  /**
   * @param {{type?: TransactionType, from?: string|string[], to?: string, amount?: number, reason?: string}} input
   * @returns {ScoreTransaction}
   */
  function createScoreTransaction(input) {
    const payload = input || {};
    const type = payload.type === 'KONG_INSTANT' || payload.type === 'WIN' || payload.type === 'PONG_DRAGON'
      ? payload.type
      : 'WIN';

    return {
      type: type,
      from: Array.isArray(payload.from) ? payload.from.slice() : (typeof payload.from === 'string' ? payload.from : ''),
      to: typeof payload.to === 'string' ? payload.to : '',
      amount: typeof payload.amount === 'number' ? payload.amount : 0,
      reason: typeof payload.reason === 'string' ? payload.reason : ''
    };
  }

  /**
   * @param {{players?: {[playerId: string]: PlayerScore}, history?: ScoreTransaction[], currentRound?: number, totalRounds?: number}} input
   * @returns {Scoreboard}
   */
  function createScoreboard(input) {
    const payload = input || {};
    const players = {};
    const keys = payload.players && typeof payload.players === 'object' ? Object.keys(payload.players) : [];
    for (let i = 0; i < keys.length; i += 1) {
      players[keys[i]] = deepClone(payload.players[keys[i]]);
    }

    return {
      players: players,
      history: Array.isArray(payload.history) ? payload.history.map(createScoreTransaction) : [],
      currentRound: typeof payload.currentRound === 'number' ? payload.currentRound : 0,
      totalRounds: typeof payload.totalRounds === 'number' ? payload.totalRounds : 0
    };
  }

  /**
   * @param {{phase?: string, players?: Player[], wall?: Wall|null, dragonZone?: DragonZone|null, scoreboard?: Scoreboard|null, dealerId?: string|null, currentPlayerId?: string|null, turnIndex?: number, currentRound?: number}} input
   * @returns {GameState}
   */
  function createGameState(input) {
    const payload = input || {};
    const phase = Object.prototype.hasOwnProperty.call(Phase, payload.phase) ? payload.phase : Phase.SHUFFLE;

    return {
      phase: phase,
      players: Array.isArray(payload.players) ? deepClone(payload.players) : [],
      wall: payload.wall ? createWall(payload.wall) : null,
      dragonZone: payload.dragonZone ? createDragonZone(payload.dragonZone) : null,
      scoreboard: payload.scoreboard ? createScoreboard(payload.scoreboard) : null,
      dealerId: typeof payload.dealerId === 'string' ? payload.dealerId : null,
      currentPlayerId: typeof payload.currentPlayerId === 'string' ? payload.currentPlayerId : null,
      turnIndex: typeof payload.turnIndex === 'number' ? payload.turnIndex : 0,
      currentRound: typeof payload.currentRound === 'number'
        ? payload.currentRound
        : (payload.scoreboard && typeof payload.scoreboard.currentRound === 'number' ? payload.scoreboard.currentRound : 0)
    };
  }

  /**
   * @param {GameState} state
   * @returns {GameState}
   */
  function cloneGameState(state) {
    return createGameState(state);
  }

  /**
   * @param {GameState} state
   * @returns {GameState}
   */
  function serializeGameState(state) {
    return cloneGameState(state);
  }

  /**
   * @param {GameState} raw
   * @returns {GameState}
   */
  function deserializeGameState(raw) {
    return createGameState(raw);
  }

  /**
   * @param {GameState} a
   * @param {GameState} b
   * @returns {boolean}
   */
  function isSameGameState(a, b) {
    if (!a || !b) {
      return false;
    }
    return JSON.stringify(serializeGameState(a)) === JSON.stringify(serializeGameState(b));
  }

  return Object.freeze({
    Phase: Phase,
    createWallPile: createWallPile,
    createWall: createWall,
    createDragonZone: createDragonZone,
    createScoreTransaction: createScoreTransaction,
    createScoreboard: createScoreboard,
    createGameState: createGameState,
    cloneGameState: cloneGameState,
    serializeGameState: serializeGameState,
    deserializeGameState: deserializeGameState,
    isSameGameState: isSameGameState
  });
});
