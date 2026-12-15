import read from "read-excel-file/node";
import {
  empty,
  check,
  validate,
  key,
  statuses,
  add,
  pause,
} from "./public/model.js";
const at = (t) => {
  if (t == null) return null;
  const v = t instanceof Date ? t.toISOString().slice(11, 19) : String(t);
  check(
    /^([01]?\d|2[0-3]):(00|30)(:00)?$/.test(v),
    "Время должно быть кратно 30 минутам",
  );
  return Number(v.split(":")[0]) * 2 + Number(v.split(":")[1]) / 30;
};
const date = (v) => {
  const d = v instanceof Date && Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : String(v);
  check(/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && add(d, 0) === d, "Некорректная дата");
  return d;
};
export async function parse(file) {
  let sheets;
  try { sheets = await read(file); }
  catch(e) { throw Error("Не удалось прочитать Excel. Проверьте, что файл XLSX не пустой, не повреждён и не защищён паролем."); }
  const m = empty(),
    ids = new Map(),
    days = new Set();
  function each(sheet, headers, fn) {
    const rows = sheets.find((s) => s.sheet === sheet)?.data;
    check(rows?.length, "Нет листа " + sheet);
    const optional =
      sheet === "Сотрудники"
        ? ["Табельный номер", "Номер телефона"].map((h) => rows[0].indexOf(h))
        : [];
    const indices = headers.split("|").map((h) => {
      const i = rows[0].indexOf(h);
      check(i >= 0, sheet + " — отсутствует столбец «" + h + "»");
      return i;
    });
    rows.slice(1).forEach((row, i) => {
      if (row.every((v) => v == null)) return;
      try {
        fn(
          ...[...indices, ...optional].map((j) =>
            typeof row[j] === "string" ? row[j].trim() : (row[j] ?? null),
          ),
        );
      } catch (e) {
        throw Error(sheet + ", строка " + (i + 2) + " — " + e.message);
      }
    });
  }
  each(
    "Сотрудники",
    "ФИО|Отдел|Ставка, ₽/ч|Начало смены по умолчанию|Окончание смены по умолчанию|Начало перерыва по умолчанию|Окончание перерыва по умолчанию|Статус",
    (name, dept, rate, start, end, br, back, status, staffNo, phone) => {
      const id = m.people.length + 1,
        k = key(name, dept);
      check(
        name &&
          dept &&
          !ids.has(k) &&
          ["Активен", "Неактивен"].includes(status),
        "Дубликат или ошибка в данных сотрудника",
      );
      ids.set(k, id);
      const a = at(start),
        b = at(end),
        l = at(br),
        r = at(back);
      check(
        pause(b - a)
          ? l > a && r < b && r - l === pause(b - a)
          : l == null && r == null,
        "Проверьте перерыв по умолчанию",
      );
      const tel =
        phone == null
          ? null
          : String(phone)
              .replace(/[ ()+\-]/g, "")
              .replace(/^8/, "7");
      check(
        tel == null || /^7\d{10}$/.test(tel),
        "Некорректный номер телефона",
      );
      check(
        tel == null || !m.people.some((p) => p.phone === "+" + tel),
        "Повтор номера телефона",
      );
      check(
        staffNo == null || !m.people.some((p) => p.staffNo === String(staffNo)),
        "Повтор табельного номера",
      );
      m.people.push({
        staffNo: staffNo == null ? null : String(staffNo),
        phone: tel ? "+" + tel : null,
        id,
        name,
        dept,
        rate,
        a,
        b,
        l,
        r,
        active: status === "Активен",
      });
    },
  );
  each(
    "График смен",
    "Дата|Отдел|ФИО сотрудника|Статус дня|Начало смены|Окончание смены|Начало перерыва|Окончание перерыва|Факт, ч",
    (dt, t, name, status, a, b, l, r, f) => {
      const d = date(dt),
        id = ids.get(key(name, t)),
        k = key(d, id),
        s = Object.keys(statuses).find((i) => statuses[i] === status);
      check(
        id && s && !m.rows[k],
        "Неизвестный сотрудник, статус или повтор дня",
      );
      days.add(d);
      const x = { s, f };
      if (s === "work")
        Object.assign(x, {
          a: at(a),
          b: at(b),
          l: at(l),
          r: at(r),
          from: at(a),
          until: at(b),
          to: t,
        });
      else {
        check(
          [a, b, l, r, f].every((v) => v == null),
          "У отсутствующего сотрудника указаны часы",
        );
        if (s === "free") Object.assign(x, { from: 16, until: 40 });
      }
      m.rows[k] = x;
    },
  );
  each("Потребность", "Дата|Отдел|Требуется сотрудников", (dt, t, n) => {
    const d = date(dt),
      k = key(d, t);
    check(
      m.people.some((p) => p.dept === t) &&
        !Object.hasOwn(m.needs, k) &&
        Number.isInteger(n) &&
        n >= 0,
      "Проверьте отдел, повтор даты или численность",
    );
    days.add(d);
    m.needs[k] = n;
  });
  if (sheets.some((s) => s.sheet === "Прогноз")) {
    each("Прогноз", "Дата|Отдел|Час|Звонки", (dt, t, h, v) => {
      const d = date(dt),
        k = key(d, t),
        i = (Number.isInteger(h) ? h : at(h) / 2) - 8;
      check(
        m.people.some((p) => p.dept === t) &&
          Number.isInteger(i) &&
          i >= 0 &&
          i < 12 &&
          Number.isInteger(v) &&
          v >= 0,
        "Проверьте отдел, час и звонки",
      );
      const arr = (m.calls[k] ??= Array(12).fill(null));
      check(arr[i] == null, "Повтор часа");
      arr[i] = v;
      days.add(d);
    });
    m.mode = "calls";
  }
  m.days = [...days].sort();
  return validate(m);
}
