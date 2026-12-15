import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, coverage, key } from "./public/model.js";
import { csv, exportRows } from "./public/csv.js";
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
