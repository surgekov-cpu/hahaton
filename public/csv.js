import { coverage, depts, key, hours, time, statuses, check, goalSummary } from "./model.js";
const modes = { day: "Потребность на день", flat: "Постоянная по интервалам", calls: "Прогноз звонков" };
function cell(v) {
  if (v == null) return "";
  if (typeof v === "number") return String(v).replace(".", ",");
  let s = String(v);
  // Prevent imported text from becoming a spreadsheet formula.
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export const csv = (rows) => "\uFEFF" + rows.map(row => row.map(cell).join(";")).join("\r\n") + "\r\n";
const sum = (rows, field) => rows.reduce((a, r) => a + r[field], 0);
const round = (n) => Math.round(n * 10) / 10;
export function exportRows(m, format, { from, to, dept = "" } = {}) {
  const days = m.days.filter(d => (!from || d >= from) && (!to || d <= to));
  const teams = depts(m).filter(t => !dept || t === dept);
  check(days.length && teams.length, "Нет данных за выбранный период или отдел");
  if (format === "shifts") {
    const rows = [["Дата","ID","ФИО","Основной отдел","Отдел назначения","Статус","Начало смены","Окончание смены","Начало перерыва","Окончание перерыва","План, ч","Факт, ч","Закреплено"]];
    for (const date of days) for (const p of m.people) {
      const x = m.rows[key(date,p.id)] || {s:"none"};
      const w = x.s === "work";
      if (dept && (w ? x.to : p.dept) !== dept) continue;
      rows.push([date,p.id,p.name,p.dept,w?x.to:null,statuses[x.s],w?time(x.a):null,w?time(x.b):null,w?time(x.l):null,w?time(x.r):null,hours(x),x.f??null,x.lock?"Да":"Нет"]);
    }
    return rows;
  }
  check(["daily","interval"].includes(format), "Неизвестный формат");
  check(format !== "interval" || m.mode !== "day", "Для интервального экспорта выберите интервальную модель в настройках");
  const daily = format === "daily", dayMode = m.mode === "day";
  const rows = [daily
    ? ["Дата","Отдел","Модель","Единица","Потребность","Назначено на линии","Баланс","Дефицит","Избыток","Покрытие, %","Интервалов без потребности"]
    : ["Дата","Отдел","Модель","Начало интервала","Конец интервала","Прогноз звонков","Потребность, чел.","Назначено, чел.","На перерыве, чел.","На линии, чел.","Баланс, чел.","Дефицит, чел.","Избыток, чел.","Покрытие, %"]];
  for (const date of days) for (const t of teams) {
    const all = coverage(m,date,t);
    if (!daily) {
      for (const r of all) rows.push([date,t,modes[m.mode],r.start,r.end,r.calls,r.need,r.assigned,r.rest,r.count,r.balance,r.deficit,r.extra,r.percent]);
      continue;
    }
    const known = all.filter(r => r.need != null), factor = dayMode ? 1 : 0.5;
    const need = known.length ? sum(known,"need")*factor : null;
    const count = sum(known.length ? known : all,"count")*factor;
    rows.push([date,t,modes[m.mode],dayMode?"чел.":"чел.·ч",need,count,
      need==null?null:count-need,need==null?null:sum(known,"deficit")*factor,
      need==null?null:sum(known,"extra")*factor,need?round(count/need*100):null,
      dayMode?null:all.length-known.length]);
  }
  return rows;
}

export function calculationMeta(m, version, latestVersion = version, unknown = false) {
  const calculation = m.calculation ?? null;
  const stale = unknown || latestVersion !== version;
  const invalid = !!calculation && goalSummary(m).known === 0;
  const status = stale ? (unknown ? "Актуальность не подтверждена" : "Устаревшая версия данных") : invalid ? "Расчёт непригоден: нет заданной потребности" : !calculation ? "Расчёт не выполнен" : m.dirty ? "Требуется пересчёт" : "Актуальный расчёт";
  return { version, snapshotId: m.snapshotId ?? null, snapshotAt: m.snapshotAt ?? null,
    calculationId: calculation?.id ?? null, calculatedAt: calculation?.at ?? null,
    status, actual: !!calculation && !m.dirty && !stale && !invalid };
}
export function withCalculationMeta(rows, meta) {
  return rows.map((row,i) => [...row,...(i ? [meta.version,meta.snapshotId,meta.snapshotAt,meta.calculationId,meta.calculatedAt,meta.status] :
    ["Версия данных","ID снимка данных","Дата снимка (UTC)","ID последнего расчёта","Дата последнего расчёта (UTC)","Статус расчёта"])]);
}
