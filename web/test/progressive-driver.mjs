// Adapt the production module worker to Node without changing its protocol.
import { parentPort } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
globalThis.fetch = async url => new Response(await readFile(url));
globalThis.self = { postMessage: message => parentPort.postMessage(message) };
await import("../worker.js");
parentPort.on("message", data => self.onmessage({ data }));
