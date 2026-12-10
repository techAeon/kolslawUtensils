/* button-icon.js — Kolslaw USPTO Form Status Checker (core)
 *
 * Builds the toolbar button's icon as the ARGB hex string that Acrobat's
 * app.addToolButton({oIcon}) reads (4 bytes per pixel, rows top to bottom).
 * Pure function, so it is unit-tested in Node; the glue only wraps it in the
 * icon stream object.
 *
 * The icon is a form page with a "USPTO" badge (Kieran, 2026-12-10), drawn
 * by scripts/make-brand-icons.mjs into brand-icons.js: grey page with the
 * Kolslaw mark = no USPTO form; green + check; yellow + clock; red + X; red
 * crossed-out page = no longer used; grey + "?"; mixed = a page in the best
 * colour behind one in the worst. The Kolslaw mark is NEVER shown with a
 * result. The discs below are only a fallback if the drawn icons are missing. For a mixed PDF whose forms got
 * different verdicts, the disc is split: LEFT half = best verdict found,
 * RIGHT half = worst. So green|red means "several forms, at least one
 * outdated" at a glance.
 *
 * ES5 only: also runs inside the Acrobat JavaScript interpreter.
 */
(function (root) {
  "use strict";

  var NS = (typeof KOLSLAW !== "undefined" && KOLSLAW) ? KOLSLAW
    : (root.KOLSLAW = root.KOLSLAW || {});

  // Traffic lights (Kieran, 2026-12-10). RGB hex per state.
  var COLORS = {
    current: "2E7D32",    // green: latest revision, approval date not passed
    attention: "F9A825",  // yellow: latest revision but approval passed / pre-2012 only
    outdated: "C62828",   // red: an older revision
    withdrawn: "C62828",  // red with a white X: USPTO no longer offers the form
    unknown: "78909C",    // grey with a white "?": could not decide
    none: "B0BEC5",       // (drawn as the greyed Kolslaw mark, see brandIcon)
    idle: "B0BEC5"        // (same: nothing checked yet)
  };
  var NAMES = { current: "Green", attention: "Yellow", outdated: "Red", withdrawn: "Red X",
    unknown: "Grey", none: "No form" };

  var SIZE = 20;

  function brandIcons() {
    if (NS.BRAND_ICONS) return NS.BRAND_ICONS;
    if (typeof require === "function") return require("./brand-icons.js").BRAND_ICONS;
    return null;
  }

  // 5x7 question mark, drawn in white on "unknown".
  var QMARK = ["01110", "10001", "00001", "00110", "00100", "00000", "00100"];

  /** Is (x, y) on the white mark for this state, within a half [x0, x1)? */
  function onMark(state, x, y, x0, x1) {
    if (state === "withdrawn") {
      // Two diagonal strokes, 2 px wide, inside the disc (and the half).
      var cx = (x0 + x1 - 1) / 2, half = (x1 - x0) / 2 - 2;
      var dx = x - cx, dy = y - 9.5;
      if (Math.abs(dx) > half || Math.abs(dy) > half + 1) return false;
      return Math.abs(Math.abs(dx) - Math.abs(dy) * (half / (half + 1))) < 1.1;
    }
    if (state === "unknown") {
      var qx = x - Math.round((x0 + x1) / 2 - 2.5), qy = y - 6;
      return qy >= 0 && qy < 7 && qx >= 0 && qx < 5 && QMARK[qy].charAt(qx) === "1";
    }
    return false;
  }

  /**
   * @param {string} best  - state for the left half
   * @param {string} [worst] - state for the right half (defaults to best)
   * @returns {{width:number, height:number, hex:string}}
   *   A disc in the verdict colour (white X for withdrawn, white ? for
   *   unknown). Different best/worst: left half best, right half worst.
   */
  function buttonIcon(best, worst) {
    worst = worst || best;
    // Drawn icons (form page + USPTO badge), see scripts/make-brand-icons.mjs.
    var icons = brandIcons();
    var b0 = (!best || best === "idle") ? "none" : best, w0 = (!worst || worst === "idle") ? "none" : worst;
    var key = b0 === w0 ? "state_" + b0 : "mixed_" + b0 + "_" + w0;
    if (icons && icons[key]) return { width: SIZE, height: SIZE, hex: icons[key] };
    var split = best !== worst;
    var hex = "";
    var c = (SIZE - 1) / 2;
    var r = SIZE / 2 - 1;
    for (var y = 0; y < SIZE; y++) {
      for (var x = 0; x < SIZE; x++) {
        var dx = x - c, dy = y - c;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > r + 0.5) { hex += "00000000"; continue; }
        // A 1-pixel white gap down the middle makes the split readable.
        if (split && x === SIZE / 2 - 1) { hex += "FFFFFFFF"; continue; }
        var leftSide = x < SIZE / 2;
        var state = split ? (leftSide ? best : worst) : best;
        var x0 = split ? (leftSide ? 0 : SIZE / 2) : 0, x1 = split ? (leftSide ? SIZE / 2 - 1 : SIZE) : SIZE;
        if (onMark(state, x, y, x0, x1)) { hex += "FFFFFFFF"; continue; }
        var alpha = d > r - 0.5 ? "B0" : "FF"; // soften the edge
        hex += alpha + (COLORS[state] || COLORS.idle);
      }
    }
    return { width: SIZE, height: SIZE, hex: hex };
  }

  /** Short label for the button, so the state is not shown by colour alone. */
  function buttonLabel(doc) {
    if (!doc) return "USPTO Form Check";
    if (doc.state === "none") return "USPTO Form Check: no USPTO form";
    var n = doc.items ? doc.items.length : 0;
    if (doc.mixed || n > 1) {
      return "USPTO Forms: " + n + " found, " + NAMES[doc.best] + " to " + NAMES[doc.worst];
    }
    return "USPTO Form: " + NAMES[doc.state];
  }

  NS.buttonIcon = buttonIcon;
  NS.buttonLabel = buttonLabel;
  NS.BUTTON_COLORS = COLORS;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buttonIcon: buttonIcon, buttonLabel: buttonLabel, BUTTON_COLORS: COLORS };
  }
})(this);
