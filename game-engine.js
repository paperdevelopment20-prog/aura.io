"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { webcrypto } = require("node:crypto");

function loadGameEngine(htmlPath = path.join(__dirname, "index.html")) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)];
  const bundle = scripts.find(match =>
    match[1].includes("var We=") && match[1].includes("var Ke=class")
  )?.[1];
  if (!bundle) throw new Error("Could not find Aura.io's bundled game engine.");

  const start = bundle.indexOf("var We=");
  const end = bundle.indexOf("function hn(", start);
  if (start < 0 || end < 0) throw new Error("Aura.io's game engine boundaries changed.");

  const source = bundle.slice(start, end).replace(/\by\(\);/g, "") +
    "\nglobalThis.__auraGameRuntime = { Ke, Je, k, Ee };";
  const context = { Buffer, crypto: webcrypto, console };
  vm.runInNewContext(source, context, {
    filename: "aura-game-engine.js",
    timeout: 5_000
  });
  return context.__auraGameRuntime;
}

module.exports = { loadGameEngine };
