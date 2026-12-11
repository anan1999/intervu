"use strict";
const fs = require("node:fs");
const path = require("node:path");

function fileFor(root, id) {
  if (!/^[0-9a-f]{32}$/i.test(id)) throw Error("Invalid meeting ID.");
  return path.join(root, "realtime-replay", id + ".json");
}
function read(root, id) {
  const file = fileFor(root, id);
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return { cues: [], audit: null };
    throw error;
  }
}
function save(root, id, data) {
  const file = fileFor(root, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
function append(root, id, cue) {
  if (!Number.isSafeInteger(cue.revision) || !Number.isFinite(cue.ms) || !cue.text?.trim()) return;
  const data = read(root, id);
  const stored = { revision: cue.revision, ms: cue.ms, text: cue.text, lang: cue.lang, status: cue.status };
  if(Number.isSafeInteger(cue.questionId)){
    Object.assign(stored,{questionId:cue.questionId,questionRevision:cue.questionRevision,attempt:cue.attempt,
      sourceTurns:cue.sourceTurns,turn:cue.turn,directionZh:cue.directionZh,sources:cue.sources});
  }
  const index = data.cues.findIndex(row => row.revision === cue.revision);
  if (index < 0) data.cues.push(stored);
  else {
    if (JSON.stringify(data.cues[index]) === JSON.stringify(stored)) return;
    data.cues[index] = stored;
  }
  data.audit = null;
  save(root, id, data);
}
function remove(root,id){
  const file=fileFor(root,id);
  for(const target of [file,file+".tmp"]){
    try{fs.unlinkSync(target);}catch(error){if(error.code!=="ENOENT")throw error;}
  }
}
function contextFor(cue, turns) {
  if(Number.isSafeInteger(cue.questionId)){
    const ids=new Set(cue.sourceTurns||[cue.turn]);
    const positions=turns.map((row,i)=>row.role==="interviewer"&&ids.has(row.id)?i:-1).filter(i=>i>=0);
    if(!positions.length)return [];
    const last=positions.at(-1);
    return turns.filter((row,i)=>ids.has(row.id)||(i>=last-2&&i<=last+3))
      .map(({id,role,ms,text})=>({id,role,ms,text,questionSource:ids.has(id)}));
  }
  const speakers = turns.filter(row => row.role === "interviewer");
  if (!speakers.length) return [];
  const nearest = speakers.reduce((prev, row) => Math.abs(prev.ms - cue.ms) <= Math.abs(row.ms - cue.ms) ? prev : row);
  const at = turns.indexOf(nearest);
  return turns.slice(Math.max(0, at - 2), at + 4).map(({ role, ms, text }) => ({ role, ms, text }));
}
const units = new Map([
  ["milliseconds","ms"],["millisecond","ms"],["毫秒","ms"],["seconds","s"],["second","s"],["秒","s"],
  ["minutes","min"],["minute","min"],["分鐘","min"],["megabytes","mb"],["megabyte","mb"],["gigabytes","gb"],["gigabyte","gb"]
]);
function quantities(text) {
  const pattern = /[-+]?\d+(?:[.,]\d+)*(?:\s*(milliseconds?|ms\b|毫秒|seconds?|s\b|秒|minutes?|min\b|分鐘|megabytes?|mb\b|gigabytes?|gb\b|%|‰))?/gi;
  return Array.from(text.normalize("NFKC").matchAll(pattern), match => {
    const unit = (match[1] || "").toLowerCase();
    return { value: match[0].match(/^[-+]?\d+(?:[.,]\d+)*/)[0], unit: units.get(unit) || unit };
  });
}
function assertsCause(text) {
  return text.split(/[.!?。！？；;]/).some(sentence =>
    /caused|led to|attribut(?:e|ed) .{0,40} to|導致|造成|可歸因|归因于/i.test(sentence) &&
    !/\bnot\b|\bno\b|cannot|can['’]t|doesn['’]t|insufficient|無法|不能|不足|不代表|未能|尚未|不可|沒有|並非|并非/i.test(sentence));
}
function validated(response, group, resume) {
  const raw = String(response).trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, "");
  const items = JSON.parse(raw).items;
  if (!Array.isArray(items) || items.length !== group.length) throw Error("Codex 核對不完整 / Incomplete Codex review.");
  return group.map(cue => {
    const matches = items.filter(x => x.revision === cue.revision);
    if (matches.length !== 1) throw Error("Codex 題號不符 / Review IDs do not match.");
    const item = matches[0];
    if (!["supported","revise","uncertain"].includes(item.verdict) || typeof item.note !== "string" || !item.note.trim() || !Array.isArray(item.quotes))
      throw Error("Codex 核對格式錯誤 / Invalid review data.");
    const sources = [];
    for (const quote of item.quotes) {
      if (typeof quote !== "string" || !quote.trim()) continue;
      const start = resume.indexOf(quote);
      if (start >= 0 && !sources.some(s => s.quote === quote)) sources.push({ start, length: quote.length, quote });
    }
    const quoted = sources.map(s => s.quote).join("\n");
    const values = quantities(quoted);
    const badQuantity = quantities(cue.text).some(n => !values.some(v => v.value === n.value && (!n.unit || v.unit === n.unit)));
    const unverified = item.verdict === "supported" && (!sources.length || sources.length !== item.quotes.length ||
      badQuantity || (assertsCause(cue.text) && !assertsCause(quoted)));
    return { revision: cue.revision, verdict: unverified ? "uncertain" : item.verdict, note: item.note, sources, citationWarning: unverified };
  });
}
const reviewing = new Set();
async function audit(root, id, doc, request, options = {}) {
  const key = fileFor(root, id);
  if (reviewing.has(key)) throw Error("核對進行中 / Review in progress.");
  reviewing.add(key);
  try {
    const data = read(root, id);
    if (!data.cues.length || doc.meeting.id !== id) throw Error("此場沒有即時提示 / No live cues for this session.");
    const locale = options.locale === "en" ? "en" : "zh";
    const items = [];
    for (let start = 0; start < data.cues.length; start += 6) {
      const group = data.cues.slice(start, start + 6);
      const evidence = { resume: doc.meeting.resume, cues: group.map(cue => {
        const question=doc.questions?.find(q=>q.questionId===cue.questionId&&q.revision===cue.questionRevision);
        return {...cue,...(question?{question:question.text}:{}),transcript:contextFor(cue,doc.turns)};
      }) };
      const response = await request("auditRealtime", { locale, model: options.model || "", effort: options.effort ?? "low", evidence });
      items.push(...validated(response, group, doc.meeting.resume));
    }
    const result = { at: new Date().toISOString(), locale, model: options.model || "", items };
    save(root, id, { ...data, audit: result });
    return result;
  } finally { reviewing.delete(key); }
}
module.exports = { read, append, audit, remove };
