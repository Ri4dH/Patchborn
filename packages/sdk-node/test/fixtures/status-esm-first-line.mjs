// ESM app that imports the register entry as its first line (no --import flag).
import "@patchborn/node/register";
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
