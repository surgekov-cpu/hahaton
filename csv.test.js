import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, coverage, key } from "./public/model.js";
import { csv, exportRows, calculationMeta, withCalculationMeta } from "./public/csv.js";
test("Daily coverage CSV matches model and respects filters", () => {
  const m=demo(), date=m.days[0], dept=m.people[0].dept;
  m.mode="day";
  const rows=exportRows(m,"daily",{from:date,to:date,dept});
  const c=coverage(m,date,dept)[0];
  assert.equal(rows.length,2);
  assert.deepEqual(rows[1].slice(3,10),["чел.",c.need,c.count,c.balance,c.deficit,c.extra,c.percent]);
  assert.throws(()=>exportRows(m,"interval"),/интервальную/);
  delete m.needs[key(date,dept)];
  assert.equal(exportRows(m,"daily",{from:date,to:date,dept})[1][4],null);
});
test("Interval coverage and daily hours preserve separate deficits and excess",()=>{
  const m=demo(), date=m.days[0], dept=m.people[0].dept;
  m.mode="flat";
  const filter={from:date,to:date,dept};
  const all=coverage(m,date,dept);
  const rows=exportRows(m,"interval",filter);
  assert.equal(rows.length,25);
  assert.equal(rows[1][3],"08:00");
  assert.equal(rows[1][9],all[0].count);
  const daily=exportRows(m,"daily",filter)[1];
  assert.equal(daily[3],"чел.·ч");
  assert.equal(daily[7],all.reduce((a,r)=>a+r.deficit,0)/2);
  assert.equal(daily[8],all.reduce((a,r)=>a+r.extra,0)/2);
});
test("Shift export, Excel encoding, and formula injection protection",()=>{
  const m=demo(),date=m.days[0],dept=m.people[0].dept;
  const rows=exportRows(m,"shifts",{from:date,to:date,dept});
  assert.equal(rows.length,5);
  assert.equal(rows[1][0],date);
  assert.equal(csv([["ФИО",1.5,-1,'=1+1','a"b',null]]),'\uFEFF"ФИО";1,5;-1;"\'=1+1";"a""b";\r\n');
});

test("Export identifies the same snapshot and distinguishes stale calculations", () => {
  const m=demo();
  assert.equal(calculationMeta(m,1).status,"Расчёт не выполнен");
  m.calculation={id:"calc-1",at:"2026-12-15T00:00:00Z"};
  m.snapshotId="snapshot-1"; m.dirty=false;
  const fresh=calculationMeta(m,2);
  assert.equal(fresh.actual,true);
  m.dirty=true; m.snapshotId="snapshot-2";
  const stale=calculationMeta(m,3);
  assert.equal(stale.actual,false);
  assert.equal(stale.calculationId,fresh.calculationId);
  assert.notEqual(stale.snapshotId,fresh.snapshotId);
  assert.deepEqual(withCalculationMeta([["Дата"],["2026-12-15"]],stale)[1].slice(1),[3,"snapshot-2",null,"calc-1","2026-12-15T00:00:00Z","Требуется пересчёт"]);
});

test("D10: сохранённый расчёт без целей не считается актуальным",()=>{
 const m=demo(); m.mode="calls"; m.calls={}; m.calculation={id:"legacy",at:"2026-12-15T00:00:00Z"}; m.dirty=false;
 assert.equal(calculationMeta(m,3).actual,false);
 assert.match(calculationMeta(m,3).status,/непригоден/);
 assert.equal(withCalculationMeta([["Дата"],["2026-12-15"]],calculationMeta(m,3))[1].at(-1),calculationMeta(m,3).status);
 m.calls[key(m.days[0],m.people[0].dept)]=Array(12).fill(0);
 assert.equal(calculationMeta(m,3).actual,true);
 assert.equal(calculationMeta(m,3,5).actual,false);
});
