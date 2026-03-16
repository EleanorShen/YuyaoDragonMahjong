(function attachGameEngine(root, factory) {
  if (typeof module === 'object' && module.exports) {
    let stateMachineModule = null;
    let actionResolverModule = null;
    let gameStateModule = null;
    let playerModule = null;
    let ruleEngineModule = null;
    let shuffleModule = null;
    try { stateMachineModule = require('../engine/StateMachine.js'); } catch (_error) {}
    try { actionResolverModule = require('../engine/ActionResolver.js'); } catch (_error) {}
    try { gameStateModule = require('../model/GameState.js'); } catch (_error) {}
    try { playerModule = require('../model/Player.js'); } catch (_error) {}
    try { ruleEngineModule = require('../rules/RuleEngine.js'); } catch (_error) {}
    try { shuffleModule = require('../utils/shuffle.js'); } catch (_error) {}
    module.exports = factory(stateMachineModule, actionResolverModule, gameStateModule, playerModule, ruleEngineModule, shuffleModule);
    return;
  }
  const GameEngine = factory(
    root.StateMachine || (root.MahjongEngine && root.MahjongEngine.StateMachine),
    root.ActionResolver || (root.MahjongEngine && root.MahjongEngine.ActionResolver),
    root.MahjongModel && root.MahjongModel.GameState,
    root.MahjongModel && root.MahjongModel.Player,
    root.RuleEngine || (root.MahjongRules && root.MahjongRules.RuleEngine) || root.MahjongRules,
    root.MahjongUtils && root.MahjongUtils.Shuffle
  );
  root.GameEngine = GameEngine;
  root.MahjongCore = root.MahjongCore || {};
  root.MahjongCore.GameEngine = GameEngine;
  root.MahjongEngine = root.MahjongEngine || {};
  root.MahjongEngine.GameEngine = GameEngine;
})(typeof globalThis !== 'undefined' ? globalThis : this, function gameEngineFactory(StateMachine, ActionResolverModule, GameState, PlayerModule, RuleEngineModule, Shuffle) {
  'use strict';

  const PHASE = StateMachine && StateMachine.STATE ? StateMachine.STATE : (GameState && GameState.Phase) || {
    SHUFFLE: 'SHUFFLE', DEAL: 'DEAL', DRAW_TILE: 'DRAW_TILE', PLAYER_ACTION: 'PLAYER_ACTION', WAIT_RESPONSE: 'WAIT_RESPONSE', PONG: 'PONG', KONG: 'KONG', KONG_DRAW: 'KONG_DRAW', PAO_DRAGON: 'PAO_DRAGON', DISCARD: 'DISCARD', WIN: 'WIN', SETTLEMENT: 'SETTLEMENT', GAME_OVER: 'GAME_OVER'
  };
  const ACTION = Object.freeze(Object.assign({ DRAW: 'DRAW', DISCARD: 'DISCARD', PASS: 'PASS', PONG: 'PONG', KONG: 'KONG', WIN: 'WIN', PAO_DRAGON: 'PAO_DRAGON', SETTLE: 'SETTLE' }, ActionResolverModule && ActionResolverModule.ACTION ? ActionResolverModule.ACTION : null));
  const EVENT = Object.freeze(Object.assign({ ROUND_STARTED: 'ROUND_STARTED', SHUFFLED: 'SHUFFLED', DEALT: 'DEALT', STATE_CHANGED: 'STATE_CHANGED', SNAPSHOT_CHANGED: 'SNAPSHOT_CHANGED', LEGAL_ACTIONS_UPDATED: 'LEGAL_ACTIONS_UPDATED', ACTION_RESOLVED: 'ACTION_RESOLVED', KONG_SETTLED: 'KONG_SETTLED', ERROR: 'ERROR', DESTROYED: 'DESTROYED' }, ActionResolverModule && ActionResolverModule.EVENT ? ActionResolverModule.EVENT : null));
  const DEFAULT_PLAYERS = Object.freeze([
    { id: 'player_bottom', name: 'Player', seat: 'bottom', isHuman: true },
    { id: 'player_right', name: 'AI Right', seat: 'right', isHuman: false },
    { id: 'player_top', name: 'AI Top', seat: 'top', isHuman: false },
    { id: 'player_left', name: 'AI Left', seat: 'left', isHuman: false }
  ]);

  function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
  function upper(value) { return typeof value === 'string' ? value.trim().toUpperCase() : ''; }
  function createRuleApi(dep) {
    if (!dep) { return null; }
    if (typeof dep.getLegalActions === 'function') { return dep; }
    if (typeof dep.createRuleEngine === 'function') { return dep.createRuleEngine(); }
    if (typeof dep.RuleEngine === 'function') { try { return new dep.RuleEngine(); } catch (_error) { return null; } }
    return null;
  }
  function createResolver(dep, options) {
    if (!dep) { throw new Error('GameEngine requires ActionResolver module.'); }
    if (typeof dep.resolve === 'function') { return dep; }
    if (typeof dep.createActionResolver === 'function') { return dep.createActionResolver(options || {}); }
    if (typeof dep.ActionResolver === 'function') { return new dep.ActionResolver(options || {}); }
    throw new Error('GameEngine could not create ActionResolver instance.');
  }
  function createMachine(dep, phase) {
    if (!dep) { throw new Error('GameEngine requires StateMachine module.'); }
    if (typeof dep.createStateMachine === 'function') { return dep.createStateMachine(phase || PHASE.SHUFFLE); }
    if (typeof dep.StateMachine === 'function') { return new dep.StateMachine(phase || PHASE.SHUFFLE); }
    throw new Error('GameEngine could not create StateMachine instance.');
  }
  function createPlayer(input) {
    if (PlayerModule && typeof PlayerModule.createPlayer === 'function') { return PlayerModule.createPlayer(input); }
    return { id: input.id, name: input.name, seat: input.seat, isHuman: !!input.isHuman, hand: { playerId: input.id, tiles: [], exposed: [], river: [], isDealer: false, isReadyHand: false, waitingTiles: null, isPaoDragon: false }, score: { playerId: input.id, name: input.name, score: 0, isDealer: false, dealerStreak: 0, totalWins: 0, totalLosses: 0 } };
  }
  function normalizePlayers(list) {
    const source = Array.isArray(list) && list.length > 0 ? list : DEFAULT_PLAYERS;
    return source.map(function mapPlayer(player, index) {
      const item = player || {};
      const fallback = DEFAULT_PLAYERS[index] || DEFAULT_PLAYERS[0];
      return createPlayer({ id: typeof item.id === 'string' ? item.id : fallback.id, name: typeof item.name === 'string' ? item.name : fallback.name, seat: typeof item.seat === 'string' ? item.seat : fallback.seat, isHuman: typeof item.isHuman === 'boolean' ? item.isHuman : !!fallback.isHuman, hand: item.hand || {}, score: item.score || {} });
    });
  }
  function resetPlayers(players, dealerId) {
    return clone(players).map(function mapPlayer(player) {
      player.hand = { playerId: player.id, tiles: [], exposed: [], river: [], isDealer: player.id === dealerId, isReadyHand: false, waitingTiles: null, isPaoDragon: false };
      player.score = Object.assign({ playerId: player.id, name: player.name, score: 0, isDealer: player.id === dealerId, dealerStreak: 0, totalWins: 0, totalLosses: 0 }, player.score || {}, { playerId: player.id, name: player.name, isDealer: player.id === dealerId });
      return player;
    });
  }
  function buildScoreboard(players, dealerId, previous, currentRound, totalRounds) {
    const previousPlayers = previous && previous.players ? previous.players : {};
    const scoreboardPlayers = {};
    players.forEach(function eachPlayer(player) {
      const prior = previousPlayers[player.id] || player.score || {};
      scoreboardPlayers[player.id] = { playerId: player.id, name: player.name, score: typeof prior.score === 'number' ? prior.score : 0, isDealer: player.id === dealerId, dealerStreak: typeof prior.dealerStreak === 'number' ? prior.dealerStreak : 0, totalWins: typeof prior.totalWins === 'number' ? prior.totalWins : 0, totalLosses: typeof prior.totalLosses === 'number' ? prior.totalLosses : 0 };
    });
    return { players: scoreboardPlayers, history: previous && Array.isArray(previous.history) ? clone(previous.history) : [], currentRound: currentRound, totalRounds: totalRounds };
  }
  function findPlayer(players, playerId) {
    if (!Array.isArray(players) || typeof playerId !== 'string') { return null; }
    for (let index = 0; index < players.length; index += 1) {
      if (players[index] && players[index].id === playerId) { return players[index]; }
    }
    return null;
  }

  function ensureScoreboard(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') { return null; }
    if (!snapshot.scoreboard || typeof snapshot.scoreboard !== 'object') {
      snapshot.scoreboard = { players: {}, history: [], currentRound: 0, totalRounds: 0 };
    }
    if (!snapshot.scoreboard.players || typeof snapshot.scoreboard.players !== 'object') {
      snapshot.scoreboard.players = {};
    }
    if (!Array.isArray(snapshot.scoreboard.history)) {
      snapshot.scoreboard.history = [];
    }
    return snapshot.scoreboard;
  }

  function syncPlayersFromScoreboard(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.players) || !snapshot.scoreboard || !snapshot.scoreboard.players) {
      return;
    }
    const scoreboardPlayers = snapshot.scoreboard.players;
    snapshot.players.forEach(function each(player) {
      if (!player || !player.id) { return; }
      const boardScore = scoreboardPlayers[player.id];
      if (!boardScore) { return; }
      if (!player.score || typeof player.score !== 'object') { player.score = {}; }
      player.score.score = typeof boardScore.score === 'number' ? boardScore.score : 0;
      if (typeof boardScore.dealerStreak === 'number') { player.score.dealerStreak = boardScore.dealerStreak; }
      if (typeof boardScore.totalWins === 'number') { player.score.totalWins = boardScore.totalWins; }
      if (typeof boardScore.totalLosses === 'number') { player.score.totalLosses = boardScore.totalLosses; }
      player.score.isDealer = !!boardScore.isDealer;
    });
  }

  function setDealerStreak(scoreboard, value) {
    if (!scoreboard || !scoreboard.players || typeof value !== 'number' || !Number.isFinite(value)) { return; }
    Object.keys(scoreboard.players).forEach(function each(id) {
      if (scoreboard.players[id]) {
        scoreboard.players[id].dealerStreak = value;
      }
    });
  }

  function pushTransaction(scoreboard, tx) {
    if (!scoreboard) { return; }
    if (!Array.isArray(scoreboard.history)) { scoreboard.history = []; }
    scoreboard.history.push(clone(tx || {}));
  }

  function winnerTilesForSettlement(snapshot, pendingWin) {
    if (!snapshot || !pendingWin || !pendingWin.winnerId) { return []; }
    const winner = findPlayer(snapshot.players || [], pendingWin.winnerId);
    const baseTiles = winner && winner.hand && Array.isArray(winner.hand.tiles) ? winner.hand.tiles.slice() : [];
    if (upper(pendingWin.winType) === 'DISCARD' && pendingWin.winningTile) {
      baseTiles.push(clone(pendingWin.winningTile));
      return baseTiles;
    }
    if (baseTiles.length < 14 && pendingWin.winningTile) {
      baseTiles.push(clone(pendingWin.winningTile));
    }
    return baseTiles;
  }

  function computeScoreDetails(snapshot, pendingWin) {
    const scoreboard = ensureScoreboard(snapshot);
    const dealerId = snapshot && snapshot.dealerId ? snapshot.dealerId : null;
    const dealerStreak = dealerId && scoreboard.players && scoreboard.players[dealerId] && Number.isFinite(scoreboard.players[dealerId].dealerStreak)
      ? scoreboard.players[dealerId].dealerStreak
      : 0;

    const tiles = winnerTilesForSettlement(snapshot, pendingWin);
    const dragonCount = tiles.filter(function pick(tile) { return tile && tile.isDragon; }).length;
    const dragonBonus = dragonCount > 0 ? dragonCount : 2;

    let specialBonus = 0;
    const handType = upper(pendingWin.handType || 'NONE');
    if (handType === 'SEVEN_PAIRS') {
      specialBonus += 1;
    } else if (handType === 'CLEAN_SEVEN_PAIRS') {
      specialBonus += 2;
    } else if (handType === 'THIRTEEN_NOT_FIT') {
      specialBonus += 1;
      if (pendingWin.isSevenWinds) {
        specialBonus += 1;
      }
    }

    const winner = findPlayer(snapshot.players || [], pendingWin.winnerId);
    const winningTile = pendingWin.winningTile || (snapshot && snapshot.currentDrawnTile ? snapshot.currentDrawnTile : null);
    const isPaoDragonSuccess = !!(winner && winner.hand && winner.hand.isPaoDragon)
      && upper(pendingWin.winType) === 'SELF'
      && winningTile
      && winningTile.source === 'WALL';

    const base = 1;
    const rawTotal = base + dragonBonus + dealerStreak + specialBonus;
    const finalPayment = isPaoDragonSuccess ? rawTotal * 2 : rawTotal;

    return {
      base: base,
      dragonBonus: dragonBonus,
      dealerStreak: dealerStreak,
      specialBonus: specialBonus,
      rawTotal: rawTotal,
      isPaoDragonSuccess: isPaoDragonSuccess,
      finalPayment: finalPayment
    };
  }
  function calcDragonTile(revealedTileId) {
    const cycles = { m: ['1m','2m','3m','4m','5m','6m','7m','8m','9m'], p: ['1p','2p','3p','4p','5p','6p','7p','8p','9p'], s: ['1s','2s','3s','4s','5s','6s','7s','8s','9s'], w: ['ew','sw','ww','nw'], d: ['rd','gd','wd'] };
    if (typeof revealedTileId !== 'string' || revealedTileId.length < 2) { return ''; }
    const cycle = cycles[revealedTileId.slice(-1)];
    if (!cycle) { return ''; }
    const index = cycle.indexOf(revealedTileId);
    return index < 0 ? '' : cycle[(index + 1) % cycle.length];
  }
  function movePointer(pointer, size, useReserve) { return useReserve ? (pointer <= 0 ? size - 1 : pointer - 1) : (pointer >= size - 1 ? 0 : pointer + 1); }
  function drawFromWall(wall, useReserve) {
    if (!wall || !Array.isArray(wall.piles) || wall.remainingCount <= 0) { return null; }
    let pointer = useReserve ? wall.reserveEndIndex : wall.currentDrawIndex;
    let guard = 0;
    while (guard <= wall.piles.length) {
      const pile = wall.piles[pointer];
      if (!pile || pile.isSkipped || (pile.topTaken && pile.bottomTaken)) { pointer = movePointer(pointer, wall.piles.length, useReserve); guard += 1; continue; }
      let tile = null;
      if (!pile.topTaken && pile.tiles[0]) { pile.topTaken = true; tile = clone(pile.tiles[0]); }
      else if (!pile.bottomTaken && pile.tiles[1]) { pile.bottomTaken = true; tile = clone(pile.tiles[1]); }
      if (!tile) { pointer = movePointer(pointer, wall.piles.length, useReserve); guard += 1; continue; }
      tile.source = useReserve ? 'KONG_END' : 'WALL';
      wall.remainingCount -= 1;
      if (pile.topTaken && pile.bottomTaken) { pointer = movePointer(pointer, wall.piles.length, useReserve); }
      if (useReserve) { wall.reserveEndIndex = pointer; } else { wall.currentDrawIndex = pointer; }
      return tile;
    }
    return null;
  }
  function setDragonFlags(snapshot) {
    const dragonTileValue = snapshot && snapshot.dragonZone ? snapshot.dragonZone.dragonTileValue : '';
    function setTile(tile) { if (tile && typeof tile.id === 'string') { tile.isDragon = !!dragonTileValue && tile.id === dragonTileValue; } }
    (snapshot.players || []).forEach(function eachPlayer(player) {
      ((player.hand && player.hand.tiles) || []).forEach(setTile);
      ((player.hand && player.hand.river) || []).forEach(setTile);
      ((player.hand && player.hand.exposed) || []).forEach(function eachMeld(meld) { (meld.tiles || []).forEach(setTile); });
    });
    (((snapshot.wall || {}).piles) || []).forEach(function eachPile(pile) { (pile.tiles || []).forEach(setTile); });
    ((((snapshot.dragonZone || {}).removedPile) || [])).forEach(setTile);
    if (snapshot.currentDrawnTile) { setTile(snapshot.currentDrawnTile); }
    if (snapshot.lastDraw && snapshot.lastDraw.tile) { setTile(snapshot.lastDraw.tile); }
    if (snapshot.lastDiscard && snapshot.lastDiscard.tile) { setTile(snapshot.lastDiscard.tile); }
  }
  function normalizeAction(action) {
    if (typeof action === 'string') { return { type: upper(action) }; }
    const payload = clone(action || {});
    payload.type = upper(payload.type);
    return payload;
  }

  function GameEngine(options) {
    const payload = options || {};
    const rulesRef = payload.rules || null;
    const aiPlayerRef = payload.aiPlayer || null;
    this.options = clone(payload);
    this.options.rules = rulesRef;
    this.options.aiPlayer = aiPlayerRef;
    this.ruleEngine = createRuleApi(this.options.rules || RuleEngineModule);
    this.shuffleApi = this.options.shuffle || Shuffle || null;
    this.stateApi = StateMachine;
    this.resolver = createResolver(ActionResolverModule, { ruleEngine: this.ruleEngine, stateMachine: this.stateApi });
    this.machine = createMachine(this.stateApi, PHASE.SHUFFLE);
    this.listeners = {};
    this.snapshot = { phase: PHASE.SHUFFLE, players: [], wall: null, dragonZone: null, scoreboard: null, dealerId: null, currentPlayerId: null, turnIndex: 0, currentRound: 0, pendingResponse: null, pendingWin: null, currentDrawnTile: null, lastDraw: null, lastDiscard: null, lastKong: null, roundMeta: null };
    const engine = this;
    this.on(EVENT.KONG_APPLIED, function handleKongSettlement(event) {
      engine._handleKongSettlement(event);
    });
    this.on(EVENT.PONG_APPLIED, function handlePongSettlement(event) {
      engine._handlePongDragonSettlement(event);
    });
  }

  GameEngine.PHASE = PHASE;
  GameEngine.ACTION = ACTION;
  GameEngine.EVENT = EVENT;

  GameEngine.prototype.on = function on(type, handler) {
    if (typeof type !== 'string' || typeof handler !== 'function') { return function noop() {}; }
    this.listeners[type] = this.listeners[type] || [];
    this.listeners[type].push(handler);
    const engine = this;
    return function unsubscribe() { engine.off(type, handler); };
  };
  GameEngine.prototype.off = function off(type, handler) {
    if (!this.listeners[type]) { return this; }
    if (typeof handler !== 'function') { this.listeners[type] = []; return this; }
    this.listeners[type] = this.listeners[type].filter(function keep(item) { return item !== handler; });
    return this;
  };
  GameEngine.prototype.once = function once(type, handler) {
    const engine = this;
    function wrapped(event) { engine.off(type, wrapped); handler(event); }
    return this.on(type, wrapped);
  };
  GameEngine.prototype.emit = function emit(type, payload) {
    const event = { type: type, payload: clone(payload || {}), phase: this.getPhase(), snapshot: this.getSnapshot(), engine: this };
    ((this.listeners[type] || []).slice()).concat((this.listeners['*'] || []).slice()).forEach(function call(handler) { handler(event); });
    return event;
  };
  GameEngine.prototype.destroy = function destroy() {
    const listeners = this.listeners;
    this.listeners = {};
    const event = { type: EVENT.DESTROYED, payload: {}, phase: this.getPhase(), snapshot: this.getSnapshot(), engine: this };
    ((listeners[EVENT.DESTROYED] || []).slice()).concat((listeners['*'] || []).slice()).forEach(function call(handler) { handler(event); });
  };
  GameEngine.prototype.getSnapshot = function getSnapshot() { return clone(this.snapshot || {}); };
  GameEngine.prototype.getState = function getState() { return this.getSnapshot(); };
  GameEngine.prototype.getPhase = function getPhase() { return this.snapshot && this.snapshot.phase ? this.snapshot.phase : PHASE.SHUFFLE; };
  GameEngine.prototype.getCurrentPlayerId = function getCurrentPlayerId() { return this.snapshot && this.snapshot.currentPlayerId ? this.snapshot.currentPlayerId : null; };
  GameEngine.prototype.getDealerId = function getDealerId() { return this.snapshot && this.snapshot.dealerId ? this.snapshot.dealerId : null; };
  GameEngine.prototype._resetMachine = function _resetMachine(phase) { this.machine = createMachine(this.stateApi, phase || PHASE.SHUFFLE); };
  GameEngine.prototype._setSnapshot = function _setSnapshot(nextSnapshot, meta) {
    const options = meta || {};
    const previousPhase = this.getPhase();
    const next = clone(nextSnapshot || {});
    if (!this.machine) { this._resetMachine(next.phase || PHASE.SHUFFLE); }
    else if (previousPhase !== next.phase) { this.machine.transition(next.phase, { allowSelf: !!options.allowSelf }); }
    else if (options.allowSelf && this.machine.canTransition(next.phase, { allowSelf: true })) { this.machine.transition(next.phase, { allowSelf: true }); }
    this.snapshot = next;
    if (previousPhase !== next.phase || options.forcePhaseEvent) { this.emit(EVENT.STATE_CHANGED, { from: previousPhase, to: next.phase, reason: options.reason || null }); }
    if (options.emitSnapshot !== false) { this.emit(EVENT.SNAPSHOT_CHANGED, { currentPlayerId: next.currentPlayerId || null, dealerId: next.dealerId || null }); }
  };
  GameEngine.prototype._emitLegalActions = function _emitLegalActions() {
    const legal = this.getLegalActions();
    this.emit(EVENT.LEGAL_ACTIONS_UPDATED, legal);
    return legal;
  };
  GameEngine.prototype._resolveDealerId = function _resolveDealerId(players, options) {
    const payload = options || {};
    if (typeof payload.dealerId === 'string' && findPlayer(players, payload.dealerId)) { return payload.dealerId; }
    if (this.snapshot && this.snapshot.pendingWin && typeof this.snapshot.pendingWin.winnerId === 'string' && findPlayer(players, this.snapshot.pendingWin.winnerId)) { return this.snapshot.pendingWin.winnerId; }
    if (this.snapshot && typeof this.snapshot.dealerId === 'string' && findPlayer(players, this.snapshot.dealerId)) { return this.snapshot.dealerId; }
    return players[0] ? players[0].id : null;
  };
  GameEngine.prototype._resolveRoundIndex = function _resolveRoundIndex(options) {
    if (options && typeof options.currentRound === 'number') { return options.currentRound; }
    if (options && options.fromSettlement) { return (this.snapshot && typeof this.snapshot.currentRound === 'number' ? this.snapshot.currentRound : 0) + 1; }
    return this.snapshot && typeof this.snapshot.currentRound === 'number' ? this.snapshot.currentRound : 0;
  };
  GameEngine.prototype._resolveTotalRounds = function _resolveTotalRounds(options) {
    if (options && typeof options.totalRounds === 'number') { return options.totalRounds; }
    if (this.snapshot && this.snapshot.scoreboard && typeof this.snapshot.scoreboard.totalRounds === 'number') { return this.snapshot.scoreboard.totalRounds; }
    return typeof this.options.totalRounds === 'number' ? this.options.totalRounds : 0;
  };
  GameEngine.prototype._bootstrapRound = function _bootstrapRound(options) {
    if (!this.shuffleApi || typeof this.shuffleApi.buildShuffledWall !== 'function') { throw new Error('GameEngine requires shuffle utils to bootstrap a round.'); }
    const payload = options || {};
    const players = normalizePlayers(payload.players || this.options.players);
    const dealerId = this._resolveDealerId(players, payload);
    const readyPlayers = resetPlayers(players, dealerId);
    const currentRound = this._resolveRoundIndex(payload);
    const totalRounds = this._resolveTotalRounds(payload);
    const wall = clone(this.shuffleApi.buildShuffledWall({ seed: payload.seed }).wall);
    const diceValue = Number.isInteger(payload.dice) ? payload.dice : null;
    // Keep legacy override: explicit skipIndex wins. Otherwise, derive from dice if provided.
    // This makes "dealer dice" actually affect dealing + revealed tile selection, matching rules_spec.md intent.
    const skipIndex = Number.isInteger(payload.skipIndex)
      ? payload.skipIndex
      : (diceValue !== null
        ? (((diceValue - 1) % wall.piles.length) + wall.piles.length) % wall.piles.length
        : Math.floor(Math.random() * wall.piles.length));
    if (wall.piles[skipIndex]) {
      wall.piles[skipIndex].isSkipped = true;
      wall.skipIndex = skipIndex;
      wall.remainingCount -= wall.piles[skipIndex].tiles.length;
    }
    const removedPile = wall.piles[skipIndex] ? clone(wall.piles[skipIndex].tiles) : [];
    const revealedTile = removedPile[0] ? removedPile[0].id : '';
    const dragonTileValue = calcDragonTile(revealedTile);

    // Position draw pointers relative to the removed pile (a practical proxy for the "break" in the wall).
    // currentDrawIndex moves forward (clockwise); reserveEndIndex moves backward (counterclockwise).
    if (Array.isArray(wall.piles) && wall.piles.length > 0 && Number.isInteger(skipIndex) && skipIndex >= 0) {
      wall.currentDrawIndex = (skipIndex + 1) % wall.piles.length;
      wall.reserveEndIndex = (skipIndex - 1 + wall.piles.length) % wall.piles.length;
    }
    const scoreboard = buildScoreboard(readyPlayers, dealerId, this.snapshot && this.snapshot.scoreboard, currentRound, totalRounds);
    this._resetMachine(PHASE.SHUFFLE);
    this._setSnapshot({ phase: PHASE.SHUFFLE, players: clone(readyPlayers), wall: clone(wall), dragonZone: null, scoreboard: clone(scoreboard), dealerId: dealerId, currentPlayerId: dealerId, turnIndex: 0, currentRound: currentRound, pendingResponse: null, pendingWin: null, currentDrawnTile: null, lastDraw: null, lastDiscard: null, lastKong: null, roundMeta: { seed: Object.prototype.hasOwnProperty.call(payload, 'seed') ? payload.seed : null, dice: diceValue, skipIndex: skipIndex } }, { forcePhaseEvent: true, reason: 'ROUND_BOOTSTRAP' });
    this.emit(EVENT.ROUND_STARTED, { dealerId: dealerId, currentRound: currentRound, totalRounds: totalRounds });
    const dealing = this.getSnapshot();
    dealing.phase = PHASE.DEAL;
    this._setSnapshot(dealing, { reason: 'SHUFFLE_COMPLETE' });
    this.emit(EVENT.SHUFFLED, { dealerId: dealerId, skipIndex: skipIndex, wall: clone(dealing.wall) });
    const live = this.getSnapshot();
    for (let turn = 0; turn < 13; turn += 1) {
      live.players.forEach(function eachPlayer(player) {
        const tile = drawFromWall(live.wall, false);
        if (!tile) { throw new Error('Not enough tiles while dealing initial hands.'); }
        player.hand.tiles.push(tile);
      });
    }
    const dealer = findPlayer(live.players, dealerId);
    const dealerTile = drawFromWall(live.wall, false);
    if (!dealer || !dealerTile) { throw new Error('Failed to give dealer the opening extra tile.'); }
    dealer.hand.tiles.push(dealerTile);
    live.phase = PHASE.PLAYER_ACTION;
    live.dragonZone = { revealedTile: revealedTile, dragonTileValue: dragonTileValue, removedPile: removedPile };
    live.currentPlayerId = dealerId;
    live.currentDrawnTile = clone(dealerTile);
    live.lastDraw = { playerId: dealerId, tile: clone(dealerTile) };
    live.pendingResponse = null;
    live.pendingWin = null;
    live.lastDiscard = null;
    live.lastKong = null;
    setDragonFlags(live);
    this._setSnapshot(live, { reason: 'DEAL_COMPLETE' });
    this.emit(EVENT.DEALT, { dealerId: dealerId, currentPlayerId: dealerId, dragonZone: clone(live.dragonZone), wallRemaining: live.wall ? live.wall.remainingCount : 0 });
    return { success: true, snapshot: this.getSnapshot(), legalActions: this._emitLegalActions() };
  };
  GameEngine.prototype.start = function start(options) { return this.startGame(options); };
  GameEngine.prototype.startGame = function startGame(options) {
    try { return this._bootstrapRound(options || {}); }
    catch (error) { const message = error && error.message ? error.message : String(error); this.emit(EVENT.ERROR, { reason: message, action: 'START_GAME' }); return { success: false, error: message, snapshot: this.getSnapshot() }; }
  };
  GameEngine.prototype.restartRound = function restartRound(options) { return this._bootstrapRound(Object.assign({}, options || {}, { fromSettlement: true })); };
  GameEngine.prototype._handleKongSettlement = function _handleKongSettlement(event) {
    const payload = event && event.payload ? event.payload : {};
    const kongPlayerId = payload.playerId;
    const kongType = payload.kongType;
    if (!kongPlayerId || !kongType || !this.snapshot) { return; }
    const scoreboard = ensureScoreboard(this.snapshot);
    if (!scoreboard.players) { return; }
    const allPlayerIds = Object.keys(scoreboard.players);
    if (kongType === 'STEAL_KONG') {
      const lastDiscard = this.snapshot.lastDiscard;
      const payerId = lastDiscard && lastDiscard.playerId ? lastDiscard.playerId : null;
      if (payerId && scoreboard.players[payerId] && scoreboard.players[kongPlayerId]) {
        scoreboard.players[payerId].score -= 4;
        scoreboard.players[kongPlayerId].score += 4;
        pushTransaction(scoreboard, { type: 'KONG_INSTANT', from: payerId, to: kongPlayerId, amount: 4, reason: '打杠' });
        this.emit(EVENT.KONG_SETTLED, { kongType: 'STEAL_KONG', winnerId: kongPlayerId, loserId: payerId, amount: 4 });
      }
    } else if (kongType === 'BRIGHT_KONG') {
      let totalPaid = 0;
      const payers = [];
      for (let i = 0; i < allPlayerIds.length; i += 1) {
        const playerId = allPlayerIds[i];
        if (playerId !== kongPlayerId && scoreboard.players[playerId]) {
          scoreboard.players[playerId].score -= 2;
          payers.push(playerId);
          totalPaid += 2;
        }
      }
      if (scoreboard.players[kongPlayerId]) {
        scoreboard.players[kongPlayerId].score += totalPaid;
      }
      pushTransaction(scoreboard, { type: 'KONG_INSTANT', from: payers, to: kongPlayerId, amount: 2, reason: '明杠' });
      this.emit(EVENT.KONG_SETTLED, { kongType: 'BRIGHT_KONG', winnerId: kongPlayerId, amount: totalPaid });
    } else if (kongType === 'ADDED_KONG') {
      let totalPaid = 0;
      const payers = [];
      for (let i = 0; i < allPlayerIds.length; i += 1) {
        const playerId = allPlayerIds[i];
        if (playerId !== kongPlayerId && scoreboard.players[playerId]) {
          scoreboard.players[playerId].score -= 1;
          payers.push(playerId);
          totalPaid += 1;
        }
      }
      if (scoreboard.players[kongPlayerId]) {
        scoreboard.players[kongPlayerId].score += totalPaid;
      }
      pushTransaction(scoreboard, { type: 'KONG_INSTANT', from: payers, to: kongPlayerId, amount: 1, reason: '加杠' });
      this.emit(EVENT.KONG_SETTLED, { kongType: 'ADDED_KONG', winnerId: kongPlayerId, amount: totalPaid });
    }
    syncPlayersFromScoreboard(this.snapshot);
    this.emit(EVENT.SNAPSHOT_CHANGED, { currentPlayerId: this.snapshot.currentPlayerId || null, dealerId: this.snapshot.dealerId || null });
  };

  GameEngine.prototype._handlePongDragonSettlement = function _handlePongDragonSettlement(event) {
    const payload = event && event.payload ? event.payload : {};
    const playerId = payload.playerId;
    const fromPlayer = payload.fromPlayer;
    const tileId = payload.tileId;
    if (!playerId || !fromPlayer || !tileId || !this.snapshot) { return; }

    const dragonZone = this.snapshot.dragonZone || {};
    // Rule 8.7.2: ponging the revealed tile triggers instant payment (discarder pays 4).
    if (!dragonZone.revealedTile || tileId !== dragonZone.revealedTile) { return; }

    const scoreboard = ensureScoreboard(this.snapshot);
    if (!scoreboard.players || !scoreboard.players[playerId] || !scoreboard.players[fromPlayer]) { return; }

    scoreboard.players[fromPlayer].score -= 4;
    scoreboard.players[playerId].score += 4;
    pushTransaction(scoreboard, { type: 'PONG_DRAGON', from: fromPlayer, to: playerId, amount: 4, reason: '碰翻牌' });
    syncPlayersFromScoreboard(this.snapshot);
    this.emit(EVENT.SNAPSHOT_CHANGED, { currentPlayerId: this.snapshot.currentPlayerId || null, dealerId: this.snapshot.dealerId || null });
  };

  GameEngine.prototype._applyWinSettlement = function _applyWinSettlement(pendingWin) {
    if (!this.snapshot || !pendingWin || !pendingWin.winnerId) { return; }
    const snapshot = this.snapshot;
    const scoreboard = ensureScoreboard(snapshot);
    if (!scoreboard.players || !scoreboard.players[pendingWin.winnerId]) { return; }

    snapshot.pendingWin = snapshot.pendingWin || pendingWin;
    if (snapshot.pendingWin && snapshot.pendingWin.settled) { return; }

    const details = computeScoreDetails(snapshot, pendingWin);
    const winnerId = pendingWin.winnerId;
    const allIds = Object.keys(scoreboard.players);
    const losers = allIds.filter(function keep(id) { return id !== winnerId; });

    losers.forEach(function pay(id) {
      if (scoreboard.players[id]) {
        scoreboard.players[id].score -= details.finalPayment;
        scoreboard.players[id].totalLosses = (scoreboard.players[id].totalLosses || 0) + 1;
      }
    });
    scoreboard.players[winnerId].score += details.finalPayment * losers.length;
    scoreboard.players[winnerId].totalWins = (scoreboard.players[winnerId].totalWins || 0) + 1;

    pushTransaction(scoreboard, {
      type: 'WIN',
      from: losers,
      to: winnerId,
      amount: details.finalPayment,
      reason: '胡牌' + (details.isPaoDragonSuccess ? '（抛龙×2）' : '') + ' ' + upper(pendingWin.handType || '')
    });

    // Rule 8.3: update dealer streak for next round. (Scoring uses current dealerStreak; then we update it.)
    const currentDealerId = snapshot.dealerId || null;
    const currentStreak = Number.isFinite(details.dealerStreak) ? details.dealerStreak : 0;
    const nextStreak = winnerId && currentDealerId && winnerId === currentDealerId ? currentStreak + 1 : 0;
    setDealerStreak(scoreboard, nextStreak);

    snapshot.pendingWin = Object.assign({}, snapshot.pendingWin || {}, pendingWin, {
      scoreDetails: clone(details),
      settled: true
    });

    syncPlayersFromScoreboard(snapshot);
  };

  GameEngine.prototype._applyWallEmptySettlement = function _applyWallEmptySettlement() {
    if (!this.snapshot) { return; }
    const scoreboard = ensureScoreboard(this.snapshot);
    // Rule 8.3.3: draw resets streak, dealer unchanged.
    setDealerStreak(scoreboard, 0);
    syncPlayersFromScoreboard(this.snapshot);
  };

  GameEngine.prototype._resolveSettleGameOver = function _resolveSettleGameOver(action) {
    if (typeof action.gameOver === 'boolean') { return action.gameOver; }
    const scoreboard = this.snapshot && this.snapshot.scoreboard ? this.snapshot.scoreboard : null;
    if (!scoreboard || typeof scoreboard.totalRounds !== 'number' || scoreboard.totalRounds <= 0) { return false; }
    return ((typeof scoreboard.currentRound === 'number' ? scoreboard.currentRound : 0) + 1) >= scoreboard.totalRounds;
  };
  GameEngine.prototype.getLegalActions = function getLegalActions() {
    const snapshot = this.snapshot || {};
    const phase = this.getPhase();
    if (!this.ruleEngine || typeof this.ruleEngine.getLegalActions !== 'function') { return { phase: phase, mode: 'NONE', actionsByPlayer: {} }; }
    if (phase === PHASE.WAIT_RESPONSE) {
      const pending = snapshot.pendingResponse || {};
      return Object.assign({ phase: phase }, this.ruleEngine.getLegalActions(snapshot, { discarderId: pending.discarderId || (snapshot.lastDiscard && snapshot.lastDiscard.playerId) || null, discardedTile: pending.discardedTile || (snapshot.lastDiscard && snapshot.lastDiscard.tile) || null }));
    }
    if (phase === PHASE.PLAYER_ACTION || phase === PHASE.DISCARD) {
      return Object.assign({ phase: phase }, this.ruleEngine.getLegalActions(snapshot, { playerId: snapshot.currentPlayerId || null, drawnTile: snapshot.currentDrawnTile || null }));
    }
    if (phase === PHASE.DRAW_TILE || phase === PHASE.KONG_DRAW) {
      return { phase: phase, mode: 'DRAW', actionsByPlayer: snapshot.currentPlayerId ? { [snapshot.currentPlayerId]: [{ type: ACTION.DRAW, playerId: snapshot.currentPlayerId }] } : {} };
    }
    if (phase === PHASE.WIN || phase === PHASE.SETTLEMENT) {
      return { phase: phase, mode: 'SETTLEMENT', actionsByPlayer: snapshot.currentPlayerId ? { [snapshot.currentPlayerId]: [{ type: ACTION.SETTLE, playerId: snapshot.currentPlayerId }] } : {} };
    }
    return { phase: phase, mode: 'NONE', actionsByPlayer: {} };
  };
  GameEngine.prototype.dispatch = function dispatch(action) {
    const command = normalizeAction(action);
    if (!command.type) {
      this.emit(EVENT.ERROR, { reason: 'Missing action type.', action: clone(action || null) });
      return { success: false, error: 'Missing action type.', snapshot: this.getSnapshot(), legalActions: this.getLegalActions() };
    }
    if (command.type === ACTION.SETTLE && this.getPhase() === PHASE.SETTLEMENT) { command.gameOver = this._resolveSettleGameOver(command); }
    try {
      const result = this.resolver.resolve(this.snapshot, command);
      if (!result || !result.success) {
        (result && result.events ? result.events : []).forEach((event) => this.emit(event.type, event.payload || {}));
        this.emit(EVENT.ACTION_RESOLVED, { success: false, action: clone(command), error: result && result.error ? result.error : 'Unknown action error.' });
        if (result && result.error) { this.emit(EVENT.ERROR, { reason: result.error, action: clone(command) }); }
        return { success: false, error: result && result.error ? result.error : 'Unknown action error.', snapshot: this.getSnapshot(), result: result || null, legalActions: this.getLegalActions() };
      }
      const previousPhase = this.getPhase();
      this._setSnapshot(result.snapshot, { allowSelf: previousPhase === result.nextState, reason: command.type });

      // Make sure score mutations (WIN settlement, wall-empty streak reset) are present in the same snapshot
      // consumed by UI event handlers.
      (result.events || []).forEach((evt) => {
        if (!evt || !evt.type) { return; }
        if (evt.type === EVENT.WIN_DECLARED) {
          this._applyWinSettlement(this.snapshot.pendingWin || evt.payload || null);
        } else if (evt.type === EVENT.WALL_EMPTY) {
          this._applyWallEmptySettlement();
        }
      });

      (result.events || []).forEach((event) => this.emit(event.type, event.payload || {}));
      this.emit(EVENT.ACTION_RESOLVED, { success: true, action: clone(command), nextState: result.nextState, diff: clone(result.diff || {}) });

      // Do not auto-restart the next round here.
      // The UI pre-game sequence (dealer dice roll) must happen before dealing and revealing dragon.
      // main.js will call controller.start(...) after the dealer dice is resolved.
      return { success: true, snapshot: this.getSnapshot(), result: result, restartedRound: null, legalActions: this._emitLegalActions() };
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      this.emit(EVENT.ERROR, { reason: message, action: clone(command) });
      return { success: false, error: message, snapshot: this.getSnapshot(), legalActions: this.getLegalActions() };
    }
  };

  return GameEngine;
});
