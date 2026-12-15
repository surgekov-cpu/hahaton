import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { check, demo, validate, depts, requireGoals } from "./public/model.js";
import { parse } from "./import.js";
import {
  identity,
  syncPeople,
  person,
  publish,
  employeeView,
  submit,
  preview,
  notice,
} from "./workflow.js";
let port = Number(process.env.PORT || 3000);
const folder = process.env.WFM_DATA || "data";
const launchToken = process.env.WFM_LAUNCH_TOKEN;
const launchState = process.env.WFM_LAUNCH_STATE;
mkdirSync(folder, { recursive: true });
const secret = () => randomBytes(20).toString("hex");
const digest = (v) => createHash("sha256").update(String(v)).digest("hex");
function phone(v) {
  const digits = String(v)
    .replace(/[ ()+\-]/g, "")
    .replace(/^8/, "7");
  check(/^7\d{10}$/.test(digits), "Введите номер в формате +7XXXXXXXXXX");
  return "+" + digits;
}
const derive = (v, salt) =>
  scryptSync(v, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 });
function password(u, v) {
  check(
    typeof v === "string" && v.length >= 15 && v.length <= 128,
    "Пароль от 15 до 128 символов",
  );
  u.salt = secret();
  u.hash = derive(v, u.salt).toString("hex");
}
const sessions = new Map(),
  failures = new Map();
function limit(k) {
  const now = Date.now(),
    a = (failures.get(k) || []).filter((t) => t > now - 900000);
  check(a.length < 5, "Лимит попыток. Повторите через 15 минут");
  a.push(now);
  failures.set(k, a);
}
function store(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY,stamp TEXT,title TEXT,body TEXT);CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY,body TEXT)",
  );
  const latest = () => db.prepare("SELECT max(id) id FROM versions").get().id;
  const model = (id = latest()) =>
    JSON.parse(db.prepare("SELECT body FROM versions WHERE id=?").get(id).body);
  const save = (title, m) => {
    if (title === "Автоматический расчёт") requireGoals(m);
    const stamp = new Date().toISOString();
    const previous = latest() ? model() : null;
    const calculation = title === "Автоматический расчёт"
      ? { id: randomUUID(), at: stamp }
      : title === "Демонстрационные данные" || title === "Импорт Excel"
        ? null : previous?.calculation ?? null;
    const snapshot = { ...m, calculation, snapshotId: randomUUID(), snapshotAt: stamp,
      dirty: title !== "Автоматический расчёт" };
    return db.prepare("INSERT INTO versions(stamp,title,body) VALUES(?,?,?)")
      .run(stamp, title, JSON.stringify(validate(snapshot)));
  };
  const persist = (s) =>
    db
      .prepare("INSERT OR REPLACE INTO workspace VALUES(1,?)")
      .run(JSON.stringify(s));
  if (!latest()) save("Демонстрационные данные", demo());
  if (!db.prepare("SELECT id FROM workspace").get()) {
    const s = { users: [], requests: [], notes: [], books: {}, audit: [] };
    if (path === ":memory:") {
      const m = model();
      syncPeople(s, m, true);
      s.users.push({ id: "demo", role: "manager", name: "Руководитель" });
      publish(
        s,
        m,
        { from: m.days[0], to: m.days.at(-1), teams: depts(m) },
        latest(),
      );
    }
    persist(s);
  }
  return {
    db,
    latest,
    model,
    save,
    persist,
    read: () => JSON.parse(db.prepare("SELECT body FROM workspace").get().body),
  };
}
const work = store(folder + "/wfm.sqlite"),
  sandbox = store(":memory:");
const files = {
  "/": "index.html",
  "/ui.js": "ui.js",
  "/model.js": "model.js",
  "/csv.js": "csv.js",
  "/style.css": "style.css",
};
// Только хеши ключей постоянных сеансов. Демо и обычные сеансы живут в памяти.
for (const [hash, record] of work.read().remembered || []) {
  if (record.expiry > Date.now()) sessions.set(hash, { ...record, dbx: work });
}
const safe = (u) => ({
  id: u.id,
  name: u.name,
  role: u.role,
  phone: u.phone,
  person: u.person,
  blocked: u.blocked,
  active: !!u.hash,
  invited: u.until > Date.now(),
  last: u.last,
  reset: u.reset,
});
const deny = () => {
  throw Object.assign(Error("Недостаточно прав"), { status: 403 });
};
function run(req, res, path, b, url) {
  const sid = req.headers.cookie?.match(/(?:^|; *)wfm=([a-f0-9]+)/)?.[1],
    session = sessions.get(digest(sid));
  const dbx =
    path === "/demo"
      ? sandbox
      : ["/setup", "/login", "/activate", "/recover", "/forgot"].includes(path)
        ? work
        : session?.dbx || work;
  const { db, latest, model, save, read, persist } = dbx,
    isDemo = dbx === sandbox;
  const s = read(),
    now = Date.now(),
    root = s.users.find((v) => v.role === "root");
  let u =
    session?.dbx === dbx && session.expiry > now
      ? s.users.find((v) => v.id === session.uid && !v.blocked)
      : null;
  if (u?.role === "staff" && !person(model(), u)?.active) u = null;
  const audit = (event, actor = u?.name || "Система") =>
    s.audit.unshift({ event, actor, at: now, version: latest() });
  const invalidate = (id) => {
    for (const [k, v] of sessions)
      if (v.dbx === dbx && v.uid === id) sessions.delete(k);
  };
  function enter(user) {
    const token = secret(),
      context = secret();
    sessions.delete(digest(sid));
    sessions.set(digest(token), {
      uid: user.id,
      dbx,
      context,
      expiry: now + (b.remember ? 604800000 : 1800000),
      remember: !!b.remember,
    });
    user.last = now;
    audit("Вход", user.name);
    res.setHeader(
      "Set-Cookie",
      "wfm=" +
        token +
        "; HttpOnly; SameSite=Strict; Path=/" +
        (b.remember ? "; Max-Age=604800" : ""),
    );
    return {};
  }
  function handle() {
    if (path === "/me")
      return {
        setup: !work.read().users.length,
        user: u ? safe(u) : null,
        demo: isDemo,
        context: u ? session.context : null,
      };
    if (path === "/demo" && session?.dbx === work && session.expiry > now)
      deny();
    if (path === "/demo") {
      const current = model();
      let candidate = s.users.find(v => v.role === (b.role === "manager" ? "manager" : "staff") &&
        !v.blocked && (v.role !== "staff" || person(current,v)?.active));
      if (!candidate && b.role !== "manager") {
        const p = current.people.find(p=>p.active);
        check(p, "Нет активных сотрудников в демо. Войдите руководителем и сбросьте демо или добавьте сотрудника.");
        candidate = { id: randomUUID(), role:"staff", name:p.name, person:identity(p) };
        s.users.push(candidate);
      }
      check(candidate, "Демонстрационная учётная запись недоступна");
      return enter(candidate);
    }
    if (path === "/setup") {
      check(
        !root && !s.users.length && b.name?.trim(),
        "Первичная настройка недоступна",
      );
      const user = {
        name: b.name.trim(),
        phone: phone(b.phone),
        id: randomUUID(),
        role: "root",
      };
      password(user, b.password);
      s.users.push(user);
      const recovery = secret();
      user.recovery = digest(recovery);
      audit("Создан суперпользователь", user.name);
      return { recovery };
    }
    if (path === "/login") {
      const tel = phone(b.phone),
        user = s.users.find((v) => v.phone === tel);
      limit(tel);
      const test = derive(
        String(b.password).slice(0, 128),
        user?.salt || "dummy",
      );
      if (
        !user?.hash ||
        user.blocked ||
        !timingSafeEqual(test, Buffer.from(user.hash, "hex")) ||
        (user.role === "staff" && !person(model(), user)?.active)
      ) {
        audit("Неудачный вход", user?.name || "Неизвестный пользователь");
        return { error: "Неверный номер телефона или пароль" };
      }
      failures.delete(tel);
      return enter(user);
    }
    if (path === "/forgot") {
      const user = s.users.find((v) => v.phone === phone(b.phone));
      if (user?.hash && !user.blocked && user.role !== "root" && !user.reset) {
        user.reset = true;
        audit("Запрошен сброс пароля", user.name);
      }
      return {};
    }
    if (path === "/activate" || path === "/recover") {
      const tel = phone(b.phone),
        hash = digest(b.code?.trim()),
        reset = path === "/recover";
      limit("code" + tel);
      const user = s.users.find((v) =>
        reset && v.role === "root"
          ? v.recovery === hash
          : v.token === hash && v.until > now && !!v.hash === reset,
      );
      check(
        user &&
          !user.blocked &&
          (!user.phone || user.phone === tel) &&
          !s.users.some((v) => v !== user && v.phone === tel) &&
          (user.role !== "staff" || person(model(), user)?.active),
        "Код или номер недействителен",
      );
      password(user, b.password);
      user.phone = tel;
      user.reset = false;
      delete user.token;
      delete user.until;
      invalidate(user.id);
      failures.delete(tel);
      failures.delete("code" + tel);
      audit(reset ? "Пароль восстановлен" : "Аккаунт активирован", user.name);
      if (user.role === "root") {
        const recovery = secret();
        user.recovery = digest(recovery);
        return { recovery };
      }
      return {};
    }
    if (!u || req.headers["x-context"] !== session.context)
      throw Object.assign(Error("Войдите снова"), { status: 401 });
    if (!session.remember && path !== "/version") session.expiry = now + 1800000;
    if (path === "/logout") {
      sessions.delete(digest(sid));
      res.setHeader(
        "Set-Cookie",
        "wfm=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0",
      );
      audit("Выход");
      return {};
    }
    const m = model();
    if (u.role === "staff") {
      if (path === "/mine") return employeeView(s, m, u);
      if (path === "/request") {
        const r = submit(s, m, u, b);
        audit("Создана заявка " + r.kind + " " + r.date);
        return {};
      }
      if (path === "/ack") {
        let count = 0;
        for (const entry of Object.values(s.books[u.person] || {}))
          if (!entry.ack && entry.version === b.version) {
            entry.ack = now;
            count++;
          }
        check(count, "Нет смен для подтверждения");
        audit("Ознакомление № " + b.version);
        return {};
      }
      deny();
    }
    if (path === "/version") return { id: latest(), snapshotId: m.snapshotId ?? null };
    const admin = u.role === "root";
    if (path === "/demo-reset") {
      if (!isDemo || u.role !== "manager") deny();
      check(b.base === latest(), "Обновите график");
      const fresh = demo();
      save("Демонстрационные данные", fresh);
      db.prepare("DELETE FROM versions WHERE id <> ?").run(latest());
      for (const v of s.users)
        if (v.role === "staff") invalidate(v.id);
      s.users = [u];
      s.requests = [];
      s.notes = [];
      s.books = {};
      s.audit = [];
      syncPeople(s, fresh, true);
      publish(s, fresh, { from: fresh.days[0], to: fresh.days.at(-1), teams: depts(fresh) }, latest());
      audit("Сброс демонстрационных данных");
      return { id: latest(), m: model(), history: db.prepare("SELECT id,stamp,title FROM versions ORDER BY id DESC").all() };
    }
    if (path === "/panel")
      return {
        users: s.users.filter((v) => admin || v.role === "staff").map(safe),
        requests: s.requests,
        notes: s.notes.filter((v) => v.recipient === "management"),
        audit: s.audit.slice(0, 300),
        acks: m.people.map((p) => {
          const entries = Object.values(s.books[identity(p)] || {});
          return {
            name: p.name,
            dept: p.dept,
            count: entries.length,
            confirmed: entries.filter((v) => v.ack).length,
            versions: [...new Set(entries.map((v) => v.version))],
            last: Math.max(0, ...entries.map((v) => v.ack || 0)),
          };
        }),
      };
    if (path === "/account") {
      if (isDemo) deny();
      let v = s.users.find((q) => q.id === b.id);
      if (b.action === "create") {
        if (b.role === "manager" && !admin) deny();
        const p = m.people.find((q) => q.id === b.pid && q.active);
        check(b.role === "manager" || p, "Нет активного сотрудника");
        v = {
          id: randomUUID(),
          role: b.role === "manager" ? "manager" : "staff",
          name: b.role === "manager" ? String(b.name || "").trim() : p.name,
        };
        if (v.role === "staff") {
          v.person = identity(p);
          check(
            !s.users.some((q) => q.person === v.person),
            "Аккаунт уже создан",
          );
        }
        check(v.name, "Введите ФИО");
        if ((v.role === "staff" && p.phone) || b.phone) {
          if (v.role === "staff" && p.phone && b.phone)
            check(
              phone(b.phone) === p.phone,
              "Номер не совпадает с импортированным",
            );
          v.phone = phone((v.role === "staff" && p.phone) || b.phone);
          check(!s.users.some((q) => q.phone === v.phone), "Номер уже занят");
        }
        s.users.push(v);
      }
      if (!v || v.role === "root" || (!admin && v.role !== "staff")) deny();
      let code;
      if (["issue", "create"].includes(b.action)) {
        check(
          !v.blocked && (v.role !== "staff" || person(m, v)?.active),
          "Проверьте статус сотрудника",
        );
        code = secret();
        v.token = digest(code);
        v.until = now + (v.hash ? 900000 : 259200000);
      } else if (b.action === "block" || b.action === "revoke") {
        if (b.action === "block") {
          v.blocked = !v.blocked;
          invalidate(v.id);
        }
        delete v.token;
        delete v.until;
      } else if (b.action === "sessions") invalidate(v.id);
      else deny();
      audit("Доступ · " + b.action + " · " + v.name);
      return { code };
    }
    if (path === "/publish") {
      check(b.base === latest(), "Обновите график");
      const count = publish(s, m, b, latest());
      audit("Публикация " + b.from + " — " + b.to + " · " + b.teams.join(", "));
      return { count };
    }
    if (path === "/review") {
      const r = s.requests.find((q) => q.id === b.id && q.status === "Ожидает");
      check(r && b.base === latest(), "Обновите список заявок");
      if (b.action === "reject") {
        check(b.reason?.trim(), "Укажите причину");
        r.status = "Отклонена";
        r.reason = b.reason;
      } else {
        const { n, impact } = preview(m, r);
        if (b.action === "preview") return { impact };
        check(b.action === "approve", "Неизвестное действие");
        n.dirty = true;
        save("Заявка · " + r.date, n);
        r.status = "Согласована";
      }
      notice(s, r.person, "Заявка на " + r.date + " · " + r.status);
      audit(r.status + " · " + r.name + " · " + r.date);
      return {};
    }
    if (path === "/save") {
      check(
        latest() === b.base,
        "В другой вкладке есть изменения. Обновите страницу.",
      );
      const n = b.m;
      validate(n);
      check(
        new Set(n.people.map(identity)).size === n.people.length,
        "Повтор табельного номера",
      );
      if (b.title === "Справочник сотрудников") {
        for (const p of n.people) {
          const old = m.people.find((q) => q.id === p.id);
          if (!old || identity(old) === identity(p)) continue;
          const before = identity(old),
            after = identity(p);
          check(
            !s.users.some((v) => v.person === after) && !s.books[after],
            "Карточка уже привязана",
          );
          for (const v of [...s.users, ...s.requests])
            if (v.person === before) {
              v.person = after;
              v.name = p.name;
              v.dept = p.dept;
            }
          for (const v of s.notes)
            if (v.recipient === before) v.recipient = after;
          if (s.books[before]) {
            s.books[after] = s.books[before];
            delete s.books[before];
          }
        }
      }
      syncPeople(s, n, !!b.auto && !isDemo);
      for (const v of s.users)
        if (v.role === "staff" && !person(n, v)?.active) {
          invalidate(v.id);
          delete v.token;
          delete v.until;
        }
      save(b.title, n);
      audit(b.title);
    } else if (path !== "/state") deny();
    const id = Number(url.searchParams.get("id")) || latest();
    return {
      id,
      m: model(id),
      history: db
        .prepare("SELECT id,stamp,title FROM versions ORDER BY id DESC")
        .all(),
    };
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = handle();
    if (req.method === "POST") {
      if (!isDemo)
        s.remembered = [...sessions]
          .filter(([, v]) => v.dbx === work && v.remember && v.expiry > now)
          .map(([hash, { uid, expiry, context, remember }]) => [
            hash,
            { uid, expiry, context, remember },
          ]);
      persist(s);
    }
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    check(
      ["localhost:" + port, "127.0.0.1:" + port].includes(req.headers.host),
      "Неверный адрес",
    );
    const url = new URL(req.url, "http://localhost"),
      path = url.pathname;
    if (path === "/_launcher") {
      if (!launchToken || req.headers["x-launch-token"] !== launchToken) deny();
      if (req.method === "GET") return res.end(JSON.stringify({ pid: process.pid }));
      if (req.method !== "POST" || req.headers.origin) deny();
      res.end(JSON.stringify({ stopping: true }));
      server.close(() => {
        work.db.close();
        sandbox.db.close();
        process.exit(0);
      });
      server.closeIdleConnections();
      return;
    }
    if (Object.hasOwn(files, path)) {
      res.setHeader(
        "Content-Type",
        (path === "/"
          ? "text/html"
          : path.endsWith(".js")
            ? "text/javascript"
            : "text/css") + "; charset=utf-8",
      );
      return res.end(readFileSync("public/" + files[path]));
    }
    let body = {};
    if (req.method === "POST") {
      check(
        req.headers["x-wfm"] === "1" &&
          (!req.headers.origin ||
            req.headers.origin === "http://" + req.headers.host),
        "Запрос отклонён",
      );
      let size = 0;
      const chunks = [];
      for await (const c of req) {
        size += c.length;
        check(size <= 16e6, "Файл больше 16 МБ");
        chunks.push(c);
      }
      const raw = Buffer.concat(chunks);
      if (path === "/parse") {
        const me = run(req, res, "/me", {}, url);
        if (
          !me.user ||
          me.user.role === "staff" ||
          me.context !== req.headers["x-context"]
        )
          deny();
        return res.end(JSON.stringify(await parse(raw)));
      }
      body = JSON.parse(raw);
    } else
      check(
        req.method === "GET" &&
          ["/me", "/mine", "/panel", "/state", "/version"].includes(path),
        "Недопустимый запрос",
      );
    const result = run(req, res, path, body, url);
    if (result.error) res.statusCode = 400;
    res.end(JSON.stringify(result));
  } catch (e) {
    res.statusCode = e.status || 400;
    res.end(JSON.stringify({ error: e.message }));
  }
});
server.on("error", (e) => {
  if (launchToken && e.code === "EADDRINUSE" && port !== 0) {
    port = 0;
    server.listen(0, "127.0.0.1");
  } else {
    console.error(e);
    process.exit(1);
  }
});
server.on("listening", () => {
  port = server.address().port;
  if (launchToken && launchState) {
    writeFileSync(launchState + ".tmp", JSON.stringify({ port, pid: process.pid, token: launchToken }));
    renameSync(launchState + ".tmp", launchState);
  }
  console.log("Смена · http://127.0.0.1:" + port);
});
server.listen(port, "127.0.0.1");
