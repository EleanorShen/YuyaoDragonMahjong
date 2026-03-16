/**
 * Game state machine module.
 * Owns phase enum + legal transition graph only.
 */
(function attachStateMachine(root, factory) {
  if (typeof module === 'object' && module.exports) {
    let gameStateModule = null;
    try {
      gameStateModule = require('../model/GameState.js');
    } catch (_error) {
      gameStateModule = null;
    }
    module.exports = factory(gameStateModule);
    return;
  }

  const api = factory(root.MahjongModel && root.MahjongModel.GameState);
  root.StateMachine = api;
  root.MahjongEngine = root.MahjongEngine || {};
  root.MahjongEngine.StateMachine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function stateMachineFactory(gameStateModule) {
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

  /**
   * Resolve shared state enum from model layer.
   * Fallback to local enum to keep module independent.
   */
  function resolveStateEnum(dependency) {
    if (dependency && dependency.Phase && typeof dependency.Phase === 'object') {
      return dependency.Phase;
    }
    return FALLBACK_STATE;
  }

  const STATE = resolveStateEnum(gameStateModule);

  const RAW_TRANSITIONS = {
    SHUFFLE: [STATE.DEAL],
    DEAL: [STATE.PLAYER_ACTION],
    DRAW_TILE: [STATE.PLAYER_ACTION, STATE.SETTLEMENT],
    PLAYER_ACTION: [STATE.DISCARD, STATE.KONG, STATE.KONG_DRAW, STATE.PAO_DRAGON, STATE.WAIT_RESPONSE, STATE.WIN],
    DISCARD: [STATE.WAIT_RESPONSE],
    WAIT_RESPONSE: [STATE.WAIT_RESPONSE, STATE.PONG, STATE.KONG, STATE.DISCARD, STATE.KONG_DRAW, STATE.WIN, STATE.DRAW_TILE],
    PONG: [STATE.DISCARD],
    KONG: [STATE.KONG_DRAW],
    KONG_DRAW: [STATE.PLAYER_ACTION, STATE.SETTLEMENT],
    PAO_DRAGON: [STATE.WAIT_RESPONSE],
    WIN: [STATE.SETTLEMENT],
    SETTLEMENT: [STATE.SHUFFLE, STATE.GAME_OVER],
    GAME_OVER: []
  };

  const TRANSITIONS = Object.freeze(Object.keys(RAW_TRANSITIONS).reduce(function toFrozenMap(acc, key) {
    acc[key] = Object.freeze(RAW_TRANSITIONS[key].slice());
    return acc;
  }, {}));

  function normalizeState(value) {
    if (typeof value !== 'string') {
      return '';
    }
    return value.trim().toUpperCase();
  }

  function hasState(state) {
    const normalized = normalizeState(state);
    return Object.prototype.hasOwnProperty.call(TRANSITIONS, normalized);
  }

  function getAllowedNextStates(fromState) {
    const from = normalizeState(fromState);
    if (!hasState(from)) {
      return [];
    }
    return TRANSITIONS[from].slice();
  }

  /**
   * @param {string} fromState
   * @param {string} toState
   * @param {{allowSelf?: boolean}} [options]
   */
  function canTransition(fromState, toState, options) {
    const payload = options || {};
    const from = normalizeState(fromState);
    const to = normalizeState(toState);

    if (!hasState(from) || !hasState(to)) {
      return false;
    }
    if (from === to) {
      return !!payload.allowSelf;
    }

    return getAllowedNextStates(from).indexOf(to) >= 0;
  }

  function assertTransition(fromState, toState, options) {
    if (!canTransition(fromState, toState, options)) {
      throw new Error('Illegal state transition: ' + String(fromState) + ' -> ' + String(toState));
    }
    return true;
  }

  function transition(fromState, toState, options) {
    assertTransition(fromState, toState, options);
    return normalizeState(toState);
  }

  function logTransition(fromState, toState) {
    if (typeof console === 'undefined' || !console || typeof console.log !== 'function') {
      return;
    }
    // Use ASCII arrow to avoid garbled characters in saved console logs under non-UTF8 encodings.
    console.log(`[State] ${String(fromState)} -> ${String(toState)}`);
  }

  function isTerminalState(state) {
    return normalizeState(state) === STATE.GAME_OVER;
  }

  function createStateMachine(initialState) {
    let current = hasState(initialState) ? normalizeState(initialState) : STATE.SHUFFLE;

    return Object.freeze({
      getState: function getState() {
        return current;
      },
      canTransition: function canTransitionTo(nextState, options) {
        return canTransition(current, nextState, options);
      },
      transition: function transitionTo(nextState, options) {
        logTransition(current, normalizeState(nextState));
        current = transition(current, nextState, options);
        return current;
      },
      getAllowedNextStates: function getAllowedFromCurrent() {
        return getAllowedNextStates(current);
      }
    });
  }

  function StateMachine(initialState) {
    this.currentState = hasState(initialState) ? normalizeState(initialState) : STATE.SHUFFLE;
  }

  StateMachine.prototype.getState = function getState() {
    return this.currentState;
  };

  StateMachine.prototype.canTransition = function canTransitionMethod(nextState, options) {
    return canTransition(this.currentState, nextState, options);
  };

  StateMachine.prototype.transition = function transitionMethod(nextState, options) {
    logTransition(this.currentState, normalizeState(nextState));
    this.currentState = transition(this.currentState, nextState, options);
    return this.currentState;
  };

  StateMachine.prototype.getAllowedNextStates = function getAllowedNextStatesMethod() {
    return getAllowedNextStates(this.currentState);
  };

  return Object.freeze({
    STATE: STATE,
    TRANSITIONS: TRANSITIONS,
    normalizeState: normalizeState,
    hasState: hasState,
    getAllowedNextStates: getAllowedNextStates,
    canTransition: canTransition,
    assertTransition: assertTransition,
    transition: transition,
    isTerminalState: isTerminalState,
    createStateMachine: createStateMachine,
    StateMachine: StateMachine
  });
});
