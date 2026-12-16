// Static mode for the EDA viewer (GitHub Pages or any static host).
// The page calls /api/... as it does with the Python server; this script answers those calls in the
// browser from the files eda_static.py exported to data/. Searches, filters, equivalents, company
// directories and comparisons are computed here from data/index.json; everything else is a
// pre-computed file. Anything that needs the server (editing, live look-ups, chemistry search)
// answers with a short explanation instead.
(function(){
"use strict";
const DATA = "../data/";  // the viewer lives in app/, the exported data next to it in data/
const DRUG_SHARD = 200, ING_SHARDS = 512, COMPANY_SHARDS = 256, GROUP_SHARDS = 64;
const realFetch = window.fetch.bind(window);
const files = new Map();
function load(path){
  if(!files.has(path)) files.set(path, realFetch(DATA + path).then(r => {
    if(!r.ok) throw new Error(r.status === 404 ? "not found" : "HTTP " + r.status);
    return r.json();
  }).catch(e => { files.delete(path); throw e; }));
  return files.get(path);
}
function shard(s, n){  // FNV-1a over UTF-16 code units; same as shard() in eda_static.py
  let h = 0x811c9dc5;
  for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h % n;
}
const companyKey = name => String(name || "").toLowerCase().replace(/&/g, " and ")
  .replace(/\bcompany\b/g, "co").replace(/[^0-9a-z؀-ۿ]+/g, "");
const like = (hay, q) => hay != null && String(hay).toLowerCase().includes(q.toLowerCase());
const nocase = s => String(s ?? "").toLowerCase();
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ATC_LEVELS = [1, 3, 4, 5, 7];
const ATC_L1 = {A: "Alimentary tract and metabolism", B: "Blood and blood forming organs", C: "Cardiovascular system",
  D: "Dermatologicals", G: "Genito-urinary system and sex hormones", H: "Systemic hormonal preparations (excl. sex hormones and insulins)",
  J: "Anti-infectives for systemic use", L: "Antineoplastic and immunomodulating agents", M: "Musculo-skeletal system",
  N: "Nervous system", P: "Antiparasitic products, insecticides and repellents", R: "Respiratory system", S: "Sensory organs", V: "Various"};
const TREAT_SECTIONS = ["Drug Indication", "Therapeutic Uses", "MeSH Pharmacological Classification"];

// ------------------------------------------------------------------ the product table (data/index.json)
let DB = null, DB_READY = false;
function db(){
  return DB || (DB = load("index.json").then(x => {
    const c = x.cols, d = x.dicts, n = c.t.length, at = (dict, i) => i < 0 ? null : d[dict][i];
    const ings = x.ings.map(([key, title, kind, eml, matched, atc, names, ctitle]) =>
      ({key, title, kind, eml: !!eml, matched: !!matched, atc, names, ctitle, drugs: []}));
    const byKey = new Map(ings.map(i => [i.key, i]));
    const rows = new Array(n);
    let id = 0;
    for(let i = 0; i < n; i++){
      id += c.id[i];
      const type = at("type", c.t[i]), lv = c.lv[i];
      let list;
      if(Array.isArray(lv)){
        const lay = x.layout[type];
        list = {[lay[0]]: lv[0], [lay[1]]: lv[1], [lay[2]]: at("lapp", lv[2]) ?? "", [lay[3]]: at("lform", lv[3]) ?? ""};
      } else list = lv;
      const co = c.co[i] < 0 ? null : x.companies[c.co[i]], mf = c.mf[i] < 0 ? null : x.mfrs[c.mf[i]];
      const r = {
        drug_id: id, drug_type: type, err: !!c.err[i], has_detail: !!c.hd[i], list,
        trade_name: c.tn[i] ?? (Array.isArray(lv) ? lv[0] : null),
        company: co ? co[1] : null, company_key: co ? co[0] : null, company_group: co ? co[2] : null,
        company_raw: c.cr[i] >= 0 ? d.raw[c.cr[i]] : (co ? co[1] : null), spellings: co ? co[3] : "",
        form: at("form", c.fm[i]), license: at("license", c.li[i]), marketing: at("marketing", c.mk[i]),
        min_price: c.pr[i], manufacturer: mf ? mf[1] : null, mfr_key: mf ? mf[0] : null, mfr_group: mf ? mf[2] : null,
        mfr_country: at("country", c.mc[i]), origin: at("origin", c.or[i]), storage_cat: at("storage", c.sc[i]),
        shelf_months: c.sh[i], route: at("route", c.ro[i]), reg_no: c.rg[i], pop: c.pop[i] || null,
        species: c.sp[i].map(s => d.species[s]), aware: at("aware", c.aw[i]),
        withdrawn: !!(c.fl[i] & 1), controlled: !!(c.fl[i] & 2),
        ings: c.ig[i].map(([k, s]) => [ings[k], s]),
      };
      for(const [g] of r.ings) if(g.drugs[g.drugs.length - 1] !== r) g.drugs.push(r);  // once, even if listed twice
      r.i = i;  // position in the search-text array
      rows[i] = r;
    }
    const byId = new Map(rows.map(r => [r.drug_id, r]));
    const mfrCountry = new Map(x.mfrs.map(m => [m[0], m[3]]));
    DB_READY = true;
    return {x, rows, byId, ings, byKey, mfrCountry};
  }));
}
const ingsOf = r => r.ings.map(([g, s]) => ({key: g.key, title: g.title, strength: s}));
// the facts row the server sends for product tables, with its ingredients
const productRow = r => ({drug_id: r.drug_id, drug_type: r.drug_type, trade_name: r.trade_name, company: r.company,
  company_key: r.company_key, company_group: r.company_group, form: r.form, route: r.route, reg_no: r.reg_no,
  license: r.license, marketing: r.marketing, min_price: r.min_price, manufacturer: r.manufacturer,
  mfr_country: r.mfr_country, origin: r.origin, storage_cat: r.storage_cat, shelf_months: r.shelf_months,
  pop: r.pop, species: r.species.join("; ") || null, ingredients: ingsOf(r)});
const rank = (a, b) =>  // valid licences first, then cheapest, then name
  cmp(a.license !== "Valid", b.license !== "Valid") || cmp(a.min_price == null, b.min_price == null)
  || (a.min_price || 0) - (b.min_price || 0) || cmp(nocase(a.trade_name), nocase(b.trade_name));
const byName = (a, b) => cmp(nocase(a.trade_name), nocase(b.trade_name));
const hasAtc = (r, code) => r.ings.some(([g]) => g.atc.some(a => a.startsWith(code)));
const isEml = r => r.ings.some(([g]) => g.eml);

// ------------------------------------------------------------------ drug list (same filters as build_where)
// the lower-case search text of every product, built once (in idle time right after the data loads)
let HAY = null;
function haystack(D){
  if(!HAY) HAY = D.rows.map(r => [r.trade_name, ...Object.values(r.list), r.company, r.company_raw, r.company_group,
    r.manufacturer, r.reg_no, ...r.ings.map(([g]) => g.title), ...r.ings.flatMap(([g]) => g.names.map(n => n[0]))]
    .filter(Boolean).join("\n").toLowerCase());
  return HAY;
}
async function treatKeys(q){ return new Set((await apiTreats(q)).rows.map(r => r.key)); }
// Filters that follow the results: each dropdown lists only values found among the products that match
// every OTHER filter, with counts. FACETS maps a list parameter to how to read that value from a product.
const FACETS = {type: r => r.drug_type, form: r => r.form, license: r => r.license, marketing: r => r.marketing,
  group: r => r.company_group, country: r => r.mfr_country, origin: r => r.origin, storage: r => r.storage_cat,
  species: r => r.species};
// LAST: rows matching the previous text search (only the text), so typing on ("para" -> "parac") scans just those;
// DONE: the previous full result, so paging through it doesn't search again
let LAST = null, DONE = null;
async function filterRows(p){
  const D = await db();
  const full = new URLSearchParams(p); full.delete("page");
  const fullKey = full.toString();
  if(DONE && DONE.key === fullKey) return {D, rows: DONE.rows, facets: DONE.facets};
  const q = (p.get("q") || "").trim(), ql = q.toLowerCase();
  let text = null, base = D.rows;
  if(q && q.length < 3){
    const qu = q.toUpperCase();
    text = r => nocase(r.trade_name).startsWith(ql) || nocase(r.company).startsWith(ql)
      || r.ings.some(([g]) => g.names.some(n => n[0].toUpperCase().startsWith(qu)));
  } else if(q){
    const H = haystack(D);
    text = r => H[r.i].includes(ql);
    if(LAST && LAST.q.length >= 3 && ql.startsWith(LAST.q)) base = LAST.rows;
  }
  // filters with a dropdown (named, so each one's own choice can be left out of its own counts) ...
  const named = [];
  const type = p.get("type");
  if(type) named.push(["type", type === "medicines" ? r => r.drug_type !== "cosmetics" : r => r.drug_type === type]);
  for(const col of ["form", "license", "marketing"]){ const v = p.get(col); if(v) named.push([col, r => r[col] === v]); }
  for(const [col, key] of [["company_group", "group"], ["mfr_country", "country"], ["origin", "origin"], ["storage_cat", "storage"]]){
    const v = p.get(key); if(v) named.push([key, r => r[col] === v]);
  }
  if(p.get("species")){ const s = p.get("species"); named.push(["species", r => r.species.includes(s)]); }
  // ... and the rest
  const tests = [];
  if(p.get("status") === "errors") tests.push(r => r.err);
  else if(p.get("status") === "details") tests.push(r => r.has_detail);
  const company = (p.get("company") || "").trim();
  if(company) tests.push(r => like(r.company, company) || like(r.company_raw, company) || like(r.spellings, company) || like(r.company_group, company));
  if(p.get("mfr")){ const k = companyKey(p.get("mfr")); tests.push(r => r.mfr_key === k); }
  if(p.get("ckey")){ const k = p.get("ckey"); tests.push(r => r.company_key === k); }
  if(p.get("aware")){ const a = p.get("aware"); tests.push(r => r.aware && (a === "any" || a === r.aware)); }
  if(p.get("flag") === "withdrawn") tests.push(r => r.withdrawn);
  if(p.get("flag") === "controlled") tests.push(r => r.controlled);
  if(p.get("pop")){ const g = p.get("pop"); tests.push(r => (";" + (r.pop || "") + ";").includes(";" + g + ";")); }
  if(p.get("eml") === "1") tests.push(isEml);
  if(p.get("treats")){ const ks = await treatKeys(p.get("treats")); tests.push(r => r.ings.some(([g]) => ks.has(g.key))); }
  if(p.get("price") === "1") tests.push(r => r.min_price != null);
  if(p.get("ings")){
    const want = p.get("ings").split(",").filter(Boolean);
    tests.push(r => want.every(k => r.ings.some(([g]) => g.key === k)));
    if(p.get("only") === "1") tests.push(r => { const ks = new Set(r.ings.map(([g]) => g.key)); return ks.size === new Set(want).size && want.every(k => ks.has(k)); });
  }
  if(p.get("atc")){ const code = p.get("atc").toUpperCase(); tests.push(r => hasAtc(r, code)); }
  // one pass: a product failing no dropdown filter counts for every dropdown; one failing exactly one
  // dropdown filter counts only for that dropdown (it would appear if that choice were changed)
  const counts = Object.fromEntries(Object.keys(FACETS).map(k => [k, new Map()]));
  const add = (k, r) => { const v = FACETS[k](r), m = counts[k];
    for(const x of Array.isArray(v) ? v : [v]) if(x != null && x !== "") m.set(x, (m.get(x) || 0) + 1); };
  const keys = Object.keys(FACETS), textRows = [], found = [];
  for(const r of base){
    if(text && !text(r)) continue;
    textRows.push(r);
    if(!tests.every(t => t(r))) continue;
    let miss = null, misses = 0;
    for(const [k, t] of named) if(!t(r)){ miss = k; if(++misses > 1) break; }
    if(misses === 0){ found.push(r); for(const k of keys) add(k, r); }
    else if(misses === 1) add(miss, r);
  }
  LAST = q.length >= 3 ? {q: ql, rows: textRows} : null;
  const facets = Object.fromEntries(keys.map(k => [k, [...counts[k]].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))]));
  let rows = found;
  const sort = p.get("sort") || "";
  if(sort) rows = rows.slice();
  const price = (a, b, dir) => cmp(a.min_price == null, b.min_price == null) || dir * ((a.min_price || 0) - (b.min_price || 0)) || a.drug_id - b.drug_id;
  if(sort === "name") rows.sort((a, b) => byName(a, b) || a.drug_id - b.drug_id);
  else if(sort === "price") rows.sort((a, b) => price(a, b, 1));
  else if(sort === "price_desc") rows.sort((a, b) => price(a, b, -1));
  else if(sort === "company") rows.sort((a, b) => cmp(nocase(a.company), nocase(b.company)) || byName(a, b));
  // a number typed on its own: the product with exactly that registration number comes first
  if(!sort && /^\d+$/.test(q)){
    const exact = rows.filter(r => String(r.reg_no ?? "").trim() === q);
    if(exact.length) rows = exact.concat(rows.filter(r => String(r.reg_no ?? "").trim() !== q));
  }
  DONE = {key: fullKey, rows, facets};
  return {D, rows, facets};
}
// ------------------------------------------------------------------ "did you mean" (as api_suggest() in eda_viewer.py)
// trade names cut before the first number ("Augmentin 1g" -> "Augmentin") and ingredient names, found by shared
// trigrams, then ranked by edit distance
let SUGG = null;
const grams = s => { s = `  ${s.toLowerCase()} `; const g = new Set(); for(let i = 0; i < s.length - 2; i++) g.add(s.slice(i, i + 3)); return g; };
function editDistance(a, b){
  let prev = Array.from({length: b.length + 1}, (_, j) => j);
  for(let i = 1; i <= a.length; i++){
    const cur = [i];
    for(let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
async function apiSuggest(q){
  q = q.trim();
  if(q.length < 3 || !DB_READY) return {rows: []};
  const D = await db();
  if(!SUGG){
    const names = new Map();
    for(const r of D.rows){
      const n = String(r.trade_name || "").trim(); if(!n) continue;
      const base = n.split(/\s+\d/)[0].trim() || n, k = base.toLowerCase(), had = names.get(k);
      names.set(k, {name: base, kind: "product", count: (had && had.kind === "product" ? had.count : 0) + 1, key: null});
    }
    for(const g of D.ings) if(g.title && g.drugs.length)
      names.set(g.title.toLowerCase(), {name: g.title, kind: "ingredient", count: g.drugs.length, key: g.key});
    const list = [...names.values()], index = new Map();
    list.forEach((x, i) => { for(const g of grams(x.name)){ let a = index.get(g); if(!a) index.set(g, a = []); a.push(i); } });
    SUGG = {list, index};
  }
  const score = new Map();
  for(const g of grams(q)){
    const hits = SUGG.index.get(g) || [];
    if(hits.length > 5000) continue;  // very common trigram: not useful
    for(const i of hits) score.set(i, (score.get(i) || 0) + 1);
  }
  const ql = q.toLowerCase();
  const rows = [...score].sort((a, b) => b[1] - a[1]).slice(0, 400).map(([i]) => {
    const x = SUGG.list[i], n = x.name.toLowerCase();
    return {...x, score: 1 - editDistance(ql, n) / Math.max(ql.length, n.length)};
  }).filter(x => x.score >= 0.72 && x.name.toLowerCase() !== ql)
    .sort((a, b) => b.score - a.score || b.count - a.count).slice(0, 6)
    .map(x => ({...x, score: Math.round(x.score * 100) / 100}));
  return {rows};
}

async function apiList(p){
  if(!DB_READY){
    // the product table is still loading: the plain first page comes from a small file, anything else waits
    const keys = [...p.keys()].filter(k => k !== "page" && p.get(k));
    if(!keys.length && !+(p.get("page") || 0)){ const f = await load("first.json").catch(() => null); if(f) return f; }
    const info = document.getElementById("pinfo");
    if(info) info.textContent = "Loading the product list for searching (only on your first visit)…";
  }
  const {D, rows, facets} = await filterRows(p);
  const size = D.x.page_size, page = Math.max(0, +(p.get("page") || 0));
  return {total: rows.length, page, page_size: size, also: [], facets,
          rows: rows.slice(page * size, (page + 1) * size).map(r => ({id: r.drug_id, type: r.drug_type, err: r.err, price: r.min_price, list: r.list}))};
}
async function exportCsv(p){
  const {rows} = await filterRows(p);
  const cols = ["ID", "Type", "Trade name", "Company", "Corporate group", "Dosage form", "Route", "Registration no",
    "License status", "Marketing status", "Manufacturer", "Manufacturer country", "Storage", "Shelf life (months)", "Active ingredients"];
  const q = v => v == null ? "" : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const lines = [cols.join(",")].concat(rows.map(r => [r.drug_id, r.drug_type, r.trade_name, r.company, r.company_group, r.form,
    r.route, r.reg_no, r.license, r.marketing, r.manufacturer, r.mfr_country, r.storage_cat, r.shelf_months,
    r.ings.map(([g, s]) => g.title + (s ? " " + s : "")).join(" + ")].map(q).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], {type: "text/csv;charset=utf-8"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "eda_drugs_export.csv";
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ------------------------------------------------------------------ equivalents, ingredients, companies
// plain, coated and film-coated tablets and caplets count as one dosage form (form_family() in eda_viewer.py)
const formFamily = f => { f = nocase(f).trim().replace(/\s+/g, " ");
  return /^(?:(?:film|sugar)?[\s-]*coated\s+)?(?:tablets?|caplets?|tab\.?)$/.test(f) ? "tablet" : f; };
// Strengths compared by amount, not spelling ("120 mg/5ml" == "2.4 gm/100ml" == "24 mg/ml", "1 gm" == "1000 mg");
// 0 or no strength is unknown and never "the same". Same rules as strength_key() in eda_viewer.py.
const S_MASS = {mg: 1, g: 1000, gm: 1000, gram: 1000, kg: 1e6, mcg: 1e-3, ug: 1e-3, "µg": 1e-3, iu: 1, miu: 1e6};
const S_PER_VOL = {ml: 1, l: 1000, cc: 1}, S_PER_MASS = {g: 1, gm: 1, gram: 1, mg: 1e-3, kg: 1000};
const S_PER_UNIT = new Set(["tab", "tablet", "tabs", "cap", "caps", "capsule"]);
const sNum = x => x.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
function strengthKey(s){
  let t = String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  t = t.replace(/\s*\/\s*/g, "/").replace(/(?<!\d)\.|\.(?!\d)/g, "");  // keep decimal points, drop the dots in "i.u."
  if(!/\d/.test(t) || /^0+(\.0+)?(?![\d.])/.test(t)) return null;
  let m = t.match(/^(\d+(?:\.\d+)?)\s*%\s*(w\/v|w\/w)?$/);
  if(m){ const v = +m[1], kind = m[2]; return kind ? sNum(v * 10) + (kind === "w/v" ? " mg/ml" : " mg/g") : sNum(v) + " %"; }
  m = t.match(/^(\d+(?:\.\d+)?)\s*([a-zµ]+)(?:\/(\d+(?:\.\d+)?)?\s*([a-z]+))?$/);
  if(!m) return t;
  let v = +m[1], unit = m[2], du = m[4];
  if(unit in S_MASS){ v *= S_MASS[unit]; unit = unit === "iu" || unit === "miu" ? "iu" : "mg"; }
  if(du){
    const d = m[3] ? +m[3] : 1;
    if(du in S_PER_VOL){ v /= d * S_PER_VOL[du]; du = "ml"; }
    else if(du in S_PER_MASS){ v /= d * S_PER_MASS[du]; du = "g"; }
    else if(S_PER_UNIT.has(du)){ v /= d; du = null; }
    else v /= d;
  }
  return sNum(v) + " " + unit + (du ? "/" + du : "");
}
// equivalents never cross from medicines for people to veterinary products, biocides or cosmetics
const audience = t => ["veterinary", "biocides", "cosmetics"].includes(nocase(t)) ? nocase(t) : "people";
async function apiEquivalents(id){
  const D = await db(), me = D.byId.get(id);
  if(!me || !me.ings.length) return {groups: [], note: "This product has no active-ingredient list, so equivalents can't be matched."};
  const sig = r => [...new Set(r.ings.map(([g, s]) => g.key + "\u0001" + strengthKey(s)))].sort().join("\u0002");
  const keys = new Set(me.ings.map(([g]) => g.key)), mySig = sig(me), form = formFamily(me.form);
  const known = me.ings.every(([, s]) => strengthKey(s) !== null), mine = audience(me.drug_type);
  const smallest = me.ings.map(([g]) => g).reduce((a, b) => a.drugs.length <= b.drugs.length ? a : b);
  const same = [], other = [];
  for(const r of smallest.drugs){
    if(r === me || audience(r.drug_type) !== mine) continue;
    const ks = new Set(r.ings.map(([g]) => g.key));
    if(ks.size !== keys.size || [...keys].some(k => !ks.has(k))) continue;
    (known && sig(r) === mySig ? same : other).push(r);
  }
  const g1 = same.filter(r => formFamily(r.form) === form).map(productRow).sort(rank);
  const g2 = same.filter(r => formFamily(r.form) !== form).map(productRow).sort(rank);
  const g3 = other.map(productRow).sort(rank);
  return {ingredients: ingsOf(me), price: me.min_price, unknown_strength: !known,
    groups: [{title: "Same active ingredients, strength and dosage form", rows: g1.slice(0, 300), total: g1.length},
             {title: "Same active ingredients and strength, other dosage forms", rows: g2.slice(0, 300), total: g2.length},
             {title: "Same active ingredients, other strengths", rows: g3.slice(0, 300), total: g3.length}]};
}
async function ingredientPage(key){
  const [D, sh] = await Promise.all([db(), load(`ing/${shard(key, ING_SHARDS)}.json`)]);
  const d = sh[key], g = D.byKey.get(key);
  if(!d || !g) return null;
  return {...d, products: g.drugs.map(productRow).sort(rank)};
}
async function apiIngredients(q){
  const D = await db(), qu = q.trim().toUpperCase();
  const out = D.ings.filter(g => !qu || g.title.toUpperCase().includes(qu) || g.names.some(n => n[0].toUpperCase().includes(qu)))
    .map(g => ({key: g.key, title: g.title, count: g.drugs.length, kind: g.kind, matched: g.matched}));
  out.sort((a, b) => cmp(!!qu && !a.title.toUpperCase().startsWith(qu), !!qu && !b.title.toUpperCase().startsWith(qu)) || b.count - a.count);
  return {total: out.length, rows: out.slice(0, 150)};
}
async function apiCompanies(q, by, type, origin){
  const D = await db();
  q = q.trim();
  const base = D.rows.filter(r => (!type || (type === "medicines" ? r.drug_type !== "cosmetics" : r.drug_type === type))
    && (!(origin === "Imported" || origin === "Made in Egypt") || r.origin === origin));
  const groups = new Map(), add = (k, r, init) => { let e = groups.get(k); if(!e){ e = init(); groups.set(k, e); } e.n++; e.imported += r.origin === "Imported"; return e; };
  const max = (a, b) => b == null ? a : a == null || b > a ? b : a;
  if(by === "group"){
    for(const r of base) if(r.company_group && like(r.company_group, q)){
      const e = add(r.company_group, r, () => ({name: r.company_group, n: 0, members: new Set(), imported: 0}));
      e.members.add(r.company_key);
    }
    const rows = [...groups.values()].map(e => ({...e, members: e.members.size})).sort((a, b) => b.n - a.n);
    return {total: rows.length, rows};
  }
  if(by === "manufacturer"){
    for(const r of base) if(r.mfr_key && like(r.manufacturer, q)){
      const e = add(r.mfr_key, r, () => ({key: r.mfr_key, name: null, grp: null, n: 0, imported: 0, country: D.mfrCountry.get(r.mfr_key) ?? null}));
      e.name = max(e.name, r.manufacturer); e.grp = max(e.grp, r.mfr_group);
    }
  } else {
    for(const r of base) if(r.company_key && (like(r.company, q) || like(r.company_raw, q) || like(r.company_group, q))){
      const e = add(r.company_key, r, () => ({key: r.company_key, name: null, grp: null, n: 0, imported: 0}));
      e.name = max(e.name, r.company); e.grp = max(e.grp, r.company_group);
    }
  }
  const rows = [...groups.values()].sort((a, b) => b.n - a.n);
  return {total: rows.length, rows: rows.slice(0, 200), products: base.length, imported: base.filter(r => r.origin === "Imported").length};
}
async function companyPage(name, role){
  const k = companyKey(name);
  const [D, sh] = await Promise.all([db(), load(`company-${role}/${shard(k, COMPANY_SHARDS)}.json`)]);
  const d = sh[k];
  if(!d) return null;
  const col = role === "manufacturer" ? "mfr_key" : "company_key";
  return {...d, products: D.rows.filter(r => r[col] === k).map(productRow).sort(byName)};
}
async function groupPage(name){
  const [D, sh] = await Promise.all([db(), load(`company-group/${shard(name, GROUP_SHARDS)}.json`)]);
  const d = sh[name];
  if(!d) return null;
  return {...d, products: D.rows.filter(r => r.company_group === name).map(productRow).sort(byName)};
}

// ------------------------------------------------------------------ what it treats
// Phrases indication texts use interchangeably; a copy of clinical_data.TERM_SYNONYMS (change both)
const TERM_SYNONYMS = [
  ["prostatic hyperplasia", "prostatic hypertrophy", "prostatic enlargement", "enlarged prostate"],
];
function termVariants(q){
  const ql = q.trim().toLowerCase(), out = [ql];
  for(const group of TERM_SYNONYMS) for(const a of group)
    if(ql.includes(a)) for(const b of group) if(b !== a) out.push(ql.replace(a, b));
  return [...new Set(out)];
}
async function apiTreats(q){
  q = q.trim();
  if(q.length < 3) return {rows: [], products: 0, note: "Type at least 3 letters."};
  const [D, texts] = await Promise.all([db(), load("treats.json")]);
  const terms = termVariants(q), hits = new Map();
  for(const [cid, section, text, source] of texts){
    const low = text.toLowerCase();
    let i = -1, t = "";
    for(const x of terms){ i = low.indexOf(x); if(i >= 0){ t = x; break; } }
    if(i < 0) continue;
    const k = "cid:" + cid, g = D.byKey.get(k);
    if(!g) continue;
    let h = hits.get(k);
    if(!h) hits.set(k, h = {key: k, title: g.title, count: g.drugs.length, eml: g.eml, snippet: null, source: null, source_section: null, sections: new Set()});
    h.sections.add(section);
    if(!h.snippet || (section === "Drug Indication" && h.source_section !== "Drug Indication")){
      const a = Math.max(0, i - 120);
      h.snippet = (a ? "…" : "") + text.slice(a, i + t.length + 160) + (i + t.length + 160 < text.length ? "…" : "");
      h.source = source; h.source_section = section; h.matched = text.slice(i, i + t.length);
    }
  }
  const out = [...hits.values()].sort((a, b) => cmp(!a.sections.has("Drug Indication"), !b.sections.has("Drug Indication")) || b.count - a.count);
  const prods = new Set();
  for(const h of out){ h.sections = [...h.sections].sort(); for(const r of D.byKey.get(h.key).drugs) prods.add(r.drug_id); }
  return {rows: out, products: prods.size};
}

// ------------------------------------------------------------------ products and comparison
const drugRecord = async id => (await load(`drug/${Math.floor(id / DRUG_SHARD)}.json`))[String(id)] || null;
function namePatterns(g, ctitle){
  const names = new Set([g.title, ctitle || g.ctitle || ""]);
  for(const [raw] of g.names) names.add(raw.replace(/\s*\(.*?\)|\b(hydrochloride|hcl|sodium|potassium|sulfate|sulphate|trihydrate|monohydrate|dihydrate|anhydrous|calcium|maleate|tartrate|citrate)\b/gi, ""));
  return [...names].map(n => n.trim().toLowerCase()).filter(n => n.length >= 4);
}
async function interactions(D, keys){
  keys = [...new Set(keys)].filter(k => k.startsWith("cid:"));
  const pages = await Promise.all(keys.map(k => ingredientPage(k).catch(() => null)));
  const out = [], esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  keys.forEach((a, ia) => {
    const texts = ((pages[ia] && pages[ia].safety) || []).filter(s => s.section === "Interactions").flatMap(s => s.items);
    keys.forEach(b => {
      if(a === b) return;
      const gb = D.byKey.get(b); if(!gb) return;
      const ib = keys.indexOf(b), pats = namePatterns(gb, pages[ib] && pages[ib].compound && pages[ib].compound.title);
      for(const t of texts){
        const low = t.text.toLowerCase();
        if(pats.some(n => new RegExp("\\b" + esc(n) + "\\b").test(low)))
          out.push({a: D.byKey.get(a).title, a_key: a, b: gb.title, b_key: b, text: t.text, source: t.source});
      }
    });
  });
  return out;
}
async function apiCompare(ids){
  const D = await db(), products = [];
  for(const id of ids.slice(0, 6)){
    const r = D.byId.get(id), rec = await drugRecord(id).catch(() => null);
    if(!r || !rec) continue;
    const tables = (rec.detail && rec.detail.tables) || {};
    products.push({...(rec.facts || productRow(r)), ingredients: ingsOf(r),
      packages: Object.keys(tables).filter(t => t.startsWith("ui_gvPackages")).flatMap(t => tables[t]),
      companies: (rec.companies || []).map(c => ({role: c.role, name: c.name, country: c.country})), eml: isEml(r)});
  }
  return {products, interactions: await interactions(D, products.flatMap(p => p.ingredients.map(i => i.key)))};
}
async function apiClinicalCompare(keysStr){
  const D = await db();
  const keys = keysStr.split(",").map(k => k.trim()).filter(Boolean).slice(0, 4);
  const mols = [];
  const SEC_MAP = {
    "mechanism": ["Mechanism of Action"],
    "pharmacodynamics": ["Pharmacodynamics"],
    "half_life": ["Biological Half-Life"],
    "protein_binding": ["Protein Binding"],
    "adme": ["Absorption, Distribution and Excretion", "Metabolism/Metabolites"],
    "interactions": ["Interactions"],
    "hepatotoxicity": ["Hepatotoxicity", "LiverTox Summary"],
    "pregnancy_lactation": ["Effects During Pregnancy and Lactation"],
    "special_populations": ["Populations at Special Risk"]
  };
  for(const k of keys){
    const g = D.byKey.get(k);
    const page = await ingredientPage(k).catch(() => null);
    if(!g && !page) continue;
    const comp = (page && page.compound) || {};
    const title = (page && page.title) || (g && g.title) || k;
    const allSecs = [...(page && Array.isArray(page.pharm) ? page.pharm : []), ...(page && Array.isArray(page.safety) ? page.safety : [])];
    const secObj = {};
    for(const [targetSec, secNames] of Object.entries(SEC_MAP)){
      const hit = allSecs.find(s => secNames.includes(s.section));
      let txt = null;
      if(hit){
        if(typeof hit.text === "string") txt = hit.text;
        else if(Array.isArray(hit.items) && hit.items.length){
          const it = hit.items.find(x => x && x.text) || hit.items[0];
          txt = (it && it.text) || null;
        }
      }
      secObj[targetSec] = txt;
    }
    if(!secObj.special_populations && page && page.populations && typeof page.populations === "object" && !Array.isArray(page.populations)){
      const popVals = Object.values(page.populations).map(v => v && v.label ? `${v.label} (${v.count} forms)` : null).filter(Boolean);
      if(popVals.length) secObj.special_populations = popVals.join(" • ");
    }
    const drugs = g ? g.drugs : [];
    const forms = [...new Set(drugs.map(r => r.form).filter(Boolean))].slice(0, 5);
    const sample_brands = [...new Set(drugs.map(r => r.trade_name).filter(Boolean))].slice(0, 4);
    mols.push({
      cid: comp.cid || (k.startsWith("cid:") ? +k.slice(4) : null),
      key: k,
      title: comp.title || title,
      atc: comp.atc || ((g && g.atc && g.atc[0]) || null),
      cas: comp.cas || null,
      first_approval: comp.first_approval || null,
      eml: comp.eml != null ? !!comp.eml : (g ? g.eml : false),
      bbw: !!comp.bbw,
      fda_approved: !!comp.fda,
      ema_approved: !!comp.ema,
      sections: secObj,
      egyptian_market: {
        registered_drugs: drugs.length,
        sample_brands: sample_brands,
        dosage_forms: forms
      }
    });
  }
  return {molecules: mols};
}

async function apiClinicalConditions(p){
  const sum = await load("clinical/conditions_summary.json").catch(() => ({total: 0, specialties: [], rows: []}));
  const q = (p.get("q") || "").trim().toLowerCase();
  const spec = (p.get("specialty") || "").trim().toLowerCase(), kind = (p.get("kind") || "").trim();
  let rows = sum.rows || [];
  if(spec){
    rows = rows.filter(r => (r.specialty || "").toLowerCase() === spec);
  }
  if(kind){
    rows = rows.filter(r => r.kind === kind);
  }
  if(q){
    rows = rows.filter(r => 
      (r.title || "").toLowerCase().includes(q) ||
      (r.icd10_code || "").toLowerCase().includes(q) ||
      (r.icd10_name || "").toLowerCase().includes(q) ||
      (r.summary || "").toLowerCase().includes(q)
    );
  }
  const lim = parseInt(p.get("limit") || "50", 10);
  const off = parseInt(p.get("offset") || "0", 10);
  return {
    total: rows.length,
    limit: lim,
    offset: off,
    specialties: sum.specialties || [],
    kinds: sum.kinds || [],
    rows: rows.slice(off, off + lim)
  };
}

async function apiOntologyLookup(codeStr){
  const cwList = await load("clinical/ontology_crosswalks.json").catch(() => []);
  const clean = (codeStr || "").trim().toUpperCase();
  const results = [];
  for(const item of cwList){
    let matchedAxis = null, matchedSystem = null, matchedNode = null;
    for(const [axName, axDict] of Object.entries(item.axes || {})){
      for(const [sysId, codeInfo] of Object.entries(axDict)){
        const target = String(codeInfo.code || "").trim().toUpperCase();
        if(target === clean || (clean.length > 2 && target.includes(clean))){
          matchedAxis = axName;
          matchedSystem = sysId;
          matchedNode = codeInfo;
          break;
        }
      }
      if(matchedAxis) break;
    }
    if(matchedAxis){
      const rels = {};
      for(const [ax, axDict] of Object.entries(item.axes)){
        if(ax !== matchedAxis) rels[ax] = axDict;
      }
      results.push({
        query_code: codeStr,
        identified_system: matchedSystem,
        identified_axis: matchedAxis,
        matched_entry: matchedNode,
        condition_id: item.condition_id,
        condition_name: item.canonical_name,
        specialty: item.specialty,
        cross_axial_relations: rels
      });
    }
  }
  return {found: results.length > 0, results};
}

async function apiOntologySearch(qStr){
  const cwList = await load("clinical/ontology_crosswalks.json").catch(() => []);
  const q = (qStr || "").trim().toLowerCase();
  const matches = [];
  for(const item of cwList){
    let found = false;
    if(!q || (item.canonical_name || "").toLowerCase().includes(q) || (item.specialty || "").toLowerCase().includes(q)){
      found = true;
    }
    const matched_codes = [];
    for(const [axName, axDict] of Object.entries(item.axes || {})){
      for(const [sysId, codeInfo] of Object.entries(axDict)){
        const cVal = String(codeInfo.code || "").toLowerCase();
        const nVal = String(codeInfo.name || "").toLowerCase();
        if(q && (cVal.includes(q) || nVal.includes(q))){
          found = true;
          matched_codes.push({axis: axName, system: sysId, code: codeInfo.code, name: codeInfo.name});
        }
      }
    }
    if(found){
      matches.push({...item, matched_codes});
    }
  }
  return {total: matches.length, query: qStr, results: matches};
}

async function apiServicesReception(p){
  const d = await load("services/reception.json").catch(() => ({
    portal: "reception", title: "EDA Reception", all_total: 0, total: 0, admins: [], rows: []
  }));
  const q = (p.get("q") || "").trim().toLowerCase();
  const admin = (p.get("admin") || "").trim();
  const off = Math.max(0, parseInt(p.get("offset") || "0", 10));
  const lim = Math.max(1, Math.min(parseInt(p.get("limit") || "500", 10), 5000));
  let rows = d.rows || [];
  if(admin) rows = rows.filter(r => r.central_admin === admin);
  if(q) rows = rows.filter(r =>
    (r.form_name || "").toLowerCase().includes(q) ||
    (r.department || "").toLowerCase().includes(q) ||
    (r.central_admin || "").toLowerCase().includes(q) ||
    (r.sheet_id || "").toLowerCase().includes(q)
  );
  return {
    ...d,
    total: rows.length,
    rows: rows.slice(off, off + lim)
  };
}

async function apiServicesBioInspections(p){
  const d = await load("services/bio_inspections.json").catch(() => ({
    portal: "bio_inspections", title: "Biological Inspection", all_total: 0, total: 0, matched_count: 0, countries: [], statuses: [], rows: []
  }));
  const q = (p.get("q") || "").trim().toLowerCase();
  const country = (p.get("country") || "").trim();
  const status = (p.get("status") || "").trim();
  const ckey = (p.get("company_key") || "").trim();
  const off = Math.max(0, parseInt(p.get("offset") || "0", 10));
  const lim = Math.max(1, Math.min(parseInt(p.get("limit") || "500", 10), 5000));
  let rows = d.rows || [];
  if(country) rows = rows.filter(r => r.country === country);
  if(status) rows = rows.filter(r => r.gmp_status === status);
  if(ckey) rows = rows.filter(r => r.matched_company_key === ckey);
  if(q) rows = rows.filter(r =>
    [r.company_name, r.product_name, r.agent, r.serial_no, r.country, r.regulatory_action, r.lead_inspector]
      .some(v => (v || "").toLowerCase().includes(q))
  );
  return {...d, total: rows.length, rows: rows.slice(off, off + lim)};
}

async function apiServicesGcpInspections(p){
  const d = await load("services/gcp_inspections.json").catch(() => ({
    portal: "gcp_inspections", title: "GCP Inspection", all_total: 0, total: 0, matched_sponsors: 0, matched_ings: 0,
    decisions: [], phases: [], imp_types: [], countries: [], rows: []
  }));
  const q = (p.get("q") || "").trim().toLowerCase();
  const decision = (p.get("decision") || "").trim();
  const phase = (p.get("phase") || "").trim();
  const impType = (p.get("imp_type") || "").trim();
  const country = (p.get("country") || "").trim();
  const ckey = (p.get("company_key") || "").trim();
  const ikey = (p.get("ing_key") || "").trim();
  const off = Math.max(0, parseInt(p.get("offset") || "0", 10));
  const lim = Math.max(1, Math.min(parseInt(p.get("limit") || "500", 10), 5000));
  let rows = d.rows || [];
  if(decision) rows = rows.filter(r => r.regulatory_decision === decision);
  if(phase) rows = rows.filter(r => r.study_phase === phase);
  if(impType) rows = rows.filter(r => r.imp_type === impType);
  if(country) rows = rows.filter(r => r.country === country);
  if(ckey) rows = rows.filter(r => r.matched_sponsor_key === ckey);
  if(ikey) rows = rows.filter(r => r.matched_ing_key === ikey);
  if(q) rows = rows.filter(r =>
    [r.study_code, r.sponsor, r.cro, r.imp_name, r.inspected_site, r.regulatory_decision, r.follow_up_activities]
      .some(v => (v || "").toLowerCase().includes(q))
  );
  return {...d, total: rows.length, rows: rows.slice(off, off + lim)};
}

async function apiServicesPharmacies(p){
  const sum = await load("services/pharmacies/summary.json").catch(() => ({
    portal: "pharmacies", title: "Pharmacies Inspection", all_total: 0, total: 0,
    governorates: [], types: [], compliances: [], rows: []
  }));
  const q = (p.get("q") || "").trim().toLowerCase();
  const gov = (p.get("gov") || "").trim();
  const ptype = (p.get("ptype") || "").trim();
  const comp = (p.get("compliance") || "").trim();
  const off = Math.max(0, parseInt(p.get("offset") || "0", 10));
  const lim = Math.max(1, Math.min(parseInt(p.get("limit") || "150", 10), 5000));
  const govs = sum.governorates || [];
  let rows = [];
  if(gov){
    const g = govs.find(x => x.name === gov);
    if(g) rows = await load(`services/pharmacies/${g.idx}.json`).catch(() => []);
  } else if(!q && !ptype && !comp && govs.length){
    // Default overview loads the largest governorate shard immediately so initial view stays lightweight
    rows = await load(`services/pharmacies/${govs[0].idx}.json`).catch(() => []);
  } else if(govs.length){
    const shards = await Promise.all(govs.map(g => load(`services/pharmacies/${g.idx}.json`).catch(() => [])));
    rows = shards.flat();
  }
  if(ptype) rows = rows.filter(r => r.pharmacy_type === ptype);
  if(comp) rows = rows.filter(r => r.compliance === comp);
  if(q) rows = rows.filter(r =>
    [r.pharmacy_name, r.address, r.license_no, r.violation_type, r.governorate]
      .some(v => (v || "").toLowerCase().includes(q))
  );
  return {
    ...sum,
    total: (!gov && !q && !ptype && !comp) ? sum.all_total : rows.length,
    rows: rows.slice(off, off + lim)
  };
}

async function apiServicesSimple(file, p, filterFn){
  const d = await load(file).catch(() => ({all_total: 0, total: 0, rows: []}));
  const off = Math.max(0, parseInt(p.get("offset") || "0", 10));
  const lim = Math.max(1, Math.min(parseInt(p.get("limit") || "500", 10), 5000));
  const rows = (d.rows || []).filter(r => filterFn(r, p));
  return {...d, total: rows.length, rows: rows.slice(off, off + lim)};
}

// ------------------------------------------------------------------ NCBI GEO hybrid client (pre-indexed shards + live CORS E-utilities)
const GEO_REC_SHARDS = 256, COND_SHARDS = 128;
const _ncbiCache = new Map();
let _ncbiChain = Promise.resolve(), _lastNcbi = 0;
function ncbiFetchText(url, timeoutMs = 10000){
  if(_ncbiCache.has(url)) return _ncbiCache.get(url);
  const run = _ncbiChain.then(async () => {
    const gap = 360 - (performance.now() - _lastNcbi);
    if(gap > 0) await new Promise(r => setTimeout(r, gap));
    _lastNcbi = performance.now();
    const ctrl = new AbortController();
    const id = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await realFetch(url, {signal: ctrl.signal});
      if(!r.ok) throw new Error("NCBI HTTP " + r.status);
      return await r.text();
    } finally { clearTimeout(id); }
  });
  _ncbiChain = run.catch(() => {});
  const p = run.catch(e => { _ncbiCache.delete(url); throw e; });
  _ncbiCache.set(url, p);
  return p;
}
const httpsFtp = u => String(u || "").replace(/^ftp:\/\/ftp\.ncbi\.nlm\.nih\.gov\//, "https://ftp.ncbi.nlm.nih.gov/");
function mapGeoSummary(uid, item){
  const acc = String(item.accession || "").toUpperCase();
  const et = String(item.entrytype || acc.slice(0, 3)).toUpperCase();
  return {
    accession: acc, uid: String(uid), entry_type: et, title: item.title || "", summary: item.summary || "",
    overall_design: "", taxon: item.taxon || "", gdstype: item.gdstype || "", gpl: item.gpl || "",
    n_samples: +(item.n_samples || 0), pdat: item.pdat || "", bioproject: item.bioproject || "",
    ftplink: httpsFtp(item.ftplink), geo2r: item.geo2r || "",
    pubmedids: (item.pubmedids || []).map(String),
    samples: (item.samples || []).filter(s => s && s.accession).map(s => ({accession: s.accession, title: s.title || ""})),
    suppl: [], ncbi_url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${acc}`,
    geo2r_url: (item.geo2r === "yes" || et === "GSE") ? `https://www.ncbi.nlm.nih.gov/geo/geo2r/?acc=${acc}` : "",
  };
}
async function liveGeoSearch(term, retmax = 20, retstart = 0){
  const qs = new URLSearchParams({db: "gds", term, retmax, retstart, retmode: "json", tool: "eda_drugs_viewer"});
  const s = JSON.parse(await ncbiFetchText("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?" + qs));
  const res = s.esearchresult || {}, uids = (res.idlist || []).map(String), total = +(res.count || 0);
  if(!uids.length) return {total, rows: []};
  const sm = JSON.parse(await ncbiFetchText("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?" +
    new URLSearchParams({db: "gds", id: uids.join(","), retmode: "json", tool: "eda_drugs_viewer"}))).result || {};
  return {total, rows: uids.map(u => sm[u] && sm[u].accession ? mapGeoSummary(u, sm[u]) : null).filter(Boolean)};
}
async function geoRelatedIngs(title, summary){
  const text = ` ${title} ${summary} `.toLowerCase();
  const D = await db(), hits = [];
  for(const g of D.ings.slice(0, 600)){
    const t = g.title.toLowerCase().trim();
    if(t.length >= 5 && new RegExp("\\b" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(text)){
      hits.push({key: g.key, title: g.title, drug_count: g.drugs.length});
      if(hits.length >= 8) break;
    }
  }
  return hits;
}
async function apiGeoSearch(p){
  const q = (p.get("q") || "").trim(), et = (p.get("type") || "").trim(), org = (p.get("org") || "").trim(), gt = (p.get("gdstype") || "").trim(), pg = Math.max(0, +(p.get("page") || 0));
  if(/^(GSE|GDS|GPL|GSM)\d+$/i.test(q)){
    const rec = await apiGeoRecord(q.toUpperCase());
    return rec && !Array.isArray(rec) ? {total: 1, page: 0, live: true, query: q, rows: [rec]} : {total: 0, page: 0, live: true, query: q, rows: []};
  }
  if(q){
    const parts = [q, et ? `${et.toLowerCase()}[Entry Type]` : "(gse[Entry Type] OR gds[Entry Type])"];
    if(org) parts.push(`"${org}"[Organism]`);
    if(gt) parts.push(`"${gt}"[DataSet Type]`);
    const term = parts.join(" AND ");
    try { const l = await liveGeoSearch(term, 20, pg * 20); return {total: l.total, page: pg, live: true, query: term, rows: l.rows}; }
    catch(e){}
  }
  const br = await load("geo/browse.json").catch(() => null);
  let rows = (br && br.rows) || (await load("geo/summary.json").catch(() => ({featured: []}))).featured || [];
  if(et) rows = rows.filter(r => r.entry_type === et.toUpperCase());
  if(org) rows = rows.filter(r => (r.taxon || "").toLowerCase().includes(org.toLowerCase()));
  if(gt) rows = rows.filter(r => (r.gdstype || "").toLowerCase().includes(gt.toLowerCase()));
  if(q) rows = rows.filter(r => [r.accession, r.title, r.summary].some(v => (v || "").toLowerCase().includes(q.toLowerCase())));
  return {total: rows.length, page: pg, live: false, query: q, rows: rows.slice(pg * 20, (pg + 1) * 20)};
}
async function apiGeoRecord(acc){
  acc = String(acc || "").trim().toUpperCase();
  if(!/^(GSE|GDS|GPL|GSM)\d+$/.test(acc)) return [404, {error: "Invalid accession"}];
  let rec = await load(`geo/recs/${shard(acc, GEO_REC_SHARDS)}.json`).then(m => m[acc]).catch(() => null);
  if(!rec){
    const l = await liveGeoSearch(`${acc}[Accession]`, 1, 0).catch(() => ({rows: []}));
    rec = l.rows[0] || null;
  }
  if(!rec) return [404, {error: "GEO accession not found"}];
  if(!rec.overall_design && /^(GSE|GDS|GSM)/.test(acc)){
    try {
      const txt = await ncbiFetchText(`https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${acc}&targ=self&form=text&view=brief`, 8000);
      const od = [], sup = [];
      for(const ln of txt.split(/\r?\n/)){
        const eq = ln.indexOf("="); if(eq < 0) continue;
        const k = ln.slice(0, eq).trim(), v = ln.slice(eq + 1).trim();
        if(["!Series_overall_design", "!Sample_description", "!Sample_treatment_protocol_ch1"].includes(k) && v) od.push(v);
        else if(k.endsWith("_supplementary_file") && v && v.toUpperCase() !== "NONE") sup.push(httpsFtp(v));
      }
      rec = {...rec, overall_design: od.join("\n") || rec.overall_design, suppl: sup.length ? sup.slice(0, 30) : (rec.suppl || [])};
    } catch(e){}
  }
  rec.related_ingredients = await geoRelatedIngs(rec.title, rec.summary);
  return rec;
}
async function apiGeoEntity(kind, id, live){
  const folder = kind === "condition" ? "cond" : "ing", sh = kind === "condition" ? COND_SHARDS : ING_SHARDS;
  if(!live){
    const hit = await load(`geo/${folder}/${shard(String(id), sh)}.json`).then(m => m[String(id)]).catch(() => null);
    if(hit) return {...hit, cached: true};
  }
  let qt = "";
  if(kind === "ingredient"){
    const D = await db(), g = D.byKey.get(id);
    if(g) qt = g.title;
  } else {
    const c = await load(`clinical/condition/${id}.json`).catch(() => null);
    if(c) qt = c.title;
  }
  if(!qt || qt.length < 4) return {id, key: id, total: 0, query_term: "", cached: false, rows: []};
  const term = kind === "condition" ? `"${qt}"[Title] AND "Homo sapiens"[Organism] AND gse[Entry Type]` : `"${qt}"[Title] AND (gse[Entry Type] OR gds[Entry Type])`;
  const l = await liveGeoSearch(term, 8, 0).catch(() => ({total: 0, rows: []}));
  return {id, key: id, total: l.total, query_term: qt, match_scope: "title", cached: false, rows: l.rows};
}

// ------------------------------------------------------------------ Wave 2 Genomics (ClinPGx + live/cached NCBI Gene & ClinVar)
async function apiGenomicsPgx(p){
  const d = await load("genomics/pgx.json").catch(() => ({ready: false, all_total: 0, total: 0, linked_ingredients: 0, unique_genes: 0, sources: [], genes: [], rows: []}));
  const q = (p.get("q") || "").trim().toLowerCase(), src = p.get("source") || "", kind = p.get("kind") || "", ik = p.get("ing_key") || "", gene = (p.get("gene") || "").toUpperCase();
  const off = Math.max(0, +(p.get("offset") || 0)), lim = Math.max(1, Math.min(+(p.get("limit") || 300), 5000));
  let rows = d.rows || [];
  if(src) rows = rows.filter(r => r.source === src);
  if(kind) rows = rows.filter(r => r.kind === kind);
  if(ik) rows = rows.filter(r => (r.matched_ings || []).some(m => m.key === ik));
  if(gene) rows = rows.filter(r => (r.genes || []).some(g => g.symbol === gene));
  if(q) rows = rows.filter(r => [r.name, r.summary, JSON.stringify(r.chemicals), JSON.stringify(r.genes)].some(v => (v || "").toLowerCase().includes(q)));
  return {...d, total: rows.length, rows: rows.slice(off, off + lim)};
}
async function apiGenomicsGenesList(q){
  const d = await load("genomics/genes.json").catch(() => ({total: 0, rows: []}));
  const ql = (q || "").trim().toLowerCase();
  const rows = (d.rows || []).filter(r => !ql || [r.symbol, r.nomenclature_name, r.aliases, r.summary].some(v => (v || "").toLowerCase().includes(ql)));
  return {total: rows.length, rows};
}
async function liveNcbiGene(sym){
  const qs = new URLSearchParams({db: "gene", term: `${sym}[Sym] AND "Homo sapiens"[Organism]`, retmax: 2, retmode: "json", tool: "eda_drugs_viewer"});
  const s = JSON.parse(await ncbiFetchText("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?" + qs));
  const uid = (s.esearchresult && s.esearchresult.idlist && s.esearchresult.idlist[0]);
  if(!uid) return null;
  const sm = JSON.parse(await ncbiFetchText("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?" + new URLSearchParams({db: "gene", id: uid, retmode: "json"}))).result[uid];
  if(!sm) return null;
  return {symbol: String(sm.nomenclaturesymbol || sm.name || sym).toUpperCase(), uid: String(uid), name: sm.name || sym,
    nomenclature_name: sm.nomenclaturename || sm.description || "", chromosome: sm.chromosome || "",
    map_location: sm.maplocation || "", summary: sm.summary || "", aliases: sm.otheraliases || "",
    mim: (sm.mim || []).join("; "), ncbi_url: `https://www.ncbi.nlm.nih.gov/gene/${uid}`};
}
async function apiGenomicsGene(sym){
  sym = String(sym || "").trim().toUpperCase();
  if(!sym) return [404, {error: "Missing gene symbol"}];
  const d = await load("genomics/genes.json").catch(() => ({rows: []}));
  let g = (d.rows || []).find(r => r.symbol === sym);
  if(g) g = {...g, ncbi_url: `https://www.ncbi.nlm.nih.gov/gene/${g.uid}`};
  else g = await liveNcbiGene(sym).catch(() => null);
  if(!g) return [404, {error: "Gene not found"}];
  const [pgx, cv] = await Promise.all([apiGenomicsPgx(new URLSearchParams({gene: sym, limit: 100})), apiGenomicsClinvar(new URLSearchParams({gene: sym, live: "1", limit: 25}))]);
  return {...g, pgx: pgx.rows || [], clinvar: cv.rows || []};
}
async function apiGenomicsClinvar(p){
  const d = await load("genomics/clinvar.json").catch(() => ({total: 0, rows: [], links: {}}));
  const q = (p.get("q") || "").trim(), gene = (p.get("gene") || "").trim().toUpperCase(), cid = p.get("cond_id") || "", sig = (p.get("sig") || "").toLowerCase();
  const byUid = new Map((d.rows || []).map(r => [r.uid, r]));
  if(gene && d.links && d.links["gene:" + gene]) return {total: d.links["gene:" + gene].length, live: false, rows: d.links["gene:" + gene].map(u => byUid.get(u)).filter(Boolean)};
  if(cid && d.links && d.links["condition:" + cid]) return {total: d.links["condition:" + cid].length, live: false, rows: d.links["condition:" + cid].map(u => byUid.get(u)).filter(Boolean)};
  if((gene || q) && p.get("live") === "1"){
    try {
      const term = gene ? `${gene}[Gene Name] AND ("pathogenic"[Clinical Significance] OR "drug response"[Clinical Significance])` : q;
      const s = JSON.parse(await ncbiFetchText("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?" + new URLSearchParams({db: "clinvar", term, retmax: 15, retmode: "json"})));
      const res = s.esearchresult || {}, uids = (res.idlist || []).map(String);
      if(uids.length){
        const sm = JSON.parse(await ncbiFetchText("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?" + new URLSearchParams({db: "clinvar", id: uids.join(","), retmode: "json"}))).result || {};
        const rows = uids.map(u => sm[u]).filter(v => v && v.title).map(v => {
          const gc = v.germline_classification || {}, loc = ((v.variation_set || [])[0] && (v.variation_set[0].variation_loc || [])[0]) || {};
          return {uid: String(v.uid), accession: v.accession, title: v.title, clinical_significance: gc.description || "",
            genes: (v.genes || []).map(x => x.symbol), traits: (gc.trait_set || []).map(t => t.trait_name).filter(t => t && t !== "not specified"),
            consequence: (v.molecular_consequence_list || []).join(", "), chr: loc.chr || "", band: loc.band || "",
            ncbi_url: `https://www.ncbi.nlm.nih.gov/clinvar/variation/${v.uid}/`};
        });
        return {total: +(res.count || rows.length), live: true, rows};
      }
    } catch(e){}
  }
  let rows = d.rows || [];
  if(gene) rows = rows.filter(r => (r.genes || []).includes(gene));
  if(sig) rows = rows.filter(r => (r.clinical_significance || "").toLowerCase().includes(sig));
  if(q) rows = rows.filter(r => [r.title, r.accession, JSON.stringify(r.genes), JSON.stringify(r.traits)].some(v => (v || "").toLowerCase().includes(q.toLowerCase())));
  return {total: rows.length, live: false, rows: rows.slice(0, 100)};
}

// ------------------------------------------------------------------ Wave 3 Genomics (Open Targets, DGIdb, Reactome, LINCS)
async function apiGenomicsTargets(p){
  const key = (p.get("key") || "").trim(), ch = (p.get("chembl") || "").trim().toUpperCase(), name = (p.get("name") || "").trim();
  const cached = await load("genomics/targets.json").catch(() => ({open_targets: {}, dgidb: {}, reactome: {}}));
  let ot = (ch && cached.open_targets && cached.open_targets[ch]) || null;
  let dg = (key && cached.dgidb && cached.dgidb[key]) || null;
  let re_list = (key && cached.reactome && cached.reactome[key]) || null;
  const fetches = [];
  if(!ot && ch.startsWith("CHEMBL")){
    fetches.push(realFetch("https://api.platform.opentargets.org/api/v4/graphql", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({query: `{ drug(chemblId: "${ch}") { id name maximumClinicalStage mechanismsOfAction { rows { actionType mechanismOfAction targets { id approvedSymbol approvedName } } } indications { count rows { disease { id name } maxClinicalStage } } } }`})
    }).then(r => r.json()).then(j => {
      const d = j && j.data && j.data.drug;
      if(d) ot = {chembl_id: ch, name: d.name, max_stage: d.maximumClinicalStage || "",
        moa: ((d.mechanismsOfAction && d.mechanismsOfAction.rows) || []).map(r => ({action_type: r.actionType || "", mechanism: r.mechanismOfAction || "",
          targets: (r.targets || []).map(t => ({id: t.id, symbol: t.approvedSymbol, name: t.approvedName}))})),
        indications: (((d.indications && d.indications.rows) || []).slice(0, 20)).map(r => ({disease: (r.disease && r.disease.name) || "", stage: r.maxClinicalStage || ""}))};
    }).catch(() => {}));
  }
  if(!dg && name.length >= 3){
    const safeNm = name.toLowerCase().replace(/"/g, "");
    fetches.push(realFetch("https://dgidb.org/api/graphql", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({query: `{ drugs(names: ["${safeNm}"]) { nodes { interactions { gene { name } interactionScore interactionTypes { type } sources { sourceDbName } } } } }`})
    }).then(r => r.json()).then(j => {
      const nodes = (j && j.data && j.data.drugs && j.data.drugs.nodes) || [], seen = new Set(), out = [];
      for(const nd of nodes) for(const it of (nd.interactions || [])){
        const gsym = it.gene && it.gene.name && it.gene.name.toUpperCase();
        if(!gsym || seen.has(gsym)) continue; seen.add(gsym);
        out.push({gene: gsym, score: +(it.interactionScore || 0).toFixed(3),
          types: (it.interactionTypes || []).map(x => x.type).filter(Boolean),
          sources: (it.sources || []).map(x => x.sourceDbName).filter(Boolean).slice(0, 5)});
      }
      dg = out.sort((a, b) => b.score - a.score).slice(0, 25);
    }).catch(() => { dg = []; }));
  }
  if(!re_list && name.length >= 3){
    fetches.push(apiGenomicsReactome(name).then(r => { re_list = r.rows || []; }).catch(() => { re_list = []; }));
  }
  if(fetches.length) await Promise.all(fetches);
  const enc = encodeURIComponent(name);
  const lincs = name ? [
    {name: "CLUE / L1000 Portal", url: `https://clue.io/command?q=${enc}`},
    {name: "L1000FWD Cellular Explorer", url: `https://maayanlab.cloud/L1000FWD/vanilla/index?search=${enc}`},
    {name: "SigCom LINCS Search", url: `https://maayanlab.cloud/sigcom-lincs/#/SignatureSearch/Metadata?search=${enc}`}
  ] : [];
  return {key, chembl_id: ch, name, open_targets: ot, dgidb: dg || [], reactome: re_list || [], lincs};
}
async function apiGenomicsReactome(sym){
  sym = (sym || "").trim();
  if(!sym) return {rows: []};
  const cached = await load("genomics/targets.json").catch(() => ({reactome: {}}));
  const hit = cached.reactome && cached.reactome["gene:" + sym.toUpperCase()];
  if(hit) return {rows: hit};
  try {
    const r = await realFetch("https://reactome.org/ContentService/search/query?" + new URLSearchParams({query: sym, species: "Homo sapiens", types: "Pathway", cluster: "true"}));
    const j = await r.json(), seen = new Set(), out = [];
    for(const g of (j.results || [])) for(const e of (g.entries || [])){
      const sid = e.stId || e.id, nm = String(e.name || "").replace(/<[^>]+>/g, "");
      if(!sid || !nm || seen.has(sid)) continue; seen.add(sid);
      out.push({st_id: sid, name: nm, url: `https://reactome.org/PathwayBrowser/#/${sid}`});
      if(out.length >= 15) return {rows: out};
    }
    return {rows: out};
  } catch(e){ return {rows: []}; }
}

// ------------------------------------------------------------------ Waves 4-5 Genomics (BioStudies, GXA, GTEx, gnomAD, GWAS, TCGA, Ensembl, UCSC)
async function apiGenomicsAtlas(p){
  const d = await load("genomics/gxa.json").catch(() => ({all_total: 0, total: 0, types: [], rows: []}));
  const q = (p.get("q") || "").trim().toLowerCase(), t = p.get("type") || "", lim = +(p.get("limit") || 120);
  let rows = d.rows || [];
  if(t) rows = rows.filter(r => r.exp_type === t);
  if(q) rows = rows.filter(r => [r.accession, r.description, JSON.stringify(r.factors || [])].some(v => (v || "").toLowerCase().includes(q)));
  return {...d, total: rows.length, rows: rows.slice(0, lim)};
}
async function apiGenomicsTcga(p){
  const d = await load("genomics/tcga.json").catch(() => ({total: 0, rows: []}));
  const q = (p.get("q") || "").trim().toLowerCase(), lim = +(p.get("limit") || 50);
  const rows = (d.rows || []).filter(r => !q || [r.project_id, r.name, r.primary_site, JSON.stringify(r.disease_types || [])].some(v => (v || "").toLowerCase().includes(q)));
  return {total: rows.length, rows: rows.slice(0, lim)};
}
async function apiGenomicsBiostudies(q){
  const t = (q || "").trim();
  if(t.length < 3) return {total: 0, rows: []};
  try {
    const r = await realFetch("https://www.ebi.ac.uk/biostudies/api/v1/search?" + new URLSearchParams({collection: "arrayexpress", query: t, pageSize: 12}));
    const j = await r.json();
    return {total: +(j.totalHits || 0), rows: (j.hits || []).map(h => ({accession: h.accession, title: h.title || "", author: h.author || "", release_date: h.release_date || "", url: `https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${h.accession}`}))};
  } catch(e){ return {total: 0, rows: []}; }
}
async function apiGenomicsGwas(q){
  const t = (q || "").trim();
  if(t.length < 3) return {total: 0, rows: []};
  try {
    let assocs = [];
    for(const param of ["efoTrait", "diseaseTrait"]){
      const r = await realFetch("https://www.ebi.ac.uk/gwas/rest/api/v2/associations?" + new URLSearchParams({[param]: t.toLowerCase(), size: 10})).catch(() => null);
      const j = r && r.ok ? await r.json().catch(() => null) : null;
      assocs = (j && j._embedded && j._embedded.associations) || [];
      if(assocs.length) break;
    }
    const rows = assocs.map(a => ({
      accession: a.accession_id || "",
      snp_allele: (a.snp_allele || []).map(s => typeof s === "object" && s ? `${s.rs_id || ""}${s.effect_allele ? "-" + s.effect_allele : ""}` : String(s)).filter(Boolean).join(", "),
      genes: (a.mapped_genes || []).map(g => typeof g === "object" && g ? (g.geneName || "") : String(g)).filter(Boolean),
      reported_trait: Array.isArray(a.reported_trait) ? a.reported_trait.join(", ") : (a.reported_trait || ""),
      pvalue: a.pvalue_mantissa != null ? `${a.pvalue_mantissa}e${a.pvalue_exponent}` : String(a.p_value || ""),
      url: a.accession_id ? `https://www.ebi.ac.uk/gwas/studies/${a.accession_id}` : "https://www.ebi.ac.uk/gwas/"
    }));
    return {total: rows.length, query: t, rows};
  } catch(e){ return {total: 0, rows: []}; }
}
async function apiGenomicsGeneProfile(sym){
  sym = (sym || "").trim().toUpperCase();
  if(!sym) return [404, {error: "Missing gene symbol"}];
  const profs = await load("genomics/gene_profiles.json").catch(() => ({}));
  let prof = profs[sym] || null;
  if(!prof){
    let ensId = "", gn = null, gtex = [], pos = sym;
    await Promise.all([
      realFetch(`https://rest.ensembl.org/xrefs/symbol/homo_sapiens/${encodeURIComponent(sym)}?content-type=application/json`).then(r => r.json()).then(a => {
        const hit = Array.isArray(a) && a.find(x => String(x.id || "").startsWith("ENSG"));
        if(hit) ensId = hit.id;
      }).catch(() => {}),
      realFetch("https://gnomad.broadinstitute.org/api", {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({query: `{ gene(gene_symbol: "${sym}", reference_genome: GRCh38) { gene_id symbol chrom start stop gnomad_constraint { pLI oe_lof oe_lof_upper lof_z mis_z } } }`})
      }).then(r => r.json()).then(j => {
        const g = j && j.data && j.data.gene;
        if(g){ ensId = ensId || g.gene_id; gn = {gene_id: g.gene_id, chrom: g.chrom, start: g.start, stop: g.stop, constraint: g.gnomad_constraint || {}}; pos = `chr${g.chrom}:${g.start}-${g.stop}`; }
      }).catch(() => {}),
      realFetch(`https://gtexportal.org/api/v2/reference/gene?geneId=${encodeURIComponent(sym)}&format=json`).then(r => r.json()).then(ref => {
        const gid = ref && ref.data && ref.data[0] && ref.data[0].gencodeId;
        if(!gid) return;
        return realFetch(`https://gtexportal.org/api/v2/expression/medianGeneExpression?gencodeId=${encodeURIComponent(gid)}&datasetId=gtex_v8&format=json`).then(r => r.json()).then(m => {
          gtex = (m.data || []).map(x => ({tissue: String(x.tissueSiteDetailId || "").replace(/_/g, " "), tpm: +Number(x.median || 0).toFixed(2)})).sort((a, b) => b.tpm - a.tpm).slice(0, 12);
        });
      }).catch(() => {})
    ]);
    prof = {symbol: sym, ensembl_id: ensId, gnomad: gn, gtex, ucsc: {position: pos, url: `https://genome.ucsc.edu/cgi-bin/hgTracks?db=hg38&position=${encodeURIComponent(pos)}`}};
  }
  return {...prof,
    ensembl_url: `https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${prof.ensembl_id || sym}`,
    vep_url: "https://www.ensembl.org/Homo_sapiens/Tools/VEP",
    gnomad_url: `https://gnomad.broadinstitute.org/gene/${prof.ensembl_id || sym}?dataset=gnomad_r4`,
    gtex_url: `https://gtexportal.org/home/gene/${sym}`,
    encode_url: `https://www.encodeproject.org/search/?type=Experiment&searchTerm=${sym}`
  };
}

// ------------------------------------------------------------------ router
const NO_SERVER = "This online copy is read-only and has no server behind it";
const answers = {
  "/api/stats": () => load("stats.json"), "/api/facets": () => load("facets.json"), "/api/countries": () => load("countries.json"),
  "/api/vet": () => load("vet.json"), "/api/antibiotics": () => load("antibiotics.json"), "/api/regulatory": () => load("regulatory.json"),
  "/api/controlled": () => load("controlled.json"), "/api/dashboard": () => load("dashboard.json"), "/api/quality": () => load("quality.json"),
  "/api/drugs": p => apiList(p),
  "/api/market": p => load(`market/${p.get("type") || "all"}.json`).catch(() => load("market/all.json")),
  "/api/atc": async p => { const all = await load("atc.json"), d = all[(p.get("code") || "").trim().toUpperCase()]; return d || [404, {error: "No such class"}]; },
  "/api/clinical/pathways": () => load("clinical/pathways.json"),
  "/api/clinical/pathway": p => load(`clinical/pathway/${p.get("id") || ""}.json`).catch(() => [404, {error: "Pathway not found"}]),
  "/api/clinical/conditions": p => apiClinicalConditions(p),
  "/api/clinical/condition": p => load(`clinical/condition/${p.get("id") || ""}.json`).catch(() => [404, {error: "Condition not found"}]),
  "/api/clinical/compare": p => apiClinicalCompare(p.get("keys") || ""),
  "/api/clinical/ontology/systems": () => load("clinical/ontology_systems.json"),
  "/api/clinical/ontology/crosswalk": p => load(`clinical/crosswalk/${p.get("id") || ""}.json`).catch(() => [404, {error: "Crosswalk not found"}]),
  "/api/clinical/ontology/lookup": p => apiOntologyLookup(p.get("code") || ""),
  "/api/clinical/ontology/search": p => apiOntologySearch(p.get("q") || ""),
  "/api/geo/stats": () => load("geo/summary.json").catch(() => ({ready: false, records: 0, featured: []})),
  "/api/geo/search": p => apiGeoSearch(p),
  "/api/geo/record": p => apiGeoRecord(p.get("acc") || ""),
  "/api/geo/ingredient": p => apiGeoEntity("ingredient", p.get("key") || "", p.get("live") === "1"),
  "/api/geo/condition": p => apiGeoEntity("condition", p.get("id") || "", p.get("live") === "1"),
  "/api/genomics/pgx": p => apiGenomicsPgx(p),
  "/api/genomics/genes": p => apiGenomicsGenesList(p.get("q") || ""),
  "/api/genomics/gene": p => apiGenomicsGene(p.get("symbol") || ""),
  "/api/genomics/clinvar": p => apiGenomicsClinvar(p),
  "/api/genomics/targets": p => apiGenomicsTargets(p),
  "/api/genomics/reactome": p => apiGenomicsReactome(p.get("symbol") || ""),
  "/api/genomics/atlas": p => apiGenomicsAtlas(p),
  "/api/genomics/tcga": p => apiGenomicsTcga(p),
  "/api/genomics/biostudies": p => apiGenomicsBiostudies(p.get("q") || ""),
  "/api/genomics/gwas": p => apiGenomicsGwas(p.get("q") || ""),
  "/api/genomics/gene-profile": p => apiGenomicsGeneProfile(p.get("symbol") || ""),
  "/api/services/reception": p => apiServicesReception(p),
  "/api/services/bio-inspections": p => apiServicesBioInspections(p),
  "/api/services/gcp-inspections": p => apiServicesGcpInspections(p),
  "/api/services/pharmacies": p => apiServicesPharmacies(p),
  "/api/services/similars": p => apiServicesSimple("services/similars.json", p, (r, q) => {
    const t = (q.get("q") || "").trim().toLowerCase(), dis = q.get("disease") || "", tg = q.get("th_group") || "";
    return (!dis || r.disease === dis) && (!tg || r.th_group === tg) &&
      (!t || [r.trade_name, r.company, r.disease, r.th_group, r.similars, r.alternatives].some(v => (v || "").toLowerCase().includes(t)));
  }),
  "/api/services/monographs": p => apiServicesSimple("services/monographs.json", p, (r, q) => {
    const t = (q.get("q") || "").trim().toLowerCase(), cat = q.get("category") || "", vol = q.get("volume") || "",
          fam = q.get("family") || "", ik = q.get("ing_key") || "", lk = q.get("linked") === "1";
    const cats = r.categories || (r.category ? [r.category] : []);
    return (!cat || cats.includes(cat) || r.category === cat) && (!vol || r.vol_name === vol) &&
      (!fam || r.family === fam) && (!ik || r.matched_ing_key === ik) && (!lk || !!r.matched_ing_key) &&
      (!t || [r.scientific_name, r.arabic_name, r.family, r.english_names, r.synonyms, cats.join(" "),
              r.parts_used, r.constituents, r.indications, r.contraindications, r.interactions]
              .some(v => (v || "").toLowerCase().includes(t)));
  }),
  "/api/services/monograph": async p => {
    const c = (p.get("code") || "").trim().toLowerCase();
    const d = await load("services/monographs.json").catch(() => ({rows: []}));
    const hit = (d.rows || []).find(r => String(r.mono_code || "").toLowerCase() === c || String(r.scientific_name || "").toLowerCase() === c);
    return hit || [404, {error: "Monograph not found"}];
  },
  "/api/services/variations": p => apiServicesSimple("services/variations.json", p, (r, q) => {
    const t = (q.get("q") || "").trim().toLowerCase(), dom = q.get("domain") || "", pr = q.get("procedure") || "";
    return (!dom || r.domain === dom) && (!pr || r.procedure_type === pr) &&
      (!t || [r.variation_request, r.main_group, r.variation_type, r.conditions, r.requirements].some(v => (v || "").toLowerCase().includes(t)));
  }),
  "/api/services/fees": p => apiServicesSimple("services/fees.json", p, (r, q) => {
    const t = (q.get("q") || "").trim().toLowerCase(), dir = q.get("directorate") || "";
    return (!dir || r.directorate_name === dir) &&
      (!t || [r.service_name, r.directorate_name].some(v => (v || "").toLowerCase().includes(t)));
  }),
  "/api/ingredient": async p => (await ingredientPage(p.get("key") || "")) || [404, {error: "No products with this ingredient"}],
  "/api/ingredients": p => apiIngredients(p.get("q") || ""),
  "/api/companies": p => apiCompanies(p.get("q") || "", p.get("by") || "applicant", p.get("type") || "", p.get("origin") || ""),
  "/api/company": async p => (await companyPage(p.get("name") || "", p.get("role") === "manufacturer" ? "manufacturer" : "applicant")) || [404, {error: "No such company"}],
  "/api/group": async p => (await groupPage(p.get("name") || "")) || [404, {error: "No such group"}],
  "/api/treats": p => apiTreats(p.get("q") || ""),
  "/api/compare": p => apiCompare((p.get("ids") || "").split(",").filter(x => /^\d+$/.test(x.trim())).map(Number)),
  "/api/changes": p => load(`changes/${p.get("since") || "latest"}.json`),
  "/api/suggest": p => apiSuggest(p.get("q") || ""),
  "/api/faers": () => [503, {error: "Reported side effects are looked up live from the US FDA, which needs the full viewer. " + NO_SERVER + "."}],
  "/api/sop": () => [404, {error: "SOP drafts are not published in this online copy."}],
};
async function answer(path, p, method){
  if(method !== "GET") return [403, {error: NO_SERVER + ": changes can only be made in the full viewer."}];
  let m;
  if((m = path.match(/^\/api\/drug\/(\d+)$/))) return (await drugRecord(+m[1])) || [404, {error: "not found"}];
  if((m = path.match(/^\/api\/equivalents\/(\d+)$/))) return apiEquivalents(+m[1]);
  if(path.startsWith("/api/chem/")) return [503, {error: "The chemistry search needs RDKit on the server. " + NO_SERVER + ".", missing: "rdkit"}];
  const fn = answers[path];
  return fn ? fn(p) : [404, {error: "Not available in this online copy."}];
}
window.fetch = async function(input, init){
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  const i = url.pathname.indexOf("/api/");
  if(url.origin !== location.origin || i < 0) return realFetch(input, init);
  let status = 200, body;
  try{
    body = await answer(url.pathname.slice(i), url.searchParams, ((init && init.method) || "GET").toUpperCase());
    if(Array.isArray(body) && typeof body[0] === "number") [status, body] = body;
  }catch(e){ status = 500; body = {error: "Could not load the data: " + e.message}; }
  return new Response(JSON.stringify(body), {status, headers: {"Content-Type": "application/json"}});
};

// structure drawings are pre-drawn files; the page asks for them through this
window.STATIC_STRUCT = key => DATA + "struct/" + key.replace(/[^A-Za-z0-9_-]/g, "_") + ".svg";
window.STATIC_MONO_IMG = fn => DATA + "services/mono_img/" + encodeURIComponent(fn);

// the drug-list CSV link is made in the browser
document.addEventListener("click", e => {
  const a = e.target.closest && e.target.closest('a[href*="api/export.csv"]');  // relative or absolute link
  if(!a) return;
  e.preventDefault();
  const old = a.textContent; a.textContent = "Preparing…";
  exportCsv(new URL(a.href, location.href).searchParams).catch(err => alert(err.message)).finally(() => { a.textContent = old; });
}, true);

window.EDA_STATIC = true;
if(document.body) document.body.classList.add("static", "no-rdkit", "no-openpyxl");  // before the page first draws
// keep the data and app shell on the device between visits (root ../sw.js covers the full site scope);
// also clean up any legacy app/sw.js registration from earlier visits.
if("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")){
  navigator.serviceWorker.getRegistrations().then(regs =>
    Promise.all(regs.filter(r => /\/app\/sw\.js/.test((r.active && r.active.scriptURL) || "")).map(r => r.unregister()))
  ).catch(() => {}).finally(() => navigator.serviceWorker.register("../sw.js", {scope: "../"}).catch(() => {}));
}
db().then(D => window.requestIdleCallback ? requestIdleCallback(() => haystack(D), {timeout: 1500}) : setTimeout(() => haystack(D), 300));  // load the product table and its search text straight away
})();
