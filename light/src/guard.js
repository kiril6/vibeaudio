"use strict";
const path = require("path");

/** Why this copy would vanish under a login service ("npx" / "npm cache"), or null. */
function ephemeralReason(entry = __filename) {
  const dir = entry.split(path.sep);
  if (dir.includes("_npx")) return "npx";
  if (dir.includes(".npm-cache") || dir.includes("_cacache")) return "npm cache";
  return null;
}

module.exports = { ephemeralReason };
