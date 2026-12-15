import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { check, demo, validate } from "./public/model.js";
import { parse } from "./import.js";
const port = Number(process.env.PORT || 3000);
mkdirSync("data", { recursive: true });
const db = new DatabaseSync("data/wfm.sqlite");
db.exec(
  "CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY,stamp TEXT,title TEXT,body TEXT)",
);
const latest = () => db.prepare("SELECT max(id) id FROM versions").get().id;
const save = (title, m) =>
  db
    .prepare("INSERT INTO versions(stamp,title,body) VALUES(?,?,?)")
    .run(new Date().toISOString(), title, JSON.stringify(validate(m)));
if (!latest()) save("Демонстрационные данные", demo());
const files = {
  "/": "index.html",
  "/ui.js": "ui.js",
  "/model.js": "model.js",
  "/style.css": "style.css",
};
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    check(
      ["localhost:" + port, "127.0.0.1:" + port].includes(req.headers.host),
      "Неверный адрес",
    );
    const url = new URL(req.url, "http://localhost"),
      path = url.pathname;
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
      if (path === "/parse") return res.end(JSON.stringify(await parse(raw)));
      check(path === "/save", "Неизвестный запрос");
      const { base, title, m } = JSON.parse(raw);
      check(
        latest() === base,
        "В другой вкладке есть изменения. Обновите страницу.",
      );
      save(title, m);
    } else check(path === "/state", "Страница не найдена");
    const id = Number(url.searchParams.get("id")) || latest();
    const version = db.prepare("SELECT body FROM versions WHERE id=?").get(id);
    check(version, "Версия отсутствует");
    res.end(
      JSON.stringify({
        id,
        m: JSON.parse(version.body),
        history: db
          .prepare("SELECT id,stamp,title FROM versions ORDER BY id DESC")
          .all(),
      }),
    );
  } catch (e) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: e.message }));
  }
}).listen(port, "127.0.0.1", () =>
  console.log("Смена · http://127.0.0.1:" + port),
);
