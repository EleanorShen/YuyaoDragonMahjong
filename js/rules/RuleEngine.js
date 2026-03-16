/**
 * Rule engine module.
 * Pure snapshot computation only: no engine/controller/ui dependencies.
 */
(function attachRuleEngine(root, factory) {
  if (typeof module === 'object' && module.exports) {
    let winCheckerModule = null;
    try {
      winCheckerModule = require('./WinChecker.js');
    } catch (_error) {
      winCheckerModule = null;
    }
    module.exports = factory(winCheckerModule);
    return;
  }

  const api = factory(root.WinChecker || (root.MahjongRules && root.MahjongRules.WinChecker));
  root.RuleEngine = api;
  root.MahjongRules = root.MahjongRules || {};
  root.MahjongRules.RuleEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ruleEngineFactory(winCheckerModule) {
  'use strict';

  const ACTION = Object.freeze({
    WIN: 'WIN',
    KONG: 'KONG',
    PONG: 'PONG',
    PAO_DRAGON: 'PAO_DRAGON',
    DISCARD: 'DISCARD',
    PASS: 'PASS'
  });

  const KONG_TYPE = Object.freeze({
    STEAL_KONG: 'STEAL_KONG',
    BRIGHT_KONG: 'BRIGHT_KONG',
    ADDED_KONG: 'ADDED_KONG'
  });

  const ACTION_PRIORITY = Object.freeze({
    WIN: 100,
    KONG: 60,
    PONG: 50,
    PASS: 0
  });

  function getWinCheckerApi(dependency) {
    if (!dependency) {
      return null;
    }
    if (typeof dependency.checkWinPattern === 'function') {
      return dependency;
    }
    if (dependency.WinChecker && typeof dependency.WinChecker.prototype.checkWinPattern === 'function') {
      return new dependency.WinChecker();
    }
    return null;
  }

  const winCheckerApi = getWinCheckerApi(winCheckerModule);

  function ensureWinChecker() {
    if (!winCheckerApi) {
      throw new Error('RuleEngine requires WinChecker module.');
    }
  }

  function normalizeTile(tile) {
    if (!tile || typeof tile.id !== 'string') {
      return null;
    }
    return {
      id: tile.id,
      isDragon: !!tile.isDragon,
      uid: typeof tile.uid === 'string' ? tile.uid : tile.id + '#tmp',
      source: tile.source === 'WALL' || tile.source === 'KONG_END' ? tile.source : null
    };
  }

  function normalizeTiles(tiles) {
    if (!Array.isArray(tiles)) {
      return [];
    }
    const out = [];
    for (let i = 0; i < tiles.length; i += 1) {
      const tile = normalizeTile(tiles[i]);
      if (tile) {
        out.push(tile);
      }
    }
    return out;
  }

  function countTile(tiles, tileId) {
    let count = 0;
    for (let i = 0; i < tiles.length; i += 1) {
      if (tiles[i].id === tileId) {
        count += 1;
      }
    }
    return count;
  }

  function hasExposedPong(player, tileId) {
    const exposed = player && player.hand && Array.isArray(player.hand.exposed) ? player.hand.exposed : [];
    for (let i = 0; i < exposed.length; i += 1) {
      const meld = exposed[i];
      if (meld && meld.type === 'PONG' && Array.isArray(meld.tiles) && meld.tiles.length >= 3 && meld.tiles[0].id === tileId) {
        return true;
      }
    }
    return false;
  }

  function findPlayer(gameState, playerId) {
    if (!gameState || !Array.isArray(gameState.players)) {
      return null;
    }
    for (let i = 0; i < gameState.players.length; i += 1) {
      if (gameState.players[i] && gameState.players[i].id === playerId) {
        return gameState.players[i];
      }
    }
    return null;
  }

  function findPlayerIndex(gameState, playerId) {
    if (!gameState || !Array.isArray(gameState.players)) {
      return -1;
    }
    for (let i = 0; i < gameState.players.length; i += 1) {
      if (gameState.players[i] && gameState.players[i].id === playerId) {
        return i;
      }
    }
    return -1;
  }

  function buildResponseOrder(gameState, discarderId) {
    if (!gameState || !Array.isArray(gameState.players) || gameState.players.length === 0) {
      return [];
    }
    const discarderIndex = findPlayerIndex(gameState, discarderId);
    if (discarderIndex < 0) {
      return [];
    }
    const order = [];
    const n = gameState.players.length;
    for (let offset = 1; offset < n; offset += 1) {
      const idx = (discarderIndex + offset) % n;
      const player = gameState.players[idx];
      if (player && typeof player.id === 'string') {
        order.push(player.id);
      }
    }
    return order;
  }

  /**
   * Rule 5.2: pong from discard when hand has at least two same tiles.
   */
  function canPong(player, discardedTile) {
    if (!player || !player.hand || !discardedTile || typeof discardedTile.id !== 'string') {
      return false;
    }
    const handTiles = normalizeTiles(player.hand.tiles);
    return countTile(handTiles, discardedTile.id) >= 2;
  }

  /**
   * Rule 5.3.1 / 5.3.2 / 5.3.3 / 5.3.4:
   * - STEAL_KONG: 3 in hand + opponent discard, but blocked if already ponged same tile.
   * - BRIGHT_KONG: 4 concealed same tiles in own turn.
   * - ADDED_KONG: already exposed pong + drew the 4th tile.
   */
  function canKong(player, tile, context) {
    const options = context || {};
    if (!player || !player.hand) {
      return { canKong: false, kongTypes: [] };
    }
    if (!tile || typeof tile.id !== 'string') {
      return { canKong: false, kongTypes: [] };
    }

    const handTiles = normalizeTiles(player.hand.tiles);
    const kongTypes = [];
    const tileId = tile.id;
    const count = countTile(handTiles, tileId);
    const fromDiscard = !!options.fromDiscard;

    if (fromDiscard) {
      if (count >= 3 && !hasExposedPong(player, tileId)) {
        kongTypes.push(KONG_TYPE.STEAL_KONG);
      }
    } else {
      if (count >= 4) {
        kongTypes.push(KONG_TYPE.BRIGHT_KONG);
      }
      if (hasExposedPong(player, tileId) && count >= 1) {
        kongTypes.push(KONG_TYPE.ADDED_KONG);
      }
    }

    return { canKong: kongTypes.length > 0, kongTypes: kongTypes };
  }

  /**
   * Rule 6 + Rule 7:
   * - self draw uses full hand check.
   * - discard win is a special path and must be checked by canDiscardWin.
   */
  function canWin(tiles) {
    ensureWinChecker();
    const hand = normalizeTiles(tiles);
    return winCheckerApi.checkWinPattern(hand);
  }

  /**
   * Rule 7.2 listening helper.
   */
  function isListening(handTiles, dragonTileValue, exposedMelds) {
    ensureWinChecker();
    const exposed = Array.isArray(exposedMelds) ? exposedMelds : [];
    const hasExposed = exposed.length > 0 && typeof winCheckerApi.calcReadyHandPlansWithExposed === 'function';
    const plans = hasExposed
      ? winCheckerApi.calcReadyHandPlansWithExposed(normalizeTiles(handTiles), exposed, dragonTileValue)
      : winCheckerApi.calcReadyHandPlans(normalizeTiles(handTiles), dragonTileValue);
    const waitingSet = new Set();
    for (let i = 0; i < plans.length; i += 1) {
      for (let j = 0; j < plans[i].waitingTiles.length; j += 1) {
        waitingSet.add(plans[i].waitingTiles[j]);
      }
    }
    return {
      isListening: plans.length > 0,
      plans: plans,
      waitingTiles: Array.from(waitingSet)
    };
  }

  /**
   * Rule 7.2:
   * Only listening players can win on another player's discard.
   */
  function canDiscardWin(player, discardedTile) {
    ensureWinChecker();
    if (!player || !player.hand || !discardedTile || typeof discardedTile.id !== 'string') {
      return { canWin: false, reason: 'INVALID_INPUT', winDetail: null };
    }

    const waiting = Array.isArray(player.hand.waitingTiles) ? player.hand.waitingTiles : [];
    if (!player.hand.isReadyHand || waiting.indexOf(discardedTile.id) < 0) {
      return { canWin: false, reason: 'NOT_READY_HAND', winDetail: null };
    }

    const fullHand = normalizeTiles(player.hand.tiles).concat([normalizeTile(discardedTile)]);
    const exposed = player.hand && Array.isArray(player.hand.exposed) ? player.hand.exposed : [];
    const winDetail = exposed.length > 0 && typeof winCheckerApi.checkWinPatternWithExposed === 'function'
      ? winCheckerApi.checkWinPatternWithExposed(fullHand, exposed)
      : winCheckerApi.checkWinPattern(fullHand);
    if (!winDetail.valid) {
      return { canWin: false, reason: 'PATTERN_NOT_VALID', winDetail: winDetail };
    }
    return { canWin: true, reason: 'OK', winDetail: winDetail };
  }

  /**
   * Rule 4.1 + Rule 8.5:
   * Current turn action set after draw/start hand.
   */
  function getSelfTurnActions(gameState, playerId, drawnTile) {
    ensureWinChecker();
    const player = findPlayer(gameState, playerId);
    if (!player || !player.hand) {
      return [];
    }

    const actions = [];
    const handTiles = normalizeTiles(player.hand.tiles);
    const exposed = player.hand && Array.isArray(player.hand.exposed) ? player.hand.exposed : [];
    const draw = normalizeTile(drawnTile);
    const dragonTileValue = gameState && gameState.dragonZone ? gameState.dragonZone.dragonTileValue : '';

    const winDetail = exposed.length > 0 && typeof winCheckerApi.checkWinPatternWithExposed === 'function'
      ? winCheckerApi.checkWinPatternWithExposed(handTiles, exposed)
      : winCheckerApi.checkWinPattern(handTiles);
    if (winDetail.valid) {
      actions.push({
        type: ACTION.WIN,
        playerId: playerId,
        winType: 'SELF',
        handType: winDetail.type,
        isSevenWinds: !!winDetail.isSevenWinds
      });
    }

    const candidateIds = new Set(handTiles.map(function mapId(tile) { return tile.id; }));
    candidateIds.forEach(function each(tileId) {
      const kongResult = canKong(player, { id: tileId }, { fromDiscard: false });
      if (kongResult.canKong) {
        for (let i = 0; i < kongResult.kongTypes.length; i += 1) {
          actions.push({
            type: ACTION.KONG,
            playerId: playerId,
            kongType: kongResult.kongTypes[i],
            tileId: tileId
          });
        }
      }
    });

    const canCheckPao = !!draw && draw.source === 'WALL' && !player.hand.isPaoDragon;
    if (canCheckPao) {
      const pao = exposed.length > 0 && typeof winCheckerApi.checkPaoDragonConditionWithExposed === 'function'
        ? winCheckerApi.checkPaoDragonConditionWithExposed(handTiles, exposed)
        : winCheckerApi.checkPaoDragonCondition(handTiles);
      if (pao.canPao) {
        actions.push({
          type: ACTION.PAO_DRAGON,
          playerId: playerId,
          discardTile: pao.discardTile || null
        });
      }
    }

    if (handTiles.length > 0) {
      actions.push({
        type: ACTION.DISCARD,
        playerId: playerId
      });
    }

    return actions;
  }

  /**
   * Rule 5.4 + Rule 5.2 + Rule 5.3 + Rule 7.2:
   * build response actions for every non-discarder player.
   */
  function getResponseActions(gameState, discarderId, discardedTile) {
    ensureWinChecker();
    const discard = normalizeTile(discardedTile);
    if (!discard || !discarderId) {
      return { actionsByPlayer: {}, order: [] };
    }

    const order = buildResponseOrder(gameState, discarderId);
    const actionsByPlayer = {};
    for (let i = 0; i < order.length; i += 1) {
      const pid = order[i];
      const player = findPlayer(gameState, pid);
      if (!player) {
        continue;
      }

      const actions = [];
      const win = canDiscardWin(player, discard);
      if (win.canWin) {
        actions.push({
          type: ACTION.WIN,
          playerId: pid,
          priority: ACTION_PRIORITY.WIN,
          winType: 'DISCARD',
          handType: win.winDetail.type,
          isSevenWinds: !!win.winDetail.isSevenWinds
        });
      }

      const kong = canKong(player, discard, { fromDiscard: true });
      if (kong.canKong) {
        for (let k = 0; k < kong.kongTypes.length; k += 1) {
          actions.push({
            type: ACTION.KONG,
            playerId: pid,
            priority: ACTION_PRIORITY.KONG,
            kongType: kong.kongTypes[k],
            tileId: discard.id
          });
        }
      }

      if (canPong(player, discard)) {
        actions.push({
          type: ACTION.PONG,
          playerId: pid,
          priority: ACTION_PRIORITY.PONG,
          tileId: discard.id
        });
      }

      actions.push({
        type: ACTION.PASS,
        playerId: pid,
        priority: ACTION_PRIORITY.PASS
      });

      actionsByPlayer[pid] = actions;
    }

    return {
      actionsByPlayer: actionsByPlayer,
      order: order
    };
  }

  function actionPriority(actionType) {
    if (actionType === ACTION.WIN) {
      return ACTION_PRIORITY.WIN;
    }
    if (actionType === ACTION.KONG) {
      return ACTION_PRIORITY.KONG;
    }
    if (actionType === ACTION.PONG) {
      return ACTION_PRIORITY.PONG;
    }
    return ACTION_PRIORITY.PASS;
  }

  /**
   * Rule 5.3.5 + ambiguity #8:
   * response priority is WIN > KONG/PONG, then nearest player in turn order.
   */
  function resolveResponsePriority(gameState, discarderId, responses) {
    const responseList = Array.isArray(responses) ? responses.slice() : [];
    if (responseList.length === 0) {
      return null;
    }

    const order = buildResponseOrder(gameState, discarderId);
    const rank = {};
    for (let i = 0; i < order.length; i += 1) {
      rank[order[i]] = i;
    }

    responseList.sort(function compare(a, b) {
      const pA = actionPriority(a.action);
      const pB = actionPriority(b.action);
      if (pA !== pB) {
        return pB - pA;
      }
      const rA = Object.prototype.hasOwnProperty.call(rank, a.playerId) ? rank[a.playerId] : Number.MAX_SAFE_INTEGER;
      const rB = Object.prototype.hasOwnProperty.call(rank, b.playerId) ? rank[b.playerId] : Number.MAX_SAFE_INTEGER;
      return rA - rB;
    });

    return responseList[0];
  }

  /**
   * Generic legal action set entry.
   *
   * @param {Object} gameState
   * @param {{
   *   playerId?:string,
   *   drawnTile?:Object|null,
   *   discarderId?:string|null,
   *   discardedTile?:Object|null
   * }} context
   * @returns {{
   *   mode:'SELF_TURN'|'WAIT_RESPONSE',
   *   actionsByPlayer:{[playerId:string]:Object[]}
   * }}
   */
  function getLegalActions(gameState, context) {
    const payload = context || {};
    const discarderId = payload.discarderId || null;
    const discardedTile = payload.discardedTile || null;

    if (discarderId && discardedTile) {
      const response = getResponseActions(gameState, discarderId, discardedTile);
      return {
        mode: 'WAIT_RESPONSE',
        actionsByPlayer: response.actionsByPlayer
      };
    }

    const playerId = payload.playerId || (gameState && gameState.currentPlayerId) || null;
    if (!playerId) {
      return {
        mode: 'SELF_TURN',
        actionsByPlayer: {}
      };
    }

    return {
      mode: 'SELF_TURN',
      actionsByPlayer: {
        [playerId]: getSelfTurnActions(gameState, playerId, payload.drawnTile || null)
      }
    };
  }

  function createRuleEngine() {
    return Object.freeze({
      canPong: canPong,
      canKong: canKong,
      canWin: canWin,
      canDiscardWin: canDiscardWin,
      isListening: isListening,
      getSelfTurnActions: getSelfTurnActions,
      getResponseActions: getResponseActions,
      resolveResponsePriority: resolveResponsePriority,
      getLegalActions: getLegalActions
    });
  }

  function RuleEngine() {}

  RuleEngine.prototype.canPong = function canPongMethod(player, discardedTile) {
    return canPong(player, discardedTile);
  };
  RuleEngine.prototype.canKong = function canKongMethod(player, tile, context) {
    return canKong(player, tile, context);
  };
  RuleEngine.prototype.canWin = function canWinMethod(tiles) {
    return canWin(tiles);
  };
  RuleEngine.prototype.canDiscardWin = function canDiscardWinMethod(player, discardedTile) {
    return canDiscardWin(player, discardedTile);
  };
  RuleEngine.prototype.isListening = function isListeningMethod(handTiles, dragonTileValue, exposedMelds) {
    return isListening(handTiles, dragonTileValue, exposedMelds);
  };
  RuleEngine.prototype.getSelfTurnActions = function getSelfTurnActionsMethod(gameState, playerId, drawnTile) {
    return getSelfTurnActions(gameState, playerId, drawnTile);
  };
  RuleEngine.prototype.getResponseActions = function getResponseActionsMethod(gameState, discarderId, discardedTile) {
    return getResponseActions(gameState, discarderId, discardedTile);
  };
  RuleEngine.prototype.resolveResponsePriority = function resolveResponsePriorityMethod(gameState, discarderId, responses) {
    return resolveResponsePriority(gameState, discarderId, responses);
  };
  RuleEngine.prototype.getLegalActions = function getLegalActionsMethod(gameState, context) {
    return getLegalActions(gameState, context);
  };

  return Object.freeze({
    ACTION: ACTION,
    KONG_TYPE: KONG_TYPE,
    ACTION_PRIORITY: ACTION_PRIORITY,
    canPong: canPong,
    canKong: canKong,
    canWin: canWin,
    canDiscardWin: canDiscardWin,
    isListening: isListening,
    getSelfTurnActions: getSelfTurnActions,
    getResponseActions: getResponseActions,
    resolveResponsePriority: resolveResponsePriority,
    getLegalActions: getLegalActions,
    createRuleEngine: createRuleEngine,
    RuleEngine: RuleEngine
  });
});
