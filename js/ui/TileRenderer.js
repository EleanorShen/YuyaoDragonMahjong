(function attachTileRenderer(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  const TileRenderer = factory();
  root.TileRenderer = TileRenderer;
  root.MahjongUI = root.MahjongUI || {};
  root.MahjongUI.TileRenderer = TileRenderer;
})(typeof globalThis !== 'undefined' ? globalThis : this, function tileRendererFactory() {
  'use strict';

  const SUIT_CLASS = Object.freeze({
    m: 'tile--man',
    p: 'tile--pin',
    s: 'tile--sou',
    w: 'tile--wind',
    d: 'tile--dragon-suit'
  });

  const HONOR_TEXT = Object.freeze({
    ew: { primary: '东', secondary: '风' },
    sw: { primary: '南', secondary: '风' },
    ww: { primary: '西', secondary: '风' },
    nw: { primary: '北', secondary: '风' },
    rd: { primary: '中', secondary: '红中' },
    gd: { primary: '发', secondary: '发财' },
    wd: { primary: '白', secondary: '白板' }
  });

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

  function normalizeTile(tile) {
    if (typeof tile === 'string') {
      return { id: tile, uid: tile, isDragon: false, source: null };
    }
    if (!tile || typeof tile !== 'object' || typeof tile.id !== 'string') {
      return null;
    }
    return {
      id: tile.id,
      uid: typeof tile.uid === 'string' ? tile.uid : tile.id,
      isDragon: !!tile.isDragon,
      source: tile.source || null
    };
  }

  function splitTileId(tileId) {
    if (typeof tileId !== 'string' || tileId.length < 2) {
      return { suit: '', rank: '' };
    }
    return {
      suit: tileId.slice(-1),
      rank: tileId.slice(0, -1)
    };
  }

  function describeTile(tile) {
    const normalized = normalizeTile(tile);
    if (!normalized) {
      return null;
    }

    if (HONOR_TEXT[normalized.id]) {
      return assign({ suitClass: SUIT_CLASS[splitTileId(normalized.id).suit] || '' }, HONOR_TEXT[normalized.id]);
    }

    const parts = splitTileId(normalized.id);
    const suitNames = {
      m: '万',
      p: '筒',
      s: '条'
    };

    return {
      primary: String(parts.rank || ''),
      secondary: suitNames[parts.suit] || '',
      suitClass: SUIT_CLASS[parts.suit] || ''
    };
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

  function applyDataset(element, tile, options) {
    if (!element || !tile) {
      return;
    }
    element.dataset.tileId = tile.id;
    element.dataset.tileUid = tile.uid;
    const parts = splitTileId(tile.id);
    if (parts.suit) {
      element.dataset.tileSuit = parts.suit;
    }
    if (options && options.seat) {
      element.dataset.seat = options.seat;
    }
    if (options && options.zone) {
      element.dataset.zone = options.zone;
    }
  }

  function TileRenderer(options) {
    const payload = options || {};
    this.options = assign({}, payload);
    this.controller = null;
  }

  TileRenderer.prototype.bindController = function bindController(controller) {
    this.controller = controller || null;
    return this;
  };

  TileRenderer.prototype.handleEvent = function handleEvent() {
    return null;
  };

  TileRenderer.prototype.describeTile = function describe(tile) {
    return describeTile(tile);
  };

  TileRenderer.prototype.createTileElement = function createTileElement(tile, options) {
    const normalized = normalizeTile(tile);
    if (!normalized || typeof document === 'undefined' || !document.createElement) {
      return null;
    }

    const config = assign({
      faceUp: true,
      interactive: false,
      selected: false,
      highlighted: false,
      compact: false,
      sideways: false,
      asButton: false,
      seat: '',
      zone: '',
      className: '',
      onClick: null
    }, options || {});

    const descriptor = describeTile(normalized);
    const tagName = config.asButton ? 'button' : 'div';
    const classes = ['tile'];

    if (descriptor && descriptor.suitClass) {
      classes.push(descriptor.suitClass);
    }
    if (!config.faceUp) {
      classes.push('tile--face-down');
    }
    if (config.compact) {
      classes.push('tile--compact');
    }
    if (config.sideways) {
      classes.push('tile--sideways');
    }
    if (config.selected) {
      classes.push('tile--selected');
    }
    if (config.highlighted) {
      classes.push('tile--highlighted');
    }
    if (normalized.isDragon) {
      classes.push('tile--dragon');
    }
    if (normalized.source === 'KONG_END') {
      classes.push('tile--kong-draw');
    }
    if (normalized.source === 'WALL') {
      classes.push('tile--wall-draw');
    }
    if (config.className) {
      classes.push(config.className);
    }

    const tileElement = createElement(tagName, classes.join(' '));
    if (config.asButton) {
      tileElement.type = 'button';
    }
    if (!config.interactive && tagName === 'button') {
      tileElement.disabled = true;
    }
    if (typeof config.onClick === 'function') {
      tileElement.addEventListener('click', function handleClick(event) {
        config.onClick(event, normalized, config);
      });
    }
    tileElement.setAttribute('aria-label', config.faceUp ? normalized.id : '牌背');
    applyDataset(tileElement, normalized, config);

    if (!config.faceUp) {
      tileElement.appendChild(createElement('span', 'tile__back-pattern', '牌'));
      return tileElement;
    }

    tileElement.appendChild(createElement('span', 'tile__primary', descriptor ? descriptor.primary : normalized.id));
    tileElement.appendChild(createElement('span', 'tile__secondary', descriptor ? descriptor.secondary : ''));

    if (normalized.isDragon) {
      tileElement.appendChild(createElement('span', 'tile__badge tile__badge--dragon', '龙'));
    } else if (normalized.source === 'KONG_END') {
      tileElement.appendChild(createElement('span', 'tile__badge tile__badge--reserve', '杠补'));
    } else if (normalized.source === 'WALL') {
      tileElement.appendChild(createElement('span', 'tile__badge tile__badge--draw', '摸'));
    }

    return tileElement;
  };

  TileRenderer.prototype.render = function render(targetOrTile, tileOrOptions, maybeOptions) {
    const hasDomTarget = targetOrTile && typeof targetOrTile === 'object' && targetOrTile.nodeType === 1;
    if (hasDomTarget) {
      const element = this.createTileElement(tileOrOptions, maybeOptions);
      if (!element) {
        targetOrTile.replaceChildren();
        return null;
      }
      targetOrTile.replaceChildren(element);
      return element;
    }

    if (!targetOrTile || typeof targetOrTile !== 'string' && typeof targetOrTile !== 'object') {
      return null;
    }

    return this.createTileElement(targetOrTile, tileOrOptions);
  };

  return TileRenderer;
});
