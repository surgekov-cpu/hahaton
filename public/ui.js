import {
  slots,
  time,
  add,
  monday,
  key,
  depts,
  hours,
  pause,
  statuses,
  validate,
  coverage,
  plan,
  check,
  on,
  lunch,
} from "./model.js";
const $ = (q) => document.querySelector(q),
  dlg = $("dialog"),
  sec = $("section");
let m,
  base,
  history,
  d,
  dept = "",
  page = 0,
  view = 1,
  query = "",
  fold = new Set(),
  handlers = [],
  timer,
  prev,
  from,
  to;
const pages = [
  "Расписание",
  "Обзор",
  "Сотрудники",
  "Потребность",
  "План-факт",
  "Данные",
  "Настройки",
];
const modes = {
  day: "Потребность на день",
  flat: "Постоянная по интервалам",
  calls: "Прогноз звонков",
};
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const dt = (s, opts = { day: "numeric", month: "short" }) =>
  new Date(s + "T12:00:00").toLocaleDateString("ru", opts);
const num = (x) =>
  x == null ? "—" : Number(x.toFixed(2)).toLocaleString("ru");
const btn = (label, fn, cl = "", tip = "") =>
  `<button type="button" class="${cl}" data-i="${handlers.push(fn) - 1}" title="${esc(tip)}">${label}</button>`;
const opt = (arr, v) =>
  arr
    .map(
      ([k, n]) =>
        `<option value="${esc(k)}" ${k == v ? "selected" : ""}>${esc(n)}</option>`,
    )
    .join("");
const teams = () => depts(m).filter((t) => !dept || t === dept);
const selector = () =>
  `<select id="dept" aria-label="Отдел">${opt([["", "Все отделы"], ...depts(m).map((t) => [t, t])], dept)}</select>`;
const table = (heads, rows, cl = "") =>
  `<div class="scroll"><table class="${cl}"><thead><tr>${heads.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
const tr = (arr) =>
  "<tr>" + arr.map((x) => "<td>" + x + "</td>").join("") + "</tr>";
const card = (title, body) =>
  `<div class="card"><div class="pad"><h2>${title}</h2></div>${body}</div>`;
const bar = (a, b = "") =>
  `<div class="bar"><div class="row">${a}</div><div class="row">${b}</div></div>`;
const grid = (items) =>
  '<div class="grid">' +
  items
    .map(
      ([a, b, c = "", cl = ""]) =>
        `<div class="kpi">${a}<strong class="${cl}">${b}</strong><small>${c}</small></div>`,
    )
    .join("") +
  "</div>";
const field = (label, id, val, type = "text", extra = "") =>
  `<label>${label}<input name="${id}" type="${type}" value="${esc(val)}" ${extra}></label>`;
const select = (label, id, items, v) =>
  `<label>${label}<select name="${id}">${opt(items, v)}</select></label>`;
const clock = (label, id, v) =>
  select(
    label,
    id,
    [...slots, 40].map((i) => [i, time(i)]),
    v,
  );
const teamsOpt = () => depts(m).map((t) => [t, t]);
const fields = (s) => '<div class="fields">' + s + "</div>";
function toast(s) {
  $("#toast").textContent = s;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#toast").textContent = ""), 4500);
}
function fail(e) {
  if (dlg.open) dlg.querySelector(".error").textContent = e.message;
  else toast(e.message);
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-i]");
  if (!b) return;
  try {
    await handlers[b.dataset.i]();
  } catch (err) {
    fail(err);
  }
});
function modal(title, body, action, label = "Сохранить") {
  dlg.innerHTML = `<form><h2>${esc(title)}</h2>${body}<div class="error" role="alert"></div><div class="actions">${btn("Закрыть", () => dlg.close())}${action ? ' <button class="primary">' + label + "</button>" : ""}</div></form>`;
  dlg.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (!action) return;
    const b = e.target.querySelector(".primary");
    b.disabled = true;
    try {
      await action(Object.fromEntries(new FormData(e.target)));
    } catch (err) {
      fail(err);
    } finally {
      b.disabled = false;
    }
  };
  if (!dlg.open) dlg.showModal();
}
async function api(url, body) {
  const res = await fetch(
      url,
      body ? { method: "POST", headers: { "X-WFM": "1" }, body } : {},
    ),
    r = await res.json();
  if (!res.ok) throw Error(r.error);
  return r;
}
async function load(r) {
  ({ m, id: base, history } = r);
  if (!m.days.includes(d)) d = m.days[0];
  if (!depts(m).includes(dept)) dept = "";
  if (
    !from ||
    from < m.days[0] ||
    to > m.days.at(-1) ||
    r.history[0].title === "Импорт Excel"
  ) {
    from = m.days[0];
    to = m.days.at(-1);
  }
  prev = history[1] ? (await api("/state?id=" + history[1].id)).m : null;
  dlg.close();
  render();
}
async function save(n, title) {
  await load(
    await api("/save", JSON.stringify({ m: validate(n), title, base })),
  );
  toast("Сохранена версия № " + base);
}
function edit(title, fn) {
  const n = structuredClone(m);
  fn(n);
  n.dirty = true;
  return save(n, title);
}
const choose = (day = d) =>
  `<select id="date" aria-label="Дата">${opt(
    m.days.map((v) => [
      v,
      dt(v, {
        weekday: "short",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    ]),
    day,
  )}</select>`;
const filters = () =>
  bar(
    choose() + selector(),
    '<span class="muted">' + modes[m.mode] + "</span>",
  );
function stats(n, day, ts) {
  const all = ts.flatMap((t) => coverage(n, day, t)),
    known = all.filter((x) => x.need != null);
  const sum = (k) => known.reduce((s, x) => s + x[k], 0);
  const factor = n.mode === "day" ? 1 : 0.5;
  return {
    all,
    known,
    short: sum("deficit") * factor,
    extra: sum("extra") * factor,
    need: sum("need") * factor,
    count: sum("count") * factor,
    missing: all.length - known.length,
  };
}
function kpis() {
  const a = stats(m, d, teams()),
    unit = m.mode === "day" ? "чел." : "чел.·ч",
    v = (k) => (a.known.length ? num(a[k]) : "—");
  const delta = (k) => {
    if (!prev || prev.mode !== m.mode || !prev.days.includes(d)) return unit;
    const old = stats(prev, d, teams());
    if (old.missing || a.missing) return unit;
    const dif = a[k] - old[k];
    return (
      unit + " · " + (dif > 0 ? "+" : "") + num(dif) + " к № " + history[1].id
    );
  };
  return (
    grid([
      ["Потребность", v("need"), delta("need")],
      ["По графику", v("count"), delta("count")],
      ["Дефицит", v("short"), delta("short"), a.short ? "bad" : "good"],
      ["Избыток", v("extra"), delta("extra"), a.extra ? "warn" : ""],
    ]) +
    (a.missing
      ? '<div class="note">Нет данных о потребности по части отделов или интервалов. Итоги включают только известные значения.</div>'
      : "")
  );
}
function balance(v) {
  return v == null
    ? "—"
    : `<span class="chip ${v < 0 ? "negative" : v > 0 ? "extra" : "positive"}">${v > 0 ? "+" : ""}${v}</span>`;
}
function planDialog() {
  const n = plan(structuredClone(m));
  n.dirty = false;
  const totals = (o) =>
    o.days.reduce((a, date) => a + stats(o, date, depts(o)).short, 0);
  const unknown = m.days.reduce(
    (a, date) => a + stats(m, date, depts(m)).missing,
    0,
  );
  const changes = Object.entries(n.rows).filter(
    ([k, x]) => JSON.stringify(m.rows[k]) !== JSON.stringify(x),
  );
  const moved = changes.filter(
    ([k, x]) =>
      x.s === "work" &&
      x.to !== m.people.find((p) => p.id == k.split("|")[1]).dept,
  );
  modal(
    "Автоматическое планирование",
    `<p>Все отделы · ${m.days.length} дн. · ${modes[m.mode]}. Изменения вступят в силу после подтверждения. Смены с фактом и закреплённые назначения сохранятся.</p>
 <h3>Дефицит за период, ${m.mode === "day" ? "чел.·дн." : "чел.·ч"}</h3><p>Было <b>${totals(m)}</b> &nbsp; → &nbsp; станет <b>${totals(n)}</b></p>
 <p>Изменений графика — ${changes.length}. Назначений в другой отдел — ${moved.length}.</p>${unknown ? '<div class="note">Пропущено позиций без потребности — ' + unknown + "</div>" : ""}${moved
   .slice(0, 8)
   .map(([k, x]) =>
     esc(
       k.split("|")[0] +
         " · " +
         m.people.find((p) => p.id == k.split("|")[1]).name +
         " → " +
         x.to,
     ),
   )
   .join("<br>")}`,
    () => save(n, "Автоматический расчёт"),
    "Применить",
  );
}
function dayCell(p, date, slot) {
  const x = m.rows[key(date, p.id)] || { s: "none" },
    work = x.s === "work",
    label = work ? time(x.a) + "–" + time(x.b) : statuses[x.s];
  let cl = x.s,
    content = label;
  if (slot) {
    if (work) cl = !on(x, slot) ? "none" : lunch(x, slot) ? "rest" : "work";
    content = slot === (work ? x.a : 16) && x.lock ? "◆" : "";
  } else if (view === 2) content = work ? hours(x) + " ч" : label.slice(0, 3);
  if (!slot && x.lock) content = "◆ " + content;
  if (!slot && work && x.to !== p.dept) content += " ⇧";
  return btn(
    content,
    () => shift(p, date),
    "chip " + cl,
    p.name +
      " · " +
      date +
      " · " +
      label +
      (work
        ? " · " + x.to + (x.l ? " · обед " + time(x.l) + "–" + time(x.r) : "")
        : ""),
  );
}
function schedule() {
  const ds = m.days.filter((v) =>
    view === 0
      ? v === d
      : view === 1
        ? monday(v) === monday(d)
        : v.slice(0, 7) === d.slice(0, 7),
  );
  const cols = view ? ds : slots;
  const tabs =
    '<div class="tabs">' +
    ["День", "Неделя", "Месяц"]
      .map((v, i) =>
        btn(
          v,
          () => {
            view = i;
            render();
          },
          view === i ? "selected" : "",
        ),
      )
      .join("") +
    "</div>";
  const move = (n) => {
    const dates = m.days.filter((v) => (n < 0 ? v < ds[0] : v > ds.at(-1)));
    d = dates.at(n < 0 ? -1 : 0) || d;
    render();
  };
  const rows = [];
  for (const t of teams()) {
    const people = m.people.filter(
      (p) =>
        p.dept === t ||
        ds.some((day) => {
          const x = m.rows[key(day, p.id)];
          return x?.s === "work" && x.to === t && dept;
        }),
    );
    const cov = coverage(m, d, t);
    rows.push(
      '<tr class="group"><td>' +
        btn(
          (fold.has(t) ? "▸ " : "▾ ") + esc(t) + " · " + people.length,
          () => {
            fold.has(t) ? fold.delete(t) : fold.add(t);
            render();
          },
        ) +
        "</td>" +
        cols
          .map((v, j) => {
            const a = view
              ? coverage(m, v, t)
              : [cov[m.mode === "day" ? 0 : j]];
            const deficit = Math.max(...a.map((x) => x.deficit || 0)),
              extra = Math.max(...a.map((x) => x.extra || 0));
            return (
              '<td title="Баланс отдела. Для интервалов приоритет у пикового дефицита">' +
              (view === 0 && m.mode === "day"
                ? m.people.filter((p) => {
                    const x = m.rows[key(d, p.id)];
                    return (
                      x?.s === "work" && x.to === t && on(x, v) && !lunch(x, v)
                    );
                  }).length
                : balance(
                    a[0].need == null ? null : deficit ? -deficit : extra,
                  )) +
              "</td>"
            );
          })
          .join("") +
        "</tr>",
    );
    if (!fold.has(t))
      for (const p of people)
        rows.push(
          tr([
            btn(esc(p.name), () => person(p), "plain", p.name),
            ...cols.map((v) => dayCell(p, view ? v : d, view ? null : v)),
          ]),
        );
  }
  return (
    bar(
      btn("‹", () => move(-1)) +
        choose() +
        btn("›", () => move(1)) +
        selector(),
      tabs,
    ) +
    kpis() +
    `<div class="card"><div class="pad"><h2>${view === 0 ? "Смены на " + dt(d) : dt(ds[0]) + " — " + dt(ds.at(-1))}</h2><div class="row legend">${Object.entries(
      { ...statuses, rest: "Перерыв" },
    )
      .map(([k, v]) => '<span><i class="dot ' + k + '"></i>' + v + "</span>")
      .join("")}<span>◆ Закреплено</span><span>⇧ Замещение</span></div></div>` +
    table(
      [
        "Сотрудник",
        ...cols.map((v) =>
          view
            ? btn(
                dt(v, { weekday: "short" }) + "<br>" + v.slice(-2),
                () => {
                  d = v;
                  view = 0;
                  render();
                },
                "plain",
              )
            : time(v),
        ),
      ],
      rows,
      "cal " + (view ? "" : "day"),
    ) +
    '<div class="pad muted">' +
    (!view && m.mode === "day"
      ? "В строке отдела показано число работающих в каждом получасе. Для интервального баланса выберите режим в настройках."
      : "В строке отдела показан баланс. При почасовом прогнозе выводится пиковый дефицит за день, при его отсутствии — пиковый избыток.") +
    " Нажмите ячейку для изменения смены.</div></div>"
  );
}
function shift(p, date) {
  const k = key(date, p.id),
    x = m.rows[k] || { s: "none" },
    a = x.a ?? Math.max(x.from ?? 16, Math.min(p.a, (x.until ?? 40) - 1)),
    b = x.b ?? Math.min(x.until ?? 40, a + p.b - p.a);
  modal(
    p.name + " · " + dt(date),
    fields(
      select("Статус", "s", Object.entries(statuses), x.s) +
        select("Отдел назначения", "to", teamsOpt(), x.to || p.dept) +
        clock("Доступен с", "from", x.from ?? 16) +
        clock("Доступен до", "until", x.until ?? 40) +
        clock("Начало смены", "a", a) +
        clock("Окончание смены", "b", b) +
        clock(
          "Начало обеда",
          "l",
          x.l ?? Math.floor((a + b - pause(b - a)) / 2),
        ) +
        field("Факт, ч", "f", x.f, "number", 'min="0" max="24" step="any"'),
    ) +
      '<p id="break"></p><p>Для нового автоматического назначения выберите «Доступен». Выходной и отсутствие исключают назначение.</p><label style="display:block"><input name="lock" style="width:auto" type="checkbox" checked> Закрепить смену при перерасчёте</label>',
    (f) =>
      edit("Изменение графика · " + date, (n) => {
        const y = { s: f.s };
        if (["free", "work"].includes(f.s))
          Object.assign(y, { from: +f.from, until: +f.until });
        if (f.s === "work") {
          const len = pause(f.b - f.a);
          Object.assign(y, {
            a: +f.a,
            b: +f.b,
            l: len ? +f.l : null,
            r: len ? +f.l + len : null,
            lock: !!f.lock,
            f: f.f === "" ? null : +f.f,
            to: f.to,
          });
        } else check(f.f === "", "Для изменения статуса сначала очистите факт");
        n.rows[k] = y;
      }),
  );
  const form = dlg.querySelector("form"),
    el = form.elements;
  form.onchange = () => {
    const len = pause(el.b.value - el.a.value);
    if (len && (+el.l.value <= +el.a.value || +el.l.value + len >= +el.b.value))
      el.l.value = Math.floor((+el.a.value + +el.b.value - len) / 2);
    $("#break").textContent = len
      ? "Продолжительность обеда — " + len * 30 + " мин."
      : "Смена без обеда.";
    el.l.disabled = !len;
  };
  form.onchange();
}
function person(p) {
  modal(
    p ? "Карточка сотрудника" : "Новый сотрудник",
    fields(
      field("ФИО", "name", p?.name, "text", "required") +
        field(
          "Основной отдел",
          "dept",
          p?.dept || dept || teams()[0],
          "text",
          'required list="teams"',
        ) +
        field("Ставка, ₽/ч", "rate", p?.rate, "number", 'step="any" min="0"') +
        select(
          "Статус",
          "active",
          [
            [1, "Активен"],
            [0, "Неактивен"],
          ],
          p && !p.active ? 0 : 1,
        ) +
        clock("Начало по умолчанию", "a", p?.a ?? 18) +
        clock("Окончание", "b", p?.b ?? 36),
    ) +
      '<datalist id="teams">' +
      opt(teamsOpt()) +
      "</datalist><p>Смена отдела не меняет уже назначенные смены. Новому сотруднику укажите дни доступности в расписании.</p>",
    (f) =>
      edit("Справочник сотрудников", (n) => {
        const y = {
          id: p?.id ?? Math.max(...n.people.map((q) => q.id)) + 1,
          name: f.name.trim(),
          dept: f.dept.trim(),
          rate: f.rate === "" ? null : +f.rate,
          active: !!+f.active,
          a: +f.a,
          b: +f.b,
        };
        if (p) {
          if (!y.active)
            for (const date of n.days) {
              const x = n.rows[key(date, p.id)];
              if (x?.s === "work") {
                check(
                  !x.lock && x.f == null,
                  "Сначала проверьте смены с фактом или закреплением",
                );
                n.rows[key(date, p.id)] = { s: "none" };
              }
            }
          n.people[n.people.findIndex((q) => q.id === p.id)] = y;
          if (p.dept !== y.dept && !n.people.some((q) => q.dept === p.dept))
            check(
              !Object.values(n.rows).some(
                (x) => x.to === p.dept && x.s === "work",
              ) || Object.keys(n.needs).some((k) => k.endsWith("|" + p.dept)),
              "Сначала переназначьте смены прежнего отдела",
            );
        } else n.people.push(y);
      }),
  );
}
function staff() {
  return (
    bar(
      selector() +
        '<input id="query" type="search" placeholder="Поиск по ФИО" value="' +
        esc(query) +
        '">',
      btn("+ Добавить", () => person(), "primary"),
    ) +
    card(
      "Сотрудники · " + m.people.length,
      table(
        ["ФИО", "Отдел", "Смена", "Ставка, ₽/ч", "Статус", ""],
        m.people
          .filter(
            (p) =>
              teams().includes(p.dept) &&
              p.name.toLowerCase().includes(query.toLowerCase()),
          )
          .map((p) =>
            tr([
              esc(p.name),
              esc(p.dept),
              time(p.a) + "–" + time(p.b),
              num(p.rate),
              p.active ? "Активен" : "Неактивен",
              btn("Изменить", () => person(p)),
            ]),
          ),
      ),
    )
  );
}
function demand(t, date) {
  const k = key(date, t),
    arr = m.calls[k] || Array(12).fill(null);
  modal(
    t + " · " + dt(date),
    fields(
      field("Сотрудников на день", "need", m.needs[k], "number", 'min="0"'),
    ) +
      "<h3>Прогноз звонков по часам</h3><p>Заполните все 12 часов или оставьте весь прогноз пустым. Режим расчёта задаётся в настройках.</p>" +
      fields(
        arr
          .map((v, i) =>
            field(time(16 + i * 2), "h" + i, v, "number", 'min="0"'),
          )
          .join(""),
      ),
    (f) =>
      edit("Нагрузка · " + date, (n) => {
        if (f.need === "") delete n.needs[k];
        else n.needs[k] = +f.need;
        const values = arr.map((_, i) => f["h" + i]);
        if (values.every((v) => v === "")) delete n.calls[k];
        else {
          check(
            values.every((v) => v !== ""),
            "Заполните прогноз за каждый час",
          );
          n.calls[k] = values.map(Number);
        }
      }),
  );
}
function needs() {
  return (
    bar(
      selector(),
      btn("Режим расчёта", () => go(6)),
    ) +
    card(
      "Потребность по отделам",
      table(
        ["Дата", "Отдел", "Сотрудников", "Звонков за день", ""],
        m.days.flatMap((date) =>
          teams().map((t) => {
            const k = key(date, t);
            return tr([
              dt(date),
              esc(t),
              num(m.needs[k]),
              num(m.calls[k]?.reduce((s, v) => s + v, 0)),
              btn("Изменить", () => demand(t, date)),
            ]);
          }),
        ),
      ),
    )
  );
}
function overview() {
  const a = stats(m, d, teams()),
    day = m.mode === "day";
  const chart = day
    ? m.days.map((date) => {
        const s = stats(m, date, teams());
        return [
          date.slice(-2),
          s.missing ? null : s.need,
          s.all.reduce((v, r) => v + r.count, 0),
          date,
        ];
      })
    : slots.map((i, j) => {
        const rows = a.all.filter((x) => x.start === time(i));
        return [
          j % 2 ? "" : time(i),
          a.missing ? null : rows.reduce((s, x) => s + x.need, 0),
          rows.reduce((s, x) => s + x.count, 0),
          time(i),
        ];
      });
  const max = Math.max(1, ...chart.flatMap((x) => [x[1], x[2]]));
  return (
    filters() +
    kpis() +
    card(
      day ? "Численность по дням" : "Покрытие по получасам",
      '<div class="pad"><span class="dot" style="background:#315dd9"></span>Потребность &nbsp; <span class="dot" style="background:#27b99a"></span>По графику<div style="overflow:auto"><div class="chart">' +
        chart
          .map(
            ([label, n, c, title]) =>
              `<div class="col" title="${title} · Нужно ${n ?? "—"} · По графику ${c}"><i style="height:${(n * 100) / max}%;background:#315dd9"></i><i style="height:${(c * 100) / max}%;background:#27b99a"></i><small>${label}</small></div>`,
          )
          .join("") +
        "</div></div></div>",
    ) +
    card(
      "Детализация · " + dt(d),
      table(
        [
          "Отдел",
          "Интервал",
          "Нужно",
          "Назначено",
          "Обед",
          day ? "По плану" : "На линии",
          "Баланс",
          "Покрытие",
        ],
        a.all.map((r) =>
          tr([
            esc(r.dept),
            r.start,
            num(r.need),
            r.assigned,
            day ? "—" : r.rest,
            r.count,
            balance(r.balance),
            r.percent == null ? "—" : num(r.percent) + "%",
          ]),
        ),
      ),
    )
  );
}
function facts() {
  const rows = [];
  let total = 0,
    known = 0,
    actual = 0,
    missing = 0;
  for (const date of m.days.filter((v) => v >= from && v <= to))
    for (const p of m.people) {
      const x = m.rows[key(date, p.id)];
      if (
        x?.s !== "work" ||
        !teams().includes(x.to) ||
        !p.name.toLowerCase().includes(query.toLowerCase())
      )
        continue;
      const h = hours(x);
      total += h;
      if (x.f != null) {
        known += h;
        actual += x.f;
      } else missing++;
      rows.push(
        tr([
          dt(date),
          esc(p.name),
          esc(x.to),
          num(h),
          num(x.f),
          x.f == null ? "—" : num(x.f - h),
          x.f == null ? "—" : num((x.f / h) * 100) + "%",
          btn("Изменить", () => shift(p, date)),
        ]),
      );
    }
  return (
    bar(
      selector() +
        '<input type="search" id="query" placeholder="Поиск по ФИО" value="' +
        esc(query) +
        '">',
      'С <input type="date" id="from" value="' +
        from +
        '"> по <input type="date" id="to" value="' +
        to +
        '">',
    ) +
    grid([
      ["План, ч", num(total)],
      ["Факт, ч", known ? num(actual) : "—"],
      [
        "Отклонение, ч",
        known ? num(actual - known) : "—",
        "По заполненным сменам",
      ],
      ["Без факта", missing, "смен"],
    ]) +
    card(
      "Отработанное время",
      table(
        [
          "Дата",
          "Сотрудник",
          "Отдел",
          "План",
          "Факт",
          "Разница",
          "Выполнено",
          "",
        ],
        rows,
      ),
    )
  );
}
function config() {
  return (
    '<div class="card pad"><h2>Параметры расчёта</h2><p>' +
    modes[m.mode] +
    " · AHT " +
    m.aht +
    " с · занятость " +
    m.util +
    "%</p>" +
    btn("Изменить параметры", () =>
      modal(
        "Расчёт потребности",
        select("Метод", "mode", Object.entries(modes), m.mode) +
          fields(
            field("AHT, с", "aht", m.aht, "number", 'required min="1"') +
              field(
                "Занятость, %",
                "util",
                m.util,
                "number",
                'required min="1" max="100"',
              ),
          ) +
          "<p>В режиме звонков каждый час делится поровну. При смене режима покрытие обновляется сразу. Для перестроения смен нажмите «Рассчитать».</p>",
        (f) =>
          edit("Изменение параметров", (n) =>
            Object.assign(n, { mode: f.mode, aht: +f.aht, util: +f.util }),
          ),
      ),
    ) +
    '</div><div class="card pad"><h2>Правила планирования</h2><p>08:00–20:00 · шаг 30 минут · смена до 9 часов · до 40 рабочих часов с понедельника по воскресенье.</p><p>Перерыв до 4 часов работы не назначается. Для смен до 8 часов включительно — 30 минут, свыше 8 часов — 60 минут.</p><p>В режиме «Постоянная по интервалам» численность на день применяется к каждому получасу. Этот режим моделирует равномерную нагрузку.</p></div>'
  );
}
function download() {
  const coverageRows = m.days.flatMap((date) =>
    depts(m).flatMap((t) => coverage(m, date, t)),
  );
  const shifts = m.days.flatMap((date) =>
    m.people.map((p) => {
      const x = m.rows[key(date, p.id)] || { s: "none" },
        w = x.s === "work";
      return {
        date,
        id: p.id,
        name: p.name,
        home: p.dept,
        dept: w ? x.to : null,
        status: statuses[x.s],
        start: w ? time(x.a) : null,
        end: w ? time(x.b) : null,
        breakStart: w ? time(x.l) : null,
        breakEnd: w ? time(x.r) : null,
        planned: hours(x),
        actual: x.f ?? null,
        locked: !!x.lock,
      };
    }),
  );
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          {
            version: base,
            mode: m.mode,
            aht: m.aht,
            util: m.util,
            shifts,
            coverage: coverageRows,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "smena-v" + base + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function importFile(file) {
  if (!file) return;
  toast("Проверяю Excel…");
  const n = await api("/parse", file);
  clearTimeout(timer);
  $("#toast").textContent = "";
  const gaps = n.days.length * depts(n).length - Object.keys(n.needs).length;
  modal(
    "Проверка импорта",
    `<p>${esc(file.name)} · ${n.days[0]} — ${n.days.at(-1)}</p><p>Сотрудников — ${n.people.length}, отделов — ${depts(n).length}, записей графика — ${Object.keys(n.rows).length}.</p>
 <div class="note">Без записи графика — ${n.days.length * n.people.length - Object.keys(n.rows).length}. Без дневной потребности — ${gaps}. Без ставки — ${n.people.filter((p) => p.rate == null).length}.</div>
 <p>Будет создана новая версия из файла. Ручные изменения останутся в предыдущей версии. Их можно восстановить через раздел «Данные».</p>`,
    async () => {
      await save(n, "Импорт Excel");
      dept = "";
      d = m.days[0];
      query = "";
      go(0);
    },
    "Загрузить",
  );
}
function data() {
  return (
    '<div class="card pad"><h2>Импорт Excel</h2><p>Листы «Сотрудники», «График смен», «Потребность». Дополнительно — «Прогноз». Данные сохраняются на этом компьютере.</p><input type="file" id="file" accept=".xlsx"></div>' +
    card(
      "История изменений",
      table(
        ["Версия", "Сохранено", "Событие", ""],
        history.map((h) =>
          tr([
            "№ " + h.id,
            new Date(h.stamp).toLocaleString("ru"),
            esc(h.title),
            h.id === base
              ? "Текущая"
              : btn("Сравнить", async () => {
                  const old = (await api("/state?id=" + h.id)).m;
                  const metrics = (n) => {
                    const sums = n.days.map((v) => stats(n, v, depts(n)));
                    return [
                      modes[n.mode],
                      n.days[0] + " — " + n.days.at(-1),
                      n.people.length,
                      num(
                        Object.values(n.rows).reduce((a, x) => a + hours(x), 0),
                      ),
                      num(sums.reduce((a, x) => a + x.short, 0)),
                      num(sums.reduce((a, x) => a + x.extra, 0)),
                      sums.reduce((a, x) => a + x.missing, 0),
                    ];
                  };
                  const a = metrics(old),
                    b = metrics(m);
                  modal(
                    "Сравнение версий",
                    "<p>Дневной баланс в человеко-днях, интервальный — в человеко-часах. Сравнивайте одинаковые периоды и методы расчёта.</p>" +
                      table(
                        ["Показатель", "№ " + h.id, "№ " + base],
                        [
                          "Метод",
                          "Период",
                          "Сотрудники",
                          "План, ч",
                          "Дефицит",
                          "Избыток",
                          "Нет данных",
                        ].map((k, i) => tr([k, a[i], b[i]])),
                      ),
                    () => save(old, "Восстановление № " + h.id),
                    "Восстановить № " + h.id,
                  );
                }),
          ]),
        ),
      ),
    )
  );
}
function go(i) {
  query = "";
  page = i;
  render();
}
function render() {
  handlers = [];
  const paths = [
    "M3 5h18v16H3z M7 3v4m10-4v4M3 10h18M9 10v11m6-11v11",
    "M4 20V9m8 11V4m8 16v-7",
    "M16 21v-2a6 6 0 0 0-12 0v2M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M18 5q5 3 0 6m0 4q4 1 4 6",
    "M2 13h5l4-9 4 16 3-7h4",
    "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
    "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
    "M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4",
  ];
  $("nav").innerHTML = pages
    .map((p, i) =>
      btn(
        '<svg viewBox="0 0 24 24"><path d="' + paths[i] + '"/></svg>' + p,
        () => go(i),
        i === page ? "active" : "",
      ),
    )
    .join("");
  $("footer").innerHTML =
    "<b>● Локальная база</b><br>Версия № " +
    base +
    " · " +
    m.people.length +
    " сотр.";
  $("header").innerHTML =
    "<div><h1>" +
    pages[page] +
    "</h1><p>" +
    esc(history[0].title) +
    " · № " +
    base +
    " · " +
    modes[m.mode] +
    '</p></div><div class="row">' +
    btn("Импорт", () => go(5)) +
    btn("Экспорт JSON", download) +
    btn("Рассчитать", planDialog, "primary") +
    "</div>";
  sec.innerHTML =
    (m.dirty && page < 2
      ? '<div class="note">Покрытие обновлено. Чтобы заново распределить смены после правок, нажмите «Рассчитать».</div>'
      : "") + [schedule, overview, staff, needs, facts, data, config][page]();
  if ($("#dept"))
    $("#dept").onchange = (e) => {
      dept = e.target.value;
      render();
    };
  if ($("#date"))
    $("#date").onchange = (e) => {
      d = e.target.value;
      render();
    };
  if ($("#query"))
    $("#query").oninput = (e) => {
      query = e.target.value;
      render();
      $("#query").focus();
    };
  if ($("#file"))
    $("#file").onchange = (e) => importFile(e.target.files[0]).catch(fail);
  if ($("#from"))
    $("#from").onchange = (e) => {
      from = e.target.value;
      render();
    };
  if ($("#to"))
    $("#to").onchange = (e) => {
      to = e.target.value;
      render();
    };
}
api("/state").then(load).catch(fail);
