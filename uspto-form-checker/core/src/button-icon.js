/* button-icon.js — Kolslaw USPTO Form Status Checker (core)
 *
 * Builds the toolbar button's icon as the ARGB hex string that Acrobat's
 * app.addToolButton({oIcon}) reads (4 bytes per pixel, rows top to bottom).
 * Pure function, so it is unit-tested in Node; the glue only wraps it in the
 * icon stream object.
 *
 * The icon is a disc in the verdict colour. For a mixed PDF whose forms got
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

  // RGB hex per state. "idle" = not checked yet; "none" = not a USPTO form.
  var COLORS = {
    current: "2E7D32",   // green
    outdated: "C62828",  // red
    unknown: "F9A825",   // amber: recognized, but could not be decided
    none: "78909C",      // grey
    idle: "78909C"
  };

  var SIZE = 20;

  /**
   * @param {string} best  - state for the left half
   * @param {string} [worst] - state for the right half (defaults to best)
   * @returns {{width:number, height:number, hex:string}}
   */
  function buttonIcon(best, worst) {
    var left = COLORS[best] || COLORS.idle;
    var right = COLORS[worst || best] || left;
    var hex = "";
    var c = (SIZE - 1) / 2;
    var r = SIZE / 2 - 1;
    for (var y = 0; y < SIZE; y++) {
      for (var x = 0; x < SIZE; x++) {
        var dx = x - c, dy = y - c;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > r + 0.5) { hex += "00000000"; continue; }
        // A 1-pixel white gap down the middle makes the split readable.
        if (left !== right && x === SIZE / 2 - 1) { hex += "FFFFFFFF"; continue; }
        var alpha = d > r - 0.5 ? "B0" : "FF"; // soften the edge
        hex += alpha + (x < SIZE / 2 ? left : right);
      }
    }
    return { width: SIZE, height: SIZE, hex: hex };
  }

  /** Short label for the button, so the state is not shown by colour alone. */
  function buttonLabel(doc) {
    if (!doc) return "USPTO Form Check";
    var n = doc.items ? doc.items.length : 0;
    if (doc.state === "none") return "USPTO Form Check: no form";
    if (doc.mixed || n > 1) {
      var bad = 0;
      for (var i = 0; i < n; i++) if (doc.items[i].verdict.state === "outdated") bad++;
      return "USPTO Forms: " + n + " found" + (bad ? ", " + bad + " outdated" : "");
    }
    return "USPTO Form: " + doc.state.charAt(0).toUpperCase() + doc.state.slice(1);
  }

  NS.buttonIcon = buttonIcon;
  NS.buttonLabel = buttonLabel;
  NS.BUTTON_COLORS = COLORS;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buttonIcon: buttonIcon, buttonLabel: buttonLabel, BUTTON_COLORS: COLORS };
  }
})(this);
