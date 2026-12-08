// CJS app: register first, then load express; prints the SDK status.
require("@patchborn/node/register");
require("express");
const { patchborn } = require("@patchborn/node");
const http = require("node:http");
const s = patchborn.status();
console.log(
  JSON.stringify({
    ...s,
    emitWrapped: Symbol.for("patchborn.original") in http.Server.prototype.emit,
  }),
);
