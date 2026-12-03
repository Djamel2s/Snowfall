import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { after, before, describe, it } from "node:test";
import { createAppServer } from "../server.js";
import { createFakeConversationStore } from "../testing/fakes.js";
import { ClamdScanner } from "./antivirus.js";

// TLS interne : l'API sert en TLS 1.3 seulement ; le client de l'antivirus
// parle TLS à son mandataire et vérifie le certificat (autorité interne).
// Certificats fabriqués par OpenSSL pour le test (ignoré s'il est absent).

const openssl = spawnSync("openssl", ["version"]).status === 0;

describe("TLS interne", { skip: !openssl && "openssl absent" }, () => {
  let dir: string;
  let ca: Buffer;
  let cert: Buffer;
  let key: Buffer;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "snowfall-tls-"));
    const run = (args: string[]) => {
      const result = spawnSync("openssl", args, { cwd: dir, env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
      assert.equal(result.status, 0, result.stderr.toString());
    };
    run(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "ca.key"]);
    run(["req", "-x509", "-new", "-key", "ca.key", "-sha256", "-days", "2", "-subj", "/CN=Test CA", "-addext", "basicConstraints=critical,CA:true", "-out", "ca.crt"]);
    run(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "server.key"]);
    run(["req", "-new", "-key", "server.key", "-subj", "/CN=localhost", "-out", "server.csr"]);
    writeFileSync(join(dir, "ext"), "subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n");
    run(["x509", "-req", "-in", "server.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-extfile", "ext", "-out", "server.crt"]);
    ca = readFileSync(join(dir, "ca.crt"));
    cert = readFileSync(join(dir, "server.crt"));
    key = readFileSync(join(dir, "server.key"));
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  const get = (port: number, options: https.RequestOptions) =>
    new Promise<string>((resolve) => {
      const request = https.get({ host: "localhost", port, path: "/health", ...options }, (response) => {
        response.resume();
        resolve(`http ${response.statusCode}`);
      });
      request.on("error", (error: NodeJS.ErrnoException) => resolve(`erreur ${error.code ?? error.message}`));
    });

  it("l'API sert en TLS 1.3 : certificat vérifié ; TLS 1.2 et autorité inconnue refusés", async () => {
    const app = createAppServer({ appOrigin: "http://localhost:5173", logger: false, conversationStore: createFakeConversationStore(), authenticate: async () => null, tls: { cert, key } });
    await app.listen({ host: "127.0.0.1", port: 0 });
    try {
      const port = (app.server.address() as AddressInfo).port;
      assert.equal(await get(port, { ca }), "http 200");
      assert.match(await get(port, { ca, maxVersion: "TLSv1.2" }), /^erreur/);
      assert.match(await get(port, {}), /^erreur/);
    } finally {
      await app.close();
    }
  });

  it("antivirus derrière son mandataire TLS : connexion chiffrée vérifiée ; autorité inconnue = analyse impossible", async () => {
    // Faux clamd en TLS : répond « stream: OK » à la commande INSTREAM.
    const server = tls.createServer({ cert, key, minVersion: "TLSv1.3" }, (socket) => {
      socket.once("data", () => socket.end("stream: OK\0"));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const trusted = new ClamdScanner({ host: "localhost", port, timeoutMs: 3000, tls: true, ca });
      assert.deepEqual(await trusted.scan(Buffer.from("fichier")), { clean: true });
      // Sans l'autorité interne : refusé, jamais « sain ».
      const untrusted = new ClamdScanner({ host: "localhost", port, timeoutMs: 3000, tls: true });
      await assert.rejects(() => untrusted.scan(Buffer.from("fichier")), /SCANNER_UNREACHABLE/);
    } finally {
      server.close();
    }
  });
});
