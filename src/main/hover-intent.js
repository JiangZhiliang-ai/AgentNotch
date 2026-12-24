'use strict';

// The pointer used to dismiss the workbench is not a new hover.
function createHoverIntent() {
  let blocked = false;
  let entered = null;
  function inside(point, display, margin = 0) {
    const { x, y, width } = display.bounds;
    const height = Math.max(32, display.workArea.y - y || 37);
    return Math.abs(point.x - x - width / 2) <= 99 + margin &&
      point.y >= y && point.y <= y + height + 3 + margin;
  }
  return {
    dismiss(point, display) {
      blocked = inside(point, display, 5);
      entered = null;
    },
    poll(point, display, now) {
      if (blocked && !inside(point, display, 5)) blocked = false;
      if (blocked || !inside(point, display)) {
        entered = null;
        return false;
      }
      entered ??= now;
      if (now - entered < 180) return false;
      entered = null;
      return true;
    },
  };
}

module.exports = { createHoverIntent };
