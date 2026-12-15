import test from "node:test";
import assert from "node:assert/strict";
import {
  demo,
  empty,
  plan,
  coverage,
  key,
  validate,
  hours,
  target,
  add,
} from "./public/model.js";
const day = "2026-12-01",
  k = key(day, 1),
  team = "Отдел А";
function fixture() {
  const m = empty();
  m.days = [day];
  m.people = [demo().people[0]];
  m.rows[k] = { s: "free", from: 16, until: 34 };
  m.needs[key(day, team)] = 1;
  return m;
}
test("Дневная цель и повторный расчёт", () => {
  const m = plan(fixture());
  assert.equal(coverage(m, day, team)[0].balance, 0);
  const copy = structuredClone(m);
  assert.deepEqual(plan(m), copy);
});
test("Дефицит из-за больничного", () => {
  const m = fixture();
  m.rows[k] = { s: "ill" };
  assert.equal(coverage(plan(m), day, team)[0].deficit, 1);
});
test("Обед не покрывает нагрузку", () => {
  const m = fixture();
  m.mode = "flat";
  plan(m);
  const c = coverage(m, day, team);
  assert.equal(c.filter((x) => x.rest).length, 2);
  assert.equal(
    c.reduce((s, x) => s + x.count, 0),
    16,
  );
  assert.ok(c.every((x) => x.count + x.rest === x.assigned));
});
test("Ноль, отсутствие данных и расчёт AHT", () => {
  const m = fixture();
  m.mode = "calls";
  m.util = 100;
  assert.equal(target(m, day, team)[0], null);
  m.calls[key(day, team)] = [120, 121, ...Array(10).fill(0)];
  assert.deepEqual(target(m, day, team).slice(0, 5), [6, 6, 7, 7, 0]);
  assert.equal(coverage(m, day, team)[4].percent, null);
});
test("Закрепление и факт 0 сохраняются при нулевой цели", () => {
  for (const patch of [{ lock: true }, { f: 0 }]) {
    const m = plan(fixture());
    Object.assign(m.rows[k], patch);
    m.needs[key(day, team)] = 0;
    assert.equal(coverage(plan(m), day, team)[0].extra, 1);
  }
});
test("Сотрудник не дублируется в двух отделах", () => {
  const m = fixture();
  m.needs[key(day, team)] = 0;
  m.needs[key(day, "Б")] = 1;
  plan(m);
  assert.equal(coverage(m, day, "Б")[0].count, 1);
  assert.equal(coverage(m, day, team)[0].count, 0);
});
test("Смена 30 минут и отсутствие обеда", () => {
  const m = fixture();
  m.rows[k].until = 17;
  assert.equal(hours(plan(m).rows[k]), 0.5);
});
test("Лимит недели и контроль недопустимой правки", () => {
  const m = fixture();
  for (let i = 1; i < 6; i++) {
    const d = add(day, i);
    m.days.push(d);
    m.rows[key(d, 1)] = { ...m.rows[k] };
    m.needs[key(d, team)] = 1;
  }
  plan(m);
  assert.equal(
    Object.values(m.rows).reduce((s, x) => s + hours(x), 0),
    40,
  );
  m.rows[key(m.days.at(-1), 1)] = { ...m.rows[k] };
  assert.throws(() => validate(m), /40 часов/);
});
test("Неизвестный сотрудник, отрицательная цель и окно доступности", () => {
  const m = plan(fixture());
  m.rows[k].from = 19;
  assert.throws(() => validate(m), /доступности/);
  m.rows[k].from = 16;
  m.needs[key(day, team)] = -1;
  assert.throws(() => validate(m), /потребность/);
  m.needs[key(day, team)] = 1;
  m.rows[key(day, 42)] = { s: "free" };
  assert.throws(() => validate(m), /Неизвестный/);
});

test("Red Team D01: отсутствие целей отклоняется, явный ноль разрешён",()=>{
 const m=fixture(); m.mode="calls";
 assert.throws(()=>plan(m),/Нет заданной потребности/);
 m.calls[key(day,team)]=Array(12).fill(0);
 assert.equal(coverage(plan(m),day,team)[0].need,0);
 m.mode="day"; m.needs={};
 assert.throws(()=>plan(m),/Нет заданной потребности/);
});
test("Red Team D02: отдел только с прогнозом сохраняется",()=>{
 const m=fixture();m.mode="calls";m.needs={};m.calls[key(day,team)]=Array(12).fill(17);
 m.people[0].dept="Б";m.rows[k]={s:"ill"};
 plan(m);
 assert.equal(coverage(m,day,team).reduce((a,c)=>a+c.deficit,0)/2,12);
});

test("D11: узкое окно при равной оценке, оба порядка карточек",()=>{
 for(const reverse of [false,true]){
  const m=fixture();m.mode="calls";m.needs={};
  m.people=[{...m.people[0],a:16,b:20},{...m.people[0],id:2,name:"Второй",a:16,b:20}];
  if(reverse)m.people.reverse();
  m.rows[k]={s:"free",from:16,until:22};
  m.rows[key(day,2)]={s:"free",from:16,until:20};
  m.calls[key(day,team)]=[17,17,...Array(10).fill(0)];
  m.calls[key(day,"Б")]=[0,0,17,...Array(9).fill(0)];
  plan(m);
  assert.equal([team,"Б"].flatMap(t=>coverage(m,day,t)).reduce((a,c)=>a+c.deficit,0),0);
 }
});
