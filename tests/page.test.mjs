import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const html=await readFile(join(root,"index.html"),"utf8");
test("page JavaScript parses",()=>{
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  assert.ok(scripts.length>0);
  for(const script of scripts)new vm.Script(script);
});
test("page 2 requires 60 bars and validates rows before indicators",()=>{
  assert.match(html,/const MIN_BARS=60/);
  assert.match(html,/for\(const z of payload\.rows\)/);
  assert.match(html,/error_code/);
});
