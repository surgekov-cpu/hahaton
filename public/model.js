export const slots = Array.from({ length: 24 }, (_, i) => i + 16);
export const time = (t) =>
  t == null
    ? ""
    : String(Math.floor(t / 2)).padStart(2, "0") + ":" + (t % 2 ? "30" : "00");
export const add = (d, n) =>
  new Date(Date.parse(d) + 86400000 * n).toISOString().slice(0, 10);
export const monday = (d) => add(d, -((new Date(d).getUTCDay() + 6) % 7));
export const key = (d, id) => d + "|" + id;
export const depts = (m) =>
  [
    ...new Set(
      m.people
        .map((p) => p.dept)
        .concat(Object.keys(m.needs).concat(Object.keys(m.calls)).map((k) => k.split("|")[1])),
    ),
  ].sort();
export const hours = (x) =>
  x?.s === "work" ? (x.b - x.a - (x.r - x.l)) / 2 : 0;
export const pause = (n) => (n > 16 ? 2 : n > 8 ? 1 : 0);
export const statuses = {
  work: "Рабочая смена",
  free: "Доступен",
  off: "Выходной",
  vac: "Отпуск",
  ill: "Больничный",
  none: "Не назначено",
};
export function check(ok, msg) {
  if (!ok) throw Error(msg);
}
export const range = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;
export function validate(m) {
  check(m.people.length && m.days.length, "Нет сотрудников или дат");
  check(
    m.aht > 0 && Number.isFinite(m.aht) && m.util > 0 && m.util <= 100,
    "Проверьте AHT и занятость",
  );
  check(
    m.days.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && add(v, 0) === v) &&
      new Set(m.days).size === m.days.length,
    "Проверьте даты",
  );
  check(["day", "flat", "calls"].includes(m.mode), "Проверьте режим");
  const ids = new Set(),
    names = new Set(),
    week = {},
    teams = depts(m);
  for (const p of m.people) {
    check(
      p.name.trim() &&
        p.dept.trim() &&
        !p.dept.includes("|") &&
        !names.has(key(p.name, p.dept)) &&
        !ids.has(p.id),
      "Повтор или пустое ФИО / отдел",
    );
    check(Number.isSafeInteger(p.id) && p.id > 0, "Некорректный ID");
    ids.add(p.id);
    names.add(key(p.name, p.dept));
    check(
      p.rate == null || (Number.isFinite(p.rate) && p.rate >= 0),
      "Проверьте ставку",
    );
    check(
      range(p.a, 16, 39) && range(p.b, p.a + 1, 40) && p.b - p.a <= 18,
      "Проверьте шаблон смены " + p.name,
    );
  }
  for (const [k, n] of Object.entries(m.needs)) {
    check(range(n, 0, 1e6), "Некорректная потребность " + k);
  }
  for (const [k, f] of Object.entries(m.calls)) {
    check(
      f.length === 12 && f.every((x) => range(x, 0, 1e8)),
      "Проверьте прогноз " + k,
    );
  }
  const lookup = new Map(m.people.map((p) => [String(p.id), p])),
    dates = new Set(m.days);
  for (const [k, x] of Object.entries(m.rows)) {
    const [d, id] = k.split("|"),
      p = lookup.get(id);
    check(
      p && dates.has(d) && Object.hasOwn(statuses, x.s),
      "Неизвестный сотрудник, дата или статус " + k,
    );
    const info = d + " · " + p.name + " — ";
    check(
      x.f == null || (Number.isFinite(x.f) && x.f >= 0 && x.f <= 24),
      info + "проверьте факт",
    );
    if (!["free", "work"].includes(x.s)) continue;
    check(
      range(x.from, 16, 39) && range(x.until, x.from + 1, 40),
      info + "проверьте доступность",
    );
    if (x.s !== "work") continue;
    check(
      p.active && teams.includes(x.to),
      info + "неактивный сотрудник или неизвестный отдел",
    );
    check(
      range(x.a, x.from, x.until - 1) &&
        range(x.b, x.a + 1, x.until) &&
        x.b - x.a <= 18,
      info + "смена вне доступности или длиннее 9 часов",
    );
    const len = pause(x.b - x.a);
    check(
      len
        ? range(x.l, x.a + 1, x.b - len - 1) && x.r === x.l + len
        : x.l == null && x.r == null,
      info + "некорректный перерыв",
    );
    const wk = key(monday(d), id);
    week[wk] = (week[wk] || 0) + hours(x);
    check(week[wk] <= 40, info + "превышено 40 часов за неделю");
  }
  return m;
}
export function target(m, d, t) {
  const k = key(d, t),
    n = m.needs[k] ?? null;
  if (m.mode === "day") return [n];
  if (m.mode === "flat") return slots.map(() => n);
  const f = m.calls[k];
  return slots.map((_, i) =>
    f ? Math.ceil((f[i >> 1] * m.aht * 100) / (3600 * m.util)) : null,
  );
}
export function goalSummary(m) {
  let known = 0, total = 0;
  for (const d of m.days) for (const t of depts(m))
    for (const n of target(m,d,t)) { total++; if (n != null) known++; }
  return { known, total };
}
export function requireGoals(m) {
  check(goalSummary(m).known > 0, "Нет заданной потребности для выбранной модели. Заполните раздел «Потребность» или измените модель в настройках.");
}
export function shiftSignature(x = {s:"none"}) {
  return JSON.stringify([x.s, x.a??null,x.b??null,x.l??null,x.r??null,x.to??null,x.from??null,x.until??null,x.f??null,!!x.lock]);
}
export function changedShifts(a,b) {
  return [...new Set([...Object.keys(a.rows),...Object.keys(b.rows)])]
    .filter(k=>shiftSignature(a.rows[k])!==shiftSignature(b.rows[k]))
    .map(k=>[k,b.rows[k]??{s:"none"}]);
}
export const on = (x, i) => i === 0 || (x.a <= i && i < x.b);
export const lunch = (x, i) => i !== 0 && x.l <= i && i < x.r;
export function coverage(m, d, t) {
  const assigned = m.people
    .map((p) => m.rows[key(d, p.id)])
    .filter((x) => x?.s === "work" && x.to === t);
  return target(m, d, t).map((need, j) => {
    const i = m.mode === "day" ? 0 : slots[j],
      list = assigned.filter((x) => on(x, i)),
      rest = list.filter((x) => lunch(x, i)).length,
      count = list.length - rest,
      balance = need == null ? null : count - need;
    return {
      date: d,
      dept: t,
      start: i ? time(i) : "День",
      end: i ? time(i + 1) : "",
      calls:
        m.mode === "calls" && need != null
          ? m.calls[key(d, t)][j >> 1] / 2
          : null,
      need,
      assigned: list.length,
      rest,
      count,
      balance,
      deficit: balance == null ? null : Math.max(0, -balance),
      extra: balance == null ? null : Math.max(0, balance),
      percent: need ? Math.round((count / need) * 1000) / 10 : null,
    };
  });
}
// Кандидаты сортируются по приросту покрытия. Время в получасовых единицах.
function candidates(x, p, remaining, daily) {
  const result = [];
  for (let a = x.from; a < x.until; a++)
    for (let b = a + 1; b <= Math.min(a + 18, x.until); b++) {
      const n = pause(b - a);
      if (
        b - a - n > remaining ||
        (daily && b - a < Math.min(p.b - p.a, x.until - x.from))
      )
        continue;
      const middle = Math.floor((b + a - n) / 2);
      for (
        let l = n && !daily ? a + 1 : middle;
        l <= (n && !daily ? b - n - 1 : middle);
        l++
      ) {
        result.push({
          a,
          b,
          l: n ? l : null,
          r: n ? l + n : null,
          cost:
            Math.abs(a - p.a) + Math.abs(b - p.b) + Math.abs(l - middle) / 10,
        });
      }
    }
  return result;
}
export function plan(m) {
  validate(m);
  requireGoals(m);
  const original = structuredClone(m);
  const weeks = {},
    teams = depts(m),
    daily = m.mode === "day";
  // Сначала резервируем часы всех закреплённых смен, включая конец недели.
  for (const d of m.days)
    for (const p of m.people) {
      const x = m.rows[key(d, p.id)];
      if (x?.s !== "work") continue;
      if (!x.lock && x.f == null && target(m, d, x.to)[0] != null) {
        m.rows[key(d, p.id)] = { s: "free", from: x.from, until: x.until };
        continue;
      }
      const w = key(monday(d), p.id);
      weeks[w] = (weeks[w] || 0) + hours(x) * 2;
    }
  for (const d of m.days) {
    const demand = teams
      .map((t) => ({
        t,
        left: coverage(m, d, t).map((c) =>
          c.need == null ? null : -c.balance,
        ),
      }))
      .filter((v) => v.left[0] != null);
    const pool = m.people
      .filter((p) => p.active && m.rows[key(d, p.id)]?.s === "free")
      .map((p) => {
        const w = key(monday(d), p.id),
          x = m.rows[key(d, p.id)];
        return {
          p,
          w,
          x,
          options: candidates(x, p, 80 - (weeks[w] || 0), daily).map((z) => {
            const pref = m.prefs?.[key(d, p.id)];
            if (pref)
              z.cost += 2 * (Math.abs(z.a - pref.a) + Math.abs(z.b - pref.b));
            return z;
          }),
        };
      });
    for (;;) {
      let best = null,
        score = 0;
      for (const g of demand) {
        if (!g.left.some((n) => n > 0)) continue;
        const sum = [0];
        for (const n of g.left) sum.push(sum.at(-1) + (n > 0 ? 1000 : -2));
        for (const item of pool) {
          const { p, w, options } = item;
          const penalty = (p.dept === g.t ? 0 : 50) + (weeks[w] || 0) / 100;
          for (const z of options) {
            const gain = daily
              ? 1000
              : sum[z.b - 16] -
                sum[z.a - 16] -
                (z.l ? sum[z.r - 16] - sum[z.l - 16] : 0);
            const value = gain - penalty - z.cost;
            if (value > score || (value === score && best && (item.x.until - item.x.from < best.item.x.until - best.item.x.from || (item.x.until - item.x.from === best.item.x.until - best.item.x.from && item.p.id < best.item.p.id)))) {
              best = { item, z, g };
              score = value;
            }
          }
        }
      }
      if (!best) break;
      const { item, z, g } = best,
        { p, w, x } = item;
      Object.assign(x, { s: "work", a: z.a, b: z.b, l: z.l, r: z.r, to: g.t });
      weeks[w] = (weeks[w] || 0) + hours(x) * 2;
      g.left.forEach((v, j) => {
        if (daily || (on(x, slots[j]) && !lunch(x, slots[j]))) g.left[j]--;
      });
      pool.splice(pool.indexOf(item), 1);
    }
  }
  validate(m);
  const scorePlan = n => {
    let shortage=0, excess=0;
    for (const d of n.days) for (const t of depts(n))
      for (const c of coverage(n,d,t)) { shortage+=c.deficit??0; excess+=c.extra??0; }
    return [shortage,excess];
  };
  const [before, beforeExtra]=scorePlan(original), [after, afterExtra]=scorePlan(m);
  if (after>before || (after===before && afterExtra>beforeExtra)) {
    m.rows=original.rows;
  }
  return m;
}
export function empty() {
  return {
    mode: "day",
    aht: 180,
    util: 85,
    people: [],
    days: [],
    rows: {},
    needs: {},
    calls: {},
  };
}
export function demo() {
  const m = empty(),
    names = [
      "Анна Белова",
      "Денис Егоров",
      "Мария Соколова",
      "Игорь Фомин",
      "Елена Власова",
      "Роман Петров",
      "Ирина Котова",
      "Тимур Орлов",
      "Алёна Крылова",
      "Вера Миронова",
      "Олег Зотов",
      "Кирилл Волков",
    ];
  m.days = Array.from({ length: 28 }, (_, i) => add("2026-12-01", i));
  m.people = names.map((name, i) => ({
    name,
    id: i + 1,
    dept: "Отдел " + "АБВ"[Math.floor(i / 4)],
    active: true,
    a: 16 + (i % 4) * 2,
    b: 34 + (i % 4) * 2,
    rate: 450,
  }));
  m.days.forEach((d, j) => {
    depts(m).forEach((t, i) => {
      m.needs[key(d, t)] = [3, 4, 2, 3, 2][(i + j) % 5];
      m.calls[key(d, t)] = [12, 20, 34, 41, 38, 27, 45, 48, 36, 32, 20, 10];
    });
    m.people.forEach((p, i) => {
      const s = (i + j) % 7 < 2 ? ((i + j) % 14 === 1 ? "vac" : "off") : "work";
      m.rows[key(d, p.id)] = {
        s,
        from: 16,
        until: 40,
        a: p.a,
        b: p.b,
        l: p.a + 8,
        r: p.a + 10,
        to: p.dept,
      };
    });
  });
  return validate(m);
}
