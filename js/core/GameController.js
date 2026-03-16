(function attachGameController(root, factory) {
  if (typeof module === 'object' && module.exports) {
    let gameEngineModule = null;
    try { gameEngineModule = require('./GameEngine.js'); } catch (_error) {}
    module.exports = factory(gameEngineModule);
    return;
  }
  const GameController = factory(root.GameEngine || (root.MahjongCore && root.MahjongCore.GameEngine) || (root.MahjongEngine && root.MahjongEngine.GameEngine));
  root.GameController = GameController;
  root.MahjongCore = root.MahjongCore || {};
  root.MahjongCore.GameController = GameController;
})(typeof globalThis !== 'undefined' ? globalThis : this, function gameControllerFactory(GameEngine) {
  'use strict';

  function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
  function upper(value) { return typeof value === 'string' ? value.trim().toUpperCase() : ''; }
  function createEngine(engineOption, options) {
    if (engineOption && typeof engineOption.dispatch === 'function' && typeof engineOption.on === 'function') { return engineOption; }
    const EngineCtor = typeof engineOption === 'function' ? engineOption : GameEngine;
    if (typeof EngineCtor !== 'function') { throw new Error('GameController requires a GameEngine instance or constructor.'); }
    return new EngineCtor(options || {});
  }
  function createAIPlayer(aiOption, options) {
    if (!aiOption) { return null; }
    if (typeof aiOption.bindController === 'function') { return aiOption; }
    if (typeof aiOption.createAIPlayer === 'function') { return aiOption.createAIPlayer(options || {}); }
    if (aiOption.AIPlayer && typeof aiOption.AIPlayer === 'function') { return new aiOption.AIPlayer(options || {}); }
    if (typeof aiOption === 'function') { return new aiOption(options || {}); }
    return aiOption;
  }
  function normalizeTileSelection(selection) {
    if (typeof selection === 'string') { return { tileId: selection }; }
    const value = selection && typeof selection === 'object' ? selection : {};
    return {
      tileId: typeof value.tileId === 'string' ? value.tileId : (typeof value.id === 'string' ? value.id : (value.tile && typeof value.tile.id === 'string' ? value.tile.id : '')),
      tileUid: typeof value.tileUid === 'string' ? value.tileUid : (typeof value.uid === 'string' ? value.uid : (value.tile && typeof value.tile.uid === 'string' ? value.tile.uid : '')),
      tile: value.tile && typeof value.tile === 'object' ? clone(value.tile) : null
    };
  }

  function GameController(options) {
    const payload = options || {};
    this.options = clone(payload);
    this.selectors = clone(payload.selectors || {});
    this.rules = payload.rules || null;
    this.aiPlayer = createAIPlayer(payload.aiPlayer, payload.aiOptions || {});
    this.renderers = payload.renderers || {};
    this.listeners = {};
    this._autoPassTimers = {};
    this.engine = createEngine(payload.engine, { rules: this.rules, aiPlayer: this.aiPlayer });
    this._bindRenderers();
    this.unsubscribeEngine = this.engine.on('*', this._handleEngineEvent.bind(this));
    if (this.aiPlayer && typeof this.aiPlayer.bindController === 'function') { this.aiPlayer.bindController(this); }
  }

  GameController.ACTION = GameEngine && GameEngine.ACTION ? GameEngine.ACTION : {};
  GameController.EVENT = GameEngine && GameEngine.EVENT ? GameEngine.EVENT : {};

  GameController.prototype.on = function on(type, handler) {
    if (typeof type !== 'string' || typeof handler !== 'function') { return function noop() {}; }
    this.listeners[type] = this.listeners[type] || [];
    this.listeners[type].push(handler);
    const controller = this;
    return function unsubscribe() { controller.off(type, handler); };
  };
  GameController.prototype.off = function off(type, handler) {
    if (!this.listeners[type]) { return this; }
    if (typeof handler !== 'function') { this.listeners[type] = []; return this; }
    this.listeners[type] = this.listeners[type].filter(function keep(item) { return item !== handler; });
    return this;
  };
  GameController.prototype.once = function once(type, handler) {
    const controller = this;
    function wrapped(event) { controller.off(type, wrapped); handler(event); }
    return this.on(type, wrapped);
  };
  GameController.prototype.emit = function emit(type, payload) {
    const event = { type: type, payload: clone(payload || {}), phase: this.getPhase(), snapshot: this.getSnapshot(), controller: this };
    ((this.listeners[type] || []).slice()).concat((this.listeners['*'] || []).slice()).forEach(function call(handler) { handler(event); });
    return event;
  };
  GameController.prototype.destroy = function destroy() {
    if (typeof this.unsubscribeEngine === 'function') { this.unsubscribeEngine(); this.unsubscribeEngine = null; }
    if (this.aiPlayer && typeof this.aiPlayer.destroy === 'function') { this.aiPlayer.destroy(); }
    const timers = this._autoPassTimers || {};
    Object.keys(timers).forEach(function clear(id) { clearTimeout(timers[id]); });
    this._autoPassTimers = {};
    this.listeners = {};
  };
  GameController.prototype.getSnapshot = function getSnapshot() { return this.engine && typeof this.engine.getSnapshot === 'function' ? this.engine.getSnapshot() : null; };
  GameController.prototype.getState = function getState() { return this.getSnapshot(); };
  GameController.prototype.getPhase = function getPhase() { return this.engine && typeof this.engine.getPhase === 'function' ? this.engine.getPhase() : ''; };
  GameController.prototype.getLegalActions = function getLegalActions() { return this.engine && typeof this.engine.getLegalActions === 'function' ? this.engine.getLegalActions() : { actionsByPlayer: {} }; };
  GameController.prototype.getCurrentPlayerId = function getCurrentPlayerId() { return this.engine && typeof this.engine.getCurrentPlayerId === 'function' ? this.engine.getCurrentPlayerId() : null; };

  GameController.prototype._bindRenderers = function _bindRenderers() {
    const board = this.renderers.board || null;
    const animation = this.renderers.animation || null;
    const tile = this.renderers.tile || null;

    if (board && typeof board.setTileRenderer === 'function') { board.setTileRenderer(tile || null); }
    if (board && typeof board.setActionHandler === 'function') { board.setActionHandler(this._handleUiActionRequest.bind(this)); }
    if (board && typeof board.bindController === 'function') { board.bindController(this); }
    if (tile && typeof tile.bindController === 'function') { tile.bindController(this); }
    if (animation && typeof animation.bindController === 'function') { animation.bindController(this); }
    if (animation && typeof animation.setOnAnimationComplete === 'function') {
      animation.setOnAnimationComplete(this._handleAnimationComplete.bind(this));
    }
  };

  GameController.prototype._handleAnimationComplete = function _handleAnimationComplete(payload) {
    this.emit('UI_ANIMATION_FINISHED', payload || {});
  };

  GameController.prototype._handleUiActionRequest = function _handleUiActionRequest(request) {
    const payload = request || {};
    const type = upper(payload.type);
    const playerId = payload.playerId || this.getCurrentPlayerId();
    const actionPayload = payload.payload || {};
    const selectedTile = payload.selectedTile || null;

    if (type === 'DRAW') { return this.playerDraw(playerId, actionPayload); }
    if (type === 'DISCARD') { return this.playerDiscard(playerId, selectedTile || actionPayload, actionPayload); }
    if (type === 'PASS') { return this.playerPass(playerId, actionPayload); }
    if (type === 'PONG') { return this.playerPong(playerId, actionPayload); }
    if (type === 'KONG') { return this.playerKong(playerId, actionPayload); }
    if (type === 'WIN') { return this.playerWin(playerId, actionPayload); }
    if (type === 'PAO_DRAGON') { return this.playerPaoDragon(playerId, actionPayload); }
    if (type === 'SETTLE') { return this.settleRound(actionPayload); }
    return null;
  };

  GameController.prototype._notifyRenderers = function _notifyRenderers(event) {
    const board = this.renderers.board || null;
    const animation = this.renderers.animation || null;
    const tile = this.renderers.tile || null;
    const shouldRenderBoard = event && (event.type === 'SNAPSHOT_CHANGED' || event.type === 'ROUND_STARTED' || event.type === 'SHUFFLED' || event.type === 'DEALT' || event.type === 'DISCARDED' || event.type === 'PONG_APPLIED' || event.type === 'KONG_APPLIED' || event.type === 'WIN_DECLARED' || event.type === 'PAO_DRAGON_APPLIED' || event.type === 'SETTLEMENT_READY' || event.type === 'ROUND_ADVANCED' || event.type === 'LEGAL_ACTIONS_UPDATED');
    const isDrawEvent = !!(event && event.type === 'DRAWN');
    const renderContext = { legalActions: this.getLegalActions() };

    if (board) {
      if (typeof board.handleEvent === 'function') { board.handleEvent(event); }
      else if (typeof board.onEngineEvent === 'function') { board.onEngineEvent(event); }
      if (shouldRenderBoard && typeof board.render === 'function') { board.render(event.snapshot, event, renderContext); }
    }

    if (animation) {
      if (isDrawEvent && typeof animation.animateDrawAndSort === 'function') {
        animation.animateDrawAndSort(event, board, renderContext);
      } else if (typeof animation.handleEvent === 'function') { animation.handleEvent(event); }
      else if (typeof animation.onEngineEvent === 'function') { animation.onEngineEvent(event); }
    }

    if (tile) {
      if (typeof tile.handleEvent === 'function') { tile.handleEvent(event); }
      else if (typeof tile.onEngineEvent === 'function') { tile.onEngineEvent(event); }
    }
  };
  GameController.prototype._handleEngineEvent = function _handleEngineEvent(event) {
    this._notifyRenderers(event);
    this.emit(event.type, event.payload || {});

    if (event.type === 'LEGAL_ACTIONS_UPDATED') {
      this._autoPassIfNeeded();
    }
  };

  GameController.prototype._autoPassIfNeeded = function _autoPassIfNeeded() {
    const legalActions = this.getLegalActions();
    if (!legalActions || !legalActions.actionsByPlayer) {
      return;
    }

    const snapshot = this.getSnapshot();
    if (!snapshot || !snapshot.players) {
      return;
    }

    // Auto-pass is only for real human players and only valid during WAIT_RESPONSE.
    // Otherwise the delayed PASS can fire after the game already moved to DRAW_TILE,
    // causing repeated "PASS is only allowed in WAIT_RESPONSE" engine errors and apparent stalls.
    if (upper(snapshot.phase) !== 'WAIT_RESPONSE') {
      const timers = this._autoPassTimers || {};
      Object.keys(timers).forEach(function clear(id) { clearTimeout(timers[id]); });
      this._autoPassTimers = {};
      return;
    }

    const humanPlayers = snapshot.players.filter(function(p) {
      return p && p.isHuman;
    });

    for (let i = 0; i < humanPlayers.length; i += 1) {
      const player = humanPlayers[i];
      const actions = legalActions.actionsByPlayer[player.id];
      const existingTimer = this._autoPassTimers && this._autoPassTimers[player.id];

      if (!actions || actions.length === 0) {
        if (existingTimer) {
          clearTimeout(existingTimer);
          delete this._autoPassTimers[player.id];
        }
        continue;
      }

      const hasOnlyPass = actions.length === 1 && upper(actions[0].type) === 'PASS';
      if (hasOnlyPass) {
        const controller = this;
        if (existingTimer) {
          clearTimeout(existingTimer);
        }
        this._autoPassTimers[player.id] = setTimeout(function() {
          delete controller._autoPassTimers[player.id];
          const snap2 = controller.getSnapshot();
          if (!snap2 || upper(snap2.phase) !== 'WAIT_RESPONSE') {
            return;
          }
          const legal2 = controller.getLegalActions();
          const actions2 = legal2 && legal2.actionsByPlayer ? legal2.actionsByPlayer[player.id] : null;
          const stillOnlyPass = actions2 && actions2.length === 1 && upper(actions2[0].type) === 'PASS';
          if (!stillOnlyPass) {
            return;
          }
          controller.playerPass(player.id);
        }, 100);
      } else if (existingTimer) {
        clearTimeout(existingTimer);
        delete this._autoPassTimers[player.id];
      }
    }
  };
  GameController.prototype._dispatch = function _dispatch(type, payload) {
    if (!this.engine || typeof this.engine.dispatch !== 'function') { throw new Error('GameEngine is not available.'); }
    return this.engine.dispatch(Object.assign({ type: upper(type) }, payload || {}));
  };

  GameController.prototype.start = function start(options) { return this.startGame(options); };
  GameController.prototype.startGame = function startGame(options) {
    if (!this.engine || typeof this.engine.startGame !== 'function') { throw new Error('GameEngine is not available.'); }
    return this.engine.startGame(options || {});
  };
  GameController.prototype.dispatchAction = function dispatchAction(action) { return this._dispatch(action && action.type, action || {}); };
  GameController.prototype.playerDraw = function playerDraw(playerId, options) { return this._dispatch('DRAW', Object.assign({}, options || {}, { playerId: playerId || this.getCurrentPlayerId() })); };
  GameController.prototype.playerDiscard = function playerDiscard(playerId, tileSelection, options) {
    const tile = normalizeTileSelection(tileSelection);
    return this._dispatch('DISCARD', Object.assign({}, options || {}, tile, { playerId: playerId || this.getCurrentPlayerId() }));
  };
  GameController.prototype.playerPass = function playerPass(playerId, options) { return this._dispatch('PASS', Object.assign({}, options || {}, { playerId: playerId || this.getCurrentPlayerId() })); };
  GameController.prototype.playerPong = function playerPong(playerId, options) { return this._dispatch('PONG', Object.assign({}, options || {}, { playerId: playerId || this.getCurrentPlayerId() })); };
  GameController.prototype.playerKong = function playerKong(playerId, options) { return this._dispatch('KONG', Object.assign({}, options || {}, { playerId: playerId || this.getCurrentPlayerId() })); };
  GameController.prototype.playerWin = function playerWin(playerId, options) { return this._dispatch('WIN', Object.assign({}, options || {}, { playerId: playerId || this.getCurrentPlayerId() })); };
  GameController.prototype.playerPaoDragon = function playerPaoDragon(playerId, options) { return this._dispatch('PAO_DRAGON', Object.assign({}, options || {}, { playerId: playerId || this.getCurrentPlayerId() })); };
  GameController.prototype.settleRound = function settleRound(options) { return this._dispatch('SETTLE', Object.assign({}, options || {})); };

  return GameController;
});

