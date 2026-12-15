import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, openSync, closeSync, rmSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
const root = dirname(fileURLToPath(import.meta.url));
process.chdir(root);
const logs = resolve("logs");
mkdirSync(logs, { recursive: true });
const state = resolve(logs, "server-state.json");
const lock = resolve(logs, "launcher.lock");
const log = resolve(logs, "server.log");
const readState = () => {
  try { return JSON.parse(readFileSync(state, "utf8")); } catch { return null; }
};
async function request(s, method = "GET") {
  if (!s || !Number.isInteger(s.port) || s.port < 1 || s.port > 65535 ||
      typeof s.token !== "string") return false;
  try {
    const r = await fetch("http://127.0.0.1:" + s.port + "/_launcher", {
      method, headers: { "x-launch-token": s.token }, signal: AbortSignal.timeout(1500)
    });
    if (!r.ok) return false;
    const b = await r.json();
    return method === "GET" ? b.pid === s.pid : b.stopping === true;
  } catch { return false; }
}
function browser(s) {
  const url = "http://127.0.0.1:" + s.port;
  console.log(url);
  if (process.env.WFM_NO_BROWSER === "1") return;
  const p = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
    detached: true, windowsHide: true, stdio: "ignore"
  });
  p.on("error", e => console.error("Open browser manually:", e.message));
  p.unref();
}
async function main() {
  try { mkdirSync(lock); } catch { throw Error("Another launcher is active. If it crashed, remove logs/launcher.lock after checking no launcher is running."); }
  try {
    const old = readState();
    if (process.argv[2] === "stop") {
      if (!(await request(old))) { console.log("Server is not responding. No process was terminated."); return; }
      if (!(await request(old, "POST"))) throw Error("Stop request failed");
      for (let i=0;i<30;i++) {
        if (!(await request(old))) { rmSync(state, { force: true }); console.log("Server stopped"); return; }
        await sleep(300);
      }
      throw Error("Server still responding; see " + log);
    }
    if (await request(old)) { browser(old); return; }
    if (old?.pid) {
      try { process.kill(old.pid, 0); } catch (e) { if (e.code !== "ESRCH") throw e; }
      // Never start a second server while the recorded process is still alive.
      let alive = true;
      try { process.kill(old.pid, 0); } catch (e) { if (e.code === "ESRCH") alive = false; else throw e; }
      if (alive) throw Error("Recorded process is still alive but not responding. Check " + log);
    }
    rmSync(state, { force: true });
    const token = randomBytes(32).toString("hex");
    const fd = openSync(log, "a");
    let child, spawnError;
    try {
      child = spawn(process.execPath, ["server.js"], {
        cwd: root, detached: true, windowsHide: true,
        stdio: ["ignore", fd, fd],
        env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: "", WFM_LAUNCH_TOKEN: token, WFM_LAUNCH_STATE: state }
      });
      child.on("error", e => { spawnError = e; });
      child.unref();
    } finally { closeSync(fd); }
    for (let i=0;i<60;i++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw Error("Server exited; see " + log);
      const s = readState();
      if (s?.token === token && await request(s)) { browser(s); return; }
      await sleep(250);
    }
    throw Error("Server readiness timeout; see " + log);
  } finally { rmSync(lock, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
