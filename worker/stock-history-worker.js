/**
 * Cloudflare Worker: on-demand Taiwan stock daily OHLC history.
 * Generic routing, monthly response cache, bounded parallel fetches and diagnostics.
 */
const ALLOWED_ORIGIN = "https://dreamwu0907-tech.github.io";
const MIN_ROWS = 60;
const BATCH_SIZE = 6;
const json = (body, status = 200, cacheControl = "no-store") => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": cacheControl,
    "Vary": "Origin"
  }
});
const num = v => {
  if (v === null || v === undefined) return NaN;
  const s = String(v).replace(/,/g, "").replace(/[＋+]/g, "").trim();
  if (!s || s === "--" || s === "X" || s === "除權息") return NaN;
  return Number(s);
};
const rocDate = s => {
  const raw=String(s||"").replace(/[＊*]/g,"").trim();
  let m=raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if(m){
    const year=Number(m[1])>=1911?Number(m[1]):Number(m[1])+1911;
    return String(year).padStart(4,"0")+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
  }
  m=raw.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/);
  if(m)return String(Number(m[1])+1911).padStart(4,"0")+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
  const d=raw.replace(/\D/g,"");
  if(d.length===7)return String(Number(d.slice(0,3))+1911).padStart(4,"0")+"-"+d.slice(3,5)+"-"+d.slice(5,7);
  if(d.length===8)return d.slice(0,4)+"-"+d.slice(4,6)+"-"+d.slice(6,8);
  return "";
};
const monthsBack = n => {
  const now=new Date(),out=[];
  for(let i=0;i<n;i++){
    const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1));
    out.push(d.getUTCFullYear()+"-"+String(d.getUTCMonth()+1).padStart(2,"0")+"-01");
  }
  return out;
};
const cacheKeyFor = url => new Request(url,{method:"GET"});
async function getJson(url, host, ttl, diagnostics) {
  const cache=globalThis.caches?.default,key=cacheKeyFor(url);
  if(cache){
    try{
      const hit=await cache.match(key);
      if(hit){diagnostics.monthCacheHits++;return await hit.json();}
    }catch(_){}
  }
  diagnostics.upstreamRequests++;
  let r,text;
  try{
    r=await fetch(url,{headers:{
      "User-Agent":"Mozilla/5.0 (compatible; TWStockHistory/2.0)",
      "Accept":"application/json, text/plain, */*",
      "Referer":host
    },signal:AbortSignal.timeout(20000)});
    text=await r.text();
  }catch(e){
    diagnostics.upstreamErrors.push(String(e?.message||e).slice(0,160));
    throw new Error("上游連線或逾時："+String(e?.message||e).slice(0,120));
  }
  if(!r.ok){
    diagnostics.upstreamErrors.push("HTTP "+r.status);
    throw new Error("上游 HTTP "+r.status);
  }
  let p;
  try{p=JSON.parse(text);}catch(_){
    diagnostics.upstreamErrors.push("非 JSON 回應");
    throw new Error("官方行情回傳非 JSON（可能暫時被防護或限流）");
  }
  if(cache){
    try{
      await cache.put(key,new Response(text,{headers:{
        "Content-Type":"application/json; charset=utf-8",
        "Cache-Control":"public, max-age="+Math.max(60,ttl)
      }}));
    }catch(_){}
  }
  return p;
}
const validRow = r => r.date && [r.open,r.high,r.low,r.close,r.volume].every(Number.isFinite)
  && r.open>0&&r.high>0&&r.low>0&&r.close>0&&r.volume>=0
  && r.high>=Math.max(r.open,r.close)&&r.low<=Math.min(r.open,r.close)&&r.high>=r.low;
function parseTwse(p){
  if(p?.stat!=="OK"||!Array.isArray(p.data))return [];
  return p.data.map(a=>({date:rocDate(a?.[0]),volume:num(a?.[1]),open:num(a?.[3]),high:num(a?.[4]),low:num(a?.[5]),close:num(a?.[6])})).filter(validRow);
}
function parseTpex(p){
  // Current TPEx response nests fields/data under tables[0].
  // Keep compatibility with older aaData/fields response shapes.
  const table=Array.isArray(p?.tables)?p.tables.find(t=>Array.isArray(t?.data))||p.tables[0]:null;
  const fields=table?.fields||p?.fields||p?.columns||[];
  const data=table?.data||p?.aaData||p?.data||p?.rows||[];
  if(!Array.isArray(data))return [];
  const find=(patterns,fallback)=>{
    const i=fields.findIndex(x=>patterns.some(re=>re.test(String(x).replace(/\\s/g,""))));
    return i>=0?i:fallback;
  };
  const ix={
    date:find([/日期|日\\s*期/],0),
    volume:find([/成交股數|成交張數|成交仟股|成交量|成交數量/],1),
    open:find([/開盤價?|開盤/],3),high:find([/最高價?|最高/],4),
    low:find([/最低價?|最低/],5),close:find([/收盤價?|收盤/],6)
  };
  return data.map(a=>{
    if(Array.isArray(a)){
      const rawVolume=num(a[ix.volume]),label=String(fields[ix.volume]||"");
      return {date:rocDate(a[ix.date]),volume:/仟股|成交張數/.test(label)?rawVolume*1000:rawVolume,
        open:num(a[ix.open]),high:num(a[ix.high]),low:num(a[ix.low]),close:num(a[ix.close])};
    }
    if(a&&typeof a==="object"){
      const get=(re,keys)=>{const k=Object.keys(a).find(k=>re.test(k));return k?a[k]:keys.map(k=>a[k]).find(v=>v!==undefined);};
      const volumeKey=Object.keys(a).find(k=>/成交仟股|成交張數/.test(k))||"";
      const rawVolume=num(get(/成交股數|成交張數|成交仟股|成交量|成交數量/,["volume"]));
      return {date:rocDate(get(/日期|日\\s*期/,["date"])),volume:/仟股|成交張數/.test(volumeKey)?rawVolume*1000:rawVolume,
        open:num(get(/開盤價?|開盤/,["open"])),high:num(get(/最高價?|最高/,["high"])),
        low:num(get(/最低價?|最低/,["low"])),close:num(get(/收盤價?|收盤/,["close"]))};
    }
    return {date:"",volume:NaN,open:NaN,high:NaN,low:NaN,close:NaN};
  }).filter(validRow);
}
async function dropMonthCache(url){
  const cache=globalThis.caches?.default;
  if(cache){try{await cache.delete(cacheKeyFor(url));}catch(_){}}
}
async function fetchMonth(code,date,market,diagnostics,index){
  const compact=date.replace(/-/g,""),ttl=index===0?1800:604800;
  if(market==="TWSE"){
    const url="https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?response=json&date="+compact+"&stockNo="+encodeURIComponent(code);
    try{const rows=parseTwse(await getJson(url,"https://www.twse.com.tw/",ttl,diagnostics));if(!rows.length)await dropMonthCache(url);return rows;}
    catch(e){diagnostics.errors.push("TWSE "+date+": "+e.message);return [];}
  }
  const url="https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code="+encodeURIComponent(code)+"&date="+encodeURIComponent(date.replace(/-/g,"/"))+"&response=json";
  try{const rows=parseTpex(await getJson(url,"https://www.tpex.org.tw/",ttl,diagnostics));if(!rows.length)await dropMonthCache(url);return rows;}
  catch(e){diagnostics.errors.push("TPEx "+date+": "+e.message);return [];}
}
async function fetchMonths(code,months,market,diagnostics){
  const all=[];
  for(let i=0;i<months.length;i+=BATCH_SIZE){
    const batch=months.slice(i,i+BATCH_SIZE);
    const rows=await Promise.all(batch.map((date,j)=>fetchMonth(code,date,market,diagnostics,i+j)));
    rows.forEach(x=>all.push(...x));
  }
  return all;
}
function uniqueRows(rows){
  const m=new Map();
  for(const r of rows)if(validRow(r))m.set(r.date,r);
  return [...m.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export default {
 async fetch(request) {
  const origin=request.headers.get("Origin")||"";
  if(origin&&origin!==ALLOWED_ORIGIN)return json({error:"不允許的網站來源。",error_code:"CORS_DENIED"},403);
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{
    "Access-Control-Allow-Origin":ALLOWED_ORIGIN,"Access-Control-Allow-Methods":"GET, OPTIONS",
    "Access-Control-Allow-Headers":"Content-Type","Vary":"Origin"
  }});
  const url=new URL(request.url);
  if(url.pathname!=="/api/history"||request.method!=="GET")return json({error:"找不到 API 路徑。",error_code:"NOT_FOUND"},404);
  const code=(url.searchParams.get("code")||"").trim();
  if(!/^\d{4,6}$/.test(code))return json({error:"股票代號格式錯誤。",error_code:"INVALID_CODE"},400);
  // 36 months is ample for >=60 daily bars while staying below the Worker subrequest ceiling.
   const requestedMonths=Number(url.searchParams.get("months")||36),monthsCount=Number.isFinite(requestedMonths)?Math.max(3,Math.min(36,requestedMonths)):36;
  const months=monthsBack(monthsCount),cache=globalThis.caches?.default;
  const cacheKey=new Request(url.origin+url.pathname+"?code="+encodeURIComponent(code)+"&months="+monthsCount,{method:"GET"});
  if(cache){
    try{const hit=await cache.match(cacheKey);if(hit)return hit;}catch(_){}
  }
  const diagnostics={upstreamRequests:0,monthCacheHits:0,upstreamErrors:[],errors:[]};
  try{
    let selected="",probeRows={TWSE:[],TPEx:[]};
    // Probe one recent month on both exchanges. If both are empty, probe one more month.
    // Never download the full history from both exchanges: that duplicates requests and
    // can exceed Cloudflare's per-invocation subrequest limit.
    const firstMonth=months.slice(0,1);
    const probes=await Promise.all([
      fetchMonths(code,firstMonth,"TWSE",diagnostics),
      fetchMonths(code,firstMonth,"TPEx",diagnostics)
    ]);
    probeRows.TWSE=probes[0];probeRows.TPEx=probes[1];
    if(!probeRows.TWSE.length&&!probeRows.TPEx.length&&months.length>1){
      const secondMonth=months.slice(1,2);
      const more=await Promise.all([
        fetchMonths(code,secondMonth,"TWSE",diagnostics),
        fetchMonths(code,secondMonth,"TPEx",diagnostics)
      ]);
      probeRows.TWSE=more[0];probeRows.TPEx=more[1];
    }
    if(probeRows.TWSE.length||probeRows.TPEx.length){
      selected=probeRows.TWSE.length>=probeRows.TPEx.length?"TWSE":"TPEx";
    }
    if(!selected)return json({error:"上市與上櫃官方來源近期月份均未取得有效日線。",error_code:"SOURCE_UNAVAILABLE",code,months_requested:monthsCount,diagnostics},502);
    // Fetch one exchange only; max 36 monthly requests + at most 4 probes.
    const rows=await fetchMonths(code,months,selected,diagnostics);
    const result=uniqueRows(rows).slice(-1300);
    if(result.length<MIN_ROWS)return json({error:"官方來源僅取得 "+result.length+" 筆有效日 K；本分析至少需要60筆，請確認股票歷史長度或來源狀態。",error_code:"INSUFFICIENT_HISTORY",code,market:selected,rows_available:result.length,months_requested:monthsCount,diagnostics},404);
    const market=selected==="TWSE"?"TWSE 上市":"TPEx 上櫃";
    const payload={code,market,source:market+" 官方月行情 API",adjusted:false,adjustment_note:"官方月行情原始價格；尚未完成除權息還原。",months_requested:monthsCount,row_count:result.length,latest_date:result.at(-1)?.date,rows:result,diagnostics};
    const response=json(payload,200,"public, max-age=900");
    if(cache){try{await cache.put(cacheKey,response.clone());}catch(_){}}
    return response;
  }catch(e){
    return json({error:e.message||"歷史行情服務暫時異常。",error_code:"WORKER_ERROR",code,months_requested:monthsCount,diagnostics},502);
  }
 }
};
