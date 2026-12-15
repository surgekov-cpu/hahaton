import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { demo, key, plan } from "./public/model.js";
import { preview, identity } from "./workflow.js";

test("Сеансы, роли, публикация, доступ по приглашению и изоляция", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "wfm-")),
    port = 32000 + Math.floor(Math.random() * 10000);
  const child = spawn(process.execPath, ["server.js"], {
    env: { ...process.env, PORT: port, WFM_DATA: folder },
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, "exit");
    }
    rmSync(folder, { recursive: true, force: true });
  });
  await once(child.stdout, "data");
  function client() {
    let cookie = "",
      context = "";
    return async (path, b, status = 200) => {
      const res = await fetch("http://127.0.0.1:" + port + "/" + path, {
        headers: { cookie, "x-wfm": "1", "x-context": context },
        method: b ? "POST" : "GET",
        body: b ? JSON.stringify(b) : undefined,
      });
      const r = await res.json();
      assert.equal(res.status, status, path + " " + (r.error || ""));
      if (res.headers.has("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      if (path === "me") context = r.context;
      return r;
    };
  }
  const root = client(),
    manager = client(),
    staff = client(),
    guest = client();
  const password = randomBytes(16).toString("hex");
  const login = async (c, phone) => {
    await c("login", { phone, password });
    return (await c("me")).user.role;
  };
  await guest("state", null, 401);
  const reg = { phone: "79990000001", password, name: "Тест" };
  const { recovery } = await root("setup", reg);
  await root("setup", reg, 400);
  assert.equal(await login(root, reg.phone), "root");
  const invite = await root("account", {
    role: "manager",
    name: "Управление",
    action: "create",
  });
  const act = { phone: "79990000002", password, code: invite.code };
  await manager("activate", act);
  await manager("activate", act, 400);
  assert.equal(await login(manager, act.phone), "manager");
  await manager(
    "account",
    { role: "manager", name: "Запрет", action: "create" },
    403,
  );
  const { m, id } = await manager("state");
  // D12: проверяем HTTP-маршрут, а не только внутренний обработчик.
  assert.deepEqual(await manager("version"), {id, snapshotId: m.snapshotId ?? null});
  const rootState = await root("state");
  assert.deepEqual(await root("version"), {id: rootState.id, snapshotId: rootState.m.snapshotId ?? null});
  await guest("version", null, 401);
  m.people[0].name = "Рабочая запись";
  await manager("save", { base: id, m, title: "График", auto: true });
  const users = (await manager("panel")).users;
  assert.equal(users.length, m.people.length);
  const { code } = await manager("account", {
    action: "issue",
    id: users[0].id,
  });
  const account = { phone: "79990000003", password, code };
  await staff("activate", account);
  assert.equal(await login(staff, account.phone), "staff");
  for (const path of ["state", "panel", "state?id=1", "version"])
    await staff(path, null, 403);
  for (const path of ["save", "publish", "account", "review", "parse"])
    await staff(path, {}, 403);
  assert.deepEqual((await staff("mine")).book, {});
  const from = m.days[0];
  await manager("publish", {
    base: 2,
    teams: [m.people[0].dept],
    from,
    to: from,
  });
  const mine = await staff("mine");
  assert.equal(Object.keys(mine.book).length, 1);
  assert.equal(mine.peers.length, 3);
  for (const q of mine.peers) {
    assert.ok(!("rate" in q));
    assert.ok(!("f" in q.rows[from]));
    assert.ok(["work", "absent"].includes(q.rows[from].s));
  }
  await staff("ack", { version: 2 });
  assert.ok((await staff("mine")).book[from].ack);
  await staff("request", { kind: "off", date: from });
  const req = (await manager("panel")).requests[0];
  await manager("review", { base: 2, id: req.id, action: "approve" });
  assert.equal((await staff("mine")).requests[0].status, "Согласована");
  assert.equal((await staff("mine")).book[from].version, 2);
  await guest("demo", { role: "manager" });
  await guest("me");
  assert.notEqual((await guest("state")).m.people[0].name, m.people[0].name);
  await guest("parse", {}, 400); // Invalid Excel reaches parser, not access denial.
  const demoState = await guest("state");
  assert.deepEqual(await guest("version"), {id: demoState.id, snapshotId: demoState.m.snapshotId ?? null});
  demoState.m.people[0].name = "Только демо";
  await guest("save", { base: demoState.id, m: demoState.m, title: "Импорт Excel", auto: false });
  assert.equal((await guest("state")).m.people[0].name, "Только демо");
  assert.equal((await manager("state")).m.people[0].name, "Рабочая запись");
  await manager("demo-reset", { base: 3 }, 403);
  const currentDemo = await guest("state");
  assert.deepEqual(await guest("version"), {id: currentDemo.id, snapshotId: currentDemo.m.snapshotId ?? null});
  assert.notEqual(currentDemo.id, demoState.id);
  await guest("demo-reset", { base: currentDemo.id });
  const restored = await guest("state");
  assert.equal(restored.m.people[0].name, demo().people[0].name);
  assert.equal(restored.history.length, 1);
  assert.ok(restored.id > currentDemo.id);
  assert.equal((await manager("state")).m.people[0].name, "Рабочая запись");
  const demoStaff = client();
  await demoStaff("demo", { role: "staff" });
  await demoStaff("me");
  await demoStaff("parse", {}, 403);
  await demoStaff("demo-reset", { base: restored.id }, 403);
  await guest("account", { action: "create" }, 403);
  await staff("forgot", { phone: account.phone });
  const reset = await manager("account", { action: "issue", id: users[0].id });
  await staff("recover", { ...account, code: reset.code });
  await staff("mine", null, 401);
  await login(staff, account.phone);
  await manager("account", { action: "block", id: users[0].id });
  await staff("mine", null, 401);
  await root("recover", { ...reg, code: recovery });
  await root("recover", { ...reg, code: recovery }, 400);
});
test("Предпочтение не отменяет доступность и недельные ограничения", () => {
  const m = demo(),
    p = m.people[0],
    date = m.days[2];
  const r = {
    date,
    end: date,
    person: identity(p),
    kind: "prefer",
    a: 20,
    b: 36,
  };
  const { n } = preview(m, r);
  assert.deepEqual(n.rows, m.rows);
  n.rows[key(date, p.id)] = { s: "ill" };
  assert.equal(plan(n).rows[key(date, p.id)].s, "ill");
});
