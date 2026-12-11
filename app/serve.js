// Minimal static server plus the AI endpoint: node serve.js  →  http://localhost:5173
// Which AI service answers, its key and its model sit in ../.env, outside the folder this server hands out;
// the key never reaches the browser.
const http = require("http"), fs = require("fs"), path = require("path");
const root = __dirname, port = +process.env.PORT || 5173, ENV_FILE = path.join(root, "..", ".env");
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

// the AI services Chameleon knows: all speak the same chat format and differ in address, default model and how much one request may hold.
// budget = characters for everything sent (instructions, workspace snapshot, conversation); maxTokens = the longest answer.
// Groq's free plan allows about 8,000 tokens a minute, answer included, so a request there stays small.
const PROVIDERS = {
  groq: { label: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-120b", budget: 14000, maxTokens: 2500,
    extra: m => /gpt-oss/.test(m) ? { reasoning_effort: "low", include_reasoning: false } : {} }, // gpt-oss thinks first: briefly, and without sending its thoughts
  mistral: { label: "Mistral", url: "https://api.mistral.ai/v1/chat/completions", model: "mistral-small-latest", budget: 60000, maxTokens: 4000 },
  deepinfra: { label: "DeepInfra", url: "https://api.deepinfra.com/v1/openai/chat/completions", budget: 60000, maxTokens: 4000 },
  cerebras: { label: "Cerebras", url: "https://api.cerebras.ai/v1/chat/completions", budget: 20000, maxTokens: 2500 },
};
// .env is read on every AI request, so a key or model changed while the server runs counts at once
function env() {
  const out = {};
  try {
    fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/).forEach(l => {
      const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    });
  } catch { /* no .env yet */ }
  const g = k => out[k] || process.env[k] || "";
  const name = (g("AI_PROVIDER") || (g("MISTRAL_API_KEY") ? "mistral" : "groq")).trim().toLowerCase(), p = PROVIDERS[name] || {};
  const base = g("AI_BASE_URL"); // any other service with the same chat format
  return {
    name, label: p.label || name, url: base ? base.replace(/\/+$/, "") + "/chat/completions" : p.url || "",
    key: g("AI_API_KEY") || (name === "mistral" ? g("MISTRAL_API_KEY") : ""),
    model: g("AI_MODEL") || (name === "mistral" ? g("MISTRAL_MODEL") : "") || p.model || "",
    budget: p.budget || 30000, maxTokens: p.maxTokens || 4000, extra: p.extra || (() => ({})),
  };
}
const setupError = e => !e.url ? "bad-provider" : !e.key ? "no-key" : !e.model ? "bad-model" : null;
const SYSTEM = `You are the assistant inside Chameleon, a workspace app for ToDos, events, goals, notes, flashcard decks and folders.
Answer in the language the user writes in. Be concise and practical.
Format with Markdown: short paragraphs, lists, **bold** for what matters, a table only when it really helps.
For questions about the user's workspace, rely only on the snapshot below. If something is not in it, say so and never invent items or dates.
Copy every date exactly as the snapshot writes it, with its "in N days" or "N days ago"; never work a date out yourself.
You cannot change the workspace yourself: when asked to create or change something, say what to do in Chameleon or draft the text for it.`;
// fit a request into the service's budget: the new message first, then the conversation back from the newest turn, then the snapshot
// (it is cut at the end, so the notes go before the ToDos and dates do)
function fit(context, msgs, budget) {
  let room = budget - SYSTEM.length - 4;
  const last = msgs[msgs.length - 1], lastC = last.content.slice(0, Math.max(2000, Math.floor(room * 0.5))), out = [{ role: "user", content: lastC }];
  room -= lastC.length;
  const hist = Math.floor(room * 0.45); let used = 0;
  for (let i = msgs.length - 2; i >= 0; i--) { const c = msgs[i].content; if (used + c.length > hist) break; out.unshift(msgs[i]); used += c.length; }
  while (out.length > 1 && out[0].role !== "user") used -= out.shift().content.length; // the conversation starts with a question
  room -= used;
  let ctx = context;
  if (ctx.length > room) { ctx = ctx.slice(0, Math.max(0, room - 50)); ctx = ctx.slice(0, Math.max(0, ctx.lastIndexOf("\n"))) + "\n(The snapshot was shortened.)"; }
  return { system: SYSTEM + (ctx ? "\n\n" + ctx : ""), msgs: out };
}
// the AI only answers this computer: the key must not be usable from the network
const local = req => /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || "");
const json = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };

// POST /api/chat { messages: [{ role, content }], context }: the answer streams back as plain text
async function aiChat(req, res) {
  let body = "";
  for await (const c of req) { body += c; if (body.length > 500000) return json(res, 413, { error: "too-long" }); }
  let q; try { q = JSON.parse(body); } catch { return json(res, 400, { error: "bad-request" }); }
  const E = env(), bad = setupError(E);
  if (bad) return json(res, 503, { error: bad });
  const msgs = (Array.isArray(q.messages) ? q.messages : [])
    .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-24).map(m => ({ role: m.role, content: m.content.slice(0, 20000) }));
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return json(res, 400, { error: "bad-request" });
  const F = fit(typeof q.context === "string" ? q.context : "", msgs, E.budget);
  const ctl = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ctl.abort(); }); // the browser stopped: stop asking the service too
  const ask = extra => fetch(E.url, {
    method: "POST", signal: ctl.signal,
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: "Bearer " + E.key },
    body: JSON.stringify({ model: E.model, stream: true, temperature: 0.3, max_tokens: E.maxTokens, messages: [{ role: "system", content: F.system }, ...F.msgs], ...extra }),
  });
  let up;
  try {
    const extra = E.extra(E.model);
    up = await ask(extra);
    if (up.status === 400 && Object.keys(extra).length) { // a model that does not take the extra settings: once more without them
      console.warn(E.label + " refused the extra settings: " + (await up.text().catch(() => "")).slice(0, 200));
      up = await ask({});
    }
  } catch { return ctl.signal.aborted ? undefined : json(res, 502, { error: "offline" }); }
  if (!up.ok) {
    const t = await up.text().catch(() => ""), s = up.status;
    console.warn(E.label + " answered " + s + ": " + t.slice(0, 300));
    const error = s === 401 || s === 403 ? "bad-key" : s === 402 ? "no-plan" : s === 404 ? "bad-model" : s === 413 || /context.?length|too (large|long)|maximum context/i.test(t) ? "too-long" : s === 429 ? "rate-limit" : "upstream";
    const wait = Math.ceil(+up.headers.get("retry-after") || 0) || undefined;
    return json(res, [401, 402, 404, 413, 429].includes(s) ? s : 502, { error, status: s, wait });
  }
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Model": E.model });
  const dec = new TextDecoder(); let buf = "";
  const text = c => typeof c === "string" ? c : Array.isArray(c) ? c.map(p => p && p.type === "text" ? p.text || "" : "").join("") : "";
  try {
    for await (const chunk of up.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        const d = line.slice(5).trim(); if (d === "[DONE]") continue;
        try { const ch = JSON.parse(d).choices; const t = ch && ch[0] && ch[0].delta ? text(ch[0].delta.content) : ""; if (t) res.write(t); } catch { /* a broken line is skipped */ }
      }
    }
  } catch { /* stopped half way */ }
  res.end();
}

http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url.startsWith("/api/")) {
    if (!local(req)) return json(res, 403, { error: "local-only" });
    if (url === "/api/ai/status" && req.method === "GET") { const E = env(), bad = setupError(E); return json(res, 200, { ready: !bad, error: bad, provider: E.label, model: E.model }); }
    if (url === "/api/chat" && req.method === "POST") return void aiChat(req, res).catch(e => { console.error(e); if (!res.headersSent) json(res, 500, { error: "upstream" }); else res.end(); });
    return json(res, 404, { error: "not-found" });
  }
  const p = path.normalize(decodeURIComponent(url)).replace(/^([\\/]\.\.)+/, "");
  const file = path.join(root, p === path.sep || p === "/" ? "index.html" : p);
  if (!file.startsWith(root) || /[\\/]\./.test(file.slice(root.length))) { res.writeHead(403); return res.end(); } // no hidden files
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  });
}).listen(port, () => { const E = env(), bad = setupError(E); console.log("Chameleon running at http://localhost:" + port + (bad ? " · AI off (" + bad + "): see .env" : " · AI on: " + E.model + " via " + E.label)); });
