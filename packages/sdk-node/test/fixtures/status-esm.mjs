// ESM app, run with `node --import @patchborn/node/register status-esm.mjs`.
import http from "node:http";
import { patchborn } from "@patchborn/node";
import express from "express";

void express;
const s = patchborn.status();
console.log(
  JSON.stringify({
    ...s,
    emitWrapped: Symbol.for("patchborn.original") in http.Server.prototype.emit,
  }),
);
