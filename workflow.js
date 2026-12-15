import {
  check,
  validate,
  key,
  depts,
  coverage,
  pause,
} from "./public/model.js";
import { randomUUID } from "node:crypto";
export const identity = (p) =>
  p.staffNo ? "id:" + p.staffNo : JSON.stringify([p.name, p.dept]);
export function syncPeople(s, m, auto) {
  for (const p of m.people) {
    const k = identity(p);
    let u = s.users.find((v) => v.person === k);
    if (u) {
      u.name = p.name;
      check(
        !p.phone || !u.phone || p.phone === u.phone,
        "Номер отличается от сохранённого для " + p.name,
      );
    }
    if (!u && auto) {
      u = { id: randomUUID(), name: p.name, role: "staff", person: k };
      s.users.push(u);
    }
    if (u && p.phone && !u.phone) {
      check(
        !s.users.some((v) => v.phone === p.phone),
        "Номер уже занят · " + p.name,
      );
      u.phone = p.phone;
    }
    if (u && !p.active) {
      u.blocked = true;
      delete u.token;
    }
  }
}
export const person = (m, u) => m.people.find((p) => identity(p) === u.person);
export function publish(s, m, b, version) {
  const days = m.days.filter((d) => d >= b.from && d <= b.to);
  check(days.length && b.teams.length, "Укажите даты и отделы");
  let count = 0;
  for (const p of m.people) {
    if (!p.active || !b.teams.includes(p.dept)) continue;
    const k = identity(p),
      book = (s.books[k] ??= {});
    let changed = 0;
    for (const d of days) {
      const x = m.rows[key(d, p.id)] || { s: "none" };
      const row =
        x.s === "work"
          ? { s: x.s, a: x.a, b: x.b, l: x.l, r: x.r, to: x.to, f: x.f ?? null }
          : { s: x.s };
      if (JSON.stringify(book[d]?.row) === JSON.stringify(row)) continue;
      book[d] = { row, version, stamp: Date.now() };
      changed++;
    }
    if (changed) {
      count += changed;
      notice(
        s,
        k,
        "Опубликован график № " +
          version +
          " · " +
          days[0] +
          " — " +
          days.at(-1),
      );
    }
  }
  return count;
}
export function notice(s, recipient, text) {
  s.notes.unshift({ recipient, text, at: Date.now(), id: randomUUID() });
}
export function employeeView(s, m, u) {
  const p = person(m, u);
  check(p?.active, "Карточка сотрудника недоступна");
  const peers = m.people
    .filter((q) => q.active && q.dept === p.dept && q !== p)
    .map((q) => {
      const rows = {};
      for (const [d, { row: x }] of Object.entries(
        s.books[identity(q)] || {},
      )) {
        rows[d] =
          x.s === "work"
            ? { s: x.s, a: x.a, b: x.b, l: x.l, r: x.r }
            : { s: "absent" };
      }
      return { name: q.name, rows };
    });
  return {
    dept: p.dept,
    peers,
    book: s.books[u.person] || {},
    days: m.days,
    requests: s.requests.filter((r) => r.person === u.person),
    notes: s.notes.filter((n) => n.recipient === u.person),
  };
}
export function submit(s, m, u, b) {
  const p = person(m, u);
  check(p?.active && m.days.includes(b.date), "Проверьте сотрудника и дату");
  check(
    [
      "off",
      "vac",
      "ill",
      "change",
      "extra",
      "swap",
      "fact",
      "lunch",
      "prefer",
    ].includes(b.kind),
    "Неизвестный тип заявки",
  );
  const r = {
    id: randomUUID(),
    at: Date.now(),
    person: u.person,
    name: p.name,
    dept: p.dept,
    kind: b.kind,
    date: b.date,
    end: b.kind === "vac" ? b.end : b.date,
    comment: String(b.comment || "").slice(0, 500),
    status: "Ожидает",
  };
  check(m.days.includes(r.end) && r.end >= r.date, "Проверьте период");
  if (b.kind === "swap") {
    check(
      m.people.some(
        (q) => q !== p && q.active && q.name === b.peer && q.dept === p.dept,
      ),
      "Выберите коллегу",
    );
    r.peer = b.peer;
  }
  if (b.kind === "fact") {
    check(
      b.actual !== "" &&
        Number.isFinite(+b.actual) &&
        +b.actual >= 0 &&
        +b.actual <= 24,
      "Проверьте часы",
    );
    r.actual = +b.actual;
  }
  if (["change", "extra", "prefer", "lunch"].includes(b.kind)) {
    r.a = +b.a;
    r.b = +b.b;
    check(
      Number.isInteger(r.a) &&
        Number.isInteger(r.b) &&
        r.a >= 16 &&
        r.b <= 40 &&
        r.a < r.b,
      "Проверьте время",
    );
  }
  s.requests.unshift(r);
  notice(s, "management", p.name + " · новая заявка на " + r.date);
  return r;
}
export function preview(m, r) {
  const n = structuredClone(m),
    p = person(n, r);
  check(p?.active, "Нет активного сотрудника");
  const dates = n.days.filter((d) => d >= r.date && d <= r.end);
  check(
    dates.includes(r.date) && dates.includes(r.end),
    "Период вне текущего графика",
  );
  for (const d of dates) {
    const k = key(d, p.id),
      x = n.rows[k] || { s: "none" };
    if (r.kind === "prefer") {
      n.prefs ??= {};
      n.prefs[k] = { a: r.a, b: r.b };
      continue;
    }
    if (r.kind === "fact") {
      check(x.s === "work", "Нет смены для корректировки факта");
      x.f = r.actual;
      continue;
    }
    check(x.f == null, "Уже заполнен факт. Проверьте график вручную");
    if (["off", "ill", "vac"].includes(r.kind)) n.rows[k] = { s: r.kind };
    else if (r.kind === "swap") {
      const q = n.people.find(
        (q) => q.name === r.peer && q.dept === p.dept && q.active,
      );
      const y = q && n.rows[key(d, q.id)];
      check(
        x.s === "work" && y?.s === "work" && y.f == null,
        "Для обмена нужны две смены без факта",
      );
      const assign = (dest, src) => ({
        ...src,
        from: dest.from,
        until: dest.until,
        lock: true,
      });
      n.rows[k] = assign(x, y);
      n.rows[key(d, q.id)] = assign(y, x);
    } else if (r.kind === "lunch") {
      check(x.s === "work", "Нет смены");
      Object.assign(x, { l: r.a, r: r.b, lock: true });
    } else {
      check(
        r.kind === "change"
          ? x.s === "work"
          : ["free", "off", "none"].includes(x.s),
        "Статус дня не соответствует заявке",
      );
      const len = pause(r.b - r.a),
        l = Math.floor((r.a + r.b - len) / 2);
      n.rows[k] = {
        s: "work",
        from: x.from ?? r.a,
        until: x.until ?? r.b,
        a: r.a,
        b: r.b,
        to: x.to || p.dept,
        l: len ? l : null,
        r: len ? l + len : null,
        lock: true,
      };
    }
  }
  validate(n);
  const impact = [];
  for (const d of dates)
    for (const t of depts(m)) {
      const before = coverage(m, d, t);
      coverage(n, d, t).forEach((v, i) => {
        if (v.count !== before[i].count)
          impact.push({
            d,
            t,
            start: v.start,
            need: v.need,
            was: before[i].count,
            now: v.count,
          });
      });
    }
  return { n, impact };
}
