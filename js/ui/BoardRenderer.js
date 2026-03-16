(function attachBoardRenderer(root, factory) {
  if (typeof module === 'object' && module.exports) {
    let TileRenderer = null;
    try {
      TileRenderer = require('./TileRenderer.js');
    } catch (_error) {
      TileRenderer = null;
    }
    module.exports = factory(TileRenderer);
    return;
  }

  const BoardRenderer = factory(root.TileRenderer || (root.MahjongUI && root.MahjongUI.TileRenderer));
  root.BoardRenderer = BoardRenderer;
  root.Renderer = BoardRenderer;
  root.MahjongUI = root.MahjongUI || {};
  root.MahjongUI.BoardRenderer = BoardRenderer;
})(typeof globalThis !== 'undefined' ? globalThis : this, function boardRendererFactory(TileRenderer) {
  'use strict';

  const DEFAULT_SELECTORS = Object.freeze({
    root: '#game-container',
    centerArea: '#center-area',
    actionButtons: '#action-buttons',
    players: { top: '#top-player', left: '#left-player', right: '#right-player', bottom: '#bottom-player' },
    playerInfo: { top: '#top-player-info', left: '#left-player-info', right: '#right-player-info', bottom: '#bottom-player-info' },
    hands: { top: '#top-player-hand', left: '#left-player-hand', right: '#right-player-hand', bottom: '#bottom-player-hand' },
    melds: { top: '#top-player-melds', left: '#left-player-melds', right: '#right-player-melds', bottom: '#bottom-player-melds' },
    rivers: { top: '#river-top', left: '#river-left', right: '#river-right', bottom: '#river-bottom' },
    table: {
      status: '#table-status',
      dragonZone: '#dragon-zone',
      revealedSlot: '#revealed-tile-slot',
      dragonSlot: '#dragon-tile-slot',
      wallZone: '#wall-zone',
      diceZone: '#dice-zone',
      turnIndicator: '#turn-indicator'
    }
  });

  const SEATS = ['top', 'left', 'right', 'bottom'];
  const PHASE_LABEL = Object.freeze({
    SHUFFLE: '洗牌中',
    DEAL: '发牌中',
    DRAW_TILE: '摸牌',
    PLAYER_ACTION: '玩家行动',
    WAIT_RESPONSE: '等待响应',
    PONG: '碰',
    KONG: '杠',
    KONG_DRAW: '杠后补牌',
    PAO_DRAGON: '抛龙',
    DISCARD: '出牌',
    WIN: '胡牌',
    SETTLEMENT: '结算',
    GAME_OVER: '牌局结束'
  });

  const ACTION_LABEL = Object.freeze({
    DRAW: '摸牌',
    DISCARD: '打出',
    PASS: '过',
    PONG: '碰',
    KONG: '杠',
    WIN: '胡',
    PAO_DRAGON: '抛龙',
    SETTLE: '结算'
  });

  function assign(target) {
    const out = target || {};
    for (let i = 1; i < arguments.length; i += 1) {
      const source = arguments[i] || {};
      const keys = Object.keys(source);
      for (let j = 0; j < keys.length; j += 1) {
        const key = keys[j];
        const value = source[key];
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          out[key] = assign(out[key] && typeof out[key] === 'object' ? out[key] : {}, value);
        } else {
          out[key] = value;
        }
      }
    }
    return out;
  }

  function upper(value) {
    return typeof value === 'string' ? value.trim().toUpperCase() : '';
  }

  function seatLabel(seat) {
    return ({ top: '上家', left: '左家', right: '右家', bottom: '本家' })[seat] || seat;
  }

  function createElement(tagName, className, textContent) {
    const element = document.createElement(tagName);
    if (className) {
      element.className = className;
    }
    if (typeof textContent === 'string') {
      element.textContent = textContent;
    }
    return element;
  }

  function clearAndAppend(target, child) {
    target.replaceChildren();
    if (child) {
      target.appendChild(child);
    }
  }

  function findPlayerBySeat(snapshot, seat) {
    const players = snapshot && Array.isArray(snapshot.players) ? snapshot.players : [];
    for (let index = 0; index < players.length; index += 1) {
      if (players[index] && players[index].seat === seat) {
        return players[index];
      }
    }
    return null;
  }

  function findPlayerById(snapshot, playerId) {
    const players = snapshot && Array.isArray(snapshot.players) ? snapshot.players : [];
    for (let index = 0; index < players.length; index += 1) {
      if (players[index] && players[index].id === playerId) {
        return players[index];
      }
    }
    return null;
  }

  function getActionsForPlayer(legalActions, playerId) {
    if (!legalActions || !legalActions.actionsByPlayer || !playerId) {
      return [];
    }
    return Array.isArray(legalActions.actionsByPlayer[playerId]) ? legalActions.actionsByPlayer[playerId].slice() : [];
  }

  function formatScore(player) {
    const score = player && player.score && typeof player.score.score === 'number' ? player.score.score : 0;
    return score >= 0 ? '+' + score : String(score);
  }

  function tileSuit(tile) {
    return tile && typeof tile.id === 'string' ? tile.id.slice(-1) : '';
  }

  function tileRankOrder(tile) {
    if (!tile || typeof tile.id !== 'string') {
      return 999;
    }

    const id = tile.id;
    const suit = tileSuit(tile);
    if (suit === 'm' || suit === 'p' || suit === 's') {
      const rank = parseInt(id.charAt(0), 10);
      return Number.isFinite(rank) ? rank : 999;
    }
    if (suit === 'w') {
      return { ew: 1, sw: 2, ww: 3, nw: 4 }[id] || 999;
    }
    if (suit === 'd') {
      return { rd: 1, gd: 2, wd: 3 }[id] || 999;
    }
    return 999;
  }

  function tileSuitOrder(tile) {
    return { m: 1, p: 2, s: 3, w: 4, d: 5 }[tileSuit(tile)] || 999;
  }

  function sortHandTiles(tiles) {
    const list = Array.isArray(tiles) ? tiles.slice() : [];
    return list.sort(function compare(a, b) {
      const aDragon = a && a.isDragon ? 0 : 1;
      const bDragon = b && b.isDragon ? 0 : 1;
      if (aDragon !== bDragon) {
        return aDragon - bDragon;
      }

      const suitDelta = tileSuitOrder(a) - tileSuitOrder(b);
      if (suitDelta !== 0) {
        return suitDelta;
      }

      const rankDelta = tileRankOrder(a) - tileRankOrder(b);
      if (rankDelta !== 0) {
        return rankDelta;
      }

      const aId = a && a.id ? a.id : '';
      const bId = b && b.id ? b.id : '';
      if (aId !== bId) {
        return aId < bId ? -1 : 1;
      }

      const aUid = a && a.uid ? a.uid : '';
      const bUid = b && b.uid ? b.uid : '';
      if (aUid !== bUid) {
        return aUid < bUid ? -1 : 1;
      }

      return 0;
    });
  }

  function tileEquals(a, b) {
    if (!a || !b) {
      return false;
    }
    if (a.uid && b.uid) {
      return a.uid === b.uid;
    }
    return a.id && b.id && a.id === b.id;
  }

  function isVisibleHand(seat) {
    return seat === 'bottom';
  }

  function actionClassName(actionType) {
    const type = upper(actionType);
    if (type === 'WIN') { return 'action-button action-button--hu'; }
    if (type === 'KONG') { return 'action-button action-button--gang'; }
    if (type === 'PONG') { return 'action-button action-button--peng'; }
    if (type === 'PAO_DRAGON') { return 'action-button action-button--gang'; }
    return 'action-button';
  }

  function actionLabel(actionType) {
    return ACTION_LABEL[upper(actionType)] || actionType;
  }

  function firstAction(actions, type) {
    const wanted = upper(type);
    for (let index = 0; index < actions.length; index += 1) {
      if (upper(actions[index] && actions[index].type) === wanted) {
        return actions[index];
      }
    }
    return null;
  }

  function BoardRenderer(options) {
    const payload = options || {};
    this.options = assign({}, payload);
    this.selectors = assign({}, DEFAULT_SELECTORS, payload.selectors || {});
    this.tileRenderer = payload.tileRenderer || (typeof TileRenderer === 'function' ? new TileRenderer() : null);
    this.controller = null;
    this.actionHandler = null;
    this.refs = null;
    this.lastViewModel = null;
    this.lastEvent = null;
    this.lastLegalActions = null;
    this.lastSnapshot = null;
    this.selectedTileUid = '';
  }

  BoardRenderer.prototype.bindController = function bindController(controller) {
    this.controller = controller || null;
    if (this.tileRenderer && typeof this.tileRenderer.bindController === 'function') {
      this.tileRenderer.bindController(controller);
    }
    return this;
  };

  BoardRenderer.prototype.setTileRenderer = function setTileRenderer(tileRenderer) {
    this.tileRenderer = tileRenderer || this.tileRenderer;
    return this;
  };

  BoardRenderer.prototype.setActionHandler = function setActionHandler(handler) {
    this.actionHandler = typeof handler === 'function' ? handler : null;
    return this;
  };

  BoardRenderer.prototype.handleEvent = function handleEvent(event) {
    this.lastEvent = event || null;
    this.lastSnapshot = event && event.snapshot ? event.snapshot : this.lastSnapshot;
    if (event && event.type === 'LEGAL_ACTIONS_UPDATED') {
      this.lastLegalActions = event.payload || null;
    }
    if (event && event.type === 'ACTION_RESOLVED' && event.payload && event.payload.success) {
      this.selectedTileUid = '';
    }
    if (event && event.type === 'LEGAL_ACTIONS_UPDATED' && typeof this.render === 'function') {
      this.render(this.lastSnapshot, event, { legalActions: this.lastLegalActions });
    }
    if (event && event.type === 'KONG_SETTLED') {
      this._showKongSettlement(event);
    }
    // Settlement is shown when a win is declared. Showing it again on SETTLEMENT_READY
    // would force the user to click "下一局" twice (WIN -> SETTLEMENT -> SHUFFLE).
    if (event && event.type === 'WIN_DECLARED') {
      this._showSettlementModal(event);
    }
    // Show draw modal when wall is empty
    if (event && event.type === 'WALL_EMPTY') {
      this._showDrawModal(event);
    }
    return null;
  };

  BoardRenderer.prototype._showKongSettlement = function _showKongSettlement(event) {
    const payload = event && event.payload ? event.payload : {};
    const kongType = payload.kongType;
    const winnerId = payload.winnerId;
    const loserId = payload.loserId;
    const amount = payload.amount;
    if (!kongType || !winnerId || !amount) { return; }
    const snapshot = event && event.snapshot ? event.snapshot : this.lastSnapshot;
    if (!snapshot || !snapshot.players) { return; }
    const winner = snapshot.players.find(function(p) { return p && p.id === winnerId; });
    const loser = loserId ? snapshot.players.find(function(p) { return p && p.id === loserId; }) : null;
    if (!winner) { return; }
    let message = '';
    if (kongType === 'STEAL_KONG' && loser) {
      message = '打杠结算：' + loser.name + '付给' + winner.name + ' ' + amount + '龙';
    } else if (kongType === 'BRIGHT_KONG') {
      message = '明杠结算：其余三家各付' + winner.name + ' 2龙，共' + amount + '龙';
    } else if (kongType === 'ADDED_KONG') {
      message = '加杠结算：其余三家各付' + winner.name + ' 1龙，共' + amount + '龙';
    }
    if (message && typeof console !== 'undefined' && console.log) {
      console.log(message);
    }
    const centerArea = typeof document !== 'undefined' ? document.querySelector(this.selectors.centerArea) : null;
    if (!centerArea) { return; }
    const notification = typeof document !== 'undefined' ? document.createElement('div') : null;
    if (!notification) { return; }
    notification.textContent = message;
    notification.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(0,0,0,0.85);color:#FFD600;padding:20px 40px;border-radius:12px;font-size:24px;font-weight:bold;z-index:1000;pointer-events:none;';
    centerArea.appendChild(notification);
    setTimeout(function() {
      if (notification.parentNode) {
        notification.parentNode.removeChild(notification);
      }
    }, 2000);
  };

  BoardRenderer.prototype._showSettlementModal = function _showSettlementModal(event) {
    const snapshot = event && event.snapshot ? event.snapshot : this.lastSnapshot;
    if (!snapshot) {
      return;
    }

    const modalOverlay = typeof document !== 'undefined' ? document.querySelector(this.selectors.modalOverlay) : null;
    const modalContent = typeof document !== 'undefined' ? document.querySelector(this.selectors.modalContent) : null;
    if (!modalOverlay || !modalContent) {
      return;
    }

    modalOverlay.classList.add('modal-overlay--settlement');

    const pendingWin = snapshot.pendingWin;
    const winnerId = pendingWin && pendingWin.winnerId ? pendingWin.winnerId : null;
    const bottomPlayer = snapshot.players ? snapshot.players.find(function(p) { return p && p.seat === 'bottom'; }) : null;
    const isBottomWinner = bottomPlayer && bottomPlayer.id === winnerId;

    const header = createElement('div', isBottomWinner ? 'modal-header modal-header--win' : 'modal-header modal-header--lose');
    header.textContent = isBottomWinner ? '胜利' : '您输了';

    const body = createElement('div', 'modal-body');
    const playersContainer = createElement('div', 'settlement-players');

    const players = snapshot.players || [];
    for (let i = 0; i < players.length; i += 1) {
      const player = players[i];
      if (!player) { continue; }

      const scoreboardPlayer = snapshot.scoreboard && snapshot.scoreboard.players && snapshot.scoreboard.players[player.id];
      const score = scoreboardPlayer ? scoreboardPlayer.score : 0;

      const playerRow = createElement('div', 'settlement-player');

      const nameDiv = createElement('div', 'settlement-player__name');
      nameDiv.textContent = player.name || seatLabel(player.seat);
      nameDiv.style.cssText = 'font-size:28px;color:#fff;min-width:120px;';
      playerRow.appendChild(nameDiv);

      const handDiv = createElement('div', player.id === winnerId ? 'settlement-player__hand settlement-player__hand--winner' : 'settlement-player__hand');
      if (player.hand && Array.isArray(player.hand.tiles)) {
        player.hand.tiles.forEach(function(tile) {
          const tileEl = this.tileRenderer && typeof this.tileRenderer.createTileElement === 'function'
            ? this.tileRenderer.createTileElement(tile, { faceUp: true, compact: true })
            : null;
          if (tileEl) {
            handDiv.appendChild(tileEl);
          }
        }.bind(this));
      }
      playerRow.appendChild(handDiv);

      const scoreValue = typeof score === 'number' ? score : 0;
      const scoreText = scoreValue > 0 ? '+' + scoreValue : (scoreValue < 0 ? String(scoreValue) : '+0');
      const scoreClass = scoreValue > 0 ? 'settlement-player__money settlement-player__money--positive' :
                         (scoreValue < 0 ? 'settlement-player__money settlement-player__money--negative' :
                          'settlement-player__money settlement-player__money--positive');
      const moneyDiv = createElement('div', scoreClass);
      moneyDiv.textContent = scoreText;
      playerRow.appendChild(moneyDiv);

      playersContainer.appendChild(playerRow);
    }

    body.appendChild(playersContainer);

    const footer = createElement('div', 'modal-footer');
    const nextBtn = createElement('button', 'modal-btn modal-btn--primary');
    nextBtn.textContent = '再来一局';
    const exitBtn = createElement('button', 'modal-btn modal-btn--secondary');
    exitBtn.textContent = '退出游戏';

    const renderer = this;
    nextBtn.addEventListener('click', function onNextRound() {
      console.log('[BoardRenderer] "再来一局" button clicked');
      modalOverlay.classList.remove('modal-overlay--settlement');
      modalOverlay.classList.add('hidden');
      // Emit a custom event instead of calling SETTLE action directly
      // This allows main.js to handle the pre-game sequence properly
      if (typeof document !== 'undefined') {
        const event = new CustomEvent('mahjong:restart-round', {
          detail: { snapshot: snapshot },
          bubbles: true
        });
        console.log('[BoardRenderer] Dispatching mahjong:restart-round event');
        document.dispatchEvent(event);
      }
    });

    exitBtn.addEventListener('click', function onExit() {
      modalOverlay.classList.remove('modal-overlay--settlement');
      modalOverlay.classList.add('hidden');
      document.getElementById('game-container').classList.add('hidden');
      document.getElementById('start-screen').classList.remove('hidden');
    });

    footer.appendChild(nextBtn);
    footer.appendChild(exitBtn);

    modalContent.replaceChildren();
    modalContent.appendChild(header);
    modalContent.appendChild(body);
    modalContent.appendChild(footer);
    modalOverlay.classList.remove('hidden');
  };

  BoardRenderer.prototype._showDrawModal = function _showDrawModal(event) {
    const snapshot = event && event.snapshot ? event.snapshot : this.lastSnapshot;
    if (!snapshot) {
      return;
    }

    const modalOverlay = typeof document !== 'undefined' ? document.querySelector(this.selectors.modalOverlay) : null;
    const modalContent = typeof document !== 'undefined' ? document.querySelector(this.selectors.modalContent) : null;
    if (!modalOverlay || !modalContent) {
      return;
    }

    modalOverlay.classList.add('modal-overlay--draw');

    const header = createElement('div', 'modal-header modal-header--draw');
    header.textContent = '流局';
    header.style.cssText = 'font-size:48px;color:#FFD600;font-weight:bold;text-align:center;padding:40px 0;';

    const body = createElement('div', 'modal-body');
    const message = createElement('div', 'draw-message');
    message.textContent = '本局为流局';
    message.style.cssText = 'font-size:32px;color:#fff;text-align:center;padding:20px 0;';
    body.appendChild(message);

    const playersContainer = createElement('div', 'settlement-players');
    const players = snapshot.players || [];
    for (let i = 0; i < players.length; i += 1) {
      const player = players[i];
      if (!player) { continue; }

      const scoreboardPlayer = snapshot.scoreboard && snapshot.scoreboard.players && snapshot.scoreboard.players[player.id];
      const score = scoreboardPlayer ? scoreboardPlayer.score : 0;

      const playerRow = createElement('div', 'settlement-player');

      const nameDiv = createElement('div', 'settlement-player__name');
      nameDiv.textContent = player.name || seatLabel(player.seat);
      nameDiv.style.cssText = 'font-size:28px;color:#fff;min-width:120px;';
      playerRow.appendChild(nameDiv);

      const scoreValue = typeof score === 'number' ? score : 0;
      const scoreText = scoreValue > 0 ? '+' + scoreValue : (scoreValue < 0 ? String(scoreValue) : '+0');
      const scoreClass = scoreValue > 0 ? 'settlement-player__money settlement-player__money--positive' :
                         (scoreValue < 0 ? 'settlement-player__money settlement-player__money--negative' :
                          'settlement-player__money settlement-player__money--positive');
      const moneyDiv = createElement('div', scoreClass);
      moneyDiv.textContent = scoreText;
      playerRow.appendChild(moneyDiv);

      playersContainer.appendChild(playerRow);
    }

    body.appendChild(playersContainer);

    const footer = createElement('div', 'modal-footer');
    const nextBtn = createElement('button', 'modal-btn modal-btn--primary');
    nextBtn.textContent = '再来一局';
    const exitBtn = createElement('button', 'modal-btn modal-btn--secondary');
    exitBtn.textContent = '退出游戏';

    const renderer = this;
    nextBtn.addEventListener('click', function onNextRound() {
      console.log('[BoardRenderer] "再来一局" button clicked (draw)');
      modalOverlay.classList.remove('modal-overlay--draw');
      modalOverlay.classList.add('hidden');
      if (typeof document !== 'undefined') {
        const event = new CustomEvent('mahjong:restart-round', {
          detail: { snapshot: snapshot },
          bubbles: true
        });
        console.log('[BoardRenderer] Dispatching mahjong:restart-round event (draw)');
        document.dispatchEvent(event);
      }
    });

    exitBtn.addEventListener('click', function onExit() {
      modalOverlay.classList.remove('modal-overlay--draw');
      modalOverlay.classList.add('hidden');
      document.getElementById('game-container').classList.add('hidden');
      document.getElementById('start-screen').classList.remove('hidden');
    });

    footer.appendChild(nextBtn);
    footer.appendChild(exitBtn);

    modalContent.replaceChildren();
    modalContent.appendChild(header);
    modalContent.appendChild(body);
    modalContent.appendChild(footer);
    modalOverlay.classList.remove('hidden');
  };

  BoardRenderer.prototype.sortHandTiles = function sortHandTilesInstance(tiles) {
    return sortHandTiles(tiles);
  };

  BoardRenderer.prototype._resolveRefs = function _resolveRefs() {
    if (this.refs || typeof document === 'undefined') {
      return this.refs;
    }

    const selectors = this.selectors;
    this.refs = {
      root: selectors.root ? document.querySelector(selectors.root) : null,
      centerArea: selectors.centerArea ? document.querySelector(selectors.centerArea) : null,
      actionButtons: selectors.actionButtons ? document.querySelector(selectors.actionButtons) : null,
      players: {},
      playerInfo: {},
      hands: {},
      melds: {},
      rivers: {},
      table: {}
    };

    for (let i = 0; i < SEATS.length; i += 1) {
      const seat = SEATS[i];
      this.refs.players[seat] = selectors.players[seat] ? document.querySelector(selectors.players[seat]) : null;
      this.refs.playerInfo[seat] = selectors.playerInfo[seat] ? document.querySelector(selectors.playerInfo[seat]) : null;
      this.refs.hands[seat] = selectors.hands[seat] ? document.querySelector(selectors.hands[seat]) : null;
      this.refs.melds[seat] = selectors.melds[seat] ? document.querySelector(selectors.melds[seat]) : null;
      this.refs.rivers[seat] = selectors.rivers[seat] ? document.querySelector(selectors.rivers[seat]) : null;
    }

    const tableKeys = Object.keys(selectors.table || {});
    for (let index = 0; index < tableKeys.length; index += 1) {
      const key = tableKeys[index];
      this.refs.table[key] = selectors.table[key] ? document.querySelector(selectors.table[key]) : null;
    }

    return this.refs;
  };

  BoardRenderer.prototype._getLegalActions = function _getLegalActions(renderOptions) {
    if (renderOptions && renderOptions.legalActions) {
      return renderOptions.legalActions;
    }
    return this.lastLegalActions || { actionsByPlayer: {} };
  };

  BoardRenderer.prototype._buildViewModel = function _buildViewModel(snapshot, event, renderOptions) {
    const safeSnapshot = snapshot || {};
    const safeEvent = event || {};
    const dragonZone = safeSnapshot.dragonZone || {};
    const wall = safeSnapshot.wall || {};
    const scoreboard = safeSnapshot.scoreboard || {};
    const bottomPlayer = findPlayerBySeat(safeSnapshot, 'bottom');
    const legalActions = this._getLegalActions(renderOptions);

    return {
      phase: safeSnapshot.phase || '',
      phaseLabel: PHASE_LABEL[safeSnapshot.phase] || (safeSnapshot.phase || '待机'),
      currentRound: typeof safeSnapshot.currentRound === 'number'
        ? safeSnapshot.currentRound + 1
        : (typeof scoreboard.currentRound === 'number' ? scoreboard.currentRound + 1 : 1),
      totalRounds: typeof scoreboard.totalRounds === 'number' && scoreboard.totalRounds > 0 ? scoreboard.totalRounds : null,
      currentPlayerId: safeSnapshot.currentPlayerId || null,
      currentDrawnTile: safeSnapshot.currentDrawnTile || null,
      wallRemaining: typeof wall.remainingCount === 'number' ? wall.remainingCount : 0,
      dragonZone: {
        revealedTile: dragonZone.revealedTile || '',
        dragonTileValue: dragonZone.dragonTileValue || '',
        removedPile: Array.isArray(dragonZone.removedPile) ? dragonZone.removedPile.slice() : []
      },
      playersBySeat: {
        top: findPlayerBySeat(safeSnapshot, 'top'),
        left: findPlayerBySeat(safeSnapshot, 'left'),
        right: findPlayerBySeat(safeSnapshot, 'right'),
        bottom: bottomPlayer
      },
      wallPiles: Array.isArray(wall.piles) ? wall.piles.slice() : [],
      diceValue: safeSnapshot.roundMeta && safeSnapshot.roundMeta.dice ? safeSnapshot.roundMeta.dice : null,
      legalActions: legalActions,
      bottomActions: bottomPlayer ? getActionsForPlayer(legalActions, bottomPlayer.id) : [],
      eventType: safeEvent.type || ''
    };
  };

  BoardRenderer.prototype._syncSelection = function _syncSelection(snapshot, viewModel) {
    const bottomPlayer = viewModel && viewModel.playersBySeat ? viewModel.playersBySeat.bottom : null;
    const handTiles = bottomPlayer && bottomPlayer.hand && Array.isArray(bottomPlayer.hand.tiles) ? bottomPlayer.hand.tiles : [];
    const stillExists = handTiles.some((tile) => tile && tile.uid === this.selectedTileUid);
    const canDiscard = !!firstAction(viewModel.bottomActions || [], 'DISCARD');
    if (!stillExists || !canDiscard || snapshot.currentPlayerId !== (bottomPlayer && bottomPlayer.id)) {
      this.selectedTileUid = '';
    }
  };

  BoardRenderer.prototype._renderPlayerInfo = function _renderPlayerInfo(target, player, snapshot, seat) {
    if (!target) {
      return;
    }
    const card = createElement('div', 'player-info-card');
    card.dataset.playerSeat = seat;
    if (player && player.id === snapshot.currentPlayerId) {
      card.classList.add('is-active');
    }
    if (player && player.hand && player.hand.isDealer) {
      card.classList.add('is-dealer');
    }

    const main = createElement('div', 'player-info-main');

    const avatar = createElement('div', 'player-info-avatar');
    const playerName = player && player.name ? player.name : seatLabel(seat);
    avatar.textContent = playerName.charAt(0);
    main.appendChild(avatar);

    main.appendChild(createElement('span', 'player-info-name', playerName));

    const scoreboardPlayer = snapshot && snapshot.scoreboard && snapshot.scoreboard.players && snapshot.scoreboard.players[player.id];
    const score = scoreboardPlayer && typeof scoreboardPlayer.score === 'number' ? scoreboardPlayer.score :
                  (player && player.score && typeof player.score.score === 'number' ? player.score.score : 0);
    const scoreText = score > 0 ? '+' + score : (score < 0 ? String(score) : '+0');
    const scoreClass = score > 0 ? 'player-info-score player-info-score--positive' :
                       (score < 0 ? 'player-info-score player-info-score--negative' :
                        'player-info-score player-info-score--zero');
    main.appendChild(createElement('span', scoreClass, scoreText));

    card.appendChild(main);

    const badges = createElement('div', 'player-badges');
    if (player && player.hand && player.hand.isReadyHand) {
      badges.appendChild(createElement('span', 'player-badge player-badge--ready', '听'));
    }
    if (player && player.hand && player.hand.isPaoDragon) {
      badges.appendChild(createElement('span', 'player-badge player-badge--dragon', '抛龙'));
    }
    card.appendChild(badges);

    clearAndAppend(target, card);
  };

  BoardRenderer.prototype._renderTileList = function _renderTileList(target, tiles, options) {
    if (!target) {
      return;
    }

    const list = Array.isArray(tiles) ? tiles : [];
    const settings = options || {};
    const container = createElement('div', 'tile-list ' + (settings.className || ''));
    container.dataset.seat = settings.seat || '';
    container.dataset.zone = settings.zone || '';
    if (settings.vertical) {
      container.classList.add('tile-list--vertical');
    }

    for (let index = 0; index < list.length; index += 1) {
      const tile = list[index];
      const extraTileClassName = typeof settings.tileClassName === 'function'
        ? settings.tileClassName(tile, index)
        : (typeof settings.tileClassName === 'string' ? settings.tileClassName : '');
      const baseTileClassName = (settings.tileOptions && settings.tileOptions.className) || (settings.interactive ? 'tile--interactive' : '');
      const tileClassName = [baseTileClassName, extraTileClassName].filter(Boolean).join(' ');
      const element = this.tileRenderer && typeof this.tileRenderer.createTileElement === 'function'
        ? this.tileRenderer.createTileElement(tile, assign({}, settings.tileOptions || {}, {
          seat: settings.seat,
          zone: settings.zone,
          faceUp: settings.faceUp,
          compact: !!settings.compact,
          sideways: !!settings.sideways,
          highlighted: !!(settings.highlightPredicate && settings.highlightPredicate(tile, index)),
          selected: !!(settings.selectedPredicate && settings.selectedPredicate(tile, index)),
          onClick: typeof settings.onTileClick === 'function' ? settings.onTileClick : null,
          asButton: !!settings.interactive,
          interactive: !!settings.interactive,
          className: tileClassName
        }))
        : null;
      if (element) {
        container.appendChild(element);
      }
    }

    clearAndAppend(target, container);
  };

  BoardRenderer.prototype._renderHand = function _renderHand(target, player, snapshot, seat, viewModel, renderOptions) {
    if (!target) {
      return;
    }
    const settings = renderOptions || {};
    const rawTiles = player && player.hand && Array.isArray(player.hand.tiles) ? player.hand.tiles : [];
    const drawPreviewActive = !!settings.drawPreviewActive
      && seat === 'bottom'
      && player
      && settings.drawPlayerId === player.id;
    const drawnTile = settings.drawnTile || null;
    const tiles = seat === 'bottom' && !drawPreviewActive ? sortHandTiles(rawTiles) : rawTiles.slice();
    const currentDrawnTile = player && player.id === snapshot.currentPlayerId ? snapshot.currentDrawnTile : null;
    const isBottom = seat === 'bottom';
    const canDiscard = isBottom && player && player.id === snapshot.currentPlayerId && !!firstAction(viewModel.bottomActions || [], 'DISCARD');
    const renderer = this;

    this._renderTileList(target, tiles, {
      seat: seat,
      zone: 'hand',
      faceUp: isVisibleHand(seat),
      sideways: seat === 'left' || seat === 'right',
      vertical: seat === 'left' || seat === 'right',
      className: 'tile-list--hand seat-' + seat,
      interactive: canDiscard,
      tileOptions: { interactive: canDiscard },
      highlightPredicate: drawPreviewActive ? null : function highlight(tile) { return tileEquals(tile, currentDrawnTile); },
      selectedPredicate: function selected(tile) { return !!tile && tile.uid === renderer.selectedTileUid; },
      tileClassName: drawPreviewActive ? function previewClass(tile) {
        return tileEquals(tile, drawnTile) ? 'newly-drawn' : '';
      } : '',
      onTileClick: canDiscard ? function onTileClick(_event, tile) {
        renderer.selectedTileUid = renderer.selectedTileUid === tile.uid ? '' : tile.uid;
        renderer.render(renderer.lastSnapshot || snapshot, renderer.lastEvent || null, { legalActions: renderer.lastLegalActions });
      } : null
    });
  };

  BoardRenderer.prototype.renderDrawPreview = function renderDrawPreview(snapshot, event, renderOptions) {
    const payload = event && event.payload ? event.payload : {};
    return this.render(snapshot, event, {
      legalActions: renderOptions && renderOptions.legalActions ? renderOptions.legalActions : null,
      drawPreviewActive: true,
      drawPlayerId: payload.playerId || null,
      drawnTile: payload.tile || null
    });
  };

  BoardRenderer.prototype._renderMelds = function _renderMelds(target, player, seat) {
    if (!target) {
      return;
    }
    const melds = player && player.hand && Array.isArray(player.hand.exposed) ? player.hand.exposed : [];
    const container = createElement('div', 'meld-list meld-list--' + seat);

    for (let index = 0; index < melds.length; index += 1) {
      const meld = melds[index] || {};
      const group = createElement('div', 'meld-group meld-group--' + String(meld.type || '').toLowerCase());
      const tiles = Array.isArray(meld.tiles) ? meld.tiles : [];
      for (let tileIndex = 0; tileIndex < tiles.length; tileIndex += 1) {
        const tileElement = this.tileRenderer && typeof this.tileRenderer.createTileElement === 'function'
          ? this.tileRenderer.createTileElement(tiles[tileIndex], {
            seat: seat,
            zone: 'meld',
            faceUp: true,
            compact: true,
            sideways: seat === 'left' || seat === 'right'
          })
          : null;
        if (tileElement) {
          group.appendChild(tileElement);
        }
      }
      const labelText = meld.type === 'KONG' && meld.kongType ? '杠·' + meld.kongType : (meld.type || '副露');
      group.appendChild(createElement('span', 'meld-label', labelText));
      container.appendChild(group);
    }

    clearAndAppend(target, container);
  };

  BoardRenderer.prototype._renderRiver = function _renderRiver(target, player, seat) {
    if (!target) {
      return;
    }
    const tiles = player && player.hand && Array.isArray(player.hand.river) ? player.hand.river : [];
    this._renderTileList(target, tiles, {
      seat: seat,
      zone: 'river',
      faceUp: true,
      compact: true,
      sideways: seat === 'left' || seat === 'right',
      vertical: seat === 'left' || seat === 'right',
      className: 'tile-list--river seat-' + seat
    });
  };

  BoardRenderer.prototype._renderDragonSlot = function _renderDragonSlot(target, label, tileId, extraClass) {
    if (!target) {
      return;
    }
    target.replaceChildren();
    target.classList.remove('tile-slot--revealed', 'tile-slot--dragon', 'tile-slot--filled-host');
    if (extraClass) {
      target.classList.add(extraClass);
    }
    if (!tileId) {
      target.appendChild(createElement('span', 'slot-label', label));
      return;
    }
    target.classList.add('tile-slot--filled-host');
    const tile = { id: tileId, uid: tileId, isDragon: extraClass === 'tile-slot--dragon' };
    const tileElement = this.tileRenderer && typeof this.tileRenderer.createTileElement === 'function'
      ? this.tileRenderer.createTileElement(tile, { faceUp: true, compact: false, className: 'tile--slot' })
      : null;
    if (tileElement) {
      target.appendChild(tileElement);
    }
  };

  BoardRenderer.prototype._renderStatus = function _renderStatus(target, viewModel) {
    if (!target) {
      return;
    }
    const content = createElement('div', 'table-status-content');
    const round = createElement('div', 'table-status-meta', '第' + viewModel.currentRound + '局');
    const shangdao = createElement('div', 'table-status-meta', '上道: 0 次');
    const remaining = createElement('div', 'table-status-meta', '剩余 ' + viewModel.wallRemaining + ' 张牌');
    content.appendChild(round);
    content.appendChild(shangdao);
    content.appendChild(remaining);
    clearAndAppend(target, content);
  };

  BoardRenderer.prototype._renderWall = function _renderWall(target, viewModel) {
    if (!target) {
      return;
    }
    const wrapper = createElement('div', 'wall-track');
    wrapper.appendChild(createElement('div', 'wall-summary', '牌墙 · 剩余 ' + viewModel.wallRemaining));
    const piles = createElement('div', 'wall-piles');
    const wallPiles = Array.isArray(viewModel.wallPiles) ? viewModel.wallPiles : [];
    for (let index = 0; index < wallPiles.length; index += 1) {
      const pile = wallPiles[index] || {};
      const pileNode = createElement('div', 'wall-pile');
      pileNode.dataset.pileIndex = String(typeof pile.index === 'number' ? pile.index : index);
      if (pile.isSkipped) { pileNode.classList.add('is-skipped'); }
      if (pile.topTaken) { pileNode.classList.add('is-top-taken'); }
      if (pile.bottomTaken) { pileNode.classList.add('is-bottom-taken'); }
      piles.appendChild(pileNode);
    }
    wrapper.appendChild(piles);
    clearAndAppend(target, wrapper);
  };

  BoardRenderer.prototype._renderDice = function _renderDice(target, snapshot) {
    const diceDisplay = document.getElementById('dice-display');
    if (!diceDisplay) {
      return;
    }
    const dice = snapshot && snapshot.roundMeta && snapshot.roundMeta.dice ? snapshot.roundMeta.dice : null;
    if (!dice) {
      diceDisplay.textContent = '';
      return;
    }
    const diceArray = Array.isArray(dice) ? dice : [dice];
    diceDisplay.textContent = '骰子: ' + diceArray.join(' + ');
  };

  BoardRenderer.prototype._renderTurnIndicator = function _renderTurnIndicator(target, snapshot) {
    if (!target) {
      return;
    }
    const currentPlayer = findPlayerById(snapshot, snapshot.currentPlayerId);
    const currentSeat = currentPlayer && currentPlayer.seat ? currentPlayer.seat : 'bottom';

    target.replaceChildren();

    const arrows = {
      top: '↑',
      left: '←',
      right: '→',
      bottom: '↓'
    };

    SEATS.forEach(function(seat) {
      const arrow = createElement('div', 'turn-indicator-arrow turn-indicator-arrow--' + seat, arrows[seat]);
      if (seat === currentSeat) {
        arrow.classList.add('is-active');
      }
      target.appendChild(arrow);
    });
  };

  BoardRenderer.prototype._renderActionButtons = function _renderActionButtons(target, snapshot, viewModel) {
    if (!target) {
      return;
    }

    const player = viewModel.playersBySeat.bottom;
    const actions = viewModel.bottomActions || [];
    if (!player || !player.isHuman || actions.length === 0) {
      target.replaceChildren();
      return;
    }

    const selectedTile = player.hand && Array.isArray(player.hand.tiles)
      ? player.hand.tiles.filter((tile) => tile && tile.uid === this.selectedTileUid)[0] || null
      : null;
    const container = createElement('div', 'action-buttons__list');
    const renderer = this;

    function addButton(actionType, payloadBuilder, disabled) {
      const button = createElement('button', actionClassName(actionType), actionLabel(actionType));
      button.type = 'button';
      button.disabled = !!disabled;
      button.dataset.actionType = upper(actionType);
      button.addEventListener('click', function onClick() {
        if (typeof renderer.actionHandler !== 'function') {
          return;
        }
        const payload = typeof payloadBuilder === 'function' ? payloadBuilder() : {};
        const type = upper(actionType);
        renderer.actionHandler({ type: type, playerId: player.id, payload: payload, selectedTile: selectedTile || null });
      });
      container.appendChild(button);
    }

    const drawAction = firstAction(actions, 'DRAW');
    const discardAction = firstAction(actions, 'DISCARD');
    const passAction = firstAction(actions, 'PASS');
    const pongAction = firstAction(actions, 'PONG');
    const kongAction = firstAction(actions, 'KONG');
    const winAction = firstAction(actions, 'WIN');
    const paoAction = firstAction(actions, 'PAO_DRAGON');
    const settleAction = firstAction(actions, 'SETTLE');

    if (winAction) { addButton('WIN', function buildWin() { return assign({}, winAction); }, false); }
    if (kongAction) { addButton('KONG', function buildKong() { return assign({}, kongAction); }, false); }
    if (pongAction) { addButton('PONG', function buildPong() { return assign({}, pongAction); }, false); }
    if (paoAction) { addButton('PAO_DRAGON', function buildPao() { return assign({}, paoAction); }, false); }
    if (drawAction) { addButton('DRAW', function buildDraw() { return assign({}, drawAction); }, false); }
    if (discardAction) { addButton('DISCARD', function buildDiscard() { return assign({}, discardAction, selectedTile || {}); }, !selectedTile); }
    if (passAction) { addButton('PASS', function buildPass() { return assign({}, passAction); }, false); }
    if (settleAction) { addButton('SETTLE', function buildSettle() { return assign({}, settleAction); }, false); }

    clearAndAppend(target, container);
  };

  BoardRenderer.prototype.render = function render(snapshot, event, renderOptions) {
    this.lastSnapshot = snapshot || this.lastSnapshot;
    if (renderOptions && renderOptions.legalActions) {
      this.lastLegalActions = renderOptions.legalActions;
    }
    const viewModel = this._buildViewModel(snapshot, event, renderOptions);
    this.lastViewModel = viewModel;
    this._syncSelection(snapshot || {}, viewModel);
    const refs = this._resolveRefs();

    if (!refs || typeof document === 'undefined') {
      return viewModel;
    }

    for (let index = 0; index < SEATS.length; index += 1) {
      const seat = SEATS[index];
      const player = viewModel.playersBySeat[seat];
      const playerArea = refs.players[seat];
      if (playerArea) {
        playerArea.dataset.playerSeat = seat;
        playerArea.dataset.playerId = player && player.id ? player.id : '';
      }
      this._renderPlayerInfo(refs.playerInfo[seat], player, snapshot || {}, seat);
      this._renderHand(refs.hands[seat], player, snapshot || {}, seat, viewModel, renderOptions || null);
      this._renderMelds(refs.melds[seat], player, seat);
      this._renderRiver(refs.rivers[seat], player, seat);
    }

    this._renderStatus(refs.table.status, viewModel);
    this._renderDragonSlot(refs.table.revealedSlot, '翻牌', viewModel.dragonZone.revealedTile, 'tile-slot--revealed');
    this._renderDragonSlot(refs.table.dragonSlot, '龙牌', viewModel.dragonZone.dragonTileValue, 'tile-slot--dragon');
    this._renderWall(refs.table.wallZone, viewModel);
    this._renderDice(refs.table.diceZone, snapshot || {});
    this._renderTurnIndicator(refs.table.turnIndicator, snapshot || {});
    this._renderActionButtons(refs.actionButtons, snapshot || {}, viewModel);

    return viewModel;
  };

  return BoardRenderer;
});
