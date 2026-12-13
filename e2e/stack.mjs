// Starts and stops the whole local stack for the e2e suite:
// Hardhat node -> ignition deploy -> env files -> Postgres test DB -> API -> built web app.
// Usage: node stack.mjs up | down | status. The test suite imports startStack/stopStack.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const e2eDir = import.meta.dirname;
const repoRoot = path.resolve(e2eDir, "..");
const contractsDir = path.join(repoRoot, "contracts");
const backendDir = path.join(repoRoot, "backend");
const frontendDir = path.join(repoRoot, "frontend");
const artifactsDir = path.join(e2eDir, "artifacts");
const pidFile = path.join(artifactsDir, "stack.json");

const CHAIN_PORT = 8545;
const API_PORT = 8100;
const WEB_PORT = 3100;
const CHAIN_ID = "31337";
const DB_NAME = "invoicechain_e2e";
const GRACE_PERIOD_SECONDS = 600;

function log(message) {
  process.stderr.write(`[stack] ${message}\n`);
}

// --- small process helpers ---------------------------------------------------

// Windows: npx/npm.cmd spawn a cmd.exe wrapper and TaskStop-style kills leave the
// real node.exe behind, so every long-lived child is started through cmd.exe and
// torn down with taskkill /T /F on the wrapper PID (kills the whole tree).
function forCmd(args) {
  return args.map((a) => (/\s/.test(a) && !a.startsWith('"') ? `"${a}"` : a)).join(" ");
}

function startDetached(command, args, cwd, logPath) {
  const out = fs.openSync(logPath, "a");
  const child = spawn("cmd.exe", ["/d", "/s", "/c", forCmd([command, ...args])], {
    cwd,
    stdio: ["ignore", out, out],
    windowsHide: true,
  });
  // the CLI `up` must be able to exit while the stack keeps running
  child.unref();
  fs.closeSync(out);
  return child.pid;
}

function killTree(pid) {
  if (!pid) return;
  const res = spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore" });
  void res;
}

// Direct spawn for real executables: argument quoting stays exact (cmd.exe
// mangling breaks psql statements). npm/npx/uv still need the cmd wrapper.
function runExe(exe, args, cwd, opts = {}) {
  const res = spawnSync(exe, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
  if (res.status !== 0 && !opts.allowFailure) {
    const tail = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.split(/\r?\n/).slice(-25).join("\n");
    throw new Error(`command failed (${res.status}): ${exe} ${args.join(" ")}\n${tail}`);
  }
  return res;
}

function runSync(command, args, cwd, opts = {}) {
  const res = spawnSync("cmd.exe", ["/d", "/s", "/c", forCmd([command, ...args])], {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
  if (res.status !== 0 && !opts.allowFailure) {
    const tail = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.split(/\r?\n/).slice(-25).join("\n");
    throw new Error(`command failed (${res.status}): ${command} ${args.join(" ")}\n${tail}`);
  }
  return res;
}

function portBusy(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.setTimeout(750);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

async function requireFreePorts() {
  const busy = [];
  for (const port of [CHAIN_PORT, API_PORT, WEB_PORT]) {
    if (await portBusy(port)) busy.push(port);
  }
  if (busy.length > 0) {
    throw new Error(
      `port(s) ${busy.join(", ")} already in use; stop the other process(es) before running the e2e stack`,
    );
  }
}

async function waitFor(condition, label, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) {
      log(`ready: ${label}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timeout waiting for ${label}`);
}

async function chainAlive() {
  try {
    const res = await fetch(`http://127.0.0.1:${CHAIN_PORT}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    const json = await res.json();
    return json.result === "0x7a69";
  } catch {
    return false;
  }
}

async function apiHealthy() {
  try {
    const res = await fetch(`http://127.0.0.1:${API_PORT}/health`);
    return res.status === 200;
  } catch {
    return false;
  }
}

async function webAlive() {
  try {
    const res = await fetch(`http://127.0.0.1:${WEB_PORT}/`);
    return res.status < 500;
  } catch {
    return false;
  }
}

// --- DB ----------------------------------------------------------------------

function postgresContainer() {
  const ps = runExe("docker", ["ps", "--filter", "ancestor=postgres:17", "--format", "{{.Names}}"]);
  const names = ps.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) throw new Error("no postgres:17 docker container is running (docker compose up -d db)");
  return names[0];
}

function recreateDatabase(container) {
  const drop = runExe("docker", [
    "exec", container, "psql", "-U", "invoicechain", "-d", "postgres",
    "-c", `DROP DATABASE IF EXISTS ${DB_NAME}`,
  ], repoRoot, { allowFailure: true });
  if (drop.status !== 0) log(`drop ${DB_NAME}: ${drop.stderr.trim().slice(0, 200) || "ignored"}`);
  runExe("docker", [
    "exec", container, "psql", "-U", "invoicechain", "-d", "postgres",
    "-c", `CREATE DATABASE ${DB_NAME} OWNER invoicechain`,
  ], repoRoot);
}

// --- env ---------------------------------------------------------------------

function localEnvLines() {
  const res = runSync("node", ["scripts/local-env.ts", CHAIN_ID], contractsDir);
  const lines = {};
  for (const line of res.stdout.split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq > 0) lines[line.slice(0, eq)] = line.slice(eq + 1);
  }
  for (const key of ["CONTRACT_ADDRESSES", "START_BLOCK", "NEXT_PUBLIC_CONTRACT_ADDRESSES", "NEXT_PUBLIC_CHAIN_ID"]) {
    if (!lines[key]) throw new Error(`local-env.ts did not print ${key}`);
  }
  return lines;
}

// The local deployer holds VERIFIER_ROLE, so the API signs verify() with its key.
// Hardhat prints its public test keys at startup; read it from that log at run
// time instead of keeping any key in the repository.
function deployerKey() {
  const text = fs.readFileSync(path.join(artifactsDir, "hardhat-node.log"), "utf8");
  const match = /Account #0:[^\n]*\r?\nPrivate Key:\s*(0x[0-9a-fA-F]{64})/.exec(text);
  if (!match) throw new Error("hardhat-node.log does not list account #0's key");
  return match[1];
}

function writeEnvFiles(env) {
  const backendEnv = [
    `DATABASE_URL=postgresql://invoicechain:invoicechain@localhost:5432/${DB_NAME}`,
    `RPC_URL=http://127.0.0.1:${CHAIN_PORT}`,
    `CHAIN_ID=${CHAIN_ID}`,
    `CONTRACT_ADDRESSES=${env.CONTRACT_ADDRESSES}`,
    `START_BLOCK=${env.START_BLOCK}`,
    "FRONTEND_ORIGIN=http://localhost:3100",
    "JWT_SECRET=e2e-only",
    "CONFIRMATIONS=0",
    "INDEXER_POLL_SECONDS=1",
    // TC-E7 advances the chain clock by up to two days and pins the page clock
    // with it; a session signed before that jump must still be valid after.
    "JWT_TTL_MINUTES=43200",
    `VERIFIER_PRIVATE_KEY=${deployerKey()}`,
    "",
  ].join("\n");
  const frontendEnv = [
    `NEXT_PUBLIC_API_URL=http://localhost:${API_PORT}`,
    `NEXT_PUBLIC_CHAIN_ID=${CHAIN_ID}`,
    `NEXT_PUBLIC_CONTRACT_ADDRESSES=${env.NEXT_PUBLIC_CONTRACT_ADDRESSES}`,
    "NEXT_PUBLIC_EXPLORER_URL=",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(backendDir, ".env"), backendEnv, { encoding: "utf8" });
  fs.writeFileSync(path.join(frontendDir, ".env.local"), frontendEnv, { encoding: "utf8" });
}

// --- lifecycle -----------------------------------------------------------------

function readPidFile() {
  try {
    return JSON.parse(fs.readFileSync(pidFile, "utf8"));
  } catch {
    return null;
  }
}

function listenerPid(port) {
  const res = spawnSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" });
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.includes(`:${port}`) && line.includes("LISTENING")) {
      return Number(line.trim().split(/\s+/).pop());
    }
  }
  return null;
}

function killRecordedStack() {
  const recorded = readPidFile();
  if (recorded) {
    for (const pid of Object.values(recorded.roots)) killTree(pid);
    fs.rmSync(pidFile, { force: true });
  }
  // Windows can leave an orphaned node.exe when the cmd wrapper dies; sweep the
  // stack ports but only for processes whose command line is from this repository.
  for (const port of [CHAIN_PORT, API_PORT, WEB_PORT]) {
    const pid = listenerPid(port);
    if (!pid) continue;
    const ps = spawnSync("powershell", [
      "-NoProfile", "-Command",
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
    ], { encoding: "utf8" });
    const needle = repoRoot.toLowerCase().replaceAll("/", "\\");
    if ((ps.stdout ?? "").toLowerCase().replaceAll("/", "\\").includes(needle)) killTree(pid);
  }
}

function recordRoots(roots) {
  fs.writeFileSync(pidFile, JSON.stringify({ roots, startedAt: new Date().toISOString() }));
}

function installTeardownHooks() {
  const standalone = process.argv[1]
    && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
  if (standalone) return;
  if (process.env.E2E_KEEP_STACK === "1") return;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => {
      stopStack();
      process.exit(1);
    });
  }
  process.once("exit", () => {
    try {
      killRecordedStack();
    } catch {
      // spawnSync is unavailable inside 'exit'; the next `up` or the signal handlers clean up
    }
  });
}

export async function startStack() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  installTeardownHooks();
  if (process.env.E2E_REUSE_STACK === "1" && stackRunning() && (await apiHealthy()) && (await webAlive())) {
    log("reusing the stack already running (E2E_REUSE_STACK=1)");
    return;
  }
  killRecordedStack();
  const roots = {};
  await waitFor(async () => !(await portBusy(CHAIN_PORT)) && !(await portBusy(API_PORT)) && !(await portBusy(WEB_PORT)),
    "ports 8545/8100/3100 released", 20_000);
  await requireFreePorts();

  log("starting hardhat node");
  const chainPid = startDetached("npx", ["hardhat", "node"], contractsDir, path.join(artifactsDir, "hardhat-node.log"));
  roots.chain = chainPid;
  recordRoots(roots);
  await waitFor(chainAlive, `hardhat node on ${CHAIN_PORT}`);

  log("ignition deploy (grace period 600 s)");
  // The node was just created from genesis; a journal from an older local chain
  // would make ignition skip the deploy or report the wrong start block.
  fs.rmSync(path.join(contractsDir, "ignition", "deployments", `chain-${CHAIN_ID}`), {
    recursive: true,
    force: true,
  });
  const paramsPath = path.join(artifactsDir, "ignition-params.json");
  fs.writeFileSync(paramsPath, JSON.stringify({ InvoiceChainModule: { gracePeriod: GRACE_PERIOD_SECONDS } }));
  runSync("npx", [
    "hardhat", "ignition", "deploy", "ignition/modules/InvoiceChain.ts",
    "--network", "localhost", "--parameters", paramsPath,
  ], contractsDir);

  const env = localEnvLines();
  log(`deployment at block ${env.START_BLOCK}`);

  log(`recreating database ${DB_NAME}`);
  recreateDatabase(postgresContainer());

  writeEnvFiles(env);

  log("alembic upgrade head");
  runSync("uv", ["run", "alembic", "upgrade", "head"], backendDir);

  log("starting API");
  const apiPid = startDetached("uv", [
    "run", "uvicorn", "app.main:app", "--port", String(API_PORT),
  ], backendDir, path.join(artifactsDir, "api.log"));
  roots.api = apiPid;
  recordRoots(roots);
  await waitFor(apiHealthy, `API on ${API_PORT}`, 90_000);

  log("building frontend");
  runSync("npm", ["run", "build"], frontendDir);

  log("starting web");
  const webPid = startDetached("npx", ["next", "start", "-p", String(WEB_PORT)], frontendDir,
    path.join(artifactsDir, "web.log"));
  roots.web = webPid;
  recordRoots(roots);
  await waitFor(webAlive, `web on ${WEB_PORT}`, 120_000);
  log("stack up");
}

export function stopStack() {
  killRecordedStack();
  log("stack down");
}

export function stackRunning() {
  const recorded = readPidFile();
  if (!recorded) return false;
  return Object.values(recorded.roots).every((pid) => {
    const res = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/NH"], { encoding: "utf8" });
    return res.stdout.includes(String(pid));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const command = process.argv[2] ?? "status";
  if (command === "up") {
    await startStack();
    console.log("stack up");
  } else if (command === "down") {
    stopStack();
    console.log("stack down");
  } else {
    console.log(stackRunning() ? "stack running" : "stack not running");
  }
}
