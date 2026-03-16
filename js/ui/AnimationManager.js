(function attachAnimationManager(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const AnimationManager = factory();
  root.AnimationManager = AnimationManager;
  root.MahjongUI = root.MahjongUI || {};
  root.MahjongUI.AnimationManager = AnimationManager;
})(typeof globalThis !== 'undefined' ? globalThis : this, function animationManagerFactory() {
  'use strict';

  function assign(target) {
    const out = target || {};
    for (let i = 1; i < arguments.length; i += 1) {
      const source = arguments[i] || {};
      const keys = Object.keys(source);
      for (let j = 0; j < keys.length; j += 1) {
        out[keys[j]] = source[keys[j]];
      }
    }
    return out;
  }

  function createResolvedPromise(value) {
    return Promise.resolve(value);
  }

  function findPlayer(snapshot, playerId) {
    const players = snapshot && Array.isArray(snapshot.players) ? snapshot.players : [];
    for (let index = 0; index < players.length; index += 1) {
      if (players[index] && players[index].id === playerId) {
        return players[index];
      }
    }
    return null;
  }

  function AnimationManager(options) {
    const payload = options || {};
    this.options = assign({
      duration: 320,
      onAnimationComplete: null
    }, payload);
    this.controller = null;
    this.queue = Promise.resolve();
  }

  AnimationManager.prototype.bindController = function bindController(controller) {
    this.controller = controller || null;
    return this;
  };

  AnimationManager.prototype.setOnAnimationComplete = function setOnAnimationComplete(callback) {
    this.options.onAnimationComplete = typeof callback === 'function' ? callback : null;
    return this;
  };

  AnimationManager.prototype.render = function render() {
    return null;
  };

  AnimationManager.prototype._notifyComplete = function _notifyComplete(payload) {
    if (typeof this.options.onAnimationComplete === 'function') {
      this.options.onAnimationComplete(payload);
      return;
    }
    if (this.controller && typeof this.controller.emit === 'function') {
      this.controller.emit('UI_ANIMATION_FINISHED', payload);
    }
  };

  AnimationManager.prototype._resolveAnimationPlan = function _resolveAnimationPlan(event) {
    const snapshot = event && event.snapshot ? event.snapshot : {};
    const payload = event && event.payload ? event.payload : {};
    const type = event && event.type ? event.type : '';

    if (!type) {
      return null;
    }

    if (type === 'DRAWN' && payload.tile && payload.tile.uid) {
      const player = findPlayer(snapshot, payload.playerId);
      return {
        eventType: type,
        effect: 'draw',
        selector: '[data-tile-uid="' + payload.tile.uid + '"]',
        fallbackSelector: player && player.seat ? '[data-zone="hand"][data-seat="' + player.seat + '"] .tile:last-child' : '',
        duration: 260,
        payload: payload
      };
    }

    if (type === 'DISCARDED' && payload.tile && payload.tile.uid) {
      const player = findPlayer(snapshot, payload.playerId);
      return {
        eventType: type,
        effect: 'discard',
        selector: '[data-tile-uid="' + payload.tile.uid + '"]',
        fallbackSelector: player && player.seat ? '[data-zone="river"][data-seat="' + player.seat + '"] .tile:last-child' : '',
        duration: 280,
        payload: payload
      };
    }

    if (type === 'PONG_APPLIED' || type === 'KONG_APPLIED') {
      const player = findPlayer(snapshot, payload.playerId);
      return {
        eventType: type,
        effect: 'meld',
        selector: player && player.seat ? '[data-player-seat="' + player.seat + '"] .meld-zone' : '',
        duration: 320,
        payload: payload
      };
    }

    if (type === 'WIN_DECLARED') {
      const player = findPlayer(snapshot, payload.winnerId);
      return {
        eventType: type,
        effect: 'win',
        selector: player && player.seat ? '[data-player-seat="' + player.seat + '"]' : '',
        duration: 520,
        payload: payload
      };
    }

    if (type === 'PAO_DRAGON_APPLIED') {
      const player = findPlayer(snapshot, payload.playerId);
      return {
        eventType: type,
        effect: 'dragon',
        selector: player && player.seat ? '[data-player-seat="' + player.seat + '"]' : '',
        duration: 380,
        payload: payload
      };
    }

    if (type === 'SHUFFLED' || type === 'DEALT') {
      return {
        eventType: type,
        effect: 'table',
        selector: '#wall-zone',
        duration: 220,
        payload: payload
      };
    }

    return null;
  };

  AnimationManager.prototype._getKeyframes = function _getKeyframes(effect) {
    if (effect === 'draw') {
      return [
        { transform: 'translateY(18px) scale(0.94)', opacity: 0.3 },
        { transform: 'translateY(-6px) scale(1.04)', opacity: 1 },
        { transform: 'translateY(0) scale(1)', opacity: 1 }
      ];
    }
    if (effect === 'discard') {
      return [
        { transform: 'translateY(-12px) scale(1.05)', opacity: 0.85 },
        { transform: 'translateY(0) scale(1)', opacity: 1 }
      ];
    }
    if (effect === 'meld') {
      return [
        { transform: 'scale(0.96)', boxShadow: '0 0 0 rgba(255,214,0,0)' },
        { transform: 'scale(1.03)', boxShadow: '0 0 24px rgba(255,214,0,0.45)' },
        { transform: 'scale(1)', boxShadow: '0 0 0 rgba(255,214,0,0)' }
      ];
    }
    if (effect === 'win') {
      return [
        { transform: 'scale(1)', filter: 'brightness(1)' },
        { transform: 'scale(1.03)', filter: 'brightness(1.22)' },
        { transform: 'scale(1)', filter: 'brightness(1)' }
      ];
    }
    if (effect === 'dragon') {
      return [
        { transform: 'translateY(0)', boxShadow: '0 0 0 rgba(255,82,82,0)' },
        { transform: 'translateY(-6px)', boxShadow: '0 0 24px rgba(255,82,82,0.4)' },
        { transform: 'translateY(0)', boxShadow: '0 0 0 rgba(255,82,82,0)' }
      ];
    }
    return [
      { opacity: 0.72, transform: 'scale(0.98)' },
      { opacity: 1, transform: 'scale(1)' }
    ];
  };

  AnimationManager.prototype._findTarget = function _findTarget(plan) {
    if (typeof document === 'undefined' || !plan || !plan.selector) {
      return null;
    }
    return document.querySelector(plan.selector) || (plan.fallbackSelector ? document.querySelector(plan.fallbackSelector) : null);
  };

  AnimationManager.prototype._animateElement = function _animateElement(target, plan) {
    if (!target || !plan) {
      return createResolvedPromise(assign({ skipped: true }, plan || {}));
    }

    const duration = typeof plan.duration === 'number' ? plan.duration : this.options.duration;
    const meta = assign({}, plan, { skipped: false, targetFound: true });

    if (typeof target.animate === 'function') {
      const animation = target.animate(this._getKeyframes(plan.effect), {
        duration: duration,
        easing: 'ease-out',
        fill: 'none'
      });
      return new Promise(function waitAnimation(resolve) {
        animation.addEventListener('finish', function onFinish() { resolve(meta); }, { once: true });
        animation.addEventListener('cancel', function onCancel() { resolve(meta); }, { once: true });
      });
    }

    target.classList.add('is-animating', 'is-animating--' + plan.effect);
    return new Promise(function fallback(resolve) {
      setTimeout(function finishFallback() {
        target.classList.remove('is-animating', 'is-animating--' + plan.effect);
        resolve(meta);
      }, duration);
    });
  };

  AnimationManager.prototype.animateDrawAndSort = function animateDrawAndSort(event, boardRenderer, renderOptions) {
    const manager = this;
    const snapshot = event && event.snapshot ? event.snapshot : null;
    const board = boardRenderer || (this.controller && this.controller.renderers ? this.controller.renderers.board : null);
    const options = renderOptions || null;

    const run = function run() {
      if (board && typeof board.renderDrawPreview === 'function') {
        board.renderDrawPreview(snapshot, event, options);
      }

      return new Promise(function wait(resolve) {
        setTimeout(resolve, 400);
      }).then(function afterDelay() {
        if (board && typeof board.render === 'function') {
          board.render(snapshot, event, options);
        }
        const payload = {
          eventType: event && event.type ? event.type : 'DRAWN',
          effect: 'draw-sort',
          duration: 2000,
          payload: event && event.payload ? event.payload : {},
          targetFound: !!board,
          skipped: !board
        };
        manager._notifyComplete(payload);
        return payload;
      });
    };

    this.queue = this.queue.then(run, run);
    return this.queue;
  };

  AnimationManager.prototype.handleEvent = function handleEvent(event) {
    if (event && event.type === 'DRAWN') {
      return this.animateDrawAndSort(event);
    }

    const plan = this._resolveAnimationPlan(event);
    if (!plan) {
      return createResolvedPromise(null);
    }

    const manager = this;
    const run = function run() {
      const target = manager._findTarget(plan);
      return manager._animateElement(target, plan).then(function onDone(result) {
        manager._notifyComplete(result);
        return result;
      });
    };

    this.queue = this.queue.then(run, run);
    return this.queue;
  };

  return AnimationManager;
});
