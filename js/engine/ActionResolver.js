/**
 * Action resolver module.
 * - Receives action commands
 * - Delegates legal checks to RuleEngine
 * - Returns immutable next snapshot + events
 */
(function attachActionResolver(root, factory) {
  if (typeof module === 'object' && module.exports) {
    let ruleEngineModule = null;
    let stateMachineModule = null;
    try {
      ruleEngineModule = require('../rules/RuleEngine.js');
    } catch (_error) {
      ruleEngineModule = null;
    }
    try {
      stateMachineModule = require('./StateMachine.js');
    } catch (_error) {
      stateMachineModule = null;
    }
    module.exports = factory(ruleEngineModule, stateMachineModule);
    return;
  }

  const api = factory(
    root.RuleEngine || (root.MahjongRules && root.MahjongRules.RuleEngine),
    root.StateMachine || (root.MahjongEngine && root.MahjongEngine.StateMachine)
  );
  root.ActionResolver = api;
  root.MahjongEngine = root.MahjongEngine || {};
  root.MahjongEngine.ActionResolver = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function actionResolverFactory(ruleEngineModule, stateMachineModule) {
  'use strict';

  const FALLBACK_STATE = Object.freeze({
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

  const BASE_ACTION = Object.freeze({
    DRAW: 'DRAW',
    DISCARD: 'DISCARD',
    PASS: 'PASS',
    PONG: 'PONG',
    KONG: 'KONG',
    WIN: 'WIN',
    PAO_DRAGON: 'PAO_DRAGON',
    SETTLE: 'SETTLE'
  });

  const EVENT = Object.freeze({
    DRAWN: 'DRAWN',
    DISCARDED: 'DISCARDED',
    READY_HAND_UPDATED: 'READY_HAND_UPDATED',
    WAITING_FOR_RESPONSE: 'WAITING_FOR_RESPONSE',
    RESPONSE_RECORDED: 'RESPONSE_RECORDED',
    RESPONSE_RESOLVED: 'RESPONSE_RESOLVED',
    PONG_APPLIED: 'PONG_APPLIED',
    KONG_APPLIED: 'KONG_APPLIED',
    PAO_DRAGON_APPLIED: 'PAO_DRAGON_APPLIED',
    WIN_DECLARED: 'WIN_DECLARED',
    SETTLEMENT_READY: 'SETTLEMENT_READY',
    ROUND_ADVANCED: 'ROUND_ADVANCED',
    WALL_EMPTY: 'WALL_EMPTY',
    ACTION_REJECTED: 'ACTION_REJECTED'
  });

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

  function toUpper(text) {
    if (typeof text !== 'string') {
      return '';
    }
    return text.trim().toUpperCase();
  }

  function normalizeActionType(action) {
    if (!action) {
      return '';
    }
    if (typeof action === 'string') {
      return toUpper(action);
    }
    if (typeof action.type === 'string') {
      return toUpper(action.type);
    }
    return '';
  }

  function findPlayer(state, playerId) {
    if (!state || !Array.isArray(state.players) || typeof playerId !== 'string') {
      return null;
    }
    for (let i = 0; i < state.players.length; i += 1) {
      const player = state.players[i];
      if (player && player.id === playerId) {
        return player;
      }
    }
    return null;
  }

  function findPlayerIndex(state, playerId) {
    if (!state || !Array.isArray(state.players) || typeof playerId !== 'string') {
      return -1;
    }
    for (let i = 0; i < state.players.length; i += 1) {
      const player = state.players[i];
      if (player && player.id === playerId) {
        return i;
      }
    }
    return -1;
  }

  function getNextPlayerId(state, fromPlayerId) {
    if (!state || !Array.isArray(state.players) || state.players.length === 0) {
      return null;
    }
    const pivot = typeof fromPlayerId === 'string' ? fromPlayerId : state.currentPlayerId;
    const idx = findPlayerIndex(state, pivot);
    if (idx < 0) {
      return state.players[0].id;
    }
    return state.players[(idx + 1) % state.players.length].id;
  }

  function ensureHand(player) {
    if (!player.hand || typeof player.hand !== 'object') {
      player.hand = {};
    }
    if (!Array.isArray(player.hand.tiles)) {
      player.hand.tiles = [];
    }
    if (!Array.isArray(player.hand.river)) {
      player.hand.river = [];
    }
    if (!Array.isArray(player.hand.exposed)) {
      player.hand.exposed = [];
    }
    if (!Array.isArray(player.hand.waitingTiles)) {
      player.hand.waitingTiles = [];
    }
    if (typeof player.hand.isReadyHand !== 'boolean') {
      player.hand.isReadyHand = false;
    }
    if (typeof player.hand.isPaoDragon !== 'boolean') {
      player.hand.isPaoDragon = false;
    }
    return player.hand;
  }

  function clearTileSource(tiles) {
    if (!Array.isArray(tiles)) {
      return;
    }
    for (let i = 0; i < tiles.length; i += 1) {
      if (tiles[i] && Object.prototype.hasOwnProperty.call(tiles[i], 'source')) {
        tiles[i].source = null;
      }
    }
  }

  function removeTileFromHand(handTiles, command) {
    if (!Array.isArray(handTiles) || handTiles.length === 0) {
      return null;
    }

    const uid = typeof command.tileUid === 'string' ? command.tileUid : '';
    const tileId = typeof command.tileId === 'string'
      ? command.tileId
      : (command.tile && typeof command.tile.id === 'string' ? command.tile.id : '');

    if (uid) {
      for (let i = 0; i < handTiles.length; i += 1) {
        if (handTiles[i] && handTiles[i].uid === uid) {
          return handTiles.splice(i, 1)[0];
        }
      }
    }
    if (tileId) {
      for (let i = 0; i < handTiles.length; i += 1) {
        if (handTiles[i] && handTiles[i].id === tileId) {
          return handTiles.splice(i, 1)[0];
        }
      }
    }
    return null;
  }

  function removeMatchingTiles(handTiles, tileId, count) {
    const removed = [];
    if (!Array.isArray(handTiles) || typeof tileId !== 'string' || count <= 0) {
      return removed;
    }
    let need = count;
    for (let i = handTiles.length - 1; i >= 0 && need > 0; i -= 1) {
      if (handTiles[i] && handTiles[i].id === tileId) {
        removed.unshift(handTiles.splice(i, 1)[0]);
        need -= 1;
      }
    }
    return removed;
  }

  function removeLastDiscardFromRiver(discarder, discardedTile) {
    const hand = ensureHand(discarder);
    if (!Array.isArray(hand.river) || hand.river.length === 0) {
      return null;
    }
    const last = hand.river[hand.river.length - 1];
    if (!discardedTile || !last) {
      return hand.river.pop();
    }
    const sameUid = discardedTile.uid && last.uid && discardedTile.uid === last.uid;
    const sameId = discardedTile.id && last.id && discardedTile.id === last.id;
    if (sameUid || sameId) {
      return hand.river.pop();
    }
    for (let i = hand.river.length - 1; i >= 0; i -= 1) {
      const riverTile = hand.river[i];
      if (riverTile && ((discardedTile.uid && riverTile.uid === discardedTile.uid) || riverTile.id === discardedTile.id)) {
        return hand.river.splice(i, 1)[0];
      }
    }
    return null;
  }

  function createRuleApi(dependency) {
    if (!dependency) {
      return null;
    }
    if (typeof dependency.getSelfTurnActions === 'function' && typeof dependency.getResponseActions === 'function') {
      return dependency;
    }
    if (typeof dependency.createRuleEngine === 'function') {
      return dependency.createRuleEngine();
    }
    if (typeof dependency.RuleEngine === 'function') {
      try {
        return new dependency.RuleEngine();
      } catch (_error) {
        return null;
      }
    }
    return null;
  }

  function resolveStateApi(dependency) {
    if (dependency && dependency.STATE && typeof dependency.canTransition === 'function') {
      return dependency;
    }
    return null;
  }

  const defaultRuleApi = createRuleApi(ruleEngineModule);
  const stateApi = resolveStateApi(stateMachineModule);
  const STATE = stateApi && stateApi.STATE ? stateApi.STATE : FALLBACK_STATE;

  const ACTION = Object.freeze(Object.assign({}, BASE_ACTION, ruleEngineModule && ruleEngineModule.ACTION ? ruleEngineModule.ACTION : null));

  function event(type, payload) {
    return {
      type: type,
      payload: payload || {}
    };
  }

  function buildTopLevelDiff(previousState, nextSnapshot) {
    const before = previousState || {};
    const after = nextSnapshot || {};
    const keys = {};
    Object.keys(before).forEach(function addKey(key) { keys[key] = true; });
    Object.keys(after).forEach(function addKey(key) { keys[key] = true; });

    const diff = {};
    const all = Object.keys(keys);
    for (let i = 0; i < all.length; i += 1) {
      const key = all[i];
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
        diff[key] = deepClone(after[key]);
      }
    }
    return diff;
  }

  function snapshotPhase(state) {
    return state && typeof state.phase === 'string' ? toUpper(state.phase) : STATE.SHUFFLE;
  }

  function ActionResolver(options) {
    const payload = options || {};
    this.ruleEngine = payload.ruleEngine || defaultRuleApi || null;
    this.stateMachine = payload.stateMachine || stateApi || null;
    this.strictTransition = payload.strictTransition !== false;
  }

  ActionResolver.prototype._canTransition = function _canTransition(fromState, toState, allowSelf) {
    if (!this.stateMachine || typeof this.stateMachine.canTransition !== 'function') {
      return true;
    }
    return this.stateMachine.canTransition(fromState, toState, { allowSelf: !!allowSelf });
  };

  ActionResolver.prototype._reject = function _reject(gameState, message, events) {
    const phase = snapshotPhase(gameState);
    const outEvents = Array.isArray(events) ? events.slice() : [];
    outEvents.push(event(EVENT.ACTION_REJECTED, { reason: message }));
    return {
      success: false,
      nextState: phase,
      events: outEvents,
      diff: {},
      snapshot: deepClone(gameState || {}),
      error: message
    };
  };

  ActionResolver.prototype._success = function _success(previousState, snapshot, nextState, events, allowSelf) {
    const fromState = snapshotPhase(previousState);
    const toState = toUpper(nextState);

    if (!this._canTransition(fromState, toState, allowSelf)) {
      return this._reject(previousState, 'Illegal state transition: ' + fromState + ' -> ' + toState, events);
    }

    const nextSnapshot = deepClone(snapshot || {});
    nextSnapshot.phase = toState;

    return {
      success: true,
      nextState: toState,
      events: Array.isArray(events) ? events.slice() : [],
      diff: buildTopLevelDiff(previousState, nextSnapshot),
      snapshot: nextSnapshot
    };
  };

  ActionResolver.prototype._getSelfTurnActions = function _getSelfTurnActions(state, playerId, drawnTile) {
    if (!this.ruleEngine || typeof this.ruleEngine.getSelfTurnActions !== 'function') {
      return [];
    }
    return this.ruleEngine.getSelfTurnActions(state, playerId, drawnTile);
  };

  ActionResolver.prototype._getResponseActions = function _getResponseActions(state, discarderId, discardedTile) {
    if (!this.ruleEngine || typeof this.ruleEngine.getResponseActions !== 'function') {
      return { actionsByPlayer: {}, order: [] };
    }
    return this.ruleEngine.getResponseActions(state, discarderId, discardedTile);
  };

  ActionResolver.prototype._resolveResponsePriority = function _resolveResponsePriority(state, discarderId, responses) {
    if (this.ruleEngine && typeof this.ruleEngine.resolveResponsePriority === 'function') {
      return this.ruleEngine.resolveResponsePriority(state, discarderId, responses);
    }
    if (!Array.isArray(responses) || responses.length === 0) {
      return null;
    }
    const rank = { WIN: 100, KONG: 60, PONG: 50, PASS: 0 };
    const copied = responses.slice();
    copied.sort(function byPriority(a, b) {
      const pa = rank[toUpper(a.action)] || 0;
      const pb = rank[toUpper(b.action)] || 0;
      return pb - pa;
    });
    return copied[0];
  };

  ActionResolver.prototype._drawFromWall = function _drawFromWall(snapshot, useReserve) {
    const wall = snapshot && snapshot.wall;
    if (!wall || !Array.isArray(wall.piles) || wall.piles.length === 0 || wall.remainingCount <= 0) {
      return null;
    }

    const maxStep = wall.piles.length + 1;
    let pointer = useReserve ? wall.reserveEndIndex : wall.currentDrawIndex;
    let step = 0;

    while (step < maxStep) {
      const pile = wall.piles[pointer];
      if (!pile || pile.isSkipped || (pile.topTaken && pile.bottomTaken)) {
        pointer = useReserve ? pointer - 1 : pointer + 1;
        if (pointer < 0) {
          pointer = wall.piles.length - 1;
        }
        if (pointer >= wall.piles.length) {
          pointer = 0;
        }
        step += 1;
        continue;
      }

      let tile = null;
      if (!pile.topTaken && Array.isArray(pile.tiles) && pile.tiles.length > 0) {
        pile.topTaken = true;
        tile = pile.tiles[0];
      } else if (!pile.bottomTaken && Array.isArray(pile.tiles) && pile.tiles.length > 1) {
        pile.bottomTaken = true;
        tile = pile.tiles[1];
      }

      if (!tile) {
        pointer = useReserve ? pointer - 1 : pointer + 1;
        if (pointer < 0) {
          pointer = wall.piles.length - 1;
        }
        if (pointer >= wall.piles.length) {
          pointer = 0;
        }
        step += 1;
        continue;
      }

      if (tile && Object.prototype.hasOwnProperty.call(tile, 'source')) {
        tile.source = useReserve ? 'KONG_END' : 'WALL';
      }
      wall.remainingCount -= 1;

      if (pile.topTaken && pile.bottomTaken) {
        pointer = useReserve ? pointer - 1 : pointer + 1;
        if (pointer < 0) {
          pointer = wall.piles.length - 1;
        }
        if (pointer >= wall.piles.length) {
          pointer = 0;
        }
      }

      if (useReserve) {
        wall.reserveEndIndex = pointer;
      } else {
        wall.currentDrawIndex = pointer;
      }

      return tile;
    }

    return null;
  };

  ActionResolver.prototype._refreshReadyHand = function _refreshReadyHand(snapshot, player) {
    if (!player || !this.ruleEngine || typeof this.ruleEngine.isListening !== 'function') {
      return null;
    }
    const hand = ensureHand(player);
    const dragonTileValue = snapshot && snapshot.dragonZone ? snapshot.dragonZone.dragonTileValue : '';
    const listenResult = this.ruleEngine.isListening(hand.tiles, dragonTileValue, hand.exposed);
    hand.isReadyHand = !!listenResult.isListening;
    hand.waitingTiles = Array.isArray(listenResult.waitingTiles) ? listenResult.waitingTiles.slice() : [];
    return listenResult;
  };

  ActionResolver.prototype._applyDiscard = function _applyDiscard(snapshot, command) {
    const playerId = command && typeof command.playerId === 'string' ? command.playerId : snapshot.currentPlayerId;
    const player = findPlayer(snapshot, playerId);
    if (!player) {
      return { ok: false, reason: 'Player not found.' };
    }
    const hand = ensureHand(player);
    const tile = removeTileFromHand(hand.tiles, command || {});
    if (!tile) {
      return { ok: false, reason: 'Discard tile not found in hand.' };
    }

    // "currentDrawnTile" is per-turn state. Once a discard is made, it should not leak
    // into WAIT_RESPONSE or the next player's DRAW_TILE phase, otherwise rules that depend
    // on draw source (e.g. pao-dragon) may misbehave and UI may show a stale drawn tile.
    snapshot.currentDrawnTile = null;

    clearTileSource(hand.tiles);
    tile.source = null;
    hand.river.push(tile);

    const listening = this._refreshReadyHand(snapshot, player);
    const response = this._getResponseActions(snapshot, playerId, tile);

    snapshot.lastDiscard = {
      playerId: playerId,
      tile: deepClone(tile)
    };
    snapshot.pendingResponse = {
      discarderId: playerId,
      discardedTile: deepClone(tile),
      order: Array.isArray(response.order) ? response.order.slice() : [],
      legalActionsByPlayer: response.actionsByPlayer || {},
      choices: {}
    };

    return {
      ok: true,
      playerId: playerId,
      tile: tile,
      listening: listening
    };
  };

  ActionResolver.prototype.resolveDraw = function resolveDraw(gameState, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);
    if (phase !== STATE.DRAW_TILE && phase !== STATE.KONG_DRAW) {
      return this._reject(currentState, 'DRAW is only allowed in DRAW_TILE/KONG_DRAW.');
    }

    const snapshot = deepClone(currentState);
    const playerId = snapshot.currentPlayerId;
    const player = findPlayer(snapshot, playerId);
    if (!player) {
      return this._reject(currentState, 'Current player not found.');
    }

    const drawnTile = this._drawFromWall(snapshot, phase === STATE.KONG_DRAW);
    if (!drawnTile) {
      return this._success(currentState, snapshot, STATE.SETTLEMENT, [
        event(EVENT.WALL_EMPTY, { reason: 'NO_DRAWABLE_TILE' })
      ]);
    }

    const hand = ensureHand(player);
    hand.tiles.push(drawnTile);
    snapshot.lastDraw = { playerId: playerId, tile: deepClone(drawnTile) };
    snapshot.currentDrawnTile = deepClone(drawnTile);

    return this._success(currentState, snapshot, STATE.PLAYER_ACTION, [
      event(EVENT.DRAWN, { playerId: playerId, tile: deepClone(drawnTile) })
    ]);
  };

  ActionResolver.prototype.resolveDiscard = function resolveDiscard(gameState, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);
    if (phase !== STATE.PLAYER_ACTION && phase !== STATE.DISCARD) {
      return this._reject(currentState, 'DISCARD is only allowed in PLAYER_ACTION/DISCARD.');
    }

    const snapshot = deepClone(currentState);
    const playerId = typeof action.playerId === 'string' ? action.playerId : snapshot.currentPlayerId;
    if (playerId !== snapshot.currentPlayerId) {
      return this._reject(currentState, 'Only current player can discard.');
    }

    const legalActions = this._getSelfTurnActions(snapshot, playerId, snapshot.currentDrawnTile || null);
    const canDiscard = legalActions.some(function hasDiscard(item) {
      return toUpper(item.type) === ACTION.DISCARD;
    });
    if (!canDiscard) {
      return this._reject(currentState, 'RuleEngine rejected discard action.');
    }

    const applied = this._applyDiscard(snapshot, action || {});
    if (!applied.ok) {
      return this._reject(currentState, applied.reason);
    }

    const outEvents = [
      event(EVENT.DISCARDED, { playerId: applied.playerId, tile: deepClone(applied.tile) })
    ];
    if (applied.listening) {
      outEvents.push(event(EVENT.READY_HAND_UPDATED, {
        playerId: applied.playerId,
        isReadyHand: !!applied.listening.isListening,
        waitingTiles: Array.isArray(applied.listening.waitingTiles) ? applied.listening.waitingTiles.slice() : []
      }));
    }
    outEvents.push(event(EVENT.WAITING_FOR_RESPONSE, {
      discarderId: applied.playerId,
      tile: deepClone(applied.tile),
      order: snapshot.pendingResponse ? snapshot.pendingResponse.order.slice() : []
    }));

    return this._success(currentState, snapshot, STATE.WAIT_RESPONSE, outEvents);
  };

  ActionResolver.prototype._resolveWaitDecision = function _resolveWaitDecision(gameState, actionType, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);
    if (phase !== STATE.WAIT_RESPONSE) {
      return this._reject(currentState, actionType + ' is only allowed in WAIT_RESPONSE.');
    }

    const snapshot = deepClone(currentState);
    const pending = snapshot.pendingResponse || {};
    const discarderId = pending.discarderId || (snapshot.lastDiscard && snapshot.lastDiscard.playerId);
    const discardedTile = pending.discardedTile || (snapshot.lastDiscard && snapshot.lastDiscard.tile);
    const playerId = action && typeof action.playerId === 'string' ? action.playerId : '';

    if (!discarderId || !discardedTile) {
      return this._reject(currentState, 'Missing discard context for response.');
    }
    if (!playerId) {
      return this._reject(currentState, 'Response requires playerId.');
    }

    const responseMeta = this._getResponseActions(snapshot, discarderId, discardedTile);
    const order = Array.isArray(responseMeta.order) ? responseMeta.order.slice() : [];
    if (order.indexOf(playerId) < 0) {
      return this._reject(currentState, 'Player is not in response order.');
    }

    const legalForPlayer = responseMeta.actionsByPlayer && responseMeta.actionsByPlayer[playerId]
      ? responseMeta.actionsByPlayer[playerId]
      : [];
    const wanted = toUpper(actionType);
    const matchedAction = legalForPlayer.find(function hasAction(item) {
      if (toUpper(item.type) !== wanted) {
        return false;
      }
      if (wanted !== ACTION.KONG) {
        return true;
      }
      if (typeof action.kongType === 'string' && typeof item.kongType === 'string') {
        return toUpper(action.kongType) === toUpper(item.kongType);
      }
      return true;
    });
    if (!matchedAction) {
      return this._reject(currentState, 'RuleEngine rejected response action for player ' + playerId + '.');
    }

    snapshot.pendingResponse = snapshot.pendingResponse || {};
    snapshot.pendingResponse.discarderId = discarderId;
    snapshot.pendingResponse.discardedTile = deepClone(discardedTile);
    snapshot.pendingResponse.order = order;
    snapshot.pendingResponse.legalActionsByPlayer = responseMeta.actionsByPlayer || {};
    snapshot.pendingResponse.choices = snapshot.pendingResponse.choices || {};
    snapshot.pendingResponse.choices[playerId] = {
      playerId: playerId,
      action: wanted,
      kongType: typeof action.kongType === 'string' ? toUpper(action.kongType) : null,
      tileId: discardedTile.id,
      handType: matchedAction.handType || null,
      isSevenWinds: !!matchedAction.isSevenWinds
    };

    const outEvents = [
      event(EVENT.RESPONSE_RECORDED, {
        playerId: playerId,
        action: wanted
      })
    ];

    const allReplied = order.every(function hasReply(pid) {
      return snapshot.pendingResponse.choices && Object.prototype.hasOwnProperty.call(snapshot.pendingResponse.choices, pid);
    });

    if (!allReplied) {
      return this._success(currentState, snapshot, STATE.WAIT_RESPONSE, outEvents, true);
    }

    const decisions = order.map(function mapDecision(pid) {
      return snapshot.pendingResponse.choices[pid] || { playerId: pid, action: ACTION.PASS };
    });
    const validDecisions = decisions.filter(function filterNonPass(item) {
      return toUpper(item.action) !== ACTION.PASS;
    });
    const winner = this._resolveResponsePriority(snapshot, discarderId, validDecisions);
    outEvents.push(event(EVENT.RESPONSE_RESOLVED, { winner: winner || null }));

    if (!winner) {
      snapshot.currentPlayerId = getNextPlayerId(snapshot, discarderId);
      snapshot.pendingResponse = null;
      return this._success(currentState, snapshot, STATE.DRAW_TILE, outEvents);
    }

    if (toUpper(winner.action) === ACTION.WIN) {
      snapshot.currentPlayerId = winner.playerId;
      snapshot.pendingWin = {
        winnerId: winner.playerId,
        fromPlayerId: discarderId,
        winType: 'DISCARD',
        winningTile: deepClone(discardedTile),
        handType: winner.handType || 'NONE',
        isSevenWinds: !!winner.isSevenWinds
      };
      snapshot.pendingResponse = null;
      outEvents.push(event(EVENT.WIN_DECLARED, deepClone(snapshot.pendingWin)));
      return this._success(currentState, snapshot, STATE.WIN, outEvents);
    }

    if (toUpper(winner.action) === ACTION.PONG) {
      const claimer = findPlayer(snapshot, winner.playerId);
      const discarder = findPlayer(snapshot, discarderId);
      if (!claimer || !discarder) {
        return this._reject(currentState, 'Failed to apply PONG response.');
      }

      const claimHand = ensureHand(claimer);
      const takenDiscard = removeLastDiscardFromRiver(discarder, discardedTile) || deepClone(discardedTile);
      const removed = removeMatchingTiles(claimHand.tiles, discardedTile.id, 2);
      if (removed.length < 2) {
        return this._reject(currentState, 'Not enough matching tiles to PONG.');
      }

      claimHand.exposed.push({
        type: 'PONG',
        kongType: null,
        tiles: removed.concat([takenDiscard]),
        fromPlayer: discarderId
      });

      snapshot.currentPlayerId = winner.playerId;
      snapshot.pendingResponse = null;
      outEvents.push(event(EVENT.PONG_APPLIED, {
        playerId: winner.playerId,
        tileId: discardedTile.id,
        fromPlayer: discarderId
      }));
      return this._success(currentState, snapshot, STATE.DISCARD, outEvents);
    }

    if (toUpper(winner.action) === ACTION.KONG) {
      const claimer = findPlayer(snapshot, winner.playerId);
      const discarder = findPlayer(snapshot, discarderId);
      if (!claimer || !discarder) {
        return this._reject(currentState, 'Failed to apply KONG response.');
      }

      const claimHand = ensureHand(claimer);
      const takenDiscard = removeLastDiscardFromRiver(discarder, discardedTile) || deepClone(discardedTile);
      const removed = removeMatchingTiles(claimHand.tiles, discardedTile.id, 3);
      if (removed.length < 3) {
        return this._reject(currentState, 'Not enough matching tiles to KONG.');
      }

      claimHand.exposed.push({
        type: 'KONG',
        kongType: winner.kongType || 'STEAL_KONG',
        tiles: removed.concat([takenDiscard]),
        fromPlayer: discarderId
      });

      snapshot.currentPlayerId = winner.playerId;
      snapshot.pendingResponse = null;
      snapshot.lastKong = {
        playerId: winner.playerId,
        kongType: winner.kongType || 'STEAL_KONG',
        tileId: discardedTile.id
      };
      outEvents.push(event(EVENT.KONG_APPLIED, deepClone(snapshot.lastKong)));
      return this._success(currentState, snapshot, STATE.KONG_DRAW, outEvents);
    }

    return this._reject(currentState, 'Unsupported response resolution: ' + String(winner.action));
  };

  ActionResolver.prototype.resolvePass = function resolvePass(gameState, action) {
    return this._resolveWaitDecision(gameState, ACTION.PASS, action || {});
  };

  ActionResolver.prototype.resolvePong = function resolvePong(gameState, action) {
    return this._resolveWaitDecision(gameState, ACTION.PONG, action || {});
  };

  ActionResolver.prototype.resolveKong = function resolveKong(gameState, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);

    if (phase === STATE.WAIT_RESPONSE) {
      return this._resolveWaitDecision(currentState, ACTION.KONG, action || {});
    }
    if (phase !== STATE.PLAYER_ACTION) {
      return this._reject(currentState, 'KONG is only allowed in PLAYER_ACTION/WAIT_RESPONSE.');
    }

    const snapshot = deepClone(currentState);
    const playerId = typeof action.playerId === 'string' ? action.playerId : snapshot.currentPlayerId;
    if (playerId !== snapshot.currentPlayerId) {
      return this._reject(currentState, 'Only current player can declare self KONG.');
    }

    const legalActions = this._getSelfTurnActions(snapshot, playerId, snapshot.currentDrawnTile || null)
      .filter(function filterKong(item) {
        return toUpper(item.type) === ACTION.KONG;
      });
    if (legalActions.length === 0) {
      return this._reject(currentState, 'RuleEngine rejected KONG action.');
    }

    const requestedType = typeof action.kongType === 'string' ? toUpper(action.kongType) : null;
    const requestedTileId = typeof action.tileId === 'string' ? action.tileId : null;
    const matchedLegal = legalActions.find(function findMatch(item) {
      const typeMatch = !requestedType || !item.kongType || toUpper(item.kongType) === requestedType;
      const tileMatch = !requestedTileId || !item.tileId || item.tileId === requestedTileId;
      return typeMatch && tileMatch;
    }) || legalActions[0];

    const player = findPlayer(snapshot, playerId);
    if (!player) {
      return this._reject(currentState, 'Current player not found.');
    }
    const hand = ensureHand(player);
    const tileId = requestedTileId || matchedLegal.tileId;
    if (!tileId) {
      return this._reject(currentState, 'KONG tile id is required.');
    }

    const kongType = requestedType || toUpper(matchedLegal.kongType || 'BRIGHT_KONG');
    if (kongType === 'ADDED_KONG') {
      const meld = hand.exposed.find(function findPong(item) {
        return item && item.type === 'PONG' && Array.isArray(item.tiles) && item.tiles.length >= 3 && item.tiles[0].id === tileId;
      });
      if (!meld) {
        return this._reject(currentState, 'No matching exposed PONG for ADDED_KONG.');
      }
      const extra = removeMatchingTiles(hand.tiles, tileId, 1);
      if (extra.length < 1) {
        return this._reject(currentState, 'Missing fourth tile for ADDED_KONG.');
      }
      meld.type = 'KONG';
      meld.kongType = 'ADDED_KONG';
      meld.tiles = meld.tiles.concat(extra);
    } else {
      const need = 4;
      const removed = removeMatchingTiles(hand.tiles, tileId, need);
      if (removed.length < need) {
        return this._reject(currentState, 'Not enough tiles for self KONG.');
      }
      hand.exposed.push({
        type: 'KONG',
        kongType: kongType === 'STEAL_KONG' ? 'BRIGHT_KONG' : kongType,
        tiles: removed,
        fromPlayer: null
      });
    }

    snapshot.lastKong = {
      playerId: playerId,
      kongType: kongType,
      tileId: tileId
    };
    snapshot.currentPlayerId = playerId;

    return this._success(currentState, snapshot, STATE.KONG_DRAW, [
      event(EVENT.KONG_APPLIED, deepClone(snapshot.lastKong))
    ]);
  };

  ActionResolver.prototype.resolvePaoDragon = function resolvePaoDragon(gameState, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);
    if (phase !== STATE.PLAYER_ACTION) {
      return this._reject(currentState, 'PAO_DRAGON is only allowed in PLAYER_ACTION.');
    }

    const snapshot = deepClone(currentState);
    const playerId = typeof action.playerId === 'string' ? action.playerId : snapshot.currentPlayerId;
    if (playerId !== snapshot.currentPlayerId) {
      return this._reject(currentState, 'Only current player can PAO_DRAGON.');
    }

    const legalActions = this._getSelfTurnActions(snapshot, playerId, snapshot.currentDrawnTile || null)
      .filter(function filterPao(item) { return toUpper(item.type) === ACTION.PAO_DRAGON; });
    if (legalActions.length === 0) {
      return this._reject(currentState, 'RuleEngine rejected PAO_DRAGON action.');
    }

    const player = findPlayer(snapshot, playerId);
    if (!player) {
      return this._reject(currentState, 'Current player not found.');
    }
    const hand = ensureHand(player);
    hand.isPaoDragon = true;

    const suggestedDiscard = legalActions[0] && legalActions[0].discardTile ? legalActions[0].discardTile : null;
    const discardCommand = Object.assign({}, action || {}, {
      playerId: playerId,
      tileId: action && action.tileId ? action.tileId : (suggestedDiscard && suggestedDiscard.id ? suggestedDiscard.id : '')
    });
    const applied = this._applyDiscard(snapshot, discardCommand);
    if (!applied.ok) {
      return this._reject(currentState, applied.reason);
    }

    const outEvents = [
      event(EVENT.PAO_DRAGON_APPLIED, { playerId: playerId }),
      event(EVENT.DISCARDED, { playerId: playerId, tile: deepClone(applied.tile) }),
      event(EVENT.WAITING_FOR_RESPONSE, {
        discarderId: playerId,
        tile: deepClone(applied.tile),
        order: snapshot.pendingResponse ? snapshot.pendingResponse.order.slice() : []
      })
    ];
    if (applied.listening) {
      outEvents.push(event(EVENT.READY_HAND_UPDATED, {
        playerId: playerId,
        isReadyHand: !!applied.listening.isListening,
        waitingTiles: Array.isArray(applied.listening.waitingTiles) ? applied.listening.waitingTiles.slice() : []
      }));
    }

    return this._success(currentState, snapshot, STATE.WAIT_RESPONSE, outEvents);
  };

  ActionResolver.prototype.resolveWin = function resolveWin(gameState, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);

    if (phase === STATE.WAIT_RESPONSE) {
      return this._resolveWaitDecision(currentState, ACTION.WIN, action || {});
    }
    if (phase !== STATE.PLAYER_ACTION) {
      return this._reject(currentState, 'WIN is only allowed in PLAYER_ACTION/WAIT_RESPONSE.');
    }

    const snapshot = deepClone(currentState);
    const playerId = typeof action.playerId === 'string' ? action.playerId : snapshot.currentPlayerId;
    if (playerId !== snapshot.currentPlayerId) {
      return this._reject(currentState, 'Only current player can self WIN.');
    }

    const legalActions = this._getSelfTurnActions(snapshot, playerId, snapshot.currentDrawnTile || null)
      .filter(function filterWin(item) { return toUpper(item.type) === ACTION.WIN; });
    if (legalActions.length === 0) {
      return this._reject(currentState, 'RuleEngine rejected WIN action.');
    }

    const winAction = legalActions[0];
    snapshot.pendingWin = {
      winnerId: playerId,
      fromPlayerId: playerId,
      winType: 'SELF',
      winningTile: snapshot.currentDrawnTile ? deepClone(snapshot.currentDrawnTile) : null,
      handType: winAction.handType || 'NONE',
      isSevenWinds: !!winAction.isSevenWinds
    };

    return this._success(currentState, snapshot, STATE.WIN, [
      event(EVENT.WIN_DECLARED, deepClone(snapshot.pendingWin))
    ]);
  };

  ActionResolver.prototype.resolveSettle = function resolveSettle(gameState, action) {
    const currentState = gameState || {};
    const phase = snapshotPhase(currentState);
    const snapshot = deepClone(currentState);

    if (phase === STATE.WIN) {
      return this._success(currentState, snapshot, STATE.SETTLEMENT, [
        event(EVENT.SETTLEMENT_READY, {
          pendingWin: snapshot.pendingWin ? deepClone(snapshot.pendingWin) : null
        })
      ]);
    }
    if (phase === STATE.SETTLEMENT) {
      const gameOver = !!(action && action.gameOver);
      const next = gameOver ? STATE.GAME_OVER : STATE.SHUFFLE;
      return this._success(currentState, snapshot, next, [
        event(EVENT.ROUND_ADVANCED, { gameOver: gameOver })
      ]);
    }

    return this._reject(currentState, 'SETTLE is only allowed in WIN/SETTLEMENT.');
  };

  ActionResolver.prototype.resolve = function resolve(gameState, action) {
    const actionType = normalizeActionType(action);
    if (!actionType) {
      return this._reject(gameState, 'Missing action type.');
    }

    if (actionType === BASE_ACTION.DRAW) {
      return this.resolveDraw(gameState, action || {});
    }
    if (actionType === ACTION.DISCARD) {
      return this.resolveDiscard(gameState, action || {});
    }
    if (actionType === ACTION.PASS) {
      return this.resolvePass(gameState, action || {});
    }
    if (actionType === ACTION.PONG) {
      return this.resolvePong(gameState, action || {});
    }
    if (actionType === ACTION.KONG) {
      return this.resolveKong(gameState, action || {});
    }
    if (actionType === ACTION.WIN) {
      return this.resolveWin(gameState, action || {});
    }
    if (actionType === ACTION.PAO_DRAGON) {
      return this.resolvePaoDragon(gameState, action || {});
    }
    if (actionType === BASE_ACTION.SETTLE) {
      return this.resolveSettle(gameState, action || {});
    }

    return this._reject(gameState, 'Unsupported action type: ' + String(actionType));
  };

  function createActionResolver(options) {
    return new ActionResolver(options || {});
  }

  return Object.freeze({
    ACTION: ACTION,
    EVENT: EVENT,
    STATE: STATE,
    createActionResolver: createActionResolver,
    ActionResolver: ActionResolver
  });
});
