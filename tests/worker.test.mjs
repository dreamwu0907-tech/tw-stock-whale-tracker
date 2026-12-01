import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const workerSource=await readFile(join(root,"worker","stock-history-worker.js"),"utf8");
const worker=await import("data:text/javascript;base64,"+Buffer.from(workerSource).toString("base64"));

function installMocks(){
  const cacheStore=new Map();
  let calls=0;
  globalThis.caches={default:{
    match:async req=>cacheStore.get(req.url)?.clone(),
    put:async(req,res)=>cacheStore.set(req.url,res.clone())
  }};
  globalThis.fetch=async input=>{
    calls++;
    const url=new URL(typeof input==="string"?input:input.url);
    const code=url.searchParams.get("stockNo")||url.searchParams.get("code");
    const monthParam=url.searchParams.get("date")||"";
    let year,month;
    if(monthParam.includes("/")){const a=monthParam.split("/");year=Number(a[0]);month=Number(a[1]);}
    else{year=Number(monthParam.slice(0,4));month=Number(monthParam.slice(4,6));}
    const day=1;
    if(url.hostname==="www.twse.com.tw"){
      if(["2330","3324"].includes(code)){
        const roc=String(year-1911).padStart(3,"0");
        const date=roc+"/"+String(month).padStart(2,"0")+"/"+String(day).padStart(2,"0");
        return new Response(JSON.stringify({stat:"OK",data:[[date,"1,000","100000","100","105","95","102","0","10"]]}),{status:200});
      }
      return new Response(JSON.stringify({stat:"NO",data:[]}),{status:200});
    }
    if(url.hostname==="www.tpex.org.tw"){
      if(["3707","6488"].includes(code)){
        const date=year+"/"+String(month).padStart(2,"0")+"/"+String(day).padStart(2,"0");
        return new Response(JSON.stringify({fields:["日期","成交股數","成交金額","開盤價","最高價","最低價","收盤價"],data:[[date,"1,000","100000","100","105","95","102"]]}),{status:200});
      }
      return new Response(JSON.stringify({fields:[],data:[]}),{status:200});
    }
    throw new Error("Unexpected URL "+url);
  };
  return {cacheStore,getCalls:()=>calls};
}
function request(code,months=60,origin="https://dreamwu0907-tech.github.io"){
  return new Request("https://test-worker.example/api/history?code="+code+"&months="+months,{method:"GET",headers:{Origin:origin}});
}

test("generic TWSE and TPEx codes return at least 60 validated rows",async()=>{
  for(const code of ["2330","3324","3707","6488"]){
    const mock=installMocks();
    const res=await worker.default.fetch(request(code));
    assert.equal(res.status,200,code);
    const payload=await res.json();
    assert.equal(payload.code,code);
    assert.equal(payload.adjusted,false);
    assert.ok(payload.rows.length>=60,code+" rows");
    assert.ok(payload.row_count>=60);
    assert.match(payload.latest_date,/^\d{4}-\d{2}-\d{2}$/);
    assert.ok(payload.rows.every(r=>r.high>=Math.max(r.open,r.close)&&r.low<=Math.min(r.open,r.close)&&r.volume>=0));
    if(["2330","3324"].includes(code))assert.match(payload.market,/TWSE/);
    else assert.match(payload.market,/TPEx/);
    assert.ok(mock.getCalls()>0);
  }
});

test("final result is cached so a repeated request does not re-hit upstream",async()=>{
  const mock=installMocks();
  const first=await worker.default.fetch(request("3324"));
  assert.equal(first.status,200);
  const n=mock.getCalls();
  const second=await worker.default.fetch(request("3324"));
  assert.equal(second.status,200);
  assert.equal(mock.getCalls(),n);
});

test("invalid codes and unauthorized origins are rejected before upstream access",async()=>{
  const mock=installMocks();
  const invalid=await worker.default.fetch(request("12"));
  assert.equal(invalid.status,400);
  assert.equal((await invalid.json()).error_code,"INVALID_CODE");
  const cors=await worker.default.fetch(request("3324",60,"https://bad.example"));
  assert.equal(cors.status,403);
  assert.equal(mock.getCalls(),0);
});

test("unavailable upstreams return a diagnostic code rather than fabricated rows",async()=>{
  const mock=installMocks();
  const res=await worker.default.fetch(request("9999"));
  assert.equal(res.status,502);
  const payload=await res.json();
  assert.equal(payload.error_code,"SOURCE_UNAVAILABLE");
  assert.ok(payload.diagnostics);
  assert.equal(payload.rows,undefined);
});
