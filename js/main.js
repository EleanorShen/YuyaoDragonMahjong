(function bootstrapMahjongApp(global) {
    'use strict';

    const UI_BOOT_CONFIG = Object.freeze({
        diceCount: 2,
        actionButtonSize: 120,
        theme: 'elder-friendly'
    });

    const BOARD_SELECTORS = Object.freeze({
        root: '#game-container',
        centerArea: '#center-area',
        modalOverlay: '#modal-overlay',
        modalContent: '#modal-content',
        actionButtons: '#action-buttons',
        players: {
            top: '#top-player',
            left: '#left-player',
            right: '#right-player',
            bottom: '#bottom-player'
        },
        playerInfo: {
            top: '#top-player-info',
            left: '#left-player-info',
            right: '#right-player-info',
            bottom: '#bottom-player-info'
        },
        hands: {
            top: '#top-player-hand',
            left: '#left-player-hand',
            right: '#right-player-hand',
            bottom: '#bottom-player-hand'
        },
        melds: {
            top: '#top-player-melds',
            left: '#left-player-melds',
            right: '#right-player-melds',
            bottom: '#bottom-player-melds'
        },
        rivers: {
            top: '#river-top',
            left: '#river-left',
            right: '#river-right',
            bottom: '#river-bottom'
        },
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

    function instantiate(ctor, options, name) {
        if (typeof ctor !== 'function') {
            return null;
        }

        try {
            return new ctor(options);
        } catch (error) {
            global.console.error('[main] Failed to instantiate ' + (name || 'unknown') + '.', error);
            return null;
        }
    }

    function resolveDependencies() {
        return {
            GameController: global.GameController || (global.MahjongCore && global.MahjongCore.GameController) || null,
            GameEngine: global.GameEngine || (global.MahjongCore && global.MahjongCore.GameEngine) || (global.MahjongEngine && global.MahjongEngine.GameEngine) || null,
            RuleEngine: global.RuleEngine || (global.MahjongRules && global.MahjongRules.RuleEngine) || global.MahjongRules || null,
            AIPlayer: global.AIPlayer || (global.MahjongAI && global.MahjongAI.AIPlayer) || null,
            BoardRenderer: global.BoardRenderer || global.Renderer || (global.MahjongUI && global.MahjongUI.BoardRenderer) || null,
            TileRenderer: global.TileRenderer || (global.MahjongUI && global.MahjongUI.TileRenderer) || null,
            AnimationManager: global.AnimationManager || (global.MahjongUI && global.MahjongUI.AnimationManager) || null
        };
    }

    function reportMissingDependencies(deps) {
        const required = ['GameController', 'GameEngine', 'RuleEngine', 'BoardRenderer', 'TileRenderer', 'AnimationManager'];
        const missing = required.filter(function collect(key) {
            return typeof deps[key] !== 'function' && typeof deps[key] !== 'object';
        });

        if (missing.length > 0) {
            global.console.error('[main] Missing dependencies:', missing.join(', '));
            return false;
        }

        return true;
    }

    function createControllerOptions(deps) {
        global.console.log('[main] createControllerOptions - deps.RuleEngine:', deps.RuleEngine);
        global.console.log('[main] createControllerOptions - deps.GameEngine:', deps.GameEngine);

        const tileRenderer = instantiate(deps.TileRenderer, {}, 'TileRenderer');
        const boardRenderer = instantiate(deps.BoardRenderer, {
            selectors: BOARD_SELECTORS,
            tileRenderer: tileRenderer
        }, 'BoardRenderer');
        const animationManager = instantiate(deps.AnimationManager, { duration: 320 }, 'AnimationManager');

        const options = {
            selectors: BOARD_SELECTORS,
            config: UI_BOOT_CONFIG,
            rules: deps.RuleEngine,
            aiPlayer: deps.AIPlayer,
            engine: deps.GameEngine,
            renderers: {
                board: boardRenderer,
                tile: tileRenderer,
                animation: animationManager
            }
        };

        global.console.log('[main] createControllerOptions - returning options.rules:', options.rules);
        global.console.log('[main] createControllerOptions - returning options.engine:', options.engine);

        return options;
    }

    // Global restart handler - only registered once
    let restartHandlerRegistered = false;

    function wireUiSync(controller, options) {
        const board = options && options.renderers ? options.renderers.board : null;

        if (!controller || !board) {
            return;
        }

        // Removed duplicate LEGAL_ACTIONS_UPDATED handler - already handled in GameController._notifyRenderers

        controller.on('DEALT', function onDealt(event) {
            global.console.log('[main] DEALT event:', event);
            const snapshot = controller.getSnapshot();
            const legalActions = controller.getLegalActions();
            global.console.log('[main] After DEALT - snapshot.phase:', snapshot.phase);
            global.console.log('[main] After DEALT - legalActions:', legalActions);
        });

        // Listen for custom restart event from UI instead of ROUND_ADVANCED
        // This prevents auto-starting before user clicks "再来一局"
        // Only register once to prevent duplicate handlers
        if (!restartHandlerRegistered) {
            global.console.log('[main] Registering mahjong:restart-round event listener');
            restartHandlerRegistered = true;

            document.addEventListener('mahjong:restart-round', function onRestartRound(event) {
                global.console.log('[main] mahjong:restart-round event received!', event);

                // Get current controller from global app instance
                const currentController = global.__MAHJONG_APP__ && global.__MAHJONG_APP__.controller;
                if (!currentController) {
                    global.console.error('[main] No controller available for restart');
                    return;
                }

                const detail = event && event.detail ? event.detail : {};
                const snapshot = detail.snapshot || currentController.getSnapshot();
                const currentPhase = currentController.getSnapshot().phase;
                global.console.log('[main] Current phase before SETTLE:', currentPhase);

                // SETTLE action needs to be called twice if in WIN phase:
                // First SETTLE: WIN -> SETTLEMENT
                // Second SETTLE: SETTLEMENT -> SHUFFLE
                if (currentPhase === 'WIN') {
                    global.console.log('[main] Phase is WIN, calling SETTLE to transition to SETTLEMENT');
                    const firstSettle = currentController.settleRound({});
                    global.console.log('[main] First SETTLE result:', firstSettle);
                }

                // Now call SETTLE again to transition from SETTLEMENT to SHUFFLE
                const settleResult = currentController.settleRound({});
                global.console.log('[main] SETTLE action result:', settleResult);

                // Then start the pre-game sequence
                setTimeout(function() {
                    const currentSnapshot = currentController.getSnapshot();
                    global.console.log('[main] Current phase after SETTLE:', currentSnapshot.phase);
                    if (currentSnapshot && currentSnapshot.phase === 'SHUFFLE') {
                        // Rule 1.3: after the first round, last round winner becomes the next dealer.
                        // If it was a draw (wall empty), dealer remains unchanged.
                        const previousWinner = snapshot.pendingWin && snapshot.pendingWin.winnerId ? snapshot.pendingWin.winnerId : null;
                        const nextDealerId = previousWinner || (currentSnapshot.dealerId || null);
                        global.console.log('[main] Starting pre-game sequence with dealerId:', nextDealerId);

                        // For rounds after the first, skip "everyone rolls to decide dealer" (phase1),
                        // and go straight to "dealer rolls to deal" (phase2).
                        if (nextDealerId) {
                            runPreGameSequence(currentController, { skipDiceRoll: true, dealerId: nextDealerId });
                        } else {
                            runPreGameSequence(currentController);
                        }
                    } else {
                        global.console.error('[main] Phase is not SHUFFLE after SETTLE, cannot start pre-game sequence');
                    }
                }, 100);
            });
        }

        controller.on('ERROR', function reportEngineError(event) {
            var payload = event && event.payload ? event.payload : {};
            var reason = payload && (payload.reason || payload.error) ? (payload.reason || payload.error) : '';
            var action = payload && payload.action ? payload.action : '';
            global.console.error('[main] Engine error:', reason, action, payload);
        });
    }

    var SEAT_LABEL = { bottom: '本家', right: '右家', top: '上家', left: '左家' };
    var SEAT_ORDER = ['bottom', 'right', 'top', 'left'];

    function rollTwoDice() {
        return Math.floor(Math.random() * 6) + 1 + Math.floor(Math.random() * 6) + 1;
    }

    function makeDiceEl(value, label) {
        var wrap = document.createElement('div');
        wrap.style.cssText = 'display:inline-flex;flex-direction:column;align-items:center;margin:0 16px;';
        var name = document.createElement('div');
        name.textContent = label;
        name.style.cssText = 'font-size:20px;color:#fff;margin-bottom:8px;';
        var val = document.createElement('div');
        val.style.cssText = 'width:64px;height:64px;border-radius:12px;background:#fff;color:#222;font-size:32px;font-weight:bold;display:flex;align-items:center;justify-content:center;';
        val.textContent = value != null ? String(value) : '?';
        wrap.appendChild(name);
        wrap.appendChild(val);
        return { wrap: wrap, valEl: val };
    }

    function makeBtn(text) {
        var btn = document.createElement('button');
        btn.textContent = text;
        btn.style.cssText = 'margin-top:24px;padding:16px 40px;font-size:24px;font-weight:bold;background:#FFD600;color:#222;border:none;border-radius:12px;cursor:pointer;';
        return btn;
    }

    function makeTitle(text) {
        var h = document.createElement('div');
        h.textContent = text;
        h.style.cssText = 'font-size:26px;color:#FFD600;font-weight:bold;margin-bottom:24px;text-align:center;';
        return h;
    }

    function runPreGameSequence(controller, options) {
        if (!controller) { return; }
        var opts = options || {};
        var modalOverlay = document.querySelector(BOARD_SELECTORS.modalOverlay);
        var modalContent = document.querySelector(BOARD_SELECTORS.modalContent);
        if (!modalOverlay || !modalContent) {
            controller.start();
            return;
        }

        function showModal(content) {
            modalContent.replaceChildren(content);
            modalOverlay.classList.remove('hidden');
        }
        function hideModal() {
            modalOverlay.classList.add('hidden');
            modalContent.replaceChildren();
        }

        // Check if we should skip dice rolling (e.g., if dealer is already determined from previous round)
        var skipDiceRoll = opts.skipDiceRoll || false;
        var predeterminedDealer = opts.dealerId || null;

        if (skipDiceRoll && predeterminedDealer) {
            // Skip to dealer rolling for deal
            phase2(seatFromPlayerId(predeterminedDealer));
            return;
        }

        // Phase 1: all players roll to determine dealer
        function phase1() {
            var results = {};
            var container = document.createElement('div');
            container.style.cssText = 'display:flex;flex-direction:column;align-items:center;padding:32px;';
            container.appendChild(makeTitle('掷骰子 — 确定庄家'));

            var diceRow = document.createElement('div');
            diceRow.style.cssText = 'display:flex;flex-direction:row;align-items:flex-end;margin-bottom:24px;';
            container.appendChild(diceRow);

            var diceEls = {};
            SEAT_ORDER.forEach(function(seat) {
                var el = makeDiceEl(null, SEAT_LABEL[seat]);
                diceEls[seat] = el;
                diceRow.appendChild(el.wrap);
            });

            var statusEl = document.createElement('div');
            statusEl.style.cssText = 'font-size:20px;color:#ccc;margin-bottom:16px;min-height:28px;';
            container.appendChild(statusEl);

            showModal(container);

            // Human rolls first
            var rollBtn = makeBtn('本家掷骰子');
            container.appendChild(rollBtn);

            rollBtn.addEventListener('click', function onHumanRoll() {
                rollBtn.remove();
                var val = rollTwoDice();
                results['bottom'] = val;
                diceEls['bottom'].valEl.textContent = String(val);
                statusEl.textContent = '本家：' + val + '点';

                // AI players roll one by one with delay
                var aiSeats = ['right', 'top', 'left'];
                var idx = 0;
                function rollNext() {
                    if (idx >= aiSeats.length) {
                        showPhase1Result();
                        return;
                    }
                    var seat = aiSeats[idx++];
                    setTimeout(function() {
                        var v = rollTwoDice();
                        results[seat] = v;
                        diceEls[seat].valEl.textContent = String(v);
                        statusEl.textContent = SEAT_LABEL[seat] + '：' + v + '点';
                        rollNext();
                    }, 600);
                }
                rollNext();
            });

            function showPhase1Result() {
                // Find dealer: highest roll wins; tie goes to bottom (human) first
                var dealerSeat = SEAT_ORDER.reduce(function(best, seat) {
                    return results[seat] > results[best] ? seat : best;
                }, 'bottom');

                statusEl.textContent = '';
                var resultEl = document.createElement('div');
                resultEl.style.cssText = 'font-size:22px;color:#FFD600;font-weight:bold;margin-bottom:16px;';
                resultEl.textContent = SEAT_LABEL[dealerSeat] + ' 点数最大，为庄家！';
                container.appendChild(resultEl);

                var nextBtn = makeBtn('庄家掷骰子发牌');
                container.appendChild(nextBtn);
                nextBtn.addEventListener('click', function() {
                    phase2(dealerSeat);
                });
            }
        }

        // Phase 2: dealer rolls to deal tiles
        function phase2(dealerSeat) {
            var container = document.createElement('div');
            container.style.cssText = 'display:flex;flex-direction:column;align-items:center;padding:32px;';
            container.appendChild(makeTitle('庄家掷骰子 — 发牌'));

            var dealerLabel = document.createElement('div');
            dealerLabel.textContent = '庄家：' + SEAT_LABEL[dealerSeat];
            dealerLabel.style.cssText = 'font-size:22px;color:#fff;margin-bottom:20px;';
            container.appendChild(dealerLabel);

            var diceEl = makeDiceEl(null, '骰子');
            container.appendChild(diceEl.wrap);

            var statusEl = document.createElement('div');
            statusEl.style.cssText = 'font-size:20px;color:#ccc;margin:16px 0;min-height:28px;';
            container.appendChild(statusEl);

            showModal(container);

            function doRoll(diceValue) {
                diceEl.valEl.textContent = String(diceValue);
                statusEl.textContent = '点数：' + diceValue + '，正在发牌…';
                setTimeout(function() {
                    hideModal();
                    // Map seat to playerId used by engine DEFAULT_PLAYERS
                    var seatToId = { bottom: 'player_bottom', right: 'player_right', top: 'player_top', left: 'player_left' };
                    controller.start({ dealerId: seatToId[dealerSeat], dice: diceValue });
                }, 1200);
            }

            if (dealerSeat === 'bottom') {
                var rollBtn = makeBtn('掷骰子');
                container.appendChild(rollBtn);
                rollBtn.addEventListener('click', function() {
                    rollBtn.remove();
                    doRoll(rollTwoDice());
                });
            } else {
                setTimeout(function() { doRoll(rollTwoDice()); }, 800);
            }
        }

        function seatFromPlayerId(playerId) {
            var idToSeat = { player_bottom: 'bottom', player_right: 'right', player_top: 'top', player_left: 'left' };
            return idToSeat[playerId] || 'bottom';
        }

        phase1();
    }

    function startController(controller) {
        if (!controller) {
            return;
        }
        runPreGameSequence(controller);
    }

    let gameConfig = {
        dragonValue: 5,
        difficulty: 'easy'
    };

    function initStartScreen() {
        const startScreen = document.getElementById('start-screen');
        const gameContainer = document.getElementById('game-container');
        const dragonValueInput = document.getElementById('dragon-value-input');
        const difficultyButtons = document.querySelectorAll('.difficulty-btn');

        if (!startScreen || !gameContainer) {
            return;
        }

        function startGame(difficulty) {
            gameConfig.difficulty = difficulty;
            gameConfig.dragonValue = parseInt(dragonValueInput.value, 10) || 5;

            startScreen.classList.add('hidden');
            gameContainer.classList.remove('hidden');

            initApp();
        }

        difficultyButtons.forEach(function(button) {
            button.addEventListener('click', function() {
                const difficulty = this.getAttribute('data-difficulty');
                startGame(difficulty);
            });
        });

        dragonValueInput.addEventListener('input', function() {
            const value = parseInt(this.value, 10);
            if (value < 1) this.value = 1;
            if (value > 999) this.value = 999;
        });
    }

    function initExitButton(controller) {
        const exitBtn = document.getElementById('exit-game-btn');
        const modalOverlay = document.getElementById('modal-overlay');
        const modalContent = document.getElementById('modal-content');

        if (!exitBtn || !modalOverlay || !modalContent) {
            return;
        }

        exitBtn.addEventListener('click', function() {
            modalOverlay.classList.remove('hidden');
            modalOverlay.classList.add('modal-overlay--exit');

            modalContent.innerHTML =
                '<div class="modal-text">确定要退出游戏吗?</div>' +
                '<div class="modal-footer">' +
                    '<button class="modal-btn modal-btn--primary" id="confirm-exit-btn">确认退出</button>' +
                    '<button class="modal-btn modal-btn--secondary" id="cancel-exit-btn">取消</button>' +
                '</div>';

            const confirmBtn = document.getElementById('confirm-exit-btn');
            const cancelBtn = document.getElementById('cancel-exit-btn');

            confirmBtn.addEventListener('click', function() {
                modalOverlay.classList.add('hidden');
                modalOverlay.classList.remove('modal-overlay--exit');
                document.getElementById('game-container').classList.add('hidden');
                document.getElementById('start-screen').classList.remove('hidden');

                if (controller && typeof controller.destroy === 'function') {
                    controller.destroy();
                }
            });

            cancelBtn.addEventListener('click', function() {
                modalOverlay.classList.add('hidden');
                modalOverlay.classList.remove('modal-overlay--exit');
            });
        });
    }

    function updateLeftCornerInfo() {
        const dragonValueDisplay = document.getElementById('dragon-value-display');
        if (dragonValueDisplay) {
            dragonValueDisplay.textContent = '一龙 = ' + gameConfig.dragonValue + '元';
        }
    }

    function initApp() {
        // Destroy previous controller instance to prevent memory leaks and duplicate event listeners
        if (global.__MAHJONG_APP__ && global.__MAHJONG_APP__.controller) {
            const oldController = global.__MAHJONG_APP__.controller;
            if (typeof oldController.destroy === 'function') {
                global.console.log('[main] Destroying previous controller instance');
                oldController.destroy();
            }
        }

        const deps = resolveDependencies();

        if (!reportMissingDependencies(deps)) {
            return;
        }

        if (typeof deps.GameController !== 'function') {
            global.console.error('[main] GameController is not available.');
            return;
        }

        const options = createControllerOptions(deps);
        const controller = instantiate(deps.GameController, options, 'GameController');

        if (!controller) {
            global.console.error('[main] Failed to create GameController instance.');
            return;
        }

        wireUiSync(controller, options);

        global.__MAHJONG_APP__ = Object.freeze({
            controller: controller,
            selectors: BOARD_SELECTORS,
            config: UI_BOOT_CONFIG,
            gameConfig: gameConfig
        });

        initExitButton(controller);
        updateLeftCornerInfo();
        startController(controller);
    }

    if (document.readyState === 'loading') {
        global.addEventListener('DOMContentLoaded', function() {
            initStartScreen();
        }, { once: true });
        return;
    }

    initStartScreen();
})(window);
