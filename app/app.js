// Chameleon workspace — double navigation shell (product rail + contextual sidebar)
(function () {
  const TODAY = (n => new Date(n.getFullYear(), n.getMonth(), n.getDate()))(new Date()); // today at midnight
  const root = document.getElementById("root");

  /* ---------- persistence (per-viewer convenience only) ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem("cham-" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("cham-" + k, JSON.stringify(v)); } catch (e) {} },
  };
  // all data is kept in the browser so edits survive a reload; a newer data.js version replaces older saves
  const saved = store.get("data", null);
    const D = saved && saved.version === window.DATA.version ? saved : window.DATA;
  // demo.js: a sample folder is added once, next to what is already there; deleting it later does not bring it back
  if (window.DEMO && !(D.demosAdded || []).includes(window.DEMO.id)) {
    Object.entries(window.DEMO.items).forEach(([k, list]) => { D[k] = (D[k] || []).concat(list); });
    D.demosAdded = (D.demosAdded || []).concat(window.DEMO.id);
  }
  D.folders.forEach(f => { if (f.project) delete f.project.milestones; }); // milestones are gone; project folders keep their target date
  // Horizons became Goals: a goal sits in Now, Next or Later (by the position of its old column), has a status and milestones;
  // text boxes from horizon pages became notes, the other cards there only pointed at elements that stay where they are
  const GOAL_HS = [{ id: "now", name: "Now", sub: "This quarter" }, { id: "next", name: "Next", sub: "Next quarter" }, { id: "later", name: "Later", sub: "6–12 months" }];
  if (D.hzPages) {
    D.horizons.forEach(g => { const p = D.hzPages.find(x => x.id === g.page) || D.hzPages[0], i = p ? p.cols.findIndex(c => c.id === g.h) : -1; if (i >= 0) g.h = GOAL_HS[Math.min(i, 2)].id; });
    (D.hzRefs || []).filter(r => r.t === "box" && (r.text || "").trim()).forEach(r => { const lines = r.text.trim().split("\n"); D.notes.unshift({ id: r.id, title: lines[0].trim(), body: lines.slice(1).join("\n").trim(), labels: [], updated: "now", folder: r.folder || null }); });
    D.trash = D.trash.filter(e => e.type !== "hzpage");
    delete D.hzPages; delete D.hzRefs;
  }
  D.horizons.forEach(g => { if (!D.boards && !GOAL_HS.some(c => c.id === g.h)) g.h = "now"; if (!["on", "risk", "off", "idea"].includes(g.conf)) g.conf = "idea"; if (!g.steps) g.steps = []; delete g.page; });
  D.trash.forEach(e => { if (e.type === "goal") delete e.item.page; });
  // Learn pages are gone: what older saves hold in them becomes notes, also in the trash
  const pageToNote = p => ({ id: p.id, title: p.title === "Untitled" ? "" : p.title, body: p.body.join("\n\n").trim(), labels: [], updated: "now", folder: p.folder || null, starred: p.starred });
  (D.pages || []).forEach(p => D.notes.push(pageToNote(p))); delete D.pages;
  D.trash.filter(e => e.type === "page").forEach(e => { e.type = "note"; e.item = pageToNote(e.item); });
  // phases are gone as well: multi-day events do the same job
  delete D.timelines; D.trash = D.trash.filter(e => e.type !== "timeline");
  // spaces, one per area of life: older saves and a fresh start get a first space that holds everything there is (see spaceSync)
  // stickies are their own kind again: the ones that had become notes (no title and a sticky's id) come back as stickies
  const noteSticky = n => ({ id: n.id, text: n.body || "", color: "amber", updated: n.updated || "now", folder: n.folder || null, space: n.space, starred: n.starred });
  if (!D.stickies) {
    const was = n => !n.title && /^(demo-)?s/.test(n.id);
    D.stickies = D.notes.filter(was).map(noteSticky); D.notes = D.notes.filter(n => !was(n));
    D.trash.filter(e => e.type === "note" && was(e.item)).forEach(e => { e.type = "sticky"; e.item = noteSticky(e.item); });
  }
  const firstSpaces = !(D.spaces && D.spaces.length);
  if (firstSpaces) D.spaces = [{ id: "sp-main", name: "Personal", icon: "house", color: "blue" }];
  // priorities: one circled family (! up – down) told apart by shape and colour: urgent red, high orange, medium yellow, low blue, none grey
  // (saved data still has older icons and colors)
  const PRIO_COLORS = ["var(--text-tertiary)", "var(--prio-urgent)", "var(--prio-high)", "var(--prio-medium)", "var(--prio-low)"];
  const PRIO_ICONS = ["", "circle-alert", "circle-arrow-up", "circle-minus", "circle-arrow-down"];
  D.priorities.forEach(p => { if (PRIO_COLORS[p.id]) p.color = PRIO_COLORS[p.id]; if (PRIO_ICONS[p.id]) p.icon = PRIO_ICONS[p.id]; });
  D.todos.forEach(t => { if (t.done && !("doneAt" in t)) t.doneAt = null; });
  const syncDone = () => D.todos.forEach(t => { if (t.done) { if (t.doneAt === undefined) t.doneAt = TODAY_ISO; } else if ("doneAt" in t) delete t.doneAt; });
  let saveTimer = 0;
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.set("data", D), 150); };

  /* ---------- state ---------- */
  const LAST_DEFAULT = { plan: "plan/timelines", work: "work/notes", wiki: "wiki/flashcards", files: "files/all", ai: "ai/new", settings: "settings/general" };
  const S = {
    route: firstSpaces ? "start" : store.get("route", "start"),
    space: firstSpaces ? null : store.get("space", null), // the open space; null = Start, which covers every space at once
    lastSpace: store.get("lastSpace", null), // where new things go while Start is open
    spaceAt: store.get("spaceAt", {}), // last page per space: its tab opens there
    lastRoutes: store.get("lastRoutes", {}), // last page per product, per space
    theme: store.get("theme", "dark"),
    collapsed: innerWidth < 900, // on narrow screens the sidebar overlays content, so start closed
    closedSecs: new Set(store.get("closedSecs", [])),
    openFolders: new Set(store.get("openFolders", [])),
    curProd: store.get("prod", "work"), // product whose sidebar is shown ("pin/…" and "folder/…" routes keep it)
    get lastRoute() { const k = this.space || "_start"; return this.lastRoutes[k] || (this.lastRoutes[k] = Object.assign({}, LAST_DEFAULT)); },
    draft: null, // ToDo being created in the dialog
    fdraft: null, // folder being created or edited in the settings dialog
    ftab: "list", // the folder page shows its lists, or (from "…") the folder's timeline
    prefs: { notifications: true, digest: false, autoAssign: true, publicLinks: false },
    chatSeq: 3,
    study: { deck: null, i: 0, flipped: false, good: 0 }, // flashcard session
    practice: null, // current practice round
    dump: { deck: null, text: "", result: null }, // brain dump session
    summary: null, // source shown on the tutor summary page
    notesLabel: null, // label filter on the notes overview
    tmTab: store.get("tmTab", "sessions") === "reports" ? "reports" : "sessions", // time tracking: sessions | reports
    tmWeek: 0, // weeks back from this one on the Sessions page
    tmRange: store.get("tmRange", "week"), // reports: week | lastweek | month | 30
    tmFolder: undefined, // reports filter: a folder id, null for "No folder", undefined for all
    tmTag: null, // reports filter
    asst: { open: false, chatId: null, draft: "", model: "Claude Sonnet 5.5", mode: "build" },
  };

  if (!/^(pin|folder|start)$/.test(S.route.split("/")[0])) S.curProd = S.route.split("/")[0];
  else if (S.curProd === "settings") S.curProd = "work";
  Object.assign(S, { fview: store.get("fview", "grid"), fsort: store.get("fsort", "kind"), fsel: null, frename: null, fback: [], ffwd: [] }); // Files: icons or list, by kind or name, the selection, back and forward
  if (/^plan\/time\/(entries|week)$/.test(S.route)) S.route = "plan/time/sessions"; // Entries and Week became Sessions
  if (/^plan\/time\/(sessions|reports)$/.test(S.route)) S.tmTab = S.route.split("/")[2]; // the address names the tab

  /* ---------- helpers ---------- */
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, size = 16, color) => `<i class="icon-${n}" aria-hidden="true" style="font-size:${size}px;width:${size}px;height:${size}px${color ? ";color:" + color : ""}"></i>`;
  const initials = n => n.split(" ").map(p => p[0]).join("").slice(0, 2).toUpperCase();
  const av = (n, s = 20) => `<span class="av" title="${esc(n)}" style="width:${s}px;height:${s}px;font-size:${Math.round(s * .45)}px;background:${D.people[n] || "var(--gray-6)"}">${initials(n)}</span>`;
  const prio = id => D.priorities.find(p => p.id === id) || D.priorities[0];
  const parseDue = d => { if (!d) return null; const [day, mon] = d.split(" "); const m = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").indexOf(mon), y = TODAY.getFullYear(), diff = (new Date(y, m, +day) - TODAY) / 864e5; return new Date(diff < -183 ? y + 1 : diff > 183 ? y - 1 : y, m, +day); }; // due dates carry no year: the one within half a year of today
  const dayDiff = d => Math.round((parseDue(d) - TODAY) / 864e5);
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"; // shortcut modifier label
  const kbd = keys => keys.map(k => `<span class="kbd">${k}</span>`).join("");
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const nav = (route, icon, label, extra = {}) => {
    const m = extra.match, active = S.route === route || (!!m && (S.route === m || S.route.startsWith(m.endsWith("/") ? m : m + "/"))); // whole route segments only: "plan/time" is not "plan/timelines"
    const lead = extra.lead || (extra.emoji ? `<span class="emoji">${extra.emoji}</span>` : ic(icon, 16, extra.color));
    const on = extra.active != null ? extra.active : active;
    return `<button class="nav${on ? " active" : ""}${extra.sub ? " sub" : ""}" data-a="${extra.action || "go:" + route}"${extra.pad ? ` style="padding-left:${extra.pad}px"` : ""}${extra.drag ? ` data-drag="${extra.drag}" draggable="true"` : ""}${extra.attrs || ""}>${lead}<span class="lbl">${esc(label)}</span>${extra.count ? `<span class="count">${extra.count}</span>` : ""}</button>`;
  };

  /* ---------- elements: one registry for every type ---------- */
  // fam "plan" = things you schedule, fam "content" = things you make; the two are always shown apart
  const TYPES = {
    todo: { fam: "plan", label: "ToDo", plural: "ToDos", icon: x => x.done ? "circle-check" : "circle", list: () => D.todos, name: x => x.text, route: () => "pin/todos" },
    event: { fam: "plan", label: "Event", plural: "Events", icon: x => x.type === "focus" ? "headphones" : "calendar", list: () => D.events, name: x => x.title || "(No title)", route: () => "pin/calendar" },
    goal: { fam: "plan", label: "Goal", plural: "Goals", icon: () => "goal", list: () => D.horizons, name: x => x.title, route: x => { const p = goalPlace(x); return p ? "plan/boards/" + p.b.id : "plan/boards"; } },
    note: { fam: "content", label: "Note", plural: "Notes", icon: () => "file-text", list: () => D.notes, name: x => x.title || (x.body || "").split("\n")[0].slice(0, 48) || "Untitled", route: x => "work/notes/" + x.id },
    sticky: { fam: "content", label: "Sticky", plural: "Stickies", icon: () => "sticky-note", list: () => D.stickies, name: x => (x.text || "").split("\n")[0].slice(0, 48) || "Empty sticky", route: x => "work/stickies/" + x.id },
    canvas: { fam: "content", label: "Canvas", plural: "Canvases", icon: () => "layout-dashboard", list: () => D.canvases, name: x => x.name, route: x => "work/canvas/" + x.id },
    deck: { fam: "content", label: "Deck", plural: "Decks", icon: () => "gallery-vertical-end", list: () => D.decks, name: x => x.name, route: x => "wiki/flashcards/" + x.id },
    file: { fam: "content", label: "File", plural: "Files", icon: x => x.icon || "file", list: () => D.files, name: x => x.name, route: x => "files/file/" + x.id },
    chat: { fam: "content", label: "Chat", plural: "Chats", icon: () => "message-square", list: () => D.chats, name: x => x.title, route: x => "ai/" + x.id },
  };
  const TYPE_KEYS = Object.keys(TYPES);
  const find = (t, id) => TYPES[t] && TYPES[t].list().find(x => x.id === id);
  const todo = id => find("todo", id);
  const allItems = () => TYPE_KEYS.flatMap(t => TYPES[t].list().map(x => ({ t, x })));
  const itemsIn = (fid, types = TYPE_KEYS) => allItems().filter(({ t, x }) => (x.folder || null) === fid && types.includes(t));
  const famTypes = fam => TYPE_KEYS.filter(t => TYPES[t].fam === fam);

  /* ---------- folders: one global tree ---------- */
  const FOLDER_COLORS = { "": "", blue: "var(--blue-500)", green: "var(--green-500)", amber: "var(--amber-500)", violet: "var(--violet-500)", red: "var(--red-500)" };
  const FOLDER_ICONS = ["folder", "book-open", "graduation-cap", "calculator", "flask-conical", "languages", "palette", "code", "briefcase", "box", "megaphone", "user-round", "heart", "globe", "music", "dumbbell"];
  const folder = id => id ? D.folders.find(f => f.id === id) : null;
  const kids = id => D.folders.filter(f => (f.parent || null) === (id || null));
  const fpath = id => { const out = []; for (let f = folder(id); f; f = folder(f.parent)) out.unshift(f); return out; };
  const descendants = id => kids(id).flatMap(k => [k, ...descendants(k.id)]);
  const subtreeIds = id => [id, ...descendants(id).map(f => f.id)];
  const deepItems = (id, types) => { const ids = new Set(subtreeIds(id)); return allItems().filter(({ t, x }) => ids.has(x.folder) && (!types || types.includes(t))); };
  const folderIcon = (f, size = 16) => f.emoji ? `<span class="emoji" style="font-size:${Math.round(size * .82)}px;width:${size}px;text-align:center">${f.emoji}</span>` : ic(f.icon || "folder", size, FOLDER_COLORS[f.color || ""] || "");
  const folderName = id => { const f = folder(id); return f ? f.name : ""; };
  // knowledge base: the nearest explicit kb flag up the tree decides (subfolders inherit, can switch off)
  const kbState = f => { for (let x = f; x; x = folder(x.parent)) if (x.kb != null) return { on: x.kb, from: x }; return { on: false, from: null }; };
  // project folders: progress = done / all ToDos anywhere inside the folder
  const projProgress = f => { const ts = deepItems(f.id, ["todo"]).map(i => i.x); return ts.length ? Math.round(ts.filter(t => t.done).length / ts.length * 100) : 0; };
  const projects = () => D.folders.filter(f => f.project);
  const revealFolder = id => fpath(id).forEach(f => S.openFolders.add(f.id));

  /* ---------- spaces: Start shows every space, a space only its own folders and elements ---------- */
  // top-level folders and elements without a folder carry `space`; subfolders and everything in a folder take it from there
  const SPACE_ICONS = ["house", "graduation-cap", "briefcase", "code", "rocket", "heart", "dumbbell", "palette", "music", "globe", "book-open", "flask-conical", "megaphone", "user-round", "sprout", "plane"];
  const spaceById = id => D.spaces.find(s => s.id === id);
  const lastSpaceId = () => spaceById(S.lastSpace) ? S.lastSpace : D.spaces[0].id;
  const spaceTile = (s, size = 18) => `<span class="sp-tile" style="--c:${FOLDER_COLORS[s.color || ""] || "var(--text-secondary)"};width:${size}px;height:${size}px">${ic(s.icon || "box", Math.round(size * .62))}</span>`;
  const spaceName = x => { const s = D.spaces.length > 1 && x && spaceById(x.space); return s ? s.name : ""; }; // only worth saying with more than one space
  const roots = sp => kids(null).filter(f => !sp || f.space === sp);
  /* ---------- modules: beyond the core (ToDos, events, notes, files, folders) a space shows only what it switched on ---------- */
  // a switched-off module is gone from the space: no sidebar entry, no type in "New", none of its elements in lists; nothing is deleted
  const MODULES = [
    { id: "learn", name: "Learn", icon: "graduation-cap", desc: "Decks, practice, tutor and learning progress" },
    { id: "projects", name: "Projects", icon: "folder-kanban", desc: "Folders with a target date and progress, and a timeline" },
    { id: "boards", name: "Boards", icon: "square-kanban", desc: "Pages with columns to track goals, ToDos, events, decks and notes" },
    { id: "time", name: "Time tracking", icon: "timer", desc: "Timer, week grid and reports" },
    { id: "canvas", name: "Canvas", icon: "layout-dashboard", desc: "Free boards for flowcharts and sketches" },
    { id: "ai", name: "AI", icon: "sparkles", desc: "Assistant, chats and sources", later: true },
  ];
  // a new space starts from a template; its modules can be changed at any time after
  const SPACE_TPLS = [
    { id: "school", name: "School", icon: "graduation-cap", mods: ["learn", "boards"], desc: "Subjects with decks, practice and goal boards" },
    { id: "project", name: "Project", icon: "rocket", mods: ["projects", "boards", "time", "canvas"], desc: "Target dates, boards, time tracking and canvas" },
    { id: "blank", name: "Blank", icon: "square-dashed", mods: [], desc: "Only the core" },
  ];
  // spaces from before modules keep everything they could do; Goals became Boards
  D.spaces.forEach(s => { if (Array.isArray(s.mods)) s.mods = s.mods.map(m => m === "goals" ? "boards" : m); });
  D.spaces.forEach(s => { if (!Array.isArray(s.mods)) s.mods = MODULES.filter(m => !m.later).map(m => m.id); });
  const modOn = (sp, m) => { const s = spaceById(sp); return !!(s && s.mods.includes(m)); };
  const modHere = m => S.space ? modOn(S.space, m) : D.spaces.some(s => s.mods.includes(m)); // on Start: in any space
  const tplOf = mods => SPACE_TPLS.find(t => t.mods.length === mods.length && t.mods.every(m => mods.includes(m)));
  // the module of a page, an element type and a data list (none: the core)
  const routeMod = r => { const [p, a] = r.split("/"); return p === "wiki" ? "learn" : p === "ai" || (p === "files" && a === "kb") ? "ai" : p === "work" && a === "canvas" ? "canvas" : p === "plan" ? { timelines: "projects", roadmap: "projects", goals: "boards", boards: "boards", time: "time" }[a || "timelines"] || null : null; };
  const TYPE_MOD = { goal: "boards", deck: "learn", canvas: "canvas", chat: "ai" };
  const LIST_MOD = { horizons: "boards", boards: "boards", decks: "learn", canvases: "canvas", chats: "ai", timeLog: "time" };
  // keep `space` right on everything before each render: a folder follows its top folder, an element its folder, a ToDo's time block
  // its ToDo, tracked time what it was tracked on; whatever has none yet was just made, so it belongs to the open space
  // (on Start: the space opened last).
  function spaceSync() {
    const ids = new Set(D.spaces.map(s => s.id)), fb = S.space || lastSpaceId(), own = x => ids.has(x.space) ? x.space : (x.space = fb);
    D.folders.forEach(f => { const top = fpath(f.id)[0] || f; f.space = top === f ? own(f) : own(top); });
    const fsp = new Map(D.folders.map(f => [f.id, f.space]));
    allItems().forEach(({ t, x }) => { const blk = t === "event" && x.todo && todo(x.todo); x.space = blk ? blk.space : fsp.get(x.folder) || own(x); });
    (D.boards || []).forEach(own);
    D.timeLog.forEach(e => { const src = e.todo ? todo(e.todo) : e.deck ? find("deck", e.deck) : null; e.space = fsp.get(logFolder(e)) || (src && src.space) || own(e); });
    D.trash.forEach(e => { if (e.item) e.item.space = fsp.get(e.item.folder) || own(e.item); });
  }
  // while a space is open, every list in the page only holds that space's part: the full lists come back right after drawing
  const SCOPED = ["folders", "todos", "events", "horizons", "boards", "notes", "stickies", "canvases", "decks", "files", "chats", "timeLog"];
  function scoped(draw) {
    const mods = new Map(D.spaces.map(sp => [sp.id, sp.mods])), keep = k => x => (!S.space || x.space === S.space) && (!LIST_MOD[k] || (mods.get(x.space) || []).includes(LIST_MOD[k]));
    const full = {}; SCOPED.forEach(k => { full[k] = D[k]; D[k] = D[k].filter(keep(k)); });
    try { return draw(); } finally { SCOPED.forEach(k => { D[k] = full[k]; }); }
  }
  // the space a page belongs to: a folder's or an element's own; null for pages every space shares
  function routeSpace(route) {
    const [p, a] = route.split("/");
    if (p === "folder") { const f = folder(a); return f ? f.space : null; }
    if (!a || /^(start|pin|settings)$/.test(p)) return null;
    const hit = allItems().find(({ t, x }) => TYPES[t].fam === "content" && TYPES[t].route(x) === route);
    return hit ? hit.x.space : null;
  }
  // Linear-style section: muted label followed by a small solid caret
  const section = (key, label, body, action = "", route) => `<div class="sec${S.closedSecs.has(key) ? " closed" : ""}" data-fold="sec:${key}"><div class="sec-head${route ? " linked" + (S.route === route || S.route.startsWith(route + "/") ? " active" : "") : ""}" data-a="${route ? "opensec:" + key + "|" + route : "sec:" + key}"><span>${label}</span>${route ? `<span class="caret-hit" data-a="sec:${key}" title="Expand / collapse"><span class="caret"></span></span>` : `<span class="caret"></span>`}${action}</div><div class="fold-body"${S.closedSecs.has(key) ? " inert" : ""}><div class="sec-body sb-group">${body}</div></div></div>`;
  // a goal's place in time (Now, Next or Later), its status, and its progress from its milestones (null without any)
  const GOAL_ST = [["on", "On track", "circle-check"], ["risk", "At risk", "circle-alert"], ["off", "Off track", "circle-x"], ["idea", "No status", "circle-dashed"]];
  const goalSt = g => GOAL_ST.find(s => s[0] === g.conf) || GOAL_ST[3];
  const goalPct = g => (g.steps || []).length ? Math.round(g.steps.filter(s => s.done).length / g.steps.length * 100) : null;
  // focus an inline-editable field and select its text
  const focusEdit = sel => setTimeout(() => { const el = document.querySelector(sel); if (!el) return; el.focus(); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });

  /* ---------- top bar & rail ---------- */
  // the switcher top left names where you are (Start or a space) and opens the menu that moves between them
  const START_TILE = size => `<span class="sp-tile" style="--c:var(--text-secondary);width:${size}px;height:${size}px">${ic("house", Math.round(size * .62))}</span>`;
  function topbar(start) {
    const s = spaceById(S.space);
    return `<header class="topbar">
      <button class="ws-switch" data-a="wsmenu" aria-haspopup="menu" title="Switch space">${s ? spaceTile(s, 22) : START_TILE(22)}<span class="ws-name">${s ? esc(s.name) : "Start"}</span>${ic("chevron-down", 14, "var(--text-tertiary)")}</button>
      <button class="search" data-a="palette" aria-label="Search">${ic("search", 14)}<span class="q">Search ${esc(D.workspace.name)}…</span>${kbd([MOD, "S"])}</button>
      <div class="top-actions">
        <button class="ib" data-a="theme" title="Toggle theme">${ic(S.theme === "dark" ? "sun" : "moon")}</button>
        ${D.timer.running ? `<button class="btn sm tm-top" data-a="go:plan/time" title="Timer running · open Time tracking"><i class="tm-dot"></i><span class="mono" data-tm-clock>${tmClock()}</span></button>` : ""}
        ${start ? `<button class="ib top-me" data-a="usermenu" title="${esc(D.me)}" aria-label="Account">${av(D.me, 22)}</button>` : ""}</div>
    </header>`;
  }
  /* ---------- pages: every page the sidebar can show ---------- */
  // area = where it sits on the rail; mod = the module it needs; kids = its sub-pages; D.nav keeps what is pinned to the top,
  // what is hidden and the order in each group (the same for every space; a page whose module is off is left out there)
  const AREAS = [["plan", "route", "Plan"], ["work", "kanban", "Work"], ["wiki", "notebook-text", "Learn"], ["files", "folder-open", "Files"]];
  const PAGES = [
    { k: "inbox", area: "plan", r: "pin/inbox", icon: "inbox", label: "Inbox", count: () => ibxOverdue().length },
    { k: "calendar", area: "plan", r: "pin/calendar", icon: "calendar", label: "Calendar" },
    { k: "todos", area: "plan", r: "pin/todos", icon: "list-checks", label: "ToDos" },
    { k: "boards", area: "plan", r: "plan/boards", icon: "square-kanban", label: "Boards", mod: "boards", add: ["board-add", "New board"],
      kids: () => D.boards.map(b => ({ r: "plan/boards/" + b.id, icon: "columns-3", label: b.name || "Untitled board" })) },
    { k: "roadmap", area: "plan", r: "plan/timelines", icon: "chart-gantt", label: "Timeline", mod: "projects" },
    { k: "time", area: "plan", r: "plan/time", icon: "timer", label: "Time tracking", mod: "time",
      kids: () => [["sessions", "list", "Sessions"], ["reports", "chart-column", "Reports"]].map(([t, icon, label]) => ({ r: "plan/time/" + t, icon, label })) },
    { k: "notes", area: "work", r: "work/notes", icon: "notebook-pen", label: "Notes", add: ["note-add", "New note"],
      kids: () => D.notes.map(n => ({ r: "work/notes/" + n.id, icon: "file-text", label: TYPES.note.name(n), drag: "note:" + n.id })) },
    { k: "stickies", area: "work", r: "work/stickies", icon: "sticky-note", label: "Stickies" },
    { k: "canvas", area: "work", r: "work/canvas", icon: "layout-dashboard", label: "Canvas", mod: "canvas", add: ["canvas-add", "New canvas"],
      kids: () => D.canvases.map(b => ({ r: "work/canvas/" + b.id, icon: "layout-dashboard", label: b.name, drag: "canvas:" + b.id })) },
    { k: "flashcards", area: "wiki", r: "wiki/flashcards", icon: "gallery-vertical-end", label: "Flashcards", mod: "learn" },
    { k: "practice", area: "wiki", r: "wiki/practice", icon: "dumbbell", label: "Practice", mod: "learn",
      kids: () => [{ r: "wiki/practice/test", icon: "clipboard-check", label: "Test" }, { r: "wiki/practice/braindump", icon: "brain", label: "Brain dump" }] },
    { k: "tutor", area: "wiki", r: "wiki/tutor", icon: "graduation-cap", label: "AI Tutor", mod: "learn",
      kids: () => [{ r: "wiki/tutor/chat", icon: "messages-square", label: "Conversation mode" }, { r: "wiki/tutor/summary", icon: "scroll-text", label: "Summary" }] },
    { k: "progress", area: "wiki", r: "wiki/progress", icon: "trending-up", label: "Track & progress", mod: "learn" },
    { k: "files", area: "files", r: "files/all", icon: "files", label: "Files", act: r => /^files\/(all|file)(\/|$)/.test(r) },
    { k: "recent", area: "files", r: "files/recent", icon: "clock", label: "Recent" },
    { k: "starred", area: "files", r: "files/starred", icon: "star", label: "Starred" },
    { k: "trash", area: "files", r: "files/trash", icon: "trash-2", label: "Trash", count: () => D.trash.length },
  ];
  const NAV_DEFAULT = () => ({ pinned: ["inbox", "calendar", "todos"], hidden: [], order: {} });
  D.nav = Object.assign(NAV_DEFAULT(), D.nav);
  const pageByKey = k => PAGES.find(p => p.k === k);
  const pageOf = r => PAGES.find(p => r === p.r || r.startsWith(p.r + "/")) || (r.startsWith("files/file/") ? pageByKey("files") : null);
  const pageOn = p => !p.mod || (S.space ? modOn(S.space, p.mod) : modHere(p.mod));
  const pinnedPages = (all = false) => D.nav.pinned.map(pageByKey).filter(p => p && (all || pageOn(p)));
  // an area's pages in their order; without `all` only those the sidebar shows (switched on, not pinned, not hidden)
  const areaKeys = a => { const o = D.nav.order[a] || [], at = p => { const i = o.indexOf(p.k); return i < 0 ? 100 + PAGES.indexOf(p) : i; }; return PAGES.filter(p => p.area === a).sort((x, y) => at(x) - at(y)).map(p => p.k); };
  const areaPages = (a, all = false) => areaKeys(a).map(pageByKey).filter(p => !D.nav.pinned.includes(p.k) && (all || (pageOn(p) && !D.nav.hidden.includes(p.k))));
  // the rail shows an area only while it has a page of its own to show
  const areasHere = () => AREAS.filter(([a]) => areaPages(a).length);
  const areaNow = () => { const ok = areasHere().map(x => x[0]); return ok.includes(S.curProd) ? S.curProd : ok[0] || "plan"; };
  const areaRoute = a => { const last = S.lastRoute[a], pg = last && pageOf(last), list = areaPages(a); return pg && list.includes(pg) ? last : list.length ? list[0].r : "pin/inbox"; };
  // put page k right before or after page ref, in the group k is in (the pinned group or its area)
  function navPlace(k, ref, after) {
    const pin = D.nav.pinned.includes(k), area = pageByKey(k).area, list = pin ? D.nav.pinned.slice() : areaKeys(area);
    if (!list.includes(ref) || k === ref) return;
    list.splice(list.indexOf(k), 1); list.splice(list.indexOf(ref) + (after ? 1 : 0), 0, k);
    if (pin) D.nav.pinned = list; else D.nav.order[area] = list;
  }
  // one step up or down among the pages the sidebar shows (all = among every page of the group, as the settings list them)
  function navMove(k, d, all) {
    const p = pageByKey(k), sib = (D.nav.pinned.includes(k) ? pinnedPages(all) : areaPages(p.area, all)).map(x => x.k), j = sib.indexOf(k) + d;
    if (j < 0 || j >= sib.length) return; navPlace(k, sib[j], d > 0); render();
  }
  function navPin(k, on, ref, after) {
    const p = pageByKey(k); if (!p) return;
    D.nav.pinned = D.nav.pinned.filter(x => x !== k);
    if (on) { D.nav.hidden = D.nav.hidden.filter(x => x !== k); D.nav.pinned.push(k); }
    else if (pageOf(S.route) === p) S.curProd = p.area; // the page you are on: its area's sidebar now shows it
    if (ref) navPlace(k, ref, after);
    render(); toast(on ? p.label + " pinned to the top" : p.label + " back in " + AREAS.find(a => a[0] === p.area)[2]);
  }
  function navHide(k, hide) {
    const p = pageByKey(k); if (!p) return;
    D.nav.hidden = D.nav.hidden.filter(x => x !== k);
    if (hide) { D.nav.hidden.push(k); D.nav.pinned = D.nav.pinned.filter(x => x !== k); }
    render(); toast(hide ? p.label + " hidden · Settings › Sidebar shows it again" : p.label + " shown");
  }
  // right-click on a page in the sidebar
  function navMenu(el, k) {
    const p = pageByKey(k); if (!p) return;
    const pin = D.nav.pinned.includes(k), sib = pin ? pinnedPages() : areaPages(p.area), i = sib.indexOf(p);
    openMenu(el, [
      { icon: pin ? "pin-off" : "pin", label: pin ? "Unpin from the top" : "Pin to the top", run: () => navPin(k, !pin) },
      ...(i > 0 ? [{ icon: "arrow-up", label: "Move up", run: () => navMove(k, -1) }] : []),
      ...(i >= 0 && i < sib.length - 1 ? [{ icon: "arrow-down", label: "Move down", run: () => navMove(k, 1) }] : []),
      { icon: "eye-off", label: "Hide from the sidebar", run: () => navHide(k, true) },
      "-",
      { icon: "sliders-horizontal", label: "Customize sidebar…", run: () => go("settings/sidebar") },
    ]);
  }
  function rail(cur) {
    const b = (id, icon, label, key) => `<button class="rail-btn${cur === id ? " active" : ""}" data-a="product:${id}" aria-label="${label}"><span class="tile">${ic(icon, 20)}</span><span class="rail-lbl">${label}</span><span class="tip">${label}${key ? kbd([key]) : ""}</span></button>`;
    return `<nav class="rail" aria-label="Areas">${areasHere().map(([id, icon, label]) => b(id, icon, label)).join("")}
      <div class="rail-bottom">${b("settings", "settings", "Settings", ",")}<div class="rail-sep" style="margin:0"></div><button class="rail-btn" data-a="usermenu" aria-label="${esc(D.me)}"><span class="tile">${av(D.me, 22)}</span><span class="tip">${esc(D.me)}</span></button></div></nav>`;
  }

  /* ---------- sidebars ---------- */
  // a page in the sidebar; with sub-pages it folds open (the caret), and the row itself opens the page
  function navRow(p) {
    const kids = p.kids && p.kids(), n = p.count && p.count(), dnd = ` data-nav="${p.k}" draggable="true"`;
    if (!kids) return nav(p.r, p.icon, p.label, { match: p.r, active: p.act ? p.act(S.route) : null, count: n || "", attrs: dnd });
    const id = "x-" + p.k, open = S.openFolders.has(id);
    return `<div class="tree${open ? " open" : ""}" data-fold="tree:${id}">
      <button class="nav team${S.route === p.r ? " active" : ""}" data-a="openrow:${id}|${p.r}"${dnd} aria-expanded="${open}">${ic(p.icon)}<span class="lbl">${p.label}</span><span class="caret-hit" data-a="tfold:${id}" title="${open ? "Collapse" : "Expand"}"><span class="caret"></span></span>${p.add ? `<span class="more" data-a="${p.add[0]}" title="${p.add[1]}">${ic("plus", 14)}</span>` : ""}</button>
      <div class="fold-body"${open ? "" : " inert"}><div class="fold-inner">${kids.map(k => nav(k.r, k.icon, k.label, { sub: true, drag: k.drag })).join("") || `<div class="nav sub empty-sub"><span class="lbl">Empty</span></div>`}</div></div>
    </div>`;
  }
  function sbFoot() {
    return `<div class="sb-foot"><button class="ib compose" data-a="shortcuts" title="Help and shortcuts">${ic("circle-help")}</button></div>`;
  }
  const FOLDERS_SEC_ACT = `<span class="ib sm sec-act" data-a="newfolder" title="New folder">${ic("plus", 14)}</span>`;
  // an area's sidebar: its name, search and "New", the pinned pages (the same in every area), the area's pages, the folders
  function sidebarArea(a) {
    const list = areaPages(a), name = (AREAS.find(x => x[0] === a) || [])[2] || "";
    return `<div class="sb-titlebar"><span class="sb-name">${name}</span><button class="ib" data-a="collapse" title="${S.collapsed ? "Keep the sidebar open" : "Collapse sidebar"}  [">${ic("panel-left")}</button></div>
      <div class="sb-top"><div class="sb-tools">
        <button class="ib" data-a="palette" title="Search  ${MOD}+S">${ic("search")}</button>
        <button class="ib compose" data-a="qc" title="New  C">${ic("square-pen")}</button>
      </div><div class="sb-group pinned" data-navgrp="pinned">${pinnedPages().map(navRow).join("")}</div></div>
      ${list.length ? `<div class="sb-group" data-navgrp="${a}">${list.map(navRow).join("")}</div>` : ""}
      ${section("folders", "Folders", folderForest(), FOLDERS_SEC_ACT, "files/folders")}
      ${sbFoot()}`;
  }
  const liveFiles = () => D.files;
  const kbTree = k => ({ id: k.id, name: k.name, items: liveFiles().filter(f => k.files.includes(f.name)) });
  // a folder in the sidebar: the row opens the folder page, the caret folds out its subfolders; elements are only on the folder page
  function folderNode(f, depth) {
    const sub = kids(f.id), open = !!sub.length && S.openFolders.has(f.id), pad = 8 + Math.min(depth, 4) * 14;
    return `<div class="tree${open ? " open" : ""}" data-fold="tree:${f.id}">
      <button class="nav team${S.route === "folder/" + f.id ? " active" : ""}" style="padding-left:${pad}px" data-a="openfolder:${f.id}" data-drop="${f.id}" data-drag="folder:${f.id}" draggable="true"${sub.length ? ` aria-expanded="${open}"` : ""}>${folderIcon(f)}<span class="lbl">${esc(f.name)}</span>${sub.length ? `<span class="caret-hit" data-a="tfold:${f.id}" title="${open ? "Collapse" : "Expand"}"><span class="caret"></span></span>` : ""}</button>
      ${sub.length ? `<div class="fold-body"${open ? "" : " inert"}><div class="fold-inner">${sub.map(k => folderNode(k, depth + 1)).join("")}</div></div>` : ""}
    </div>`;
  }
  const folderForest = () => kids(null).map(f => folderNode(f, 0)).join("") || `<div class="nav sub empty-sub" style="padding-left:8px"><span class="lbl">No folders yet</span></div>`;
  // settings: the workspace, then each space (name, look, modules), then what only applies to you
  function sidebarSettings() {
    const s = (id, icon, label) => nav("settings/" + id, icon, label);
    return `<div class="sb-head"><button class="nav back" data-a="back">${ic("chevron-left")}<span class="lbl">Back to app</span></button></div>
      <div class="ws-card"><span class="ws-logo">${D.workspace.initial}</span><div class="meta"><div class="name">${esc(D.workspace.name)}</div><div class="role">Owner</div></div><span class="badge">${D.workspace.plan}</span></div>
      ${section("adm", "Workspace", s("general", "building-2", "General") + s("members", "users", "Members") + s("billing", "credit-card", "Billing and plans") + s("imports", "download", "Imports") + s("exports", "upload", "Exports"))}
      ${section("spc", "Spaces", D.spaces.map(sp => nav("settings/space/" + sp.id, "", sp.name, { lead: spaceTile(sp, 16) })).join("") + `<button class="nav" data-a="space-new">${ic("plus", 16, "var(--text-tertiary)")}<span class="lbl">New space</span></button>`)}
      ${section("acct", "Account", s("profile", "user-round", "Profile") + s("preferences", "palette", "Preferences") + s("sidebar", "sliders-horizontal", "Sidebar"))}
      ${sbFoot()}`;
  }
  // Settings › Sidebar: every page by group, to pin, hide and order
  function navSettings() {
    const row = p => { const pin = D.nav.pinned.includes(p.k), hid = D.nav.hidden.includes(p.k), m = p.mod && MODULES.find(x => x.id === p.mod), where = AREAS.find(a => a[0] === p.area)[2];
      return `<div class="box-row nv-row${hid ? " off" : ""}"><div class="l"><b>${ic(p.icon, 14)} ${p.label}</b><span>${pin ? "From " + where : ""}${pin && m ? " · " : ""}${m ? m.name + " module" + (pageOn(p) ? "" : " · off in this space") : ""}</span></div>
        <span class="nv-acts"><button class="ib sm" data-a="nav-move:${p.k}|-1" title="Move up">${ic("arrow-up", 14)}</button><button class="ib sm" data-a="nav-move:${p.k}|1" title="Move down">${ic("arrow-down", 14)}</button>
        <button class="ib sm nv-pin${pin ? " on" : ""}" data-a="nav-pin:${p.k}" title="${pin ? "Unpin from the top" : "Pin to the top"}" aria-pressed="${pin}">${ic(pin ? "pin-off" : "pin", 14)}</button>
        <button class="switch${hid ? "" : " on"}" data-a="nav-show:${p.k}" role="switch" aria-checked="${!hid}" aria-label="Show ${p.label}"></button></span></div>`; };
    const pins = pinnedPages(true);
    return `<h1>Sidebar</h1><p class="desc">Pinned pages sit at the top of every area. The rest stay in their area on the rail. In the sidebar you can also drag a page to a new place, or right-click it.</p>
      <div class="label-mono set-lbl">Pinned at the top</div><div class="box">${pins.map(row).join("") || `<div class="box-row"><div class="l"><span>Nothing pinned</span></div></div>`}</div>
      ${AREAS.map(([a, icon, name]) => `<div class="label-mono set-lbl">${ic(icon, 12)} ${name}</div><div class="box">${areaPages(a, true).map(row).join("") || `<div class="box-row"><div class="l"><span>Every page of ${name} is pinned</span></div></div>`}</div>`).join("")}
      <div style="margin-top:16px;display:flex;justify-content:flex-end"><button class="btn" data-a="nav-reset">${ic("rotate-ccw", 14)}Reset to default</button></div>`;
  }
  // Settings › a space: name, icon and colour, its modules, and deleting it
  function spaceSettings(sp) {
    const c = FOLDER_COLORS[sp.color || ""] || "", row = (t, d, ctl) => `<div class="box-row"><div class="l"><b>${t}</b><span>${d}</span></div>${ctl}</div>`;
    const icons = SPACE_ICONS.map(n => `<button class="ib${sp.icon === n ? " on" : ""}" data-a="sp-look:${sp.id}|icon|${n}" title="${n}">${ic(n, 16, c)}</button>`).join("");
    const colors = Object.keys(FOLDER_COLORS).map(k => `<button class="fd-color${(sp.color || "") === k ? " on" : ""}" data-a="sp-look:${sp.id}|color|${k}" title="${k || "Default"}" style="background:${FOLDER_COLORS[k] || "var(--text-secondary)"}"></button>`).join("");
    return `<h1 class="set-sp-title">${spaceTile(sp, 28)}<span>${esc(sp.name)}</span></h1><p class="desc">One space per area of your life, with its own folders and modules. Start shows what is due in every space.</p>
      <div class="box">${row("Name", "Shown in the switcher and on Start.", `<input class="input" id="sp-name" data-sp="${sp.id}" value="${esc(sp.name)}" autocomplete="off">`)}
        <div class="box-row set-stack"><div class="l"><b>Icon</b></div><div class="fd-icons">${icons}</div></div>
        <div class="box-row"><div class="l"><b>Colour</b></div><div class="fd-colors">${colors}</div></div></div>
      <div class="label-mono set-lbl">Modules</div><div class="box">${modRows(sp.mods, "spmod:" + sp.id + "|")}</div>
      <p class="sd-note">A module you switch off disappears from this space. Nothing is deleted: its elements come back when you switch it on again.</p>
      ${D.spaces.length > 1 ? `<div class="label-mono set-lbl">Delete</div><div class="box">${row("Delete this space", "Its folders and elements move to another space.", `<button class="btn sm danger-btn" data-a="space-del:${sp.id}">${ic("trash-2", 13)}Delete space</button>`)}</div>` : ""}`;
  }

  /* ---------- shared content pieces ---------- */
  function header(title, opts = {}) {
    // Start and its Inbox, Calendar and ToDos have no sidebar: those three lead back to Start instead
    const bare = !S.space && /^(start|pin)$/.test(S.route.split("/")[0]), back = bare && S.route !== "start" ? `<button class="ph-back" data-a="go:start">${ic("house", 14)}Start</button><span class="crumb-sep">›</span>` : "";
    return `<div class="ph">${S.collapsed && !bare ? `<button class="ib" data-a="collapse" title="Show sidebar">${ic("panel-left")}</button>` : ""}${back}${opts.lead || ""}<span class="title">${title}</span>${opts.mid || ""}<span class="spacer"></span>${opts.actions || ""}</div>`;
  }
  function emptyState(icon, title, text, acts = "") {
    return `<div class="empty">${ic(icon, 44)}<h3>${title}</h3><p>${text}</p>${acts ? `<div class="acts">${acts}</div>` : ""}</div>`;
  }
  const ago = u => !u ? "–" : u === "now" ? "just now" : u + " ago";
  // short, type-specific detail shown next to an element in tables
  function itemDetail(t, x) {
    if (t === "todo") { if (x.done || !x.due) return ""; const dd = dayDiff(x.due); return `<span style="${dd < 0 ? "color:var(--danger)" : ""}">${x.due}</span>`; }
    if (t === "goal") return x.target ? esc(goalWhen(x)) : x.conf !== "idea" ? goalSt(x)[1] : "";
    if (t === "event") return fmtShort(x.date) + (x.endDate ? " – " + fmtShort(x.endDate) : "");
    if (t === "deck") return x.cards.length + " cards";
    if (t === "canvas") return x.items.length + " items";
    if (t === "file") return x.size;
    if (t === "chat") return x.log.length ? Math.ceil(x.log.length / 2) + " messages" : "Empty";
    return ago(x.updated);
  }
  // secondary column: what matters most for each type
  function itemMeta(t, x) {
    if (t === "todo") { const p = prio(x.prio); return p.id ? `<span style="display:inline-flex;align-items:center;gap:5px">${ic(p.icon, 12, p.color)}${p.name}</span>` : ""; }
    if (t === "goal") { const p = goalPct(x); return [x.conf !== "idea" ? goalSt(x)[1] : "", p != null ? p + "%" : ""].filter(Boolean).join(" · "); }
    if (t === "event") return (x.allDay ? "All day" : fmtT(x.start) + " – " + fmtT(x.end)) + (x.rrule ? " · repeats" : "");
    if (t === "note") return esc((x.labels || []).join(", "));
    if (t === "deck") { const n = x.cards.filter(c => !c.known).length; return n ? n + " to learn" : "Mastered"; }
    if (t === "file") return esc(x.owner || "");
    return TYPES[t].label;
  }
  // one table row for any element: open on click, drag into a folder, right-click or "…" for actions
  const itemLead = (t, x) => t === "todo" ? `<button class="todo-ck${x.done ? " on" : ""}" data-a="todo:${x.id}" title="${x.done ? "Mark as open" : "Mark as done"}">${x.done ? ic("check", 11) : ""}</button>` : ic(TYPES[t].icon(x), 16, "var(--text-secondary)");
  function itemRow({ t, x }, opts = {}) {
    const T = TYPES[t], lead = itemLead(t, x);
    return `<div class="coll-row c-item${t === "todo" && x.done ? " is-done" : ""}${t === "todo" ? selRow(x.id) : ""}" data-a="open:${t}|${x.id}" data-drag="${t}:${x.id}" draggable="true">
      <span class="coll-name">${lead}<span>${esc(T.name(x))}</span>${x.starred ? ic("star", 12, "var(--hl)") : ""}</span>
      <span class="mono" style="color:var(--text-tertiary)">${opts.folderCol ? esc(folderName(x.folder) || "No folder") : itemMeta(t, x)}</span>
      <span class="mono" style="color:var(--text-tertiary)">${itemDetail(t, x)}</span>
      <button class="ib sm" data-a="imenu:${t}|${x.id}" title="More">${ic("ellipsis", 14)}</button></div>`;
  }
  const folderField = (fid, act) => { const f = folder(fid); return `<span class="chip${f ? "" : " is-empty"}" data-a="${act}" title="Folder">${f ? folderIcon(f, 13) : ic("folder-plus", 13)}${f ? esc(f.name) : "No folder"}</span>`; };
  const folderChip = (t, x) => { const f = folder(x.folder); return `<span class="chip${f ? "" : " is-empty"}" data-a="move:${t}|${x.id}" title="Move to folder">${f ? folderIcon(f, 13) : ic("folder-plus", 13)}${f ? esc(f.name) : "No folder"}</span>`; };
  // rows grouped by type (in registry order), each group with a small label
  const itemGroups = (items, opts) => TYPE_KEYS.map(t => { const list = items.filter(i => i.t === t); return list.length ? `<div class="coll-sub label-mono">${TYPES[t].plural}</div>` + list.map(i => itemRow(i, opts)).join("") : ""; }).join("");

  // what an entry is about: its note, otherwise its ToDo or deck
  const tmWhat = e => e.note || (e.todo && (todo(e.todo) || {}).text) || (e.deck && (D.decks.find(k => k.id === e.deck) || {}).name) || "Tracked time";
  // durations are minutes and may carry seconds (the timer measures to the second; typed times are whole minutes)
  const tmSecs = m => Math.round(m * 60);
  const tmDur = m => { const s = tmSecs(m), h = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60; // 45 s, 4 min 30 s, 1h 5 min
    return s < 60 ? s + " s" : h ? h + "h" + (mm ? " " + mm + " min" : "") : mm + " min" + (ss ? " " + ss + " s" : ""); };
  const tmShort = m => { const s = tmSecs(m); return s < 60 ? s + "s" : s < 3570 ? Math.round(s / 60) + "m" : (Math.round(s / 360) / 10).toString().replace(/\.0$/, "") + "h"; }; // 45s, 12m, 4.8h: for tight spots

  /* ---------- views ---------- */
  const stat = (v, k, icon) => `<div class="stat"><div style="display:flex;justify-content:space-between;align-items:center"><span class="v">${v}</span>${ic(icon, 16, "var(--text-tertiary)")}</div><div class="k">${k}</div></div>`;
  // time left until a project's target ("15 Dec", plus an optional time; without one the moment that day begins):
  // the target is its first such date on or after the project's start; null when the text isn't a date
  function projTime(f) {
    const m = /^(\d{1,2})\s+([a-z]{3})/i.exec((f.project.target || "").trim()), mon = m ? MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase()) : -1;
    if (mon < 0) return null;
    const s = fromIso(f.project.start || TODAY_ISO); let t = new Date(s.getFullYear(), mon, +m[1]); if (t < s) t = new Date(s.getFullYear() + 1, mon, +m[1]);
    const at = new Date(t); at.setMinutes(inputToMin(f.project.time));
    return { total: Math.max(1, Math.round((t - s) / 864e5)), left: Math.round((t - TODAY) / 864e5), date: t, at, start: s };
  }
  // what the Target tile shows right now: a live countdown while it runs (unless hidden), otherwise whole days;
  // the ring is the share of the project's time that is left (amber in the last week or 15%, red once over)
  function tgtView(f) {
    const p = projTime(f); if (!p) return null;
    const ms = p.at - Date.now(), running = ms > 0, live = running && !f.project.noCountdown, n = Math.abs(p.left), when = fmtShort(iso(p.date)) + (f.project.time ? ", " + fmtT(inputToMin(f.project.time)) : "");
    const pct = p.left < 0 ? 100 : Math.max(0, Math.min(100, ms / Math.max(1, p.at - p.start) * 100)), state = p.left < 0 ? " over" : p.left <= 7 || pct <= 15 ? " soon" : "";
    const days = d => `${d}<small> ${d === 1 ? "day" : "days"}</small>`, two = x => String(x).padStart(2, "0"), sec = Math.floor(ms / 1000);
    if (live) return { p, pct, state, running, live, v: days(Math.floor(sec / 86400)), k: `${two(Math.floor(sec / 3600) % 24)}h ${two(Math.floor(sec / 60) % 60)}m ${two(sec % 60)}s · ${fmtShort(iso(p.date))}` };
    return { p, pct, state, running, live, v: p.left === 0 ? "Today" : days(n), k: `${p.left < 0 ? "over" : p.left === 0 ? "target" : "left"} · ${when}` };
  }
  function targetTile(f) {
    const t = tgtView(f); if (!t) return stat(esc(f.project.target || "–"), "Target", "target");
    const p = t.p, n = Math.abs(p.left), tip = p.left < 0 ? `${n} ${n === 1 ? "day" : "days"} past the target` : `${p.left} of ${p.total} days left`;
    const ring = `<svg class="tgt-ring${t.state}" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.5" pathLength="100"/>${t.pct > 0 ? `<circle class="a" cx="18" cy="18" r="15.5" pathLength="100" stroke-dasharray="${t.pct.toFixed(1)} 100"/>` : ""}</svg>`;
    const sw = t.running ? `<button class="tgt-sw" data-a="cd-toggle:${f.id}" title="${t.live ? "Hide the live countdown" : "Show the live countdown"}" aria-pressed="${t.live}">${ic(t.live ? "timer" : "timer-off", 13)}</button>` : "";
    return `<div class="stat" data-cd="${f.id}" data-live="${t.live ? 1 : 0}" title="${tip} · ${fmtShort(iso(p.date))} ${p.date.getFullYear()}${f.project.time ? ", " + fmtT(inputToMin(f.project.time)) : ""}"><div style="display:flex;justify-content:space-between;align-items:center"><span class="v">${t.v}</span>${ring}</div><div class="k tgt-k"><span class="tgt-t">${t.k}</span>${sw}</div></div>`;
  }
  // folder page: Files inside the folder, under its description and (for a project) its target and progress; its timeline from "…"
  function viewFolder(id) {
    const f = folder(id);
    if (!f) return header("Folder") + emptyState("folder-x", "Folder not found", "It may have been deleted.", `<button class="btn" data-a="go:files/folders">All folders</button>`);
    const path = fpath(id), sub = kids(id), items = itemsIn(id);
    const crumb = path.map((p, n) => n < path.length - 1 ? `<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="openfolder:${p.id}">${esc(p.name)}</span> <span class="crumb-sep">›</span> ` : esc(p.name)).join("");
    const actions = `<button class="ib" data-a="fmenu:${id}" title="More">${ic("ellipsis")}</button><button class="btn sm primary" data-a="qc:${id}">${ic("plus", 13)}New</button>`;
    // the timeline of the folder and its subfolders, opened from "…"
    if (S.ftab === "timeline" && modOn(f.space, "projects")) return header(crumb, { lead: folderIcon(f), actions: `<button class="btn sm" data-a="ftab:list">${ic("list", 13)}List</button>` + actions })
      + `<div class="scroll"><div class="coll"><div class="fd-area fd-tl">${tlToolbar(false)}<div class="fd-tl-scroll" data-keepx="f-${id}">${tlChart(subtreeIds(id), x => !!(x && x.id === id), { base: id })}</div></div></div></div>`;
    let proj = "";
    if (f.project && modOn(f.space, "projects")) {
      const t = tgtView(f), pct = projProgress(f), over = t && t.p.left < 0, n = t ? Math.abs(t.p.left) : 0;
      const when = !t ? "No target date" : t.p.left === 0 ? "Target today" : `${fmtShort(iso(t.p.date))} · ${n} ${n === 1 ? "day" : "days"} ${over ? "over" : "left"}`;
      proj = `<button class="fd-proj" data-a="fsettings:${id}" title="Project settings">${ic("target", 14, over ? "var(--danger)" : "var(--text-tertiary)")}<span${over ? ' style="color:var(--danger)"' : ""}>${when}</span><span class="fd-prog"><span class="bar"><span style="width:${pct}%"></span></span>${pct}%</span></button>`;
    }
    return viewFinder(id, (f.desc ? `<p class="coll-desc fx-desc">${esc(f.desc)}</p>` : "") + proj);
  }
  /* Inbox: three boxes — the last and next days as a timeline, what's coming up as a list, and what's overdue — under one filter */
  const IBX_DAYS = 14, IBX_TL = 60, IBX_BACK = 7; // days of a repeating event in the upcoming list · days ahead on the timeline · how far back a past event still waits for "done"
  const IBX_AHEAD = 365, IBX_MAX = 7; // how far ahead the upcoming list looks for everything else · entries Upcoming and Overdue show before they scroll

  /* now and ended: what runs at this moment, and what is over and still needs "done" or a new time */
  const absMin = (date, min) => isoDiff(TODAY_ISO, date) * 1440 + min; // minutes from today 00:00
  const occSpan = o => o.ev.allDay ? [absMin(o.date, 0), absMin(o.end, 1440)] : [absMin(o.date, o.ev.start || 0), absMin(o.end, o.ev.end || 0)];
  const spanText = m => m < 60 ? m + " min" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d";
  const evWhen = o => o.ev.allDay ? (o.end === o.date ? "All day" : fmtShort(o.date) + " – " + fmtShort(o.end)) : fmtT(o.ev.start) + " – " + fmtT(o.ev.end);
  // only open ToDos from the calendar, one row each: a planned one once its last time block is over (one planned again
  // for later waits), an unplanned one the day after its due date; events and focus time never ask for a review
  function endedItems() {
    const now = nowMin(), out = [];
    D.todos.filter(t => !t.done).forEach(t => {
      const o = lastBlock(t);
      if (o) { const end = occSpan(o)[1]; if (end <= now) out.push({ k: "todo", x: t, o, end, ref: "todo|" + t.id }); }
      else if (t.due && dayDiff(t.due) < 0) out.push({ k: "todo", x: t, end: absMin(dueIso(t), 1440), ref: "todo|" + t.id });
    });
    return out.sort((a, b) => b.end - a.end);
  }
  // the latest time block of a ToDo in the calendar (as an occurrence), if it has one
  const lastBlock = t => { const e = D.events.filter(x => x.todo === t.id && !x.rrule).sort((p, q) => p.date < q.date ? 1 : p.date > q.date ? -1 : (q.start || 0) - (p.start || 0))[0]; return e ? occFind(e.id + "@" + e.date) : null; };
  // a ref from the inbox back to its element: todo|id · event|occurrence key
  function revFind(ref) {
    const [k, a] = ref.split("|");
    if (k === "todo") { const x = todo(a); return x && { k, x, o: lastBlock(x), name: x.text }; }
    if (k === "event") { const o = occFind(a); return o && { k, o, x: o.ev, name: o.ev.title || "(No title)" }; }
    if (k === "goal") { const x = D.horizons.find(g => g.id === a); return x && { k, x, name: x.title }; }
    if (k === "review") { const x = D.decks.find(d => d.id === a); return x && { k, x, name: x.name }; }
    if (k === "project") { const x = folder(a); return x && { k, x, name: x.name }; }
    return null;
  }
  const revSnap = () => JSON.stringify({ events: D.events, todos: D.todos, folders: D.folders, horizons: D.horizons, decks: D.decks });
  function revDone(ref) {
    const r = revFind(ref); if (!r) return;
    const snap = revSnap();
    if (r.k === "event") r.x.doneOn = (r.x.doneOn || []).concat(r.o.date); else r.x.done = true;
    render(); undoToast(`${r.name} marked done`, snap);
  }
  // "Not done": the ToDo gets a new date, a planned one also a new time for its block; a goal a new target, a deck a new review day
  const RV_KIND = { todo: ["circle", "ToDo", "Not done — when should it happen instead?"], goal: ["goal", "Goal", "Not reached yet — pick a new target day."], review: ["gallery-vertical-end", "Review", "Missed — when do you want to review this deck?"] };
  function openReschedule(ref) {
    const r = revFind(ref); if (!r || !RV_KIND[r.k]) return;
    const fresh = r.k === "todo" ? !r.x.due && !r.o : r.k === "goal" && !r.x.target; // no date yet: it gets its first one
    const ev = r.o ? r.o.ev : null, date = ev && !ev.allDay && ev.start <= nowMin() ? addIso(TODAY_ISO, 1) : TODAY_ISO;
    S.rev = { ref };
    const field = (icon, body) => `<div class="ce-f">${ic(icon, 16, "var(--text-tertiary)")}<div class="ce-fb">${body}</div></div>`;
    const quick = [["Today", 0], ["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]].map(([l, n]) => `<button class="chip" data-a="rv-quick:${n}">${l}</button>`).join("");
    const when = ev && !ev.allDay ? `<input class="input ce-time" id="rv-start" type="time" step="900" value="${minToInput(ev.start)}"><span>–</span><input class="input ce-time" id="rv-end" type="time" step="900" value="${minToInput(ev.end)}">` : "";
    openLayer(`<div class="dialog rv" role="dialog" aria-modal="true" style="width:min(480px,calc(100vw - 32px))">
      <div class="dh"><span class="pill-crumb">${ic(RV_KIND[r.k][0], 13)}${RV_KIND[r.k][1]}</span><span class="crumb-sep">›</span><span style="font:var(--type-ui);font-weight:600">${fresh ? (r.k === "goal" ? "Set a target" : "Set a date") : r.k === "todo" ? "New time" : r.k === "goal" ? "New target" : "New review day"}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="db"><div class="rv-name">${esc(r.name)}</div><p class="rv-hint">${fresh ? (r.k === "goal" ? "When do you want to reach it?" : "When should it happen?") : RV_KIND[r.k][2]}</p>
        ${field("calendar-clock", `<div class="rv-quick">${quick}</div><div class="ce-when"><input class="input ce-date" id="rv-date" type="date" value="${date}">${when}</div>`)}</div>
      <div class="df"><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="rv-save">${fresh ? "Save date" : "Save new time"}</button></div></div>`, l => l.querySelector("#rv-date").focus());
  }
  function saveReschedule() {
    const r = S.rev && revFind(S.rev.ref), v = id => { const el = layer && layer.querySelector("#" + id); return el ? el.value : ""; }, date = v("rv-date");
    if (!r || !RV_KIND[r.k] || !date) return;
    const snap = revSnap();
    if (r.k === "goal") r.x.target = date; else if (r.k === "review") r.x.sr.next = date; else r.x.due = fmtDay(fromIso(date));
    if (r.o) { // the planned ToDo's time block moves along
      const o = r.o, ev = o.ev, span = isoDiff(o.date, o.end), d = { date, endDate: span ? addIso(date, span) : undefined };
      if (!ev.allDay) { d.start = inputToMin(v("rv-start")); d.end = inputToMin(v("rv-end")); if (!span && d.end <= d.start) d.end = Math.min(1440, d.start + CP().duration); }
      if (ev.rrule) { // this occurrence leaves the series and moves on its own
        ev.exdates = (ev.exdates || []).concat(o.date);
        const one = Object.assign(JSON.parse(JSON.stringify(ev)), d, { id: uid("e"), of: ev.id }); delete one.rrule; delete one.exdates; if (!one.endDate) delete one.endDate; D.events.push(one);
      } else { Object.assign(ev, d); if (!d.endDate) delete ev.endDate; }
    }
    S.rev = null; closeLayer(); render(); undoToast(`${r.name} moved to ${fmtShort(date)}`, snap);
  }
  function openRev(ref) {
    const r = revFind(ref); if (!r) return;
    if (r.k === "todo") return openPanel("todo", r.x.id);
    if (r.k === "event") return openEditor(r.o.key);
    if (r.k === "goal") return openItem("goal", r.x.id);
    if (r.k === "review") return openItem("deck", r.x.id);
    if (r.k === "project") return go("folder/" + r.x.id);
  }
  // an event occurrence counts as done once its day is in doneOn (one entry per occurrence, so a series stays open)
  const occDone = o => (o.ev.doneOn || []).includes(o.date);
  // goals with a target, decks with a next review and projects (folders) with a target date, as inbox entries:
  // upcoming until their moment has passed (a whole day: until it ends), overdue after that; a finished project drops out
  const IBX_META = { todo: ["circle", "ToDo"], event: ["calendar", "Event"], goal: ["goal", "Goal"], review: ["gallery-vertical-end", "Review"], project: ["target", "Project"] };
  const ibxFolder = i => i.k === "project" ? i.x.id : i.x.folder || null;
  const ibxName = i => i.k === "event" ? evTitle(i.x) : esc(i.k === "todo" ? i.x.text : i.k === "goal" ? i.x.title : i.x.name);
  function ibxDated() {
    const out = [], add = (k, x, date, tm) => out.push({ k, x, date, tm, s: tm == null ? null : absMin(date, tm), end: absMin(date, tm == null ? 1440 : tm), ref: k + "|" + x.id });
    D.horizons.forEach(g => { if (g.target) add("goal", g, g.target, g.targetTime ? inputToMin(g.targetTime) : null); });
    D.decks.forEach(k => { if (k.sr && k.sr.on && k.sr.next) add("review", k, k.sr.next, null); });
    if (modHere("projects")) D.folders.forEach(f => { const p = f.project && projTime(f); if (p && projProgress(f) < 100) add("project", f, iso(p.date), f.project.time ? inputToMin(f.project.time) : null); });
    return out;
  }
  // what's coming up from now on: open ToDos (at their time block, else on their due day), events that aren't over yet
  // and goals with a target; each { k, x, o?, date, s, e } — s/e in minutes from today 00:00, s null when it covers the day
  // series: a repeating event (and a public holiday) only within that many days, else they would fill the list
  function ibxUpcoming(days, series = days) {
    const now = nowMin(), to = addIso(TODAY_ISO, days - 1), sTo = addIso(TODAY_ISO, series - 1), out = [];
    calOccs(TODAY_ISO, to).forEach(o => {
      const ev = o.ev; if (ev.rsvp === "no" || ((ev.rrule || String(ev.id).startsWith("hol-")) && o.date > sTo)) return;
      const [s, e] = occSpan(o); if (e <= now) return;
      const x = ev.todo ? todo(ev.todo) : ev; if (!x || (ev.todo && x.done)) return;
      out.push({ k: ev.todo ? "todo" : "event", x, o, date: o.date < TODAY_ISO ? TODAY_ISO : o.date, s: ev.allDay || o.end !== o.date ? null : s, e });
    });
    D.todos.forEach(t => { const d = !t.done && t.due && !planned(t) && dueIso(t); if (d && d >= TODAY_ISO && d <= to) out.push({ k: "todo", x: t, date: d, s: null }); });
    ibxDated().forEach(i => { if (i.end > now && i.date >= TODAY_ISO && i.date <= to) out.push(i); });
    const at = i => i.s == null ? -1 : i.s;
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || at(a) - at(b));
  }
  // what's over and not done: open ToDos whose time has passed (see endedItems) and events of the last days not marked done
  function ibxOverdue() {
    const now = nowMin(), out = endedItems().map(r => Object.assign(r, { date: r.o ? r.o.date : dueIso(r.x) }));
    calOccs(addIso(TODAY_ISO, -IBX_BACK), TODAY_ISO).forEach(o => {
      const ev = o.ev; if (ev.todo || ev.rsvp === "no" || String(ev.id).startsWith("hol-") || occDone(o)) return;
      const end = occSpan(o)[1]; if (end <= now) out.push({ k: "event", x: ev, o, date: o.date, end, ref: "event|" + o.key });
    });
    ibxDated().forEach(i => { if (i.end <= now) out.push(i); });
    return out.sort((a, b) => b.end - a.end);
  }
  // the inbox filter, kept per browser: which kinds, which folder (with its subfolders; "none" = no folder) and the order of all three boxes
  const IBX_KINDS = [["todo", "ToDos"], ["event", "Events"], ["goal", "Goals"], ["review", "Reviews"], ["project", "Projects"]];
  const ibxKinds = () => IBX_KINDS.filter(([k]) => k === "review" ? modHere("learn") : k === "project" ? modHere("projects") : true);
  const IBX_ORDERS = [["time", "Time"], ["type", "Type"], ["folder", "Folder"], ["prio", "Priority"]];
  function ibxFilter() {
    const f = S.ibxF = S.ibxF || store.get("ibxF", {}) || {};
    f.types = Object.assign({ todo: true, event: true, goal: true, review: true, project: true }, f.types);
    if (!IBX_ORDERS.some(([k]) => k === f.order)) f.order = "time";
    if (!f.folder || (f.folder !== "none" && !folder(f.folder))) f.folder = "";
    return f;
  }
  const ibxSet = () => { store.set("ibxF", S.ibxF); render(); };
  const folderOrder = () => { const out = [], walk = list => list.forEach(f => { out.push(f.id); walk(kids(f.id)); }); walk(roots(S.space)); return out; };
  function ibxFolderMenu(el) { const F = ibxFilter(); folderPickMenu(el, F.folder, id => { F.folder = id; ibxSet(); }); }
  function folderPickMenu(el, cur, set) {
    const F = { folder: cur }, pick = id => () => set(id);
    openMenu(el, [{ icon: "folders", label: "All folders", check: F.folder === "", run: pick("") }, "-",
      ...folderOrder().map(id => { const f = folder(id); return { lead: `<span style="display:inline-block;flex:none;width:${(fpath(id).length - 1) * 14}px"></span>${folderIcon(f, 15)}`, label: f.name, check: F.folder === id, run: pick(id) }; }),
      { icon: "folder-x", label: "No folder", check: F.folder === "none", run: pick("none") }]);
  }
  function viewInbox() {
    const F = ibxFilter(), now = nowMin();
    const inFolder = F.folder === "" ? () => true : F.folder === "none" ? x => !x.folder : (ids => x => ids.has(x.folder))(new Set(subtreeIds(F.folder)));
    const kinds = ibxKinds(), shown = i => F.types[i.k] && kinds.some(([k]) => k === i.k), inF = i => inFolder({ folder: ibxFolder(i) });
    const allUp = ibxUpcoming(IBX_AHEAD, IBX_DAYS).filter(inF), allOver = ibxOverdue().filter(inF);
    const up = allUp.filter(shown), over = allOver.filter(shown);
    const filtered = F.folder !== "" || kinds.some(([k]) => !F.types[k]);
    const KIND = Object.fromEntries(Object.entries(IBX_META).map(([k, m]) => [k, m[1]])), KINDS = Object.fromEntries(IBX_KINDS);
    const kindIcon = i => i.k === "event" && i.x.type === "focus" ? "headphones" : IBX_META[i.k][0];
    const name = ibxName;
    const open = i => i.k === "goal" ? "open:goal|" + i.x.id : i.k === "todo" ? "rev-open:todo|" + i.x.id : i.k === "event" ? "rev-open:event|" + i.o.key : "rev-open:" + i.ref;
    const pr = i => i.k === "todo" && i.x.prio ? prio(i.x.prio) : null;
    const sub = (i, when) => [i.k === "event" && i.x.type === "focus" ? "Focus time" : KIND[i.k], pr(i) && pr(i).name, when, i.k === "event" && i.x.loc ? esc(i.x.loc) : "", i.k === "project" ? "" : esc(folderName(i.x.folder))].filter(Boolean).join(" · ");
    const lead = i => i.k === "todo" || i.k === "event" ? check(i) : `<span class="ibx-kind">${ic(kindIcon(i), 14)}</span>`;
    const check = i => `<span class="ibx-ck" data-a="rev-done:${i.k}|${i.k === "todo" ? i.x.id : i.o.key}" title="Mark done"></span>`;
    const live = i => i.s != null && i.s <= now;
    // the short time of an entry: its start (or "Now"), else what kind of whole-day entry it is
    const at = i => live(i) ? "Now" : i.s != null ? fmtT(i.o ? i.o.ev.start : i.tm) : i.k === "todo" ? "Due" : i.k === "goal" || i.k === "project" ? "Target" : i.k === "review" ? "Review" : i.o.end !== i.o.date ? "Until " + fmtShort(i.o.end) : "All day";
    const span = i => live(i) ? `Now · ${spanText(i.e - now)} left` : i.o && i.s != null ? fmtT(i.o.ev.start) + " – " + fmtT(i.o.ev.end) : at(i);
    const dayName = d => { const n = isoDiff(TODAY_ISO, d); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : fromIso(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }); };
    const dayShort = d => { const n = isoDiff(TODAY_ISO, d); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : fromIso(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); };
    const empty = (icon, text) => `<div class="ibx-empty">${ic(icon, 16, "var(--text-tertiary)")}<span>${text}${filtered ? " for this filter" : ""}.</span></div>`;
    const card = (cls, title, n, acts, body) => `<section class="ibx-card ${cls}"><div class="ibx-card-h"><h2 class="ibx-h2">${title}</h2>${n}<span class="ibx-acts">${acts}</span></div>${body}</section>`;

    // the order: groups (a label above each) and their rank; Priority puts ToDos with a priority first, everything else below
    const fo = folderOrder(), fRank = id => id && fo.indexOf(id) >= 0 ? fo.indexOf(id) : 1e9;
    const G = {
      time: { key: i => i.date, rank: d => d, icon: () => "", label: d => dayName(d) },
      type: { key: i => i.k, rank: k => IBX_KINDS.findIndex(([x]) => x === k), icon: k => ic(kindIcon({ k, x: {} }), 13), label: k => KINDS[k] },
      folder: { key: i => ibxFolder(i) || "", rank: fRank, icon: id => folder(id) ? folderIcon(folder(id), 13) : ic("folder-x", 13), label: id => folder(id) ? esc(folder(id).name) : "No folder" },
      prio: { key: i => pr(i) ? i.x.prio : 9, rank: p => p, icon: p => p === 9 ? ic("ellipsis", 13) : ic(prio(p).icon, 13, prio(p).color), label: p => p === 9 ? "Everything else" : prio(p).name },
    }[F.order];
    const byRank = rank => (a, b) => { const x = rank(a[0]), y = rank(b[0]); return x < y ? -1 : x > y ? 1 : 0; };
    const groups = (list, key, rank) => { const m = new Map(); list.forEach(i => { const k = key(i); if (!m.has(k)) m.set(k, []); m.get(k).push(i); }); return [...m].sort(byRank(rank)); };
    const grouped = (list, row, flat) => flat ? list.map(row).join("")
      : groups(list, G.key, G.rank).map(([k, l]) => `<div class="ibx-day label-mono"><span class="ibx-gh">${G.icon(k)}${G.label(k)}</span></div>${l.map(row).join("")}`).join("");

    // filter bar: kinds (with the Timelines legend), folder, order
    const glyph = { todo: `<i class="tlv-pt p-todo"></i>`, event: `<i class="tlv-pt p-ev" style="--c:var(--text-secondary)"></i>`, goal: ic("flag", 12, "var(--hl)"), review: ic("gallery-vertical-end", 12, "var(--text-secondary)"), project: ic("target", 12, "var(--text-secondary)") };
    const nOf = k => allUp.filter(i => i.k === k).length + allOver.filter(i => i.k === k).length;
    const fName = F.folder === "" ? "All folders" : F.folder === "none" ? "No folder" : esc(folderName(F.folder));
    // the filters: in the Timeline header, beside its title (a line of their own below it when they don't fit; they filter Upcoming and Overdue too);
    // the order is a small menu so they fit, and "back to today" closes the line
    const bar = `<div class="ibx-bar">
      <div class="tlv-layers" role="group" aria-label="Show">${kinds.map(([k, l]) => `<button class="tlv-ly${F.types[k] ? " on" : ""}" data-a="ibx-type:${k}" aria-pressed="${F.types[k]}">${glyph[k]}${l}</button>`).join("")}</div>
      <button class="tlv-ly ibx-fsel${F.folder ? " on" : ""}" data-a="ibx-folder" aria-haspopup="menu">${F.folder && F.folder !== "none" ? folderIcon(folder(F.folder), 12) : ic(F.folder ? "folder-x" : "folders", 12)}<span>${fName}</span>${ic("chevron-down", 12)}</button>
      ${filtered ? `<button class="btn sm ghost" data-a="ibx-reset">Clear</button>` : ""}
      <span class="ibx-bar-end"><button class="tlv-ly ibx-sort" data-a="ibx-sortmenu" aria-haspopup="menu" title="Sort by">${ic("arrow-down-up", 12)}<span>${IBX_ORDERS.find(([k]) => k === F.order)[1]}</span>${ic("chevron-down", 12)}</button>
      <button class="ib sm" data-a="tl-today" title="Back to today  ·  Ctrl + wheel zooms, Shift + wheel scrolls">${ic("locate-fixed", 14)}</button></span></div>`;

    // timeline: the Timelines chart over the last and the next days — one lane per folder, or per kind / priority when sorted by that
    // it reaches further than the lists: back to the oldest overdue ToDo (at most 90 days) and IBX_TL days ahead; Ctrl + wheel zooms it, Shift + wheel scrolls it
    const old = over.map(i => i.date).filter(Boolean).sort()[0] || TODAY_ISO, from = [addIso(TODAY_ISO, -90), [addIso(TODAY_ISO, -IBX_BACK), old].sort()[0]].sort()[1];
    const to = addIso(TODAY_ISO, IBX_TL - 1), own = F.order === "type" || F.order === "prio";
    const tlUp = ibxUpcoming(IBX_TL).filter(i => inF(i) && shown(i));
    const laneOf = new Map();
    [...over, ...tlUp].filter(i => i.date >= from && i.date <= to && i.k !== "project").forEach(i => { // a project's target shows in its folder's lane
      const k = own ? G.key(i) : ibxFolder(i);
      if (!laneOf.has(k)) laneOf.set(k, { pts: [], spans: [], tags: [], heat: {} });
      const l = laneOf.get(k);
      if (i.k === "goal" || i.k === "review") l.tags.push({ k: i.k, x: i.x, d: i.date });
      else if (i.k === "event" && i.o.end !== i.o.date) l.spans.push({ k: "event", x: i.x, a: i.o.date, b: i.o.end });
      else l.pts.push({ k: i.k, x: i.x, d: i.k === "event" ? i.o.date : i.date });
    });
    const lanes = [...laneOf].sort(byRank(own ? G.rank : fRank)).map(([k, l]) => {
      const n = l.pts.length + l.spans.length + l.tags.length;
      if (!own) return Object.assign(l, { fid: k, f: folder(k), n });
      return Object.assign(l, { fid: null, f: null, n, side: `<div class="tlv-side"><div class="tlv-fn">${G.icon(k)}<span>${G.label(k)}</span></div><div class="tlv-meta">${n} ${n === 1 ? "item" : "items"}</div></div>` });
    });
    const chart = lanes.length ? tlChart(null, null, { lanes, from, to, px: S.ibxPx, corner: { type: "Type", prio: "Priority" }[F.order] || "Folders" }) : "";

    // upcoming: ToDos can be ticked off right here; past the time order each row also says its day
    const upRow = i => `<div class="ibx-row ibx-up${live(i) ? " live" : ""}${i.k === "todo" || i.k === "goal" ? selRow(i.x.id, i.k) : ""}" data-a="${open(i)}">${i.k === "todo" ? check(i) : `<span class="ibx-kind">${ic(kindIcon(i), 14)}</span>`}
      <span class="ibx-txt"><span class="ibx-t">${name(i)}</span><span class="ibx-s">${sub(i)}</span></span><span class="ibx-when">${F.order === "time" || live(i) ? span(i) : dayShort(i.date) + " · " + at(i)}</span></div>`;
    // seven entries show, the rest scrolls inside the box (see ibxFit)
    const upBody = up.length ? `<div class="ibx-list" data-keepy="up">${grouped(up, upRow)}</div>` : empty("calendar-check", "Nothing coming up");

    // no date: open ToDos without a due day or time block, and goals without a target; a click opens one, the calendar button gives it a date
    const none = [...D.todos.filter(t => !t.done && !t.due && !planned(t)).map(t => ({ k: "todo", x: t, ref: "todo|" + t.id })),
      ...D.horizons.filter(g => !g.target).map(g => ({ k: "goal", x: g, ref: "goal|" + g.id }))].filter(i => inF(i) && shown(i));
    const ndRow = i => `<div class="ibx-row ibx-nd${selRow(i.x.id, i.k)}" data-a="${open(i)}">${lead(i)}
      <span class="ibx-txt"><span class="ibx-t">${name(i)}</span><span class="ibx-s">${sub(i)}</span></span>
      <button class="ib sm" data-a="rev-later:${i.ref}" title="${i.k === "goal" ? "Set a target" : "Give it a date"}">${ic("calendar-plus", 14)}</button></div>`;

    // overdue: tick it off, or (ToDos) give it a new date; in time order the latest first, without labels
    const ago = r => lateText(r, now), was = wasText;
    const later = r => r.k === "project" ? `<button class="ib sm" data-a="fsettings:${r.x.id}" title="Change the target date">${ic("calendar-clock", 14)}</button>`
      : RV_KIND[r.k] ? `<button class="ib sm" data-a="rev-later:${r.ref}" title="${r.k === "todo" ? "Not done: pick a new date" : r.k === "goal" ? "Pick a new target" : "Pick a new review day"}">${ic("calendar-clock", 14)}</button>` : '<span class="ibx-gap"></span>';
    const odRow = r => `<div class="ibx-row ibx-od${r.k === "todo" || r.k === "goal" ? selRow(r.x.id, r.k) : ""}" data-a="rev-open:${r.ref}">${lead(r)}
      <span class="ibx-txt"><span class="ibx-t">${name(r)}</span><span class="ibx-s">${sub(r, was(r))}</span></span>
      <span class="ibx-late">${ago(r)}</span>${later(r)}</div>`;

    const date = TODAY.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    return header("Inbox", { lead: ic("inbox", 16, "var(--text-secondary)"), actions: `<span class="ibx-date">${date}</span>` }) + `<div class="scroll"><div class="home ibx">
      ${card("ibx-tl-card", "Timeline", `<span class="ibx-n" title="Ctrl + mouse wheel zooms, Shift + mouse wheel scrolls sideways">${fmtShort(from)} – ${fmtShort(to)}</span>${bar}`, "",
        chart ? `<div class="ibx-tl-scroll" data-keepx="inbox">${chart}</div>` : empty("chart-gantt", "Nothing on the timeline"))}
      <div class="ibx-cols">
        ${card("ibx-up-card", "Upcoming", up.length ? `<span class="ibx-n">${up.length}</span>` : "", `<button class="ib sm" data-a="qcfam:plan|" title="New ToDo, event or goal">${ic("plus", 14)}</button>`, upBody)}
        ${card("ibx-od-card", "Overdue", over.length ? `<span class="ibx-n late">${over.length}</span>` : "", "", over.length ? `<div class="ibx-list" data-keepy="od">${grouped(over, odRow, F.order === "time")}</div>` : empty("circle-check", "Nothing overdue"))}
        ${card("ibx-nd-card", "No date", none.length ? `<span class="ibx-n">${none.length}</span>` : "", "", none.length ? `<div class="ibx-list" data-keepy="nd">${grouped(none, ndRow, F.order === "time")}</div>` : empty("calendar-check", "Everything has a date"))}
      </div>
    </div></div>`;
  }
  // an overdue entry: how long ago it was, and when it was meant to happen
  const lateText = (r, now) => { const d = r.o ? isoDiff(r.o.end, TODAY_ISO) : r.k === "todo" ? -dayDiff(r.x.due) : isoDiff(r.date, TODAY_ISO); return d <= 0 ? spanText(Math.max(1, now - r.end)) + " ago" : d === 1 ? "Yesterday" : d + " days ago"; };
  const wasText = r => r.o ? fmtShort(r.o.date) + (r.o.ev.allDay ? "" : ", " + fmtT(r.o.ev.start)) : r.k === "todo" ? "due " + fmtShort(dueIso(r.x))
    : (r.k === "review" ? "review " : "target ") + fmtShort(r.date) + (r.tm != null ? ", " + fmtT(r.tm) : "");
  const dueText = t => { const n = dayDiff(t.due); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? parseDue(t.due).toLocaleDateString("en-GB", { weekday: "short" }) : fmtShort(dueIso(t)); };

  /* ---------- Start: one page over every space — what's overdue, the calendar, open ToDos and goals, then the spaces ---------- */
  function viewStart() {
    const now = nowMin(), MAX = 6;
    const sub = (...bits) => `<span class="ibx-s">${bits.filter(Boolean).map(esc).join(" · ")}</span>`;
    const row = (act, lead, title, subHtml, right) => `<div class="ibx-row${act.startsWith("rev-open:todo|") ? selRow(act.split("|")[1]) : act.startsWith("open:goal|") ? selRow(act.split("|")[1], "goal") : ""}" data-a="${act}">${lead}<span class="ibx-txt"><span class="ibx-t">${title}</span>${subHtml}</span>${right}</div>`;
    const ck = (k, id) => `<span class="ibx-ck" data-a="rev-done:${k}|${id}" title="Mark done"></span>`;
    const dot = c => `<span class="ibx-kind"><i class="st-dot" style="--c:${c}"></i></span>`;
    const when = text => `<span class="ibx-when">${text}</span>`;
    const empty = (icon, text) => `<div class="ibx-empty">${ic(icon, 16, "var(--text-tertiary)")}<span>${text}</span></div>`;
    const list = (rows, more, icon, text, max = MAX) => rows.length ? `<div class="ibx-list">${rows.slice(0, max).join("")}</div>${rows.length > max ? `<button class="ibx-more" data-a="${more}">${rows.length - max} more</button>` : ""}` : empty(icon, text);
    const num = (n, late) => n ? `<span class="ibx-n${late ? " late" : ""}">${n}</span>` : "";
    const card = (title, n, acts, body) => `<section class="ibx-card"><div class="ibx-card-h"><h2 class="ibx-h2">${title}</h2>${n}<span class="ibx-acts">${acts}</span></div>${body}</section>`;
    const open = route => `<button class="btn sm ghost" data-a="go:${route}">Open</button>`;

    // Inbox: what is over and not done yet
    const over = ibxOverdue().map(r => row("rev-open:" + r.ref, r.k === "todo" || r.k === "event" ? ck(r.k, r.k === "todo" ? r.x.id : r.o.key) : `<span class="ibx-kind">${ic(IBX_META[r.k][0], 14)}</span>`, ibxName(r),
      sub(IBX_META[r.k][1], wasText(r), spaceName(r.x)), `<span class="ibx-late">${lateText(r, now)}</span>`));
    // Calendar: the rest of today, then tomorrow
    const dayOccs = d => calOccs(d, d).filter(o => o.ev.rsvp !== "no" && (d !== TODAY_ISO || occSpan(o)[1] > now)).sort((a, b) => (isBar(b) - isBar(a)) || (a.ev.start || 0) - (b.ev.start || 0));
    const occRow = o => { const ev = o.ev, td = ev.todo && todo(ev.todo), hol = String(ev.id).startsWith("hol-");
      return row(hol ? "go:pin/calendar" : td ? "rev-open:todo|" + td.id : "rev-open:event|" + o.key, dot(evColor(ev)), td ? esc(td.text) : evTitle(ev),
        sub(td ? "ToDo" : hol ? "Holiday" : ev.type === "focus" ? "Focus time" : "Event", ev.loc, spaceName(td || ev)), when(isBar(o) ? "All day" : fmtT(ev.start))); };
    const today = dayOccs(TODAY_ISO), tomorrow = dayOccs(addIso(TODAY_ISO, 1));
    const calDay = (label, occs, max) => occs.length ? `<div class="ibx-day label-mono"><span>${label}</span></div>${occs.slice(0, max).map(occRow).join("")}${occs.length > max ? `<button class="ibx-more" data-a="go:pin/calendar">${occs.length - max} more ${label.toLowerCase()}</button>` : ""}` : "";
    const cal = calDay("Today", today, 5) + calDay("Tomorrow", tomorrow, 3);
    // ToDos: open ones from today on — dated first, then by priority; overdue ones wait in the Inbox box
    const late = t => t.due && dayDiff(t.due) < 0, at = t => t.due ? dayDiff(t.due) : 1e5;
    const todos = D.todos.filter(t => !t.done && !late(t)).sort((a, b) => at(a) - at(b) || (a.prio || 9) - (b.prio || 9))
      .map(t => row("rev-open:todo|" + t.id, ck("todo", t.id), esc(t.text), sub(t.prio ? prio(t.prio).name : "", folderName(t.folder), spaceName(t)), when(t.due ? dueText(t) : planned(t) ? "Planned" : "")));
    // Goals: the next target date first; each says where it sits on its board
    const CONF = Object.fromEntries(GOAL_ST), place = g => { const p = goalPlace(g); return p && p.c ? p.c.name : ""; };
    const goals = D.horizons.slice().sort((a, b) => !a.target - !b.target || (a.target || "").localeCompare(b.target || ""))
      .map(g => row("open:goal|" + g.id, dot(GOAL_C[g.conf] || GOAL_C.idea), esc(g.title), sub(place(g), g.conf !== "idea" ? CONF[g.conf] : "", spaceName(g)), when(g.target ? fmtShort(g.target) : "")));

    // This week, Monday to Sunday: what got done, the time tracked and what was studied (each only with its module somewhere)
    const sun = addIso(thisMonday, 6), lastMon = addIso(thisMonday, -7);
    const wkSec = (title, big, subText, body = "") => `<div class="wk-sec"><div class="wk-h label-mono">${title}</div><div class="wk-big">${big}</div><div class="ibx-s">${subText}</div>${body}</div>`;
    const doneWk = D.todos.filter(t => t.done && t.doneAt && t.doneAt >= thisMonday && t.doneAt <= sun).length, openN = D.todos.filter(t => !t.done).length;
    let week = wkSec("Done", `${doneWk} ${doneWk === 1 ? "ToDo" : "ToDos"}`, `${openN} still open`);
    if (modHere("time")) {
      const log = tmIn(thisMonday, sun), mins = tmSum(log), last = tmSum(tmIn(lastMon, addIso(lastMon, 6)));
      const days = WEEKDAYS.map((w, n) => tmSum(log.filter(e => e.date === addIso(thisMonday, n)))), peak = Math.max(1, ...days);
      const byTop = new Map(); log.forEach(e => { const top = fpath(logFolder(e))[0], k = top ? top.id : ""; byTop.set(k, (byTop.get(k) || 0) + e.min); });
      const tops = [...byTop].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, m]) => `<div class="wk-li"><span>${k ? folderIcon(folder(k), 13) + esc(folder(k).name) : ic("folder", 13, "var(--text-tertiary)") + "No folder"}</span><span>${tmDur(m)}</span></div>`).join("");
      const bars = `<div class="wk-mini" aria-hidden="true">${days.map((m, n) => `<span class="wk-mc${n === TODAY_IDX ? " today" : ""}" title="${WEEKDAYS[n]}: ${m ? tmDur(m) : "nothing"}"><span class="wk-mt"><span style="height:${m / peak * 100}%"></span></span>${WEEKDAYS[n][0]}</span>`).join("")}</div>`;
      week += wkSec("Tracked", mins ? tmDur(mins) : "Nothing yet", last ? "Last week " + tmDur(last) : "Nothing last week", bars + tops);
    }
    if (modHere("learn")) {
      const ses = D.decks.flatMap(k => k.sessions.filter(x => x.date >= thisMonday && x.date <= sun)), seen = ses.reduce((s, x) => s + x.total, 0), good = ses.reduce((s, x) => s + x.good, 0);
      const due = D.decks.filter(k => k.sr && k.sr.on && k.sr.next <= TODAY_ISO);
      week += wkSec("Studied", `${seen} ${seen === 1 ? "card" : "cards"}`, ses.length ? `${ses.length} ${ses.length === 1 ? "session" : "sessions"} · ${seen ? Math.round(good / seen * 100) : 0}% known` : "No study sessions yet",
        due.length ? `<button class="btn sm wk-due" data-a="go:wiki/flashcards/${due[0].id}">${ic("repeat", 13)}${due.length} ${due.length === 1 ? "deck" : "decks"} due for review</button>` : "");
    }

    const spCard = s => { const nf = roots(s.id).length, nt = D.todos.filter(t => !t.done && t.space === s.id).length;
      return `<div class="st-space" data-a="space:${s.id}" data-drop-space="${s.id}" role="button" tabindex="0">${spaceTile(s, 34)}
        <span class="st-sp-txt"><span class="st-sp-name">${esc(s.name)}</span><span class="ibx-s">${nf} ${nf === 1 ? "folder" : "folders"} · ${nt} open ${nt === 1 ? "ToDo" : "ToDos"}</span></span>
        <button class="ib sm" data-a="space-menu:${s.id}" title="Space options">${ic("ellipsis", 14)}</button></div>`; };
    const date = TODAY.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    return header("Start", { lead: ic("house", 16, "var(--text-secondary)"), actions: `<span class="ibx-date">${date}</span>` }) + `<div class="scroll"><div class="home ibx st">
      <div class="ibx-grid">
        ${card("Inbox", num(over.length, true), open("pin/inbox"), list(over, "go:pin/inbox", "circle-check", "Nothing overdue"))}
        ${card("Calendar", "", open("pin/calendar"), cal || empty("calendar", "Nothing more today or tomorrow"))}
        ${card("ToDos", "", `<button class="ib sm" data-a="newtodo" title="New ToDo">${ic("plus", 14)}</button>${open("pin/todos")}`, list(todos, "go:pin/todos", "list-checks", "No open ToDos"))}
        ${modHere("boards") ? card("Goals", "", `<button class="ib sm" data-a="newgoal" title="New goal">${ic("plus", 14)}</button>${open("plan/boards")}`, list(goals, "", "goal", "No goals yet", Infinity)) : ""}
      </div>
      <div class="st-week">${card("This week", `<span class="ibx-n">${fmtShort(thisMonday)} – ${fmtShort(sun)}</span>`, "", `<div class="wk-grid">${week}</div>`)}</div>
      <div class="st-head"><h2 class="ibx-h2">Spaces</h2><span class="spacer"></span><button class="btn sm" data-a="space-new">${ic("plus", 13)}New space</button></div>
      <div class="st-spaces">${D.spaces.map(spCard).join("")}</div>
    </div></div>`;
  }
  /* ---------- Files: a file manager over the space's folders, like the Finder; a folder's page is the same view inside it ---------- */
  // what a folder holds as Files shows it: its subfolders, then everything in it (a ToDo's calendar blocks belong to the ToDo);
  // at the top, the space's folders and everything that is in no folder
  const fxItems = fid => itemsIn(fid).filter(({ t, x }) => !(t === "event" && x.todo));
  const fxCount = f => kids(f.id).length + fxItems(f.id).length;
  const fxRoute = r => r === "files/all" || r === "files/folders" || r.startsWith("folder/");
  const fxName = (t, x) => t === "folder" ? x.name : TYPES[t].name(x);
  const fxOpen = key => { const [t, id] = key.split(":"); if (t === "folder") return A.openfolder(id); openItem(t, id); };
  function fxSelect(key) {
    S.fsel = key || null;
    document.querySelectorAll(".fx [data-fsel]").forEach(x => x.classList.toggle("sel", x.dataset.fsel === S.fsel));
    const el = S.fsel && document.querySelector(`.fx [data-fsel="${S.fsel}"]`); el && el.scrollIntoView({ block: "nearest" });
  }
  function fxRename(id) { if (!folder(id)) return; S.fsel = "folder:" + id; S.frename = id; render(); focusEdit(`[data-edit="folder-name:${id}"]`); }
  // a new folder right here, named "New folder" (2, 3 …) and ready to be renamed
  function fxNewFolder(fid) {
    const sp = fid ? (folder(fid) || {}).space : S.space || lastSpaceId(), taken = new Set(kids(fid).filter(k => fid || k.space === sp).map(k => k.name));
    let name = "New folder", n = 2; while (taken.has(name)) name = "New folder " + n++;
    const f = { id: uid("f"), name, parent: fid, icon: "folder", color: "", desc: "" };
    if (!fid) f.space = sp; else revealFolder(fid);
    D.folders.push(f); fxRename(f.id);
  }
  function viewFinder(fid, head = "") {
    const list = S.fview === "list", byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    const subs = kids(fid).map(x => ({ t: "folder", x })).sort((a, b) => byName(a.x.name, b.x.name));
    const items = fxItems(fid).sort((a, b) => byName(fxName(a.t, a.x), fxName(b.t, b.x)));
    // by kind: a group per kind, folders first; by name: folders on top, then everything else in one list
    const groups = S.fsort === "name" ? [["", subs.concat(items)]] : [["folder", subs], ...TYPE_KEYS.map(t => [t, items.filter(i => i.t === t)])].filter(g => g[1].length);
    const key = e => e.t + ":" + e.x.id, ren = e => e.t === "folder" && S.frename === e.x.id;
    const sub = ({ t, x }) => t === "folder" ? (n => n + (n === 1 ? " item" : " items"))(fxCount(x)) : t === "sticky" ? "" : itemDetail(t, x);
    const small = ({ t, x }) => t === "folder" ? folderIcon(x, 16) : t === "sticky" ? ic("sticky-note", 16, stkCol(x)[1]) : ic(TYPES[t].icon(x), 16, "var(--text-secondary)");
    const big = ({ t, x }) => t === "folder" ? folderIcon(x, 46) : t === "sticky" ? `<span class="fx-stk" style="--c:${stkCol(x)[0]};--b:${stkCol(x)[1]}">${esc((x.text || "").slice(0, 70))}</span>` : ic(TYPES[t].icon(x), 32);
    const name = e => ren(e) ? `<span class="fx-name editable" contenteditable="true" data-edit="folder-name:${e.x.id}" spellcheck="false">${esc(e.x.name)}</span>` : `<span class="fx-name">${esc(fxName(e.t, e.x))}</span>`;
    const attrs = e => `data-fsel="${key(e)}" data-drag="${key(e)}"${e.t === "folder" ? ` data-drop="${e.x.id}"` : ""} draggable="${ren(e) ? "false" : "true"}"`;
    const cls = e => ` k-${e.t}${S.fsel === key(e) ? " sel" : ""}${e.t === "todo" && e.x.done ? " done" : ""}`;
    const tile = e => `<div class="fx-tile${cls(e)}" ${attrs(e)} title="${esc(fxName(e.t, e.x))}"><span class="fx-ic">${big(e)}</span>${name(e)}<span class="fx-sub">${sub(e)}</span></div>`;
    const row = e => `<div class="fx-row${cls(e)}" ${attrs(e)}><span class="fx-n">${small(e)}${name(e)}</span><span class="fx-k">${e.t === "folder" ? "Folder" : TYPES[e.t].label}</span><span class="fx-i">${sub(e)}</span>
      <button class="ib sm" data-a="${e.t === "folder" ? "fmenu:" + e.x.id : "imenu:" + e.t + "|" + e.x.id}" title="More">${ic("ellipsis", 14)}</button></div>`;
    const body = groups.map(([t, es]) => {
      const closed = !!t && S.closedSecs.has("fx-" + t);
      const gh = t ? `<button class="fx-gh" data-a="sec:fx-${t}" aria-expanded="${!closed}">${ic(closed ? "chevron-right" : "chevron-down", 12)}<span class="label-mono">${t === "folder" ? "Folders" : TYPES[t].plural}</span><span class="fx-gn">${es.length}</span></button>` : "";
      return gh + (closed ? "" : list ? `<div class="fx-list">${es.map(row).join("")}</div>` : `<div class="fx-grid">${es.map(tile).join("")}</div>`);
    }).join("");
    const path = fid ? fpath(fid) : [];
    const crumb = `<span class="fx-cr${fid ? "" : " cur"}" data-a="go:files/all" data-drop="">Files</span>` + path.map((p, n) => ` <span class="crumb-sep">›</span> <span class="fx-cr${n === path.length - 1 ? " cur" : ""}" data-a="openfolder:${p.id}" data-drop="${p.id}">${esc(p.name)}</span>`).join("");
    const nav = `<span class="fx-nav"><button class="ib" data-a="fx-back" title="Back"${S.fback.length ? "" : " disabled"}>${ic("chevron-left")}</button><button class="ib" data-a="fx-fwd" title="Forward"${S.ffwd.length ? "" : " disabled"}>${ic("chevron-right")}</button></span>`;
    const actions = `<div class="seg fx-view" role="group" aria-label="View"><button class="${list ? "" : "on"}" data-a="fx-view:grid" title="Icons" aria-pressed="${!list}">${ic("layout-grid", 14)}</button><button class="${list ? "on" : ""}" data-a="fx-view:list" title="List" aria-pressed="${list}">${ic("list", 14)}</button></div>
      <button class="btn sm" data-a="fx-sort" title="Sort">${ic("arrow-up-down", 13)}${S.fsort === "name" ? "Name" : "Kind"}</button>
      ${fid ? `<button class="ib" data-a="fmenu:${fid}" title="More">${ic("ellipsis")}</button>` : ""}
      <button class="btn sm" data-a="fx-newfolder:${fid || ""}">${ic("folder-plus", 13)}New folder</button><button class="btn sm primary" data-a="qc:${fid || ""}">${ic("plus", 13)}New</button>`;
    const n = subs.length + items.length;
    const empty = `<div class="fx-empty">${ic("folder-open", 40, "var(--text-tertiary)")}<b>${fid ? "This folder is empty" : "Nothing here yet"}</b><span>Make a folder, or drag something in here.</span>
      <div class="acts"><button class="btn" data-a="fx-newfolder:${fid || ""}">${ic("folder-plus", 14)}New folder</button><button class="btn primary" data-a="qc:${fid || ""}">${ic("plus", 14)}New</button></div></div>`;
    return header(crumb, { lead: nav + (fid ? folderIcon(folder(fid)) : ic("files", 16, "var(--text-secondary)")), actions }) +
      `<div class="scroll"><div class="fx${list ? " is-list" : ""}">${head}
        ${n ? (list ? `<div class="fx-row head"><span>Name</span><span class="fx-k">Kind</span><span class="fx-i">Info</span><span></span></div>` : "") + body : empty}
        ${n ? `<div class="fx-foot">${[subs.length && `${subs.length} ${subs.length === 1 ? "folder" : "folders"}`, items.length && `${items.length} ${items.length === 1 ? "item" : "items"}${fid ? "" : " without a folder"}`].filter(Boolean).join(" · ")}</div>` : ""}
      </div></div>`;
  }
  // arrows move the selection (up and down to the nearest one in the row above or below), Enter opens it, F2 renames a folder,
  // Delete (or Ctrl + Backspace) moves it to the trash
  function fxKey(e) {
    if (!fxRoute(S.route) || (S.route.startsWith("folder/") && S.ftab === "timeline")) return false;
    const tiles = [...document.querySelectorAll(".fx [data-fsel]")], k = e.key; if (!tiles.length) return false;
    const i = tiles.findIndex(x => x.dataset.fsel === S.fsel);
    if (e.altKey || ((e.metaKey || e.ctrlKey) && k !== "Backspace")) return false;
    if (k === "Enter" && i >= 0) { fxOpen(S.fsel); return true; }
    if (k === "F2" && i >= 0 && S.fsel.startsWith("folder:")) { fxRename(S.fsel.split(":")[1]); return true; }
    if ((k === "Delete" || (k === "Backspace" && (e.metaKey || e.ctrlKey))) && i >= 0) {
      const [t, id] = S.fsel.split(":"); if (t === "folder") deleteFolderDialog(id); else { S.fsel = tiles[i + 1] ? tiles[i + 1].dataset.fsel : tiles[i - 1] ? tiles[i - 1].dataset.fsel : null; trashItem(t, id); render(); }
      return true;
    }
    if (!/^Arrow(Left|Right|Up|Down)$/.test(k)) return false;
    if (i < 0) { fxSelect(tiles[0].dataset.fsel); return true; }
    let j = k === "ArrowLeft" ? i - 1 : k === "ArrowRight" ? i + 1 : -1;
    if (j < 0 && /Up|Down/.test(k)) {
      const r = tiles[i].getBoundingClientRect(), cx = r.left + r.width / 2, down = k === "ArrowDown";
      const cand = tiles.map((t, n) => ({ n, r: t.getBoundingClientRect() })).filter(c => down ? c.r.top > r.top + 4 : c.r.top < r.top - 4);
      if (cand.length) { const top = down ? Math.min(...cand.map(c => c.r.top)) : Math.max(...cand.map(c => c.r.top));
        j = cand.filter(c => Math.abs(c.r.top - top) < 4).sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - cx) - Math.abs(b.r.left + b.r.width / 2 - cx))[0].n; }
    }
    if (tiles[j]) fxSelect(tiles[j].dataset.fsel);
    return true;
  }

  /* ---------- Work: stickies, quick notes on coloured cards ---------- */
  const STICKY_COLORS = { amber: ["var(--amber-900)", "var(--amber-500)"], green: ["var(--green-900)", "var(--green-500)"], blue: ["var(--blue-900)", "var(--blue-500)"], violet: ["var(--violet-900)", "var(--violet-500)"], gray: ["var(--bg-hover)", "var(--border-strong)"] };
  const stkCol = x => STICKY_COLORS[x && x.color] || STICKY_COLORS.amber;
  function viewStickies(selId) {
    const card = s => { const c = stkCol(s), f = folder(s.folder);
      return `<div class="sticky-card${s.id === selId ? " sel" : ""}" data-drag="sticky:${s.id}" style="--c:${c[0]};--b:${c[1]}">
        <div class="editable sticky-text" contenteditable="true" data-edit="sticky:${s.id}" data-ph="Write a sticky…">${esc(s.text)}</div>
        <div class="sticky-foot"><span class="chip sticky-folder${f ? "" : " is-empty"}" data-a="move:sticky|${s.id}" title="Move to folder">${f ? folderIcon(f, 12) : ic("folder-plus", 12)}${f ? esc(f.name) : "Folder"}</span><span class="spacer"></span>
          <button class="ib sm" data-a="sticky-color:${s.id}" title="Colour">${ic("palette", 13)}</button><button class="ib sm" data-a="imenu:sticky|${s.id}" title="More">${ic("ellipsis", 13)}</button></div></div>`; };
    return header("Stickies", { lead: ic("sticky-note", 16, "var(--text-secondary)"), actions: `<button class="btn sm primary" data-a="sticky-add">${ic("plus", 13)}New sticky</button>` }) +
      `<div class="scroll"><div class="stk-wrap">${D.stickies.length ? "" : `<p class="coll-desc">Stickies are quick notes on coloured cards. Write something down before it becomes a ToDo or a note.</p>`}
        <div class="stickies">${D.stickies.map(card).join("")}<button class="sticky-new" data-a="sticky-add">${ic("plus", 18)}<span>New sticky</span></button></div></div></div>`;
  }
  /* ---------- Work: notes and canvas ---------- */
  // Notes: overview of all notes as cards; a single note opens full width (no list column)
  function viewNotes(id) {
    const note = id && D.notes.find(n => n.id === id);
    const newBtn = `<button class="btn sm primary" data-a="note-add">${ic("plus", 13)}New note</button>`;
    const ago = u => u === "now" ? "just now" : u + " ago";
    if (!note) { // collection overview: title block + table of notes
      const list = S.notesLabel ? D.notes.filter(n => (n.labels || []).includes(S.notesLabel)) : D.notes;
      const words = n => (n.body.trim() ? n.body.trim().split(/\s+/).length : 0);
      const labels = n => (n.labels || []).length
        ? n.labels.map(l => `<span class="dot" style="background:${D.labels[l]}"></span>${esc(l)}`).join('<span style="color:var(--text-tertiary)">,</span> ')
        : `${ic("tag", 13)}Select labels`;
      const rows = list.map(n => `<div class="coll-row" data-a="go:work/notes/${n.id}" data-drag="note:${n.id}" draggable="true">
          <span class="coll-name">${ic("file-text", 16, "var(--text-secondary)")}<span>${esc(n.title || "Untitled")}</span>${n.starred ? ic("star", 12, "var(--hl)") : ""}</span>
          <span>${folderChip("note", n)}</span>
          <span class="mono">${words(n)}</span>
          <span><span class="chip${(n.labels || []).length ? "" : " is-empty"}" data-a="note-labels:${n.id}">${labels(n)}</span></span>
          <span style="color:var(--text-secondary)">${ago(n.updated)}</span>
          <button class="ib sm" data-a="imenu:note|${n.id}" title="More">${ic("ellipsis", 14)}</button></div>`).join("");
      return header("Notes", { lead: ic("notebook-pen", 16, "var(--text-secondary)"), actions: `<button class="ib" data-a="palette" title="Search  ${MOD}+S">${ic("search")}</button><button class="ib" data-a="notes-more" title="More">${ic("ellipsis")}</button>` }) +
        `<div class="scroll"><div class="coll">
          <div class="coll-head"><span class="coll-icon">${ic("notebook-pen", 24)}</span><h1>Notes</h1><span class="chip" style="cursor:default">${ic("lock", 12)}Private</span><span class="spacer"></span>
            <span class="split-btn"><button class="btn primary" data-a="note-add">New note</button><button class="btn primary" data-a="note-new-menu" title="More ways to create">${ic("chevron-down", 14)}</button></span>
            <button class="ib coll-filter${S.notesLabel ? " on" : ""}" data-a="notes-filter" title="Filter by label">${ic("list-filter")}</button></div>
          <p class="coll-desc">Your personal notes. Only you can see this collection${S.notesLabel ? ` · filtered by <b>${esc(S.notesLabel)}</b>` : ""}.</p>
          ${list.length ? `<div class="coll-table"><div class="coll-row head"><span>Page name</span><span>Folder</span><span>Words</span><span>Labels</span><span>Last activity</span><span></span></div>${rows}</div>`
            : emptyState("notebook-pen", S.notesLabel ? "No notes with this label" : "No notes yet", S.notesLabel ? "Clear the filter to see all notes." : "Notes are quick, private documents. Capture an idea before it becomes a work item.", `<button class="btn primary" data-a="${S.notesLabel ? "notes-clear" : "note-add"}">${S.notesLabel ? "Clear filter" : "New note"}</button>`)}
        </div></div>`;
    }
    return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:work/notes">Notes</span> <span class="crumb-sep">›</span> <span data-note-title="${note.id}">${esc(note.title || "Untitled")}</span>`, { lead: ic("notebook-pen", 16, "var(--text-secondary)"),
      actions: `${folderChip("note", note)}<button class="ib" data-a="star:note|${note.id}" title="${note.starred ? "Unstar" : "Star"}">${ic("star", 16, note.starred ? "var(--hl)" : "")}</button><button class="ib" data-a="note-del:${note.id}" title="Move to trash">${ic("trash-2")}</button>${newBtn}` }) +
      `<div class="scroll"><div class="doc"><h1 class="editable" contenteditable="true" data-edit="note-title:${note.id}" data-ph="Untitled">${esc(note.title)}</h1><div class="label-mono" style="margin:6px 0 18px">Edited ${note.updated === "now" ? "just now" : note.updated + " ago"}</div>
        <p class="editable note-body" contenteditable="true" data-edit="note-body:${note.id}" data-ph="Start writing…">${esc(note.body)}</p></div></div>`;
  }
  // canvas boards: the board in the route, else the first one; item helpers search every board
  const curBoard = () => { const p = S.route.split("/"); return (p[1] === "canvas" && D.canvases.find(b => b.id === p[2])) || D.canvases[0]; };
  const boardOf = id => D.canvases.find(b => b.items.some(c => c.id === id));
  const cvFind = id => { const b = boardOf(id); return b && b.items.find(c => c.id === id); };
  function viewCanvasOverview() {
    const count = (b, k) => b.items.filter(c => (c.kind || "card") === k).length;
    const rows = D.canvases.map(b => `<div class="coll-row c5" data-a="go:work/canvas/${b.id}" data-drag="canvas:${b.id}" draggable="true">
        <span class="coll-name">${ic("layout-dashboard", 16, "var(--text-secondary)")}<span>${esc(b.name)}</span>${b.starred ? ic("star", 12, "var(--hl)") : ""}</span>
        <span class="mono">${count(b, "card")}</span><span class="mono">${count(b, "sticky")}</span>
        <span style="color:var(--text-secondary)">${b.updated === "now" ? "just now" : (b.updated || "–") + (b.updated ? " ago" : "")}</span>
        <button class="ib sm" data-a="canvas-menu:${b.id}" title="More">${ic("ellipsis", 14)}</button></div>`).join("");
    return header("Canvas", { lead: ic("shapes", 16, "var(--text-secondary)"), actions: `<button class="ib" data-a="palette" title="Search  ${MOD}+S">${ic("search")}</button>` }) +
      `<div class="scroll"><div class="coll">
        <div class="coll-head"><span class="coll-icon">${ic("shapes", 24)}</span><h1>Canvas</h1><span class="spacer"></span>
          <button class="btn primary" data-a="canvas-add">New canvas</button></div>
        ${D.canvases.length ? `<div class="coll-table"><div class="coll-row c5 head"><span>Canvas name</span><span>Cards</span><span>Stickies</span><span>Last activity</span><span></span></div>${rows}</div>`
          : emptyState("shapes", "No canvases yet", "A canvas is a free-form board for cards and stickies.", `<button class="btn primary" data-a="canvas-add">New canvas</button>`)}
      </div></div>`;
  }
  function viewCanvas(id) {
    if (!id) return viewCanvasOverview();
    const board = D.canvases.find(b => b.id === id);
    if (!board) return header("Canvas") + emptyState("shapes", "Canvas not found", "It may have been deleted.", `<button class="btn" data-a="go:work/canvas">All canvases</button>`);
    const items = board.items.map(c => `<div class="cv-item${c.kind === "sticky" ? " sticky" : ""}" data-cv="${c.id}" style="left:${c.x}px;top:${c.y}px;width:${c.w}px${c.kind === "sticky" ? `;background:${stkCol(c)[0]};border-color:${stkCol(c)[1]}` : ""}">
        <div class="cv-grip" title="Drag to move">${ic("grip-horizontal", 14)}<span class="spacer"></span><button class="ib sm" data-a="cv-del:${c.id}" title="Remove">${ic("x", 12)}</button></div>
        <div class="cv-text editable" contenteditable="true" data-edit="canvas:${c.id}" data-ph="Type something…">${esc(c.text)}</div></div>`).join("");
    return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:work/canvas">Canvas</span> <span class="crumb-sep">›</span> ${esc(board.name)}`, { lead: ic("shapes", 16, "var(--text-secondary)"), mid: `<span class="mono" style="color:var(--text-tertiary);margin-left:6px">Double-click to add a card · drag the handle to move</span>`,
      actions: `${folderChip("canvas", board)}<button class="ib" data-a="imenu:canvas|${board.id}" title="More">${ic("ellipsis")}</button><button class="btn sm" data-a="cv-add:sticky">${ic("sticky-note", 13)}Sticky</button><button class="btn sm primary" data-a="cv-add:card">${ic("square-plus", 13)}Card</button>` }) +
      `<div class="scroll canvas-wrap"><div class="canvas" id="canvas">${items}</div></div>`;
  }
  function viewWork(parts) {
    switch (parts[1]) {
      case "notes": return viewNotes(parts[2]);
      case "canvas": return viewCanvas(parts[2]);
      case "stickies": return viewStickies(parts[2]);
      default: return viewNotes();
    }
  }
  /* ---------- Learn: flashcards, practice, AI tutor ---------- */
  function viewFlashcards(deckId) {
    const deck = deckId && D.decks.find(x => x.id === deckId);
    if (!deck) { // deck overview
      const rows = D.decks.map(k => `<div class="coll-row c5" data-a="study:${k.id}" data-drag="deck:${k.id}" draggable="true">
          <span class="coll-name">${ic("gallery-vertical-end", 16, "var(--text-secondary)")}<span>${esc(k.name)}</span></span>
          <span class="mono">${k.cards.length}</span><span class="mono">${k.cards.filter(x => !x.known).length}</span>
          <span><button class="chip${!k.sr.on ? " is-empty" : k.sr.next < TODAY_ISO ? " sr-late" : ""}" data-a="deck-sr:${k.id}" title="Last studied ${k.last === "now" ? "just now" : esc(k.last) + " ago"}">${ic("repeat", 12)}${srLabel(k)}</button></span>
          <button class="ib sm" data-a="study:${k.id}" title="Study">${ic("play", 13)}</button></div>`).join("");
      return header("Flashcards", { lead: ic("gallery-vertical-end", 16, "var(--text-secondary)") }) +
        `<div class="scroll"><div class="coll">
          <div class="coll-head"><span class="coll-icon">${ic("gallery-vertical-end", 24)}</span><h1>Flashcards</h1><span class="spacer"></span>
            <button class="btn" data-a="go:wiki/practice">${ic("dumbbell", 14)}Practice</button></div>
          <p class="coll-desc">Flip a card, then mark whether you knew it.</p>
          ${D.decks.length ? `<div class="coll-table"><div class="coll-row c5 head"><span>Deck</span><span>Cards</span><span>To learn</span><span>Next review</span><span></span></div>${rows}</div>`
            : emptyState("gallery-vertical-end", "No decks yet", "Decks hold question and answer cards you study and practise.")}
        </div></div>`;
    }
    if (S.study.deck !== deck.id) S.study = { deck: deck.id, i: 0, flipped: false, good: 0, started: Date.now() }; // opened from a folder or the sidebar
    const st = S.study, card = deck.cards[st.i], done = st.i >= deck.cards.length;
    const crumb = `<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:wiki/flashcards">Flashcards</span> <span class="crumb-sep">›</span> ${esc(deck.name)}`;
    const bar = `<div class="study-bar"><span style="width:${Math.min(st.i, deck.cards.length) / deck.cards.length * 100}%"></span></div>`;
    if (done) return header(crumb, { lead: ic("gallery-vertical-end", 16, "var(--text-secondary)") }) + bar +
      `<div class="empty">${ic("trophy", 44)}<h3>Deck finished</h3><p>You knew ${st.good} of ${deck.cards.length} cards. Cards you missed stay in “To learn”.</p>
        <p class="sr-next">${ic("repeat", 14)}Next review ${fmtShort(deck.sr.next)} · ${deck.folder ? `on the timeline of <button class="ibx-st" data-a="tl-show:${deck.folder}">${esc(folderName(deck.folder))}</button>` : `<button class="ibx-st" data-a="deck-folder:${deck.id}">add the deck to a folder</button> to see it on a timeline`}</p>
        <div class="acts"><button class="btn" data-a="study:${deck.id}">${ic("rotate-ccw", 14)}Study again</button><button class="btn primary" data-a="go:wiki/practice/test">Take a test</button></div></div>`;
    return header(crumb, { lead: ic("gallery-vertical-end", 16, "var(--text-secondary)"), mid: `<span class="mono" style="color:var(--text-tertiary);margin-left:6px">${st.i + 1} / ${deck.cards.length}</span>` }) + bar +
      `<div class="scroll"><div class="study">
        <button class="flashcard${st.flipped ? " flipped" : ""}" data-a="flip" title="Flip  Space"><span class="fc-inner">
          <span class="fc-face fc-front"><span class="label-mono">Question</span><span class="fc-text">${esc(card.q)}</span><span class="fc-hint">Click or press Space to flip</span></span>
          <span class="fc-face fc-back"><span class="label-mono">Answer</span><span class="fc-text">${esc(card.a)}</span></span></span></button>
        <div class="study-acts${st.flipped ? "" : " hidden"}"><button class="btn" data-a="rate:again">${ic("repeat", 14)}Again ${kbd(["1"])}</button><button class="btn primary" data-a="rate:good">${ic("check", 14)}Knew it ${kbd(["2"])}</button></div>
      </div></div>`;
  }
  // review schedule of a deck: "Due today", "In 2d · 15 Oct", "Overdue · 10 Oct" or "Off"
  const srLabel = k => { if (!k.sr.on) return "Off"; const n = isoDiff(TODAY_ISO, k.sr.next); return n < 0 ? "Overdue · " + fmtShort(k.sr.next) : n === 0 ? "Due today" : n === 1 ? "Tomorrow" : `In ${n}d · ${fmtShort(k.sr.next)}`; };
  function deckSrMenu(el, k) {
    const set = (on, n) => { k.sr.on = on; if (n != null) k.sr.next = addIso(TODAY_ISO, n); render(); toast(on ? `${k.name}: next review ${fmtShort(k.sr.next)}` : `${k.name}: review schedule off`); };
    openMenu(el, [{ head: "Review schedule" },
      { icon: "repeat", label: "Spaced repetition", check: k.sr.on, run: () => set(!k.sr.on) }, "-",
      ...[["Today", 0], ["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]].map(([l, n]) => ({ icon: "calendar", label: "Next review: " + l, check: k.sr.on && k.sr.next === addIso(TODAY_ISO, n), run: () => set(true, n) })), "-",
      { icon: "chart-gantt", label: k.folder ? "Show on the timeline of " + folderName(k.folder) : "Add to a folder to show it on a timeline…", run: () => k.folder ? A["tl-show"](k.folder) : A["deck-folder"](k.id) }]);
  }
  // practice: multiple choice built from every deck; wrong options are answers from other cards
  function practiceQuestions() {
    const all = D.decks.flatMap(k => k.cards.map(x => Object.assign({ deck: k.name }, x)));
    return all.map(x => {
      const wrong = all.filter(y => y.a !== x.a).sort(() => Math.random() - .5).slice(0, 3).map(y => y.a);
      return { q: x.q, a: x.a, deck: x.deck, options: wrong.concat(x.a).sort(() => Math.random() - .5) };
    }).sort(() => Math.random() - .5).slice(0, 6);
  }
  const LOG_KIND = { study: ["gallery-vertical-end", "Studied"], practice: ["clipboard-check", "Test"], braindump: ["brain", "Brain dump"] };
  function viewPracticeHome() {
    const recent = D.learnLog.filter(l => l.type !== "study").slice(0, 5).map(l => `<div class="lg-row">${ic(LOG_KIND[l.type][0], 14, "var(--text-secondary)")}<span class="lg-t">${LOG_KIND[l.type][1]} · ${esc(l.deck)}</span><span class="mono">${l.score}/${l.total}</span><span class="lg-when">${l.when === "now" ? "just now" : l.when + " ago"}</span></div>`).join("");
    const mode = (route, icon, title, text, meta) => `<button class="mode-card" data-a="go:${route}"><span class="mode-icon">${ic(icon, 22)}</span><span class="mode-t">${title}</span><span class="mode-d">${text}</span><span class="mode-meta">${meta}${ic("arrow-right", 14)}</span></button>`;
    const cards = D.decks.reduce((s, k) => s + k.cards.length, 0);
    return header("Practice", { lead: ic("dumbbell", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="coll">
      <div class="coll-head"><span class="coll-icon">${ic("dumbbell", 24)}</span><h1>Practice</h1></div>
      <p class="coll-desc">Check what you really know. Pick a mode — both use the cards from your ${D.decks.length} decks.</p>
      <div class="modes">
        ${mode("wiki/practice/test", "clipboard-check", "Test", "Six multiple-choice questions drawn from all decks. Instant feedback after each answer.", `6 questions · ${cards} cards in the pool`)}
        ${mode("wiki/practice/braindump", "brain", "Brain dump", "Write down everything you remember about one deck. We check which answers you recalled on your own.", `Free recall · ${D.decks.length} decks`)}
      </div>
      <div class="card" style="margin-top:16px"><div class="an-title">Recent results</div>${recent || '<div class="none">No practice yet. Start a test or a brain dump.</div>'}</div>
    </div></div>`;
  }
  // brain dump: free recall for one deck, checked against the deck's answers
  const norm = s => s.toLowerCase().replace(/[^a-z0-9äöüß ]+/g, " ");
  const recalled = (text, answer) => { const t = norm(text), words = norm(answer).split(" ").filter(w => w.length > 1); return t.includes(norm(answer).trim()) || (words.length > 0 && words.every(w => t.includes(w))); };
  function viewBrainDump() {
    const b = S.dump, deck = D.decks.find(k => k.id === b.deck) || D.decks[0];
    const crumb = `<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:wiki/practice">Practice</span> <span class="crumb-sep">›</span> Brain dump`;
    if (!deck) return header(crumb, { lead: ic("brain", 16, "var(--text-secondary)") }) + emptyState("brain", "No decks yet", "A brain dump checks your recall against a deck. Create a deck first.", `<button class="btn" data-a="go:wiki/flashcards">Flashcards</button>`);
    const picker = D.decks.map(k => `<button class="${k.id === deck.id ? "on" : ""}" data-a="dump-deck:${k.id}">${esc(k.name)}</button>`).join("");
    let result = "";
    if (b.result) {
      const hits = deck.cards.filter(x => recalled(b.result, x.a)).length;
      result = `<div class="card dump-result"><div class="an-title">You recalled ${hits} of ${deck.cards.length}</div>
        ${deck.cards.map(x => { const ok = recalled(b.result, x.a); return `<div class="lg-row">${ic(ok ? "circle-check" : "circle-dashed", 15, ok ? "var(--success)" : "var(--text-tertiary)")}<span class="lg-t">${esc(x.q)}</span><span style="color:${ok ? "var(--text-primary)" : "var(--text-tertiary)"}">${esc(x.a)}</span></div>`; }).join("")}
        <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" data-a="dump-reset">${ic("rotate-ccw", 14)}Try again</button><button class="btn" data-a="study:${deck.id}">${ic("gallery-vertical-end", 14)}Study this deck</button></div></div>`;
    }
    return header(crumb, { lead: ic("brain", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="study">
      <div class="seg dump-decks">${picker}</div>
      <div class="pr-q"><span class="label-mono">${esc(deck.name)} · ${deck.cards.length} facts</span><h2>Write down everything you remember about ${esc(deck.name)}.</h2></div>
      <textarea id="dump-text" class="dump-text" placeholder="Facts, numbers, names — one per line or as a paragraph…"${b.result ? " disabled" : ""}>${esc(b.text)}</textarea>
      ${b.result ? result : `<div style="display:flex;align-items:center;gap:10px"><span class="mono" style="color:var(--text-tertiary)">${b.text.trim() ? b.text.trim().split(/\s+/).length : 0} words</span><span style="flex:1"></span><button class="btn primary" data-a="dump-check">${ic("check", 14)}Check my recall</button></div>`}
    </div></div>`;
  }
  function viewPractice() {
    if (!D.decks.some(k => k.cards.length)) return header("Test", { lead: ic("clipboard-check", 16, "var(--text-secondary)") }) + emptyState("clipboard-check", "No cards to test", "Tests draw their questions from your decks. Add cards to a deck first.", `<button class="btn" data-a="go:wiki/flashcards">Flashcards</button>`);
    const p = S.practice || (S.practice = { qs: practiceQuestions(), i: 0, picked: null, score: 0 });
    const head = header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:wiki/practice">Practice</span> <span class="crumb-sep">›</span> Test`, { lead: ic("clipboard-check", 16, "var(--text-secondary)"), mid: p.i < p.qs.length ? `<span class="mono" style="color:var(--text-tertiary);margin-left:6px">Question ${p.i + 1} of ${p.qs.length} · ${p.score} correct</span>` : "",
      actions: `<button class="btn sm" data-a="practice-restart">${ic("rotate-ccw", 13)}New round</button>` });
    const bar = `<div class="study-bar"><span style="width:${p.i / p.qs.length * 100}%"></span></div>`;
    if (p.i >= p.qs.length) return head + bar + `<div class="empty">${ic("trophy", 44)}<h3>${p.score} of ${p.qs.length} correct</h3><p>${p.score === p.qs.length ? "Perfect round." : "Review the cards you missed in Flashcards, then try another round."}</p>
      <div class="acts"><button class="btn" data-a="go:wiki/flashcards">Flashcards</button><button class="btn primary" data-a="practice-restart">New round</button></div></div>`;
    const q = p.qs[p.i], answered = p.picked !== null;
    const opts = q.options.map((o, n) => { const cls = !answered ? "" : o === q.a ? " right" : n === p.picked ? " wrong" : " dim";
      return `<button class="pr-opt${cls}" data-a="pick:${n}"${answered ? " disabled" : ""}><span class="pr-key">${"ABCD"[n]}</span><span>${esc(o)}</span>${answered && o === q.a ? ic("check", 16, "var(--success)") : answered && n === p.picked ? ic("x", 16, "var(--danger)") : ""}</button>`; }).join("");
    return head + bar + `<div class="scroll"><div class="study">
      <div class="pr-q"><span class="label-mono">${esc(q.deck)}</span><h2>${esc(q.q)}</h2></div>
      <div class="pr-opts">${opts}</div>
      ${answered ? `<div class="pr-feedback ${q.options[p.picked] === q.a ? "ok" : "bad"}">${q.options[p.picked] === q.a ? "Correct." : "Not quite — the answer is highlighted."}<span class="spacer"></span><button class="btn primary" data-a="practice-next">${p.i + 1 < p.qs.length ? "Next question" : "See result"}</button></div>` : ""}
    </div></div>`;
  }
  // AI tutor: local, rule-based explanations drawn from notes and decks
  const tutorNotes = () => D.notes.filter(n => n.title && n.body.trim());
  function tutorAnswer(q) {
    const s = q.toLowerCase();
    if (/quiz|test|practice|abfrag/.test(s)) return `Let's practise. I've prepared a round of questions from your decks — <a href="#" data-a="go:wiki/practice/test">start the test</a>.`;
    const note = tutorNotes().find(p => s.includes(p.title.toLowerCase()) || p.title.toLowerCase().split(" ").some(w => w.length > 4 && s.includes(w)));
    if (note) return `<b>${esc(note.title)}</b><br>${esc(note.body).replace(/\n+/g, "<br>")}<br><br>Want me to quiz you on this? Ask “quiz me”.`;
    const card = D.decks.flatMap(k => k.cards).find(x => x.q.toLowerCase().split(/\W+/).some(w => w.length > 4 && s.includes(w)));
    if (card) return `${esc(card.q)} — <b>${esc(card.a)}</b>.`;
    return `I can explain anything from your notes (${tutorNotes().map(p => esc(p.title)).join(", ")}) or quiz you on your decks. What would you like to learn?`;
  }
  // learning history: finished flashcard decks and practice rounds (newest first); today counts toward study time
  function logLearning(type, deck, score, total) {
    D.learnLog.unshift({ type, deck, score, total, when: "now" });
    D.studyMinutes[TODAY_IDX] += type === "study" ? total : Math.ceil(total * 1.5);
  }
  function viewProgress() {
    const cards = D.decks.flatMap(k => k.cards), known = cards.filter(x => x.known).length;
    const pr = D.learnLog.filter(l => l.type === "practice"), acc = pr.length ? Math.round(pr.reduce((s, l) => s + l.score, 0) / pr.reduce((s, l) => s + l.total, 0) * 100) : 0;
    const week = D.studyMinutes.reduce((a, b) => a + b, 0), max = Math.max(1, ...D.studyMinutes);
    let streak = 0; for (let n = TODAY_IDX; n >= 0 && D.studyMinutes[n] > 0; n--) streak++;
    const stat = (v, k, icon) => `<div class="stat"><div style="display:flex;justify-content:space-between;align-items:center"><span class="v">${v}</span>${ic(icon, 16, "var(--text-tertiary)")}</div><div class="k">${k}</div></div>`;
    const mastery = D.decks.map(k => { const kn = k.cards.filter(x => x.known).length, pct = Math.round(kn / k.cards.length * 100);
      return `<div class="an-row" title="${esc(k.name)}: ${kn} of ${k.cards.length} cards known"><span class="an-lbl">${ic("gallery-vertical-end", 13)}${esc(k.name)}</span><span class="an-track"><span class="an-bar" style="width:${pct}%"></span></span><span class="an-v">${pct}%</span></div>`; }).join("");
    const days = WEEKDAYS.map((w, n) => `<div class="wk-col${n === TODAY_IDX ? " today" : ""}" title="${w}: ${D.studyMinutes[n]} min"><span class="wk-v">${D.studyMinutes[n] || ""}</span><span class="wk-track"><span class="wk-bar" style="height:${D.studyMinutes[n] / max * 100}%"></span></span><span class="wk-d">${w}</span></div>`).join("");
    const log = D.learnLog.slice(0, 8).map(l => `<div class="lg-row">${ic(LOG_KIND[l.type][0], 14, "var(--text-secondary)")}<span class="lg-t">${LOG_KIND[l.type][1]} · ${esc(l.deck)}</span><span class="mono">${l.score}/${l.total}</span><span class="lg-when">${l.when === "now" ? "just now" : l.when + " ago"}</span></div>`).join("");
    return header("Track & progress", { lead: ic("trending-up", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="home">
      <div class="stats">${stat(known + "/" + cards.length, "Cards mastered", "check")}${stat(acc + "%", "Practice accuracy", "target")}${stat(week + " min", "Studied this week", "timer")}${stat(streak + (streak === 1 ? " day" : " days"), "Current streak", "flame")}</div>
      <div class="an-grid">
        <div class="card"><div class="an-title">Mastery by deck</div><div class="an-bars">${mastery}</div>
          <div style="margin-top:14px;display:flex;gap:8px"><button class="btn sm" data-a="go:wiki/flashcards">${ic("gallery-vertical-end", 13)}Study</button><button class="btn sm" data-a="go:wiki/practice">${ic("dumbbell", 13)}Practice</button></div></div>
        <div class="card"><div class="an-title">Study time this week <span class="mono" style="color:var(--text-tertiary);font-weight:400">minutes</span></div><div class="wk">${days}</div></div>
      </div>
      <div class="card" style="margin-top:12px"><div class="an-title">Recent activity</div>${log || '<div class="none">No sessions yet. Finish a deck or a practice round to see it here.</div>'}</div>
    </div></div>`;
  }
  function viewTutorHome() {
    const mode = (route, icon, title, text, meta) => `<button class="mode-card" data-a="go:${route}"><span class="mode-icon">${ic(icon, 22)}</span><span class="mode-t">${title}</span><span class="mode-d">${text}</span><span class="mode-meta">${meta}${ic("arrow-right", 14)}</span></button>`;
    const asked = D.tutorLog.filter(m => m.me).slice(-4).reverse().map(m => `<div class="lg-row">${ic("message-square", 14, "var(--text-secondary)")}<span class="lg-t">${esc(m.text)}</span><button class="btn sm ghost" data-a="tutor-ask:${esc(m.text)}">Ask again</button></div>`).join("");
    return header("AI Tutor", { lead: ic("graduation-cap", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="coll">
      <div class="coll-head"><span class="coll-icon">${ic("graduation-cap", 24)}</span><h1>AI Tutor</h1></div>
      <p class="coll-desc">Learn with a tutor that knows your ${tutorNotes().length} notes and ${D.decks.length} decks.</p>
      <div class="modes">
        ${mode("wiki/tutor/chat", "messages-square", "Conversation mode", "Ask questions in your own words and get explanations from your notes. Say “quiz me” to switch to a test.", `${D.tutorLog.filter(m => m.me).length} questions asked`)}
        ${mode("wiki/tutor/summary", "scroll-text", "Summary", "Pick a note or a deck and get its key points on one screen — ready to save as a note.", `${tutorNotes().length + D.decks.length} sources`)}
      </div>
      <div class="card" style="margin-top:16px"><div class="an-title">Recent questions</div>${asked || '<div class="none">No questions yet. Start a conversation.</div>'}</div>
    </div></div>`;
  }
  // summary: key points of one note or deck (local, sentence-based)
  function summarySource(src) {
    const [kind, id] = (src || "").split(":");
    if (kind === "deck") { const k = D.decks.find(x => x.id === id); if (k) return { id: k.id, title: k.name, kind: "Deck", icon: "gallery-vertical-end", points: k.cards.map(x => `${x.q.replace(/\?$/, "")}: ${x.a}`) }; }
    const p = tutorNotes().find(x => x.id === id) || tutorNotes()[0];
    if (!p) { const k = D.decks[0]; return k ? summarySource("deck:" + k.id) : null; }
    return { title: p.title, kind: "Note", icon: "file-text", points: p.body.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean) };
  }
  function viewSummary() {
    const src = S.summary, s = summarySource(src);
    if (!s) return header("Summary", { lead: ic("scroll-text", 16, "var(--text-secondary)") }) + emptyState("scroll-text", "Nothing to summarise", "Summaries are built from your notes and decks.");
    const opt = (key, icon, label) => `<button class="src-opt${key === src ? " on" : ""}" data-a="summary-src:${key}">${ic(icon, 14)}<span>${esc(label)}</span></button>`;
    const words = s.points.join(" ").split(/\s+/).length;
    return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:wiki/tutor">AI Tutor</span> <span class="crumb-sep">›</span> Summary`, { lead: ic("scroll-text", 16, "var(--text-secondary)") }) +
      `<div class="split"><div class="list-pane src-pane"><div class="scroll">
        <div class="label-mono" style="padding:14px 12px 6px">Notes</div>${tutorNotes().map(p => opt("note:" + p.id, "file-text", p.title)).join("")}
        <div class="label-mono" style="padding:14px 12px 6px">Decks</div>${D.decks.map(k => opt("deck:" + k.id, "gallery-vertical-end", k.name)).join("")}
      </div></div><div class="detail"><div class="doc">
        <div class="label-mono" style="margin-bottom:8px">${s.kind} summary · ${s.points.length} key points · ~${Math.max(1, Math.round(words / 200))} min read</div>
        <h1 style="font:var(--type-title);font-size:24px">${esc(s.title)}</h1>
        <ul class="sum-points">${s.points.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:20px">
          <button class="btn primary" data-a="summary-note">${ic("save", 14)}Save as note</button>
          <button class="btn" data-a="tutor-ask:Explain ${esc(s.title)}">${ic("messages-square", 14)}Discuss with tutor</button>
          ${s.kind === "Deck" ? `<button class="btn" data-a="study:${s.id}">${ic("gallery-vertical-end", 14)}Study deck</button>` : ""}
        </div></div></div></div>`;
  }
  function viewTutor() {
    const sug = ["Explain the design system", "How does our team process work?", "Quiz me"];
    const inner = D.tutorLog.length ? D.tutorLog.map(m => `<div class="bubble ${m.me ? "me" : "ai"}">${m.me ? esc(m.text) : m.text}</div>`).join("")
      : `<div class="empty" style="padding-top:12vh">${ic("graduation-cap", 40)}<h3>Your AI tutor</h3><p>Ask for an explanation of any note, or let the tutor quiz you on your flashcards.</p><div class="suggest">${sug.map(x => `<button class="chip" data-a="tutor-ask:${x}">${esc(x)}</button>`).join("")}</div></div>`;
    return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:wiki/tutor">AI Tutor</span> <span class="crumb-sep">›</span> Conversation mode`, { lead: ic("messages-square", 16, "var(--text-secondary)"), actions: D.tutorLog.length ? `<button class="btn sm ghost" data-a="tutor-clear">${ic("eraser", 13)}Clear</button>` : "" }) +
      `<div class="chat"><div class="log" id="chatlog"><div class="inner">${inner}</div></div>
      <div class="composer"><div class="box"><textarea id="tutor-prompt" rows="1" placeholder="Ask your tutor…"></textarea><button class="ib round" data-a="tutor-send" title="Send  ⏎" style="background:var(--accent);color:var(--on-accent)">${ic("arrow-up")}</button></div></div></div>`;
  }
  function tutorAsk(text) { if (!text.trim()) return; if (S.route !== "wiki/tutor/chat") go("wiki/tutor/chat"); D.tutorLog.push({ me: true, text }, { me: false, text: tutorAnswer(text) }); render(); setTimeout(() => { const p = document.getElementById("tutor-prompt"); p && p.focus(); }); }
  function viewWiki(parts) {
    if (parts[1] === "flashcards") return viewFlashcards(parts[2]);
    if (parts[1] === "practice") return parts[2] === "test" ? viewPractice() : parts[2] === "braindump" ? viewBrainDump() : viewPracticeHome();
    if (parts[1] === "tutor") return parts[2] === "chat" ? viewTutor() : parts[2] === "summary" ? viewSummary() : viewTutorHome();
    if (parts[1] === "progress") return viewProgress();
    return viewFlashcards();
  }
  function viewAI(parts) {
    const chat = D.chats.find(c => c.id === parts[1]);
    const log = chat ? chat.log : [];
    const sug = ["Summarise this week", "What is overdue?", "Draft release notes", "What is open per folder?"];
    const inner = log.length ? log.map(m => `<div class="bubble ${m.me ? "me" : "ai"}">${m.me ? esc(m.text) : m.text}</div>`).join("")
      : `<div class="empty" style="padding-top:12vh">${ic("sparkles", 40)}<h3>Ask about your workspace</h3><p>AI reads your work items, projects and notes. Answers stay inside ${esc(D.workspace.name)}.</p><div class="suggest">${sug.map(s => `<button class="chip" data-a="ask:${s}">${esc(s)}</button>`).join("")}</div></div>`;
    return header(chat ? esc(chat.title) : "New chat", { lead: ic("sparkles", 16, "var(--text-secondary)"), actions: chat ? `${folderChip("chat", chat)}<button class="ib" data-a="imenu:chat|${chat.id}" title="More">${ic("ellipsis")}</button>` : "" }) +
      `<div class="chat"><div class="log" id="chatlog"><div class="inner">${inner}</div></div>
      <div class="composer"><div class="box"><textarea id="prompt" rows="1" placeholder="Ask anything…"></textarea><button class="ib round" data-a="send" title="Send  ⏎" style="background:var(--accent);color:var(--on-accent)">${ic("arrow-up")}</button></div></div></div>`;
  }
  const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const WEEKDAYS = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
  const TODAY_IDX = (TODAY.getDay() + 6) % 7; // weekday column of "today" in the time sheet
  const fmtH = h => (Math.round(h * 10) / 10).toString().replace(/\.0$/, "");
  const fmtClock = ms => { const s = Math.floor(ms / 1000); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":"); };
  /* ---------- folder timelines ----------
     every folder is a timeline of its own dated elements, drawn as one lane:
     a row of markers (ToDos, one-day events, past review sessions), packed rows of bars and labels
     (multi-day events, goals, next reviews) and small bars of the time logged */
  const TL_SIDE = 264, TL_PX = { day: 960, month: 30, quarter: 10, year: 3.2 }; // left column width, pixels per day
  const TL_SCALES = [["day", "Day"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]];
  const TL_LAYERS = [["todo", "ToDos"], ["event", "Events"], ["goal", "Goals"], ["review", "Reviews"], ["time", "Time"]];
  // where each layer comes from (tooltip of its chip)
  const TL_SOURCE = { todo: "ToDos with a due date, from ToDos and the calendar", event: "One-off calendar events in a folder (repeating ones and ToDo time blocks are left out)", goal: "Goals with a target date", review: "Flashcard decks in a folder: past study sessions and the next review", time: "Time logged on the time sheet and while studying flashcards" };
  const TL_MIN = 1.5, TL_MAX = 1440; // zoom limits in pixels per day
  S.tlPx = Math.min(TL_MAX, Math.max(TL_MIN, +store.get("tlPx", TL_PX[store.get("tlScale", "quarter")] || TL_PX.quarter) || TL_PX.quarter));
  // what the ruler shows at a scale: hours from 240px a day, days from 18px, weeks from 6px, otherwise only months
  S.ibxPx = Math.min(TL_MAX, Math.max(TL_MIN, +store.get("ibxPx", 38) || 38)); // the inbox timeline zooms on its own
  const tlMode = px => px >= 240 ? "day" : px >= 18 ? "month" : px >= 6 ? "quarter" : "year";
  const tlNowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
  S.tlEmpty = store.get("tlEmpty", false); // show folders with nothing dated, too
  S.tlLayers = Object.assign(Object.fromEntries(TL_LAYERS.map(([k]) => [k, true])), store.get("tlLayers", {}));
  let tlClusters = []; // markers that share a spot, by index, for the click menu
  // greys and the one accent: on track is the accent, at risk stands out in the strongest grey
  const GOAL_C = { on: "var(--hl)", risk: "var(--text-primary)", off: "var(--text-primary)", idea: "var(--text-tertiary)" };
  // recurring events are left out: a weekly meeting would fill the whole lane; so are a ToDo's time blocks (the ToDo shows)
  function tlLane(fid) {
    const own = x => (x.folder || null) === fid, f = folder(fid), L = S.tlLayers, pts = [], spans = [], tags = [];
    const evs = D.events.filter(e => own(e) && !e.rrule && !e.todo), multi = e => e.endDate && e.endDate !== e.date;
    if (L.todo) D.todos.filter(t => own(t) && t.due).forEach(t => pts.push({ k: "todo", x: t, d: dueIso(t) }));
    if (L.event) { evs.filter(e => !multi(e)).forEach(e => pts.push({ k: "event", x: e, d: e.date })); evs.filter(multi).forEach(e => spans.push({ k: "event", x: e, a: e.date, b: e.endDate })); }
    if (L.goal) D.horizons.filter(g => own(g) && g.target).forEach(g => tags.push({ k: "goal", x: g, d: g.target }));
    if (L.review) D.decks.filter(own).forEach(k => { k.sessions.forEach(s => pts.push({ k: "session", x: k, s, d: s.date })); if (k.sr.on) tags.push({ k: "review", x: k, d: k.sr.next }); });
    const heat = L.time ? heatOf(fid) : {}, log = L.time ? D.timeLog.filter(e => logFolder(e) === fid) : [];
    return { fid, f, pts, spans, tags, heat, log, n: pts.length + spans.length + tags.length + Object.keys(heat).length };
  }
  // a goal's target as text: the day, plus the time when it has one
  const goalWhen = g => fmtShort(g.target) + (g.targetTime ? ", " + fmtT(inputToMin(g.targetTime)) : "");
  const tlLabel = it => it.k === "review" ? "Review · " + it.x.name : it.k === "goal" ? it.x.title : it.k === "event" ? it.x.title || "(No title)" : it.x.name;
  // tooltips: plain lines, shown by the hover handler below
  function tlTip(it) {
    const f = d => fmtShort(d) + (d.slice(0, 4) !== TODAY_ISO.slice(0, 4) ? " " + d.slice(0, 4) : "");
    if (it.k === "todo") return `ToDo · ${it.x.text}\nDue ${it.x.due}${it.x.done ? " · done" : it.d < TODAY_ISO ? " · overdue" : ""}`;
    if (it.k === "event") return `Event · ${it.x.title || "(No title)"}\n${it.a && it.a !== it.b ? f(it.a) + " – " + f(it.b) : f(it.a || it.d) + (it.x.allDay ? " · all day" : " · " + fmtT(it.x.start) + " – " + fmtT(it.x.end))}`;
    if (it.k === "session") return `Studied · ${it.x.name}\n${f(it.d)} · ${it.s.good} of ${it.s.total} known`;
    if (it.k === "review") return `Next review · ${it.x.name}\n${f(it.d)} · ${srLabel(it.x)} · every ${it.x.sr.every || 1}d`;
    if (it.k === "goal") return `Goal · ${it.x.title}\nTarget ${f(it.d)}${it.x.targetTime ? ", " + fmtT(inputToMin(it.x.targetTime)) : ""} · ${{ on: "On track", risk: "At risk", idea: "Idea" }[it.x.conf] || ""}`;
  }
  const tlAct = it => it.k === "todo" ? `tl-todo:${it.x.id}` : it.k === "event" ? `open:event|${it.x.id}` : it.k === "goal" ? `open:goal|${it.x.id}` : `deck-sr:${it.x.id}`;
  // fids in tree order (null = no folder); keep(f) keeps a lane without anything dated; opts.base indents below that folder;
  // opts.lanes draws ready-made lanes instead (a lane's side replaces the folder column), opts.from/to/px fix the range and scale
  function tlChart(fids, keep, opts = {}) {
    const lanes = opts.lanes || fids.map(tlLane).filter(l => l.n || keep(l.f));
    if (!lanes.length) return "";
    const px = opts.px || S.tlPx, mode = tlMode(px);
    // the range: whole months from a little before today (or the first date) to well after it (or the last date)
    const ds = lanes.flatMap(l => [...l.pts.map(p => p.d), ...l.spans.flatMap(s => [s.a, s.b]), ...l.tags.map(t => t.d), ...Object.keys(l.heat)]).sort();
    const lo = [addIso(TODAY_ISO, -45), ds[0] || TODAY_ISO].sort()[0], hi = [addIso(TODAY_ISO, 150), ds[ds.length - 1] || TODAY_ISO].sort()[1];
    const a = fromIso(lo < addIso(TODAY_ISO, -400) ? addIso(TODAY_ISO, -400) : lo), b = fromIso(hi > addIso(TODAY_ISO, 600) ? addIso(TODAY_ISO, 600) : hi);
    const t0 = opts.from ? fromIso(opts.from) : new Date(a.getFullYear(), a.getMonth(), 1), t1 = opts.to ? addD(fromIso(opts.to), 1) : new Date(b.getFullYear(), b.getMonth() + 1, 1), s0 = iso(t0), N = isoDiff(s0, iso(t1)), W = Math.round(N * px);
    const X = d => isoDiff(s0, d) * px, inRange = d => d >= s0 && d < iso(t1), nowX = X(TODAY_ISO) + px * tlNowMin() / 1440;
    // where something sits within its day: at its time, otherwise mid-day (at the day's start once hours show)
    const at = (d, m) => X(d) + (m != null ? px * m / 1440 : mode === "day" ? 14 : px / 2);

    // ruler: months on top, days (Month) or weeks (Quarter) below; behind the lanes only a faint line per month and today;
    // at day level the visible days and their hours are drawn by tlFillDay, with a faint line per day
    let months = "", ticks = "", grid = "";
    if (mode !== "day") for (let m = new Date(t0); m < t1; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      const x = X(iso(m)), w = Math.min(X(iso(new Date(m.getFullYear(), m.getMonth() + 1, 1))), W) - x, yr = m.getMonth() === 0 || +m === +t0 ? `<em>${m.getFullYear()}</em>` : "";
      const name = (w > 140 ? MONTHS_LONG : MONTHS)[m.getMonth()] + (yr && opts.from ? " " : "") + yr; // in a fixed range the name stays in view while it scrolls
      months += opts.from ? `<span class="tlv-mo tlv-dh" style="left:${x}px;width:${w}px"><b>${name}</b></span>` : `<span class="tlv-mo" style="left:${x}px;width:${w}px">${name}</span>`;
      grid += `<i class="tlv-gm" style="left:${x}px"></i>`;
    }
    for (let i = 0; i < N; i++) {
      const d = addD(t0, i), s = iso(d), x = i * px, wd = d.getDay();
      if (mode === "month") { ticks += `<span class="tlv-day${s === TODAY_ISO ? " now" : ""}${wd % 6 === 0 ? " we" : ""}" style="left:${x}px;width:${px}px"><b>${"SMTWTFS"[wd]}</b>${d.getDate()}</span>`; }
      else if (mode === "quarter" && wd === 1) ticks += `<span class="tlv-wk" style="left:${x}px">${d.getDate()}</span>`;
    }
    const ruler = `<div class="tlv-head${mode === "year" ? " flat" : ""}"><div class="tlv-corner"><span class="label-mono">${opts.corner || "Folders"}</span><span class="mono">${lanes.length}</span></div>
      <div class="tlv-ruler${mode === "year" ? " flat" : ""}" style="width:${W}px"><div class="tlv-mos">${months}</div>${mode === "year" ? "" : `<div class="tlv-ticks">${ticks}</div>`}<span class="tlv-nowpill" style="left:${nowX}px">Today</span></div></div>`;

    tlClusters = [];
    // logged time per day (Month) or per week from Monday (Quarter, Year)
    const weekly = mode === "quarter" || mode === "year", cellKey = d => weekly ? addIso(d, -((fromIso(d).getDay() + 6) % 7)) : d;
    const cellsOf = l => { const out = {}; Object.entries(l.heat).filter(([d]) => inRange(d)).forEach(([d, m]) => { const k = cellKey(d); out[k] = (out[k] || 0) + m; }); return out; };
    const maxCell = Math.max(1, ...lanes.flatMap(l => Object.values(cellsOf(l)))), cw = px * (weekly ? 7 : 1);
    const lane = l => {
      const g = l.f, depth = g ? fpath(g.id).length - (opts.base ? fpath(opts.base).length : 1) : 0;
      // once hours show, one-day events become bars from their start to their end
      if (mode === "day") l.pts = l.pts.filter(p => { if (p.k !== "event") return true; l.spans.push({ k: "event", x: p.x, a: p.d, b: p.d, m0: p.x.allDay ? null : p.x.start, m1: p.x.allDay ? null : p.x.end }); return false; });
      // markers: the ones closer than 14px merge into one numbered dot
      const pts = l.pts.filter(p => inRange(p.d)).map(p => Object.assign(p, { cx: at(p.d) })).sort((p, q) => p.cx - q.cx), groups = [];
      pts.forEach(p => { const last = groups[groups.length - 1]; if (last && p.cx - last[0].cx < 14) last.push(p); else groups.push([p]); });
      // bars and labels: packed into as few rows as fit without overlapping (label width estimated from its length)
      const est = s => s.length * 6.3 + 30, rows = [];
      const items = [...l.spans.map(s => { const x0 = X(s.a) + (s.m0 != null ? px * s.m0 / 1440 : 0), x1 = X(s.b) + (s.m1 != null ? px * s.m1 / 1440 : px); return Object.assign(s, { x0, x1, ext: x1 }); }),
        ...l.tags.map(t => { const x0 = at(t.d, t.k === "goal" && t.x.targetTime ? inputToMin(t.x.targetTime) : null) - 11; return Object.assign(t, { x0, ext: x0 + est(tlLabel(t)) + (t.k === "goal" && t.x.targetTime ? 72 : 34) }); })]
        .filter(it => (it.a ? it.b >= s0 && it.a < iso(t1) : inRange(it.d))).sort((p, q) => p.x0 - q.x0);
      items.forEach(it => { let r = rows.findIndex(end => end + 8 <= it.x0); if (r < 0) { r = rows.length; rows.push(0); } rows[r] = it.ext; it.row = r; });
      const heat = Object.entries(l.heat).filter(([d]) => inRange(d)), PT = groups.length ? 30 : 0, bottom = 12 + PT + rows.length * 30;
      // tracked time: blocks like the event bars, but hatched with a dashed edge; at day level each entry sits at its own time
      // (entries without a time make one block for their day), otherwise one block per day (Month) or week (Quarter, Year)
      // whose hatching gets stronger with the hours; a click opens the entry, or lists the entries of the block
      const tlog = (l.log || []).filter(e => inRange(e.date)), tb = [], tRows = [];
      if (mode === "day") {
        tlog.filter(e => e.start != null).forEach(e => tb.push({ x0: X(e.date) + px * e.start / 1440, x1: X(e.date) + px * (e.start + e.min) / 1440, m: e.min, a: e.date, b: e.date, list: [e], timed: true }));
        const loose = {}; tlog.filter(e => e.start == null).forEach(e => (loose[e.date] = loose[e.date] || []).push(e));
        Object.entries(loose).forEach(([d, es]) => tb.push({ x0: X(d) + 2, x1: X(d) + px - 2, m: tmSum(es), a: d, b: d, list: es }));
      } else {
        const by = {}; tlog.forEach(e => (by[cellKey(e.date)] = by[cellKey(e.date)] || []).push(e));
        Object.entries(by).forEach(([d, es]) => tb.push({ x0: X(d) + 1, x1: X(d) + cw - 1, m: tmSum(es), a: d, b: weekly ? addIso(d, 6) : d, list: es }));
      }
      tb.sort((p, q) => p.x0 - q.x0).forEach(t => { let r = tRows.findIndex(end => end + 2 <= t.x0); if (r < 0) { r = tRows.length; tRows.push(0); } tRows[r] = t.x1; t.row = r; });
      const H = Math.max(68, bottom + tRows.length * 30 + 10);
      const tBar = t => {
        const w = Math.max(t.x1 - t.x0, 3), one = t.list.length === 1 ? t.list[0] : null, f = d => fmtShort(d) + (d.slice(0, 4) !== TODAY_ISO.slice(0, 4) ? " " + d.slice(0, 4) : "");
        const tip = t.timed ? `Tracked · ${tmWhat(one)}\n${f(one.date)} · ${fmtT(one.start)} – ${fmtT(Math.round(one.start + one.min))} · ${tmDur(one.min)}`
          : `Tracked · ${tmShort(t.m)}\n${t.a !== t.b ? (weekly ? "Week of " : "") + f(t.a) : f(t.a)}\n` + t.list.slice(0, 6).map(e => `${tmWhat(e)} · ${tmDur(e.min)}`).join("\n") + (t.list.length > 6 ? `\n+${t.list.length - 6} more` : "");
        const named = one && (t.timed || w >= 130), k = t.timed ? 1 : .45 + .55 * Math.min(1, t.m / maxCell), cls = (w < 34 ? " is-tiny" : w < 70 ? " is-tight" : "") + (t.a <= TODAY_ISO && TODAY_ISO <= t.b ? " now" : "");
        return `<button class="tlv-bar b-time${cls}" style="left:${t.x0}px;top:${bottom + t.row * 30 + 4}px;width:${w}px;--k:${k.toFixed(2)}" data-a="${one ? "tm-open:" + one.id : `tl-time:${t.a}|${t.b}|${l.fid || ""}`}" data-tip="${esc(tip)}"><span class="tlv-bl">${ic("timer", 12)}<span>${esc(named ? tmWhat(one) : tmShort(t.m))}</span>${named && w >= 150 ? `<em>${tmShort(t.m)}</em>` : ""}</span></button>`;
      };
      const mk = grp => {
        const p = grp[0], top = 12 + 15;
        if (grp.length > 1) { tlClusters.push(grp); return `<button class="tlv-cl" style="left:${p.cx}px;top:${top}px" data-a="tl-cl:${tlClusters.length - 1}" data-tip="${esc(grp.length + " items · " + fmtShort(grp[0].d) + (grp[grp.length - 1].d !== grp[0].d ? " – " + fmtShort(grp[grp.length - 1].d) : "") + "\n" + grp.map(q => "· " + tlTip(q).split("\n")[0]).join("\n"))}">${grp.length}</button>`; }
        const cls = p.k === "todo" ? "p-todo" + (p.x.done ? " is-done" : p.d < TODAY_ISO ? " is-late" : "") : p.k === "event" ? "p-ev" : "p-ses";
        return `<button class="tlv-pt ${cls}" style="left:${p.cx}px;top:${top}px${p.k === "event" ? ";--c:" + evColor(p.x) : ""}" data-a="${tlAct(p)}"${p.k === "todo" || p.k === "event" ? ` data-drag="${p.k}:${p.x.id}" draggable="true"` : ""} data-tip="${esc(tlTip(p))}"></button>`;
      };
      const item = it => {
        const top = 12 + PT + it.row * 30 + 4, tip = esc(tlTip(it)), lbl = esc(tlLabel(it));
        if (it.k === "goal" || it.k === "review") {
          const late = it.k === "review" && it.d < TODAY_ISO, c = it.k === "goal" ? GOAL_C[it.x.conf] || GOAL_C.idea : "var(--text-secondary)";
          return `<button class="tlv-tag t-${it.k}${late ? " is-late" : ""}" style="left:${it.x0}px;top:${top}px;--c:${c}" data-a="${tlAct(it)}" data-tip="${tip}">${ic(it.k === "goal" ? "flag" : "repeat", 12)}<span>${lbl}</span><em>${it.k === "goal" ? goalWhen(it.x) : fmtShort(it.d)}</em></button>`;
        }
        const w = Math.max(it.x1 - it.x0, 4);
        return `<button class="tlv-bar b-event${w < 60 ? " is-tight" : ""}" style="left:${it.x0}px;top:${top}px;width:${w}px;--c:${evColor(it.x)}" data-a="${tlAct(it)}" data-drag="event:${it.x.id}" draggable="true" data-tip="${tip}"><span class="tlv-bl">${ic("calendar", 12)}<span>${lbl}</span></span></button>`;
      };
      const total = heat.reduce((s, [, m]) => s + m, 0);
      // left column: name, what is open, the time logged, and the project's progress
      const open = l.pts.filter(p => p.k === "todo" && !p.x.done), late = open.filter(p => p.d < TODAY_ISO).length, due = l.tags.filter(t => t.k === "review" && t.d <= TODAY_ISO).length;
      const meta = [open.length && `${open.length} open`, late && `<span class="late">${late} overdue</span>`, due && `${due} review${due > 1 ? "s" : ""} due`, total && fmtMin(total)].filter(Boolean).join(" · ") || (l.n ? [[l.tags.filter(x => x.k === "goal").length, "goal"], [l.tags.filter(x => x.k === "review").length, "deck"]].filter(([n]) => n).map(([n, w]) => n + " " + w + (n > 1 ? "s" : "")).join(" · ") || "Nothing open" : "Nothing dated yet");
      const side = l.side != null ? l.side : `<div class="tlv-side" style="padding-left:${16 + Math.min(Math.max(depth, 0), 4) * 14}px"${g ? ` data-drop="${g.id}"` : ""}>
          <div class="tlv-fn"${g ? ` data-a="openfolder:${g.id}" title="${esc(fpath(g.id).map(p => p.name).join(" / "))}"` : ""}>${g ? folderIcon(g, 15) : ic("folder-x", 15, "var(--text-tertiary)")}<span>${g ? esc(g.name) : "No folder"}</span></div>
          <div class="tlv-meta">${meta}</div>
          ${g && g.project ? `<div class="tlv-prog"><span class="bar"><span style="width:${projProgress(g)}%"></span></span><span class="mono">${projProgress(g)}%${g.project.target ? " · " + esc(g.project.target) : ""}</span></div>` : ""}
          <button class="ib sm tlv-add" data-a="tl-add:${l.fid || ""}" title="Add to this timeline">${ic("plus", 14)}</button></div>`;
      const ghost = l.n ? "" : `<button class="tlv-ghost" style="left:${Math.min(nowX + 14, W - 300)}px" data-a="tl-add:${l.fid || ""}">${ic("plus", 13)}Add a ToDo, event, goal or deck</button>`;
      return `<div class="tlv-lane" style="height:${H}px">${side}<div class="tlv-cv" style="width:${W}px">${groups.map(mk).join("")}${items.map(item).join("")}${tb.map(tBar).join("")}${ghost}</div></div>`;
    };
    return `<div class="tlv"${opts.fixed ? ' data-fixed="1"' : ""} data-days="${N}" data-now="${nowX}" data-t0="${X(TODAY_ISO)}" data-px="${px}"${mode === "day" ? ` data-s0="${s0}" data-n="${N}"` : ""}>${ruler}
      <div class="tlv-body"><div class="tlv-grid${mode === "day" ? " days" : ""}" style="width:${W}px;--px:${px}px">${grid}<i class="tlv-now" style="left:${nowX}px"></i></div>${lanes.map(lane).join("")}</div></div>`;
  }
  // toolbar: layers (also the legend), empty folders (to add to them), scale and today
  function tlToolbar(all) {
    const g = { todo: `<i class="tlv-pt p-todo"></i>`, event: `<i class="tlv-pt p-ev" style="--c:var(--text-secondary)"></i>`, goal: ic("flag", 12, "var(--hl)"), review: ic("repeat", 12, "var(--text-secondary)"), time: `<i class="tlv-key k-time"></i>` };
    return `<div class="tlv-tools"><div class="tlv-layers" role="group" aria-label="Show on the timeline">${TL_LAYERS.map(([k, l]) => `<button class="tlv-ly${S.tlLayers[k] ? " on" : ""}" data-a="tl-layer:${k}" aria-pressed="${S.tlLayers[k]}" title="${esc(TL_SOURCE[k])}">${g[k]}${l}</button>`).join("")}</div>
      <span class="spacer"></span>${all ? `<button class="tlv-ly${S.tlEmpty ? " on" : ""}" data-a="tl-empty" aria-pressed="${S.tlEmpty}" title="Also show folders with nothing dated yet">${ic("folder", 12)}Empty folders</button>` : ""}
      <div class="seg tl-zoom" role="group" aria-label="Scale" title="Ctrl + mouse wheel zooms, Shift + mouse wheel scrolls sideways">${TL_SCALES.map(([k, l]) => `<button class="${Math.abs(S.tlPx - TL_PX[k]) < .05 ? "on" : ""}" data-a="tl-scale:${k}">${l}</button>`).join("")}</div>
      <button class="btn sm" data-a="tl-today">${ic("locate-fixed", 13)}Today</button></div>`;
  }
  // day level: only the days in view (and one either side) get their name and hours, since a long range would be thousands of labels
  function tlFillDay(el) {
    const tl = el.querySelector(".tlv"), s0 = tl && tl.dataset.s0; if (!s0) return;
    const px = +tl.dataset.px, i0 = Math.max(0, Math.floor(el.scrollLeft / px) - 1), i1 = Math.min(+tl.dataset.n, Math.ceil((el.scrollLeft + el.clientWidth) / px) + 1), key = i0 + "-" + i1;
    if (tl.dataset.drawn === key) return; tl.dataset.drawn = key;
    const step = [1, 2, 3, 6].find(s => px / 24 * s >= 36) || 6; let days = "", hours = "";
    for (let i = i0; i < i1; i++) {
      const s = addIso(s0, i), d = fromIso(s), x = i * px, yr = d.getFullYear() !== TODAY.getFullYear() ? `<em>${d.getFullYear()}</em>` : "";
      days += `<span class="tlv-mo tlv-dh" style="left:${x}px;width:${px}px"><b>${WEEKDAYS[(d.getDay() + 6) % 7]}, ${fmtShort(s)}${yr ? " " : ""}${yr}</b></span>`;
      for (let h = 0; h < 24; h += step) hours += `<span class="tlv-hr" style="left:${x + h * px / 24}px">${fmtT(h * 60)}</span>`;
    }
    tl.querySelector(".tlv-mos").innerHTML = days; tl.querySelector(".tlv-ticks").innerHTML = hours;
  }
  // Upcoming and Overdue: seven entries show, the rest scrolls inside the box (cut above the 8th entry, or above its day label);
  // the box keeps that height, and the scroll survives a render
  const ibxKeep = {};
  function ibxFit() {
    document.querySelectorAll(".ibx-list[data-keepy]").forEach(el => {
      const top = el.scrollTop; el.style.maxHeight = ""; el.classList.remove("is-capped");
      const rows = el.querySelectorAll(".ibx-row"); if (rows.length <= IBX_MAX) return;
      let cut = rows[IBX_MAX]; if (cut.previousElementSibling && cut.previousElementSibling.classList.contains("ibx-day")) cut = cut.previousElementSibling;
      el.style.maxHeight = Math.round(cut.getBoundingClientRect().top - el.getBoundingClientRect().top) + "px"; el.classList.add("is-capped"); el.scrollTop = top;
    });
  }
  function ibxAfterRender() {
    ibxFit();
    document.querySelectorAll(".ibx-list[data-keepy]").forEach(el => {
      const k = el.dataset.keepy; if (ibxKeep[k]) el.scrollTop = ibxKeep[k];
      el.addEventListener("scroll", () => { ibxKeep[k] = el.scrollTop; }, { passive: true });
    });
  }
  window.addEventListener("resize", () => ibxFit());
  // after every render: keep each timeline's sideways scroll, or bring today into view the first time
  const tlKeep = {};
  function tlAfterRender() {
    document.querySelectorAll("[data-keepx]").forEach(el => {
      const k = el.dataset.keepx, tl = el.querySelector(".tlv"); if (!tl) return;
      if (tlKeep[k] != null) el.scrollLeft = tlKeep[k];
      else el.scrollLeft = Math.max(0, +tl.dataset.now - (el.clientWidth - TL_SIDE) * .3);
      tlFillDay(el);
      el.addEventListener("scroll", () => { tlKeep[k] = el.scrollLeft; tlFillDay(el); }, { passive: true });
    });
  }
  // the wheel alone scrolls up and down as usual; Shift + wheel scrolls sideways; Ctrl + wheel (and trackpad pinch) zooms
  // around the day under the pointer, one render per frame
  let tlZoom = null;
  document.addEventListener("wheel", e => {
    if (!e.ctrlKey && !e.shiftKey) return;
    const el = e.target.closest && e.target.closest("[data-keepx]"), tl = el && el.querySelector(".tlv"); if (!tl || tl.dataset.fixed) return;
    e.preventDefault(); // instead of the browser's page zoom (Ctrl) or its sideways scroll (Shift)
    const delta = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1); // browsers may report Shift + wheel as deltaX
    if (!e.ctrlKey) { el.scrollLeft += delta; return; }
    const side = (tl.querySelector(".tlv-corner") || {}).offsetWidth || TL_SIDE, x = e.clientX - el.getBoundingClientRect().left;
    const cur = +tl.dataset.px, inbox = el.dataset.keepx === "inbox"; // the inbox has its own scale and stops where its whole range fits
    if (!tlZoom) tlZoom = { key: el.dataset.keepx, x, day: (el.scrollLeft + x - side) / cur, side, f: 1, cur, inbox, lo: inbox ? Math.max(TL_MIN, (el.clientWidth - side) / (+tl.dataset.days || 1)) : TL_MIN };
    tlZoom.f *= Math.exp(-delta * .0018);
    if (tlZoom.raf) return;
    tlZoom.raf = requestAnimationFrame(() => {
      const z = tlZoom; tlZoom = null;
      const px = Math.min(TL_MAX, Math.max(z.lo, z.cur * z.f)); if (Math.abs(px - z.cur) < .01) return;
      if (z.inbox) { S.ibxPx = px; store.set("ibxPx", px); } else { S.tlPx = px; store.set("tlPx", px); }
      tlKeep[z.key] = Math.max(0, z.side + z.day * px - z.x); // the same day stays under the pointer
      render();
    });
  }, { passive: false });
  // "+" on a lane: a new ToDo, event or goal in this folder, or something already there put on its timeline
  function tlAddMenu(el, fid) {
    const f = folder(fid), name = f ? f.name : "No folder", own = x => (x.folder || null) === fid;
    const decks = D.decks.filter(k => !(own(k) && k.sr.on)), goals = D.horizons.filter(g => !g.target && (own(g) || !g.folder)), todos = D.todos.filter(t => own(t) && !t.done && !t.due).slice(0, 4);
    openMenu(el, [{ head: "New in " + name }, ...tlNewItems(fid),
      ...(decks.length || goals.length || todos.length ? ["-", { head: "Put on this timeline" }] : []),
      ...decks.map(k => ({ icon: "repeat", label: `Review deck: ${k.name}${own(k) ? "" : "  ·  moves here"}`, run: () => { k.folder = fid; k.sr.on = true; if (k.sr.next < TODAY_ISO) k.sr.next = TODAY_ISO; if (fid) revealFolder(fid); render(); toast(`${k.name}: next review ${fmtShort(k.sr.next)}`); } })),
      ...goals.map(g => ({ icon: "flag", label: `Target date for: ${g.title}`, run: () => goalOnTimeline(g.id, fid) })),
      ...todos.map(t => ({ icon: "calendar", label: `Due date for: ${t.text}`, run: () => openPanel("todo", t.id) }))]);
  }
  const tlNewItems = fid => [
    { icon: "circle", label: "ToDo with a due date…", run: () => openTodoDialog({ folder: fid, due: plusDays(0) }) },
    { icon: "calendar", label: "Event…", run: () => createItem("event", fid) },
    { icon: "flag", label: "Goal with a target date…", run: () => openCreate({ t: "goal", folder: fid, target: addIso(TODAY_ISO, 30) }) }];
  // hover tooltips for timeline items (text lines in data-tip)
  let tipEl = null;
  document.addEventListener("mouseover", e => {
    const el = e.target.closest && e.target.closest(".tlv [data-tip]");
    if (!el) { if (tipEl) { tipEl.remove(); tipEl = null; } return; }
    if (!tipEl) { tipEl = document.createElement("div"); tipEl.className = "tlv-tip"; document.body.appendChild(tipEl); }
    const [head, ...rest] = el.dataset.tip.split("\n");
    tipEl.innerHTML = `<b>${esc(head)}</b>${rest.map(r => `<span>${esc(r)}</span>`).join("")}`;
    const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    // a long bar may start far off screen, so its tip goes where the pointer entered it
    tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, (r.width > 120 ? e.clientX : r.left + r.width / 2) - w / 2)) + "px";
    tipEl.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + "px";
  });
  /* ---------- time tracking: a timer, entries by day, a week grid and reports, all on D.timeLog ---------- */
  const POMO_MIN = 25, TM_IDLE = 10 * 6e4, TM_SHORT = 5; // a Pomodoro block; how long away counts as idle; seconds too short to keep (a click by mistake)
  const tmElapsed = () => Date.now() - D.timer.start;
  const tmPomo = () => Math.max(1, Math.min(600, +D.timer.pomoMin || POMO_MIN)); // the countdown's length in minutes (25 unless chosen)
  const tmClock = () => fmtClock(D.timer.pomo ? Math.max(0, tmPomo() * 6e4 - tmElapsed()) : tmElapsed());
  // "Read chapter 3 #bio" → the note and its tags
  const tmSplit = text => ({ tags: [...new Set((text.match(/#[\p{L}\p{N}_-]+/gu) || []).map(t => t.slice(1)))], note: text.replace(/#[\p{L}\p{N}_-]+/gu, "").replace(/\s+/g, " ").trim() });
  const tmText = e => [e.note || "", ...(e.tags || []).map(t => "#" + t)].join(" ").trim();
  const tmAllTags = () => [...new Set(D.timeLog.flatMap(e => e.tags || []))].sort();
  function tmStart() { const T = D.timer; T.running = true; T.start = Date.now(); delete T.away; render(); }
  // the title an entry gets from its ToDo or deck (a note, when there is one, comes before it)
  const tmOwnTitle = e => (e.todo && (todo(e.todo) || {}).text) || (e.deck && (D.decks.find(k => k.id === e.deck) || {}).name) || "";
  const tmDay = () => iso(new Date(D.timer.start)); // the day the running timer counts for
  function tmStop() {
    const T = D.timer; if (!T.running) return;
    const at = new Date(T.start), secs = Math.round(tmElapsed() / 1000), { note, tags } = tmSplit(T.note), t = todo(T.todo);
    const reset = () => { Object.assign(T, { running: false, start: 0, note: "", folder: null, todo: null, deck: null, entry: null }); delete T.away; };
    if (secs < TM_SHORT) { reset(); render(); return toast(`Under ${TM_SHORT} seconds · nothing saved`); }
    const add = (T.pomo ? Math.min(tmPomo() * 60, secs) : secs) / 60; // to the second
    // always a session of its own, from when the timer started (a continued one takes over the details, the old one stays as it was)
    const e = { id: uid("tm"), date: iso(at), start: at.getHours() * 60 + at.getMinutes(), min: Math.round(add * 60) / 60, folder: T.folder || (t && t.folder) || null };
    D.timeLog.push(e);
    const own = (t && t.text) || (T.deck && (D.decks.find(k => k.id === T.deck) || {}).name) || ""; // a title that only repeats the ToDo or deck is not kept as a note
    if (note && note !== own) e.note = note; else delete e.note;
    if (tags.length) e.tags = tags; else delete e.tags;
    if (t) e.todo = t.id; else delete e.todo;
    if (T.deck) e.deck = T.deck; else delete e.deck;
    reset();
    render(); toast(`${tmDur(e.min)} tracked · ${tmWhat(e)}`);
  }
  // Play on a session: the timer takes over all of it and records a new session; Play on the running one stops it
  function tmContinue(id) {
    const e = D.timeLog.find(x => x.id === id); if (!e) return;
    if (D.timer.running && D.timer.entry === id) return tmStop();
    if (D.timer.running) tmStop();
    Object.assign(D.timer, { note: tmText(e) || tmOwnTitle(e), folder: logFolder(e), todo: e.todo || null, deck: e.deck || null, entry: e.id }); tmStart();
  }
  // idle detection: back after a while away with the timer running, the away time can be kept or dropped
  function tmAwayCheck() {
    const T = D.timer, away = T.running && T.away; if (!away) return; delete T.away;
    const ms = Date.now() - away; if (ms < TM_IDLE || layer) return;
    openLayer(`<div class="dialog" style="width:min(440px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">You were away for ${tmDur(Math.round(ms / 6e4))}</span></div>
      <div class="db"><p style="margin:0;color:var(--text-secondary)">The timer kept running. Should this time count?</p></div>
      <div class="df"><button class="btn" data-a="tm-away:${ms}">Remove away time</button><button class="btn primary" data-a="close">Keep it</button></div></div>`);
  }
  document.addEventListener("visibilitychange", () => { if (!D.timer.running) return; if (document.hidden) { D.timer.away = Date.now(); store.set("data", D); } else tmAwayCheck(); });
  // one session: a slim line with its start, what it was, the folder and tags, and how long; play and "…" on hover
  function tmEntryRow(e, noT) {
    const f = folder(logFolder(e)), tags = (e.tags || []).map(t => "#" + esc(t)).join(" "), on = D.timer.running && D.timer.entry === e.id;
    return `<div class="tw-row${on ? " is-on" : ""}" data-a="tm-open:${e.id}">${noT ? "" : `<span class="tw-t">${e.start != null ? fmtT(e.start) : ""}</span>`}<span class="tw-w">${esc(tmWhat(e))}</span>
      <span class="tw-m">${f ? folderIcon(f, 12) + `<span>${esc(f.name)}</span>` : ""}${tags ? `<span class="tw-tags">${tags}</span>` : ""}</span>
      <span class="tw-tools"><button class="ib sm tw-play${on ? " on" : ""}" data-a="tm-cont:${e.id}" title="${on ? "Stop" : "Continue tracking"}" aria-label="${on ? "Stop" : "Continue tracking"}">${ic(on ? "square" : "play", 12)}</button><button class="ib sm" data-a="tm-menu:${e.id}" title="More">${ic("ellipsis", 13)}</button></span>
      <span class="tw-dur">${tmDur(e.min)}</span></div>`;
  }
  // the running timer as a session line on its day, when it is not growing a session of that day
  function tmLiveRow(noT) {
    const T = D.timer, t = todo(T.todo), src = T.entry && D.timeLog.find(x => x.id === T.entry), f = folder(T.folder || (t && t.folder)), { note, tags } = tmSplit(T.note);
    const what = note || (t && t.text) || (T.deck && (D.decks.find(k => k.id === T.deck) || {}).name) || (src ? tmWhat(src) : "") || "Tracked time", d = new Date(T.start);
    return `<div class="tw-row is-on is-live">${noT ? "" : `<span class="tw-t">${fmtT(d.getHours() * 60 + d.getMinutes())}</span>`}<span class="tw-w">${esc(what)}</span>
      <span class="tw-m">${f ? folderIcon(f, 12) + `<span>${esc(f.name)}</span>` : ""}${tags.length ? `<span class="tw-tags">${tags.map(x => "#" + esc(x)).join(" ")}</span>` : ""}</span>
      <span class="tw-tools"><button class="ib sm tw-play on" data-a="timer" title="Stop" aria-label="Stop">${ic("square", 12)}</button></span><span class="tw-dur" data-tm-up>${fmtClock(tmElapsed())}</span></div>`;
  }
  // Sessions: a week at a glance (a column per day with its hours and a hatched line, a click jumps to the day or adds time),
  // the week's total and goal, and below the week's sessions, newest day first
  function tmSessions() {
    const mon = addIso(thisMonday, -7 * S.tmWeek), dates = WEEKDAYS.map((_, i) => addIso(mon, i)), list = tmIn(mon, dates[6]), total = tmSum(list), goal = D.timeGoal;
    const liveDay = D.timer.running ? tmDay() : null, ghost = liveDay && liveDay >= mon && liveDay <= dates[6] ? liveDay : null; // the running timer as its own line on its day
    const per = dates.map(d => tmSum(list.filter(e => e.date === d))), max = Math.max(1, ...per), noT = !ghost && !list.some(e => e.start != null); // no start times this week: no time column
    const name = S.tmWeek === 0 ? "This week" : S.tmWeek === 1 ? "Last week" : "";
    const head = `<div class="tw-head"><span class="tw-nav"><button class="ib sm" data-a="tm-week:1" title="Previous week">${ic("chevron-left", 15)}</button><button class="ib sm" data-a="tm-week:-1" title="Next week"${S.tmWeek ? "" : " disabled"}>${ic("chevron-right", 15)}</button></span>
      <b>${name || fmtShort(mon) + " – " + fmtShort(dates[6])}</b>${name ? `<span class="tw-sub">${fmtShort(mon)} – ${fmtShort(dates[6])}</span>` : ""}${S.tmWeek ? `<button class="btn sm" data-a="tm-week:0">This week</button>` : ""}
      <span class="spacer"></span><span class="tw-total">${tmDur(total)}</span>
      <button class="tw-goal${goal ? "" : " is-empty"}" data-a="tm-goal" title="Weekly goal">${goal ? `<span class="tw-gbar"><i style="width:${Math.min(100, total / goal * 100)}%"></i></span>${Math.round(total / goal * 100)}% of ${tmShort(goal)}` : ic("target", 13) + "Goal"}</button></div>`;
    const days = `<div class="tw-days">${dates.map((d, i) => { const fut = d > TODAY_ISO && !per[i];
      return `<button class="tw-d${d === TODAY_ISO ? " today" : ""}${per[i] ? "" : " zero"}" data-a="tm-day:${d}"${fut ? " disabled" : ""} title="${per[i] ? fmtShort(d) + ": " + tmDur(per[i]) : fut ? fmtShort(d) : "Add time on " + fmtShort(d)}">
        <span class="tw-dn">${WEEKDAYS[i]}<em>${fromIso(d).getDate()}</em></span><span class="tw-dv">${per[i] ? tmShort(per[i]) : fut ? "" : "–"}</span><span class="tw-dl"><i style="width:${per[i] / max * 100}%"></i></span></button>`; }).join("")}</div>`;
    const label = (d, i) => d === TODAY_ISO ? `<b>Today</b><span>${WEEKDAYS[i]}, ${fmtShort(d)}</span>` : d === addIso(TODAY_ISO, -1) ? `<b>Yesterday</b><span>${WEEKDAYS[i]}, ${fmtShort(d)}</span>` : `<b>${WEEKDAYS[i]}</b><span>${fmtShort(d)}</span>`;
    const groups = dates.map((d, i) => [d, i]).reverse().filter(([d, i]) => per[i] || d === ghost).map(([d, i]) => { const es = list.filter(e => e.date === d).sort((a, b) => (b.start ?? -1) - (a.start ?? -1));
      return `<section class="tw-day" id="tw-${d}"><div class="tw-dh">${label(d, i)}<span class="spacer"></span><button class="ib sm tw-add" data-a="tm-add:${d}" title="Add time on ${fmtShort(d)}">${ic("plus", 13)}</button><span class="tw-dur">${tmDur(per[i])}</span></div>${d === ghost ? tmLiveRow(noT) : ""}${es.map(e => tmEntryRow(e, noT)).join("")}</section>`; }).join("");
    return `<div class="tw${noT ? " no-t" : ""}">${head}${days}${groups || `<div class="tw-empty">${ic("timer", 16, "var(--text-tertiary)")}<span>Nothing tracked ${S.tmWeek ? "in this week" : "this week yet"}.</span><button class="btn sm" data-a="tm-add:">Add time</button></div>`}</div>`;
  }
  const TM_RANGES = [["week", "This week"], ["lastweek", "Last week"], ["month", "This month"], ["30", "Last 30 days"]];
  function tmReportData() {
    const r = S.tmRange, [from, to] = r === "lastweek" ? [addIso(thisMonday, -7), addIso(thisMonday, -1)] : r === "month" ? [TODAY_ISO.slice(0, 8) + "01", TODAY_ISO] : r === "30" ? [addIso(TODAY_ISO, -29), TODAY_ISO] : [thisMonday, addIso(thisMonday, 6)];
    const list = tmIn(from, to).filter(e => (S.tmFolder === undefined || logFolder(e) === S.tmFolder) && (!S.tmTag || (e.tags || []).includes(S.tmTag))).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start ?? 0) - (b.start ?? 0));
    return { from, to, list };
  }
  function tmReports() {
    const { from, to, list } = tmReportData(), total = tmSum(list), n = isoDiff(from, to) + 1, active = new Set(list.map(e => e.date)).size;
    const dates = Array.from({ length: n }, (_, i) => addIso(from, i)), perDay = dates.map(d => tmSum(list.filter(e => e.date === d))), maxDay = Math.max(1, ...perDay), peak = perDay.indexOf(Math.max(...perDay));
    const days = dates.map((d, i) => `<div class="wk-col${d === TODAY_ISO ? " today" : ""}" title="${fmtShort(d)}: ${tmDur(perDay[i])}"><span class="wk-v">${perDay[i] && (n <= 7 || i === peak) ? fmtDur(perDay[i]) : ""}</span><span class="wk-track"><span class="wk-bar" style="height:${perDay[i] / maxDay * 100}%${perDay[i] ? "" : ";min-height:0"}"></span></span><span class="wk-d">${n <= 7 ? WEEKDAYS[(fromIso(d).getDay() + 6) % 7] : i % 5 === 0 ? fromIso(d).getDate() : ""}</span></div>`).join("");
    const group = (rows, empty) => { rows = rows.filter(r => r.v).sort((a, b) => b.v - a.v); const max = Math.max(1, ...rows.map(r => r.v)), top = rows.slice(0, 8), rest = rows.slice(8).reduce((s, r) => s + r.v, 0);
      if (rest) top.push({ name: "Other", v: rest });
      return top.length ? `<div class="an-bars">${top.map(r => `<div class="an-row tm-an" title="${esc(r.name)}: ${tmDur(r.v)}"><span class="an-lbl">${r.lead || ""}<span>${esc(r.name)}</span></span><span class="an-track"><span class="an-bar" style="width:${r.v / max * 100}%"></span></span><span class="an-v">${fmtDur(r.v)}</span></div>`).join("")}</div>` : `<div class="tm-none">${empty}</div>`; };
    const uniq = key => [...new Set(list.map(key))];
    const byFolder = uniq(logFolder).map(fid => { const f = folder(fid); return { name: f ? f.name : "No folder", lead: f ? folderIcon(f, 13) : "", v: tmSum(list.filter(e => logFolder(e) === fid)) }; });
    const byTag = uniq(e => e.tags || []).flat().filter((t, i, a) => a.indexOf(t) === i).map(t => ({ name: "#" + t, v: tmSum(list.filter(e => (e.tags || []).includes(t))) }));
    const byWhat = uniq(tmWhat).map(w => ({ name: w, v: tmSum(list.filter(e => tmWhat(e) === w)) }));
    const fChip = S.tmFolder === undefined ? "All folders" : folder(S.tmFolder) ? folderName(S.tmFolder) : "No folder";
    return `<div class="tm-range"><div class="seg">${TM_RANGES.map(([k, l]) => `<button class="${S.tmRange === k ? "on" : ""}" data-a="tm-range:${k}">${l}</button>`).join("")}</div>
        <span class="chip${S.tmFolder === undefined ? " is-empty" : ""}" data-a="tm-f-folder">${ic("folder", 13)}${esc(fChip)}${ic("chevron-down", 12)}</span>
        <span class="chip${S.tmTag ? "" : " is-empty"}" data-a="tm-f-tag">${ic("hash", 13)}${esc(S.tmTag || "All tags")}${ic("chevron-down", 12)}</span>
        <span class="spacer"></span><button class="btn sm" data-a="tm-csv"${list.length ? "" : " disabled"}>${ic("download", 13)}Export CSV</button></div>
      <div class="stats tm-stats">${stat(tmDur(total), "Total · " + fmtShort(from) + " – " + fmtShort(to), "timer")}${stat(tmDur(active ? Math.round(total / active) : 0), "Per active day", "calendar-check")}${stat(list.length, list.length === 1 ? "Entry" : "Entries", "list")}</div>
      <section class="ibx-card tm-rep"><div class="an-title">Time per day</div><div class="tm-days" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${days}</div></section>
      <div class="an-grid"><section class="ibx-card tm-rep"><div class="an-title">By folder</div>${group(byFolder, "Nothing in this range.")}</section>
        <section class="ibx-card tm-rep"><div class="an-title">By activity</div>${group(byWhat, "Nothing in this range.")}</section>
        <section class="ibx-card tm-rep"><div class="an-title">By tag</div>${group(byTag, "No tags in this range. Add one with #tag in a note.")}</section></div>`;
  }
  function tmExport() {
    const { from, to, list } = tmReportData(), cell = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const rows = [["Date", "Start", "Minutes", "Hours", "Activity", "Folder", "ToDo", "Tags"], ...list.map(e => [e.date, e.start != null ? minToInput(e.start) : "", Math.round(e.min * 100) / 100, (e.min / 60).toFixed(2), tmWhat(e), folderName(logFolder(e)), e.todo ? (todo(e.todo) || {}).text : "", (e.tags || []).join(" ")])];
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + rows.map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" })); a.download = `time-${from}-to-${to}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast(list.length + (list.length === 1 ? " entry" : " entries") + " exported");
  }
  function viewTime() {
    const T = D.timer, f = folder(T.folder), td = todo(T.todo), tab = S.tmTab === "reports" ? "reports" : "sessions";
    const bar = `<div class="ibx-card tm-bar${T.running ? " on" : ""}"><input id="tm-q" class="tm-q" placeholder="${T.running && T.entry && !T.note ? esc(tmWhat(D.timeLog.find(x => x.id === T.entry) || {})) : "What are you working on? Add #tags"}" value="${esc(T.note)}" autocomplete="off" aria-label="What are you working on?">
      <span class="chip${f ? "" : " is-empty"}" data-a="tm-t-folder" title="Folder">${f ? folderIcon(f, 13) : ic("folder-plus", 13)}${f ? esc(f.name) : "Folder"}</span>
      <span class="chip tm-td${td ? "" : " is-empty"}" data-a="tm-t-todo" title="ToDo">${ic("circle", 13)}<span>${td ? esc(td.text) : "ToDo"}</span></span>
      <span class="chip${T.pomo ? "" : " is-empty"}" data-a="tm-pomo" title="${T.pomo ? `Counts down ${tmDur(tmPomo())}, then saves itself` : "Count down instead of up"}" aria-haspopup="menu">${ic("hourglass", 13)}${tmDur(tmPomo())}</span>
      <span class="mono tm-clock" ${T.running ? "data-tm-clock" : ""}>${T.running ? tmClock() : fmtClock(T.pomo ? tmPomo() * 6e4 : 0)}</span>
      <button class="tm-go${T.running ? " stop" : ""}" data-a="timer" title="${T.running ? "Stop and save" : "Start"}" aria-label="${T.running ? "Stop and save" : "Start"}">${ic(T.running ? "square" : "play", 15)}</button></div>`;
    const body = tab === "reports" ? tmReports() : tmSessions();
    return header("Time tracking" + ` <span class="crumb-sep">›</span> ${tab === "reports" ? "Reports" : "Sessions"}`, { lead: ic("timer", 16, "var(--text-secondary)"), actions: `<button class="btn sm" data-a="tm-add:">${ic("plus", 13)}Add time</button>` }) +
      `<div class="scroll"><div class="tm${tab === "reports" ? "" : " tm-slim"}">${bar}${body}</div></div>`;
  }
  /* ---------- Boards: pages with columns of cards; a card is a goal, ToDo, event, deck, note, canvas or file, or plain text ---------- */
  const board = id => D.boards.find(b => b.id === id);
  const BOARD_REF = ["goal", "todo", "event", "deck", "note", "sticky", "canvas", "file"];
  const cardItem = k => BOARD_REF.includes(k.t) ? find(k.t, k.ref) : null;
  // a card whose element is gone (in the trash, in another space, its module off) is not shown; it comes back with the element
  const cardLive = k => k.t === "text" || !!cardItem(k);
  const BOARD_TPLS = [["kanban", "columns-3", "To do, Doing, Done", "Board", ["To do", "Doing", "Done"]], ["goals", "goal", "Now, Next, Later", "Goals", ["Now", "Next", "Later"]], ["empty", "square-dashed", "One empty column", "Board", ["Ideas"]]];
  function newBoard(tpl = "kanban", sp = S.space || lastSpaceId()) {
    const t = BOARD_TPLS.find(x => x[0] === tpl) || BOARD_TPLS[0];
    const b = { id: uid("bd"), name: t[3], space: sp, cols: t[4].map(name => ({ id: uid("bc"), name })), cards: [] };
    D.boards.push(b); return b;
  }
  // the board and column a goal sits on first (a goal can be on more than one board)
  const goalPlace = g => { for (const b of D.boards) { const k = b.cards.find(x => x.t === "goal" && x.ref === g.id); if (k) return { b, k, c: b.cols.find(c => c.id === k.col) }; } return null; };
  function boardCard(b, k) {
    const ref = b.id + "|" + k.id;
    if (k.t === "text") return S.bEdit === k.id ? `<div class="bd-card bk-text editing" data-bcard="${ref}"><textarea id="bk-edit" data-bk="${ref}" rows="3" placeholder="Write something…">${esc(k.text)}</textarea></div>`
      : `<div class="bd-card bk-text" data-bcard="${ref}" draggable="true" data-a="bk-edit:${ref}"><div class="bk-b${k.text ? "" : " bk-ph"}">${k.text ? esc(k.text) : "Empty card"}</div><button class="ib sm bk-more" data-a="bk-menu:${ref}" title="More">${ic("ellipsis", 13)}</button></div>`;
    const x = cardItem(k), T = TYPES[k.t];
    let lead = ic(T.icon(x), 15, "var(--text-secondary)"), meta = "", extra = "";
    if (k.t === "goal") { const st = goalSt(x), p = goalPct(x); lead = ic(st[2], 15, GOAL_C[x.conf] || GOAL_C.idea); meta = [x.conf !== "idea" ? st[1] : "", x.target ? fmtShort(x.target) : ""].filter(Boolean).join(" · "); if (p != null) extra = `<div class="bk-prog"><span class="bar"><span style="width:${p}%"></span></span>${p}%</div>`; }
    else if (k.t === "todo") { lead = `<button class="todo-ck bk-ck${x.done ? " on" : ""}" data-a="todo:${x.id}" role="checkbox" aria-checked="${!!x.done}" title="${x.done ? "Mark as open" : "Mark as done"}">${x.done ? ic("check", 11) : ""}</button>`; meta = x.due ? `<span${!x.done && dayDiff(x.due) < 0 ? ' style="color:var(--danger)"' : ""}>${x.due}</span>` : ""; }
    else if (k.t === "note") meta = esc((x.title ? (x.body || "").split("\n")[0] : "").slice(0, 80));
    else meta = itemDetail(k.t, x);
    return `<div class="bd-card bk-${k.t}" data-bcard="${ref}" draggable="true" data-a="open:${k.t}|${x.id}">
      <div class="bk-h">${lead}<span class="bk-t${k.t === "todo" && x.done ? " done" : ""}">${esc(T.name(x))}</span><button class="ib sm bk-more" data-a="bk-menu:${ref}" title="More">${ic("ellipsis", 13)}</button></div>
      ${meta ? `<div class="bk-m"><span class="bk-type">${T.label}</span>${meta}</div>` : `<div class="bk-m"><span class="bk-type">${T.label}</span></div>`}${extra}</div>`;
  }
  function viewBoards(id) {
    const b = id && board(id), lead = ic("square-kanban", 16, "var(--text-secondary)");
    if (id && !b) return header("Boards", { lead }) + emptyState("square-kanban", "Board not found", "It may have been deleted, or it belongs to another space.", `<button class="btn" data-a="go:plan/boards">All boards</button>`);
    if (!b) {
      const tile = x => { const n = x.cards.filter(cardLive).length;
        return `<button class="bd-tile" data-a="go:plan/boards/${x.id}" data-bmenu="${x.id}"><span class="bd-tile-h">${ic("square-kanban", 16, "var(--text-secondary)")}<b>${esc(x.name || "Untitled board")}</b></span>
          <span class="bd-tile-cols">${x.cols.map(c => `<span>${esc(c.name)}<i>${x.cards.filter(k => k.col === c.id && cardLive(k)).length}</i></span>`).join("")}</span>
          <span class="ibx-s">${n} ${n === 1 ? "card" : "cards"}</span></button>`; };
      return header("Boards", { lead, actions: `<button class="btn sm primary" data-a="board-add">${ic("plus", 13)}New board</button>` }) + `<div class="scroll"><div class="coll">
        <div class="coll-head"><span class="coll-icon">${ic("square-kanban", 24)}</span><h1>Boards</h1></div>
        ${D.boards.length ? `<div class="bd-tiles">${D.boards.map(tile).join("")}</div>` : emptyState("square-kanban", "No boards yet", "Make one for your goals, a project, a reading list – anything you want to keep track of.", `<button class="btn primary" data-a="board-add">New board</button>`)}
      </div></div>`;
    }
    const col = c => { const cards = b.cards.filter(k => k.col === c.id && cardLive(k));
      return `<section class="bd-col" data-bcol="${b.id}|${c.id}">
        <div class="bd-col-h"><span class="bd-col-n editable" contenteditable="true" data-edit="bcol-name:${b.id}:${c.id}" data-ph="Column" spellcheck="false">${esc(c.name)}</span><span class="bd-count">${cards.length}</span><span class="spacer"></span>
          <button class="ib sm" data-a="bcard-add:${b.id}|${c.id}" title="Add a card">${ic("plus", 14)}</button><button class="ib sm" data-a="bcol-menu:${b.id}|${c.id}" title="Column options">${ic("ellipsis", 14)}</button></div>
        <div class="bd-cards">${cards.map(k => boardCard(b, k)).join("")}</div>
        <button class="bd-add" data-a="bcard-add:${b.id}|${c.id}">${ic("plus", 14)}Add a card</button></section>`; };
    return header(`<span class="ph-crumb" data-a="go:plan/boards">Boards</span> <span class="crumb-sep">›</span> <span class="bd-name editable" contenteditable="true" data-edit="board-name:${b.id}" data-ph="Board name" spellcheck="false">${esc(b.name)}</span>`, { lead,
      actions: `<button class="btn sm" data-a="bcol-add:${b.id}">${ic("plus", 13)}Column</button><button class="ib" data-a="board-menu:${b.id}" title="More">${ic("ellipsis")}</button>` }) +
      `<div class="scroll bd-scroll"><div class="bd">${b.cols.map(col).join("")}<button class="bd-newcol" data-a="bcol-add:${b.id}">${ic("plus", 14)}Add column</button></div></div>`;
  }
  // "+" on a column: something new right on the board, a text card, or what already exists in this space
  function boardAddMenu(el, b, cid) {
    const at = { b: b.id, c: cid }, mk = t => () => openCreate({ t, board: at, folder: null });
    openMenu(el, [{ head: "New on this board" },
      { icon: "circle", label: "ToDo", run: mk("todo") }, { icon: "goal", label: "Goal", run: mk("goal") }, { icon: "calendar", label: "Event", run: mk("event") },
      ...(modOn(b.space, "learn") ? [{ icon: "gallery-vertical-end", label: "Deck", run: mk("deck") }] : []),
      { icon: "file-text", label: "Note", run: mk("note") }, { icon: "sticky-note", label: "Sticky", run: mk("sticky") },
      { icon: "type", label: "Text card", run: () => { const k = { id: uid("bk"), col: cid, t: "text", text: "" }; b.cards.push(k); S.bEdit = k.id; render(); bkFocus(); } },
      "-", { icon: "list-plus", label: "Add something that exists…", run: () => boardAddExisting(b, cid) }]);
  }
  const bkFocus = () => setTimeout(() => { const t = document.getElementById("bk-edit"); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
  function boardAddExisting(b, cid) {
    const on = new Set(b.cards.map(k => k.t + ":" + k.ref)), cn = (b.cols.find(c => c.id === cid) || {}).name || "the board", items = [];
    BOARD_REF.forEach(t => { if (TYPE_MOD[t] && !modOn(b.space, TYPE_MOD[t])) return;
      TYPES[t].list().filter(x => x.space === b.space && !on.has(t + ":" + x.id) && !(t === "todo" && x.done) && !(t === "event" && (x.todo || (!x.rrule && (x.endDate || x.date) < TODAY_ISO))))
        .forEach(x => items.push({ group: TYPES[t].plural, icon: TYPES[t].icon(x), label: TYPES[t].name(x), run: () => { b.cards.push({ id: uid("bk"), col: cid, t, ref: x.id }); render(); toast("Added to " + cn); } })); });
    openPalette(items, "Find a goal, ToDo, event, deck, note or file…");
  }
  function boardCardMenu(el, bid, kid) {
    const b = board(bid), k = b && b.cards.find(x => x.id === kid); if (!k) return;
    const x = cardItem(k), T = TYPES[k.t];
    openMenu(el, [
      ...(x ? [{ icon: T.icon(x), label: "Open", run: () => openItem(k.t, x.id) }] : [{ icon: "pencil", label: "Edit text", run: () => { S.bEdit = k.id; render(); bkFocus(); } }]),
      ...(b.cols.length > 1 ? [{ head: "Move to" }, ...b.cols.filter(c => c.id !== k.col).map(c => ({ icon: "columns-3", label: c.name || "Untitled", run: () => { b.cards.splice(b.cards.indexOf(k), 1); k.col = c.id; b.cards.push(k); render(); } }))] : []),
      "-",
      x ? { icon: "x", label: "Remove from the board", run: () => { b.cards.splice(b.cards.indexOf(k), 1); render(); toast(T.name(x) + " removed from " + b.name + " · it still exists"); } }
        : { icon: "trash-2", color: "var(--danger)", label: "Delete card", run: () => { b.cards.splice(b.cards.indexOf(k), 1); render(); } },
    ]);
  }
  function boardColMenu(el, bid, cid) {
    const b = board(bid), i = b ? b.cols.findIndex(c => c.id === cid) : -1; if (i < 0) return;
    const c = b.cols[i], swap = j => () => { b.cols.splice(i, 1); b.cols.splice(j, 0, c); render(); };
    openMenu(el, [
      { icon: "pencil", label: "Rename", run: () => focusEdit(`[data-edit="bcol-name:${bid}:${cid}"]`) },
      ...(i > 0 ? [{ icon: "arrow-left", label: "Move left", run: swap(i - 1) }] : []),
      ...(i < b.cols.length - 1 ? [{ icon: "arrow-right", label: "Move right", run: swap(i + 1) }] : []),
      "-",
      { icon: "trash-2", color: "var(--danger)", label: "Delete column…", run: () => {
        const n = b.cards.filter(k => k.col === cid).length, del = () => { b.cols.splice(b.cols.indexOf(c), 1); b.cards = b.cards.filter(k => k.col !== cid); render(); toast("Column deleted"); };
        if (!n) return del();
        confirmDelete("Delete column?", `“${c.name}” and its ${n} ${n === 1 ? "card" : "cards"} will be removed from the board. Goals, ToDos and everything else on it stay where they are; text cards are deleted. This can’t be undone.`, del, "Delete column"); } },
    ]);
  }
  function boardMenu(el, bid) {
    const b = board(bid); if (!b) return;
    openMenu(el, [
      { icon: "pencil", label: "Rename", run: () => { if (S.route !== "plan/boards/" + bid) go("plan/boards/" + bid); focusEdit(`[data-edit="board-name:${bid}"]`); } },
      { icon: "columns-3", label: "Add column", run: () => A["bcol-add"](bid) },
      "-",
      { icon: "trash-2", color: "var(--danger)", label: "Delete board…", run: () => confirmDelete("Delete board?", `“${b.name}” and its columns will be removed. Goals, ToDos and everything else on it stay where they are; text cards are deleted. This can’t be undone.`, () => {
        D.boards.splice(D.boards.indexOf(b), 1); S.route.startsWith("plan/boards/" + bid) ? go("plan/boards") : render(); toast("Board deleted"); }, "Delete board") },
    ]);
  }
  // where "New" puts what it makes: the board it came from, else for a goal the space's first board (or a new "Goals" board)
  function draftBoard(d) {
    const ok = d.board && board(d.board.b) && board(d.board.b).space === d.space;
    if (ok) return d.board;
    if (d.t !== "goal" || d.board === null) return null;
    const b = D.boards.find(x => x.space === d.space);
    return b ? { b: b.id, c: (b.cols[0] || {}).id } : { make: true };
  }
  const boardLabel = at => { if (!at) return "No board"; if (at.make) return "New board “Goals”"; const b = board(at.b), c = b && b.cols.find(x => x.id === at.c); return b ? b.name + (c ? " · " + c.name : "") : "No board"; };
  function boardPicker(el, sp, cur, onPick) {
    const rows = D.boards.filter(b => b.space === sp).flatMap(b => [{ head: b.name || "Untitled board" }, ...b.cols.map(c => ({ icon: "columns-3", label: c.name || "Untitled", check: !!cur && cur.b === b.id && cur.c === c.id, run: () => onPick({ b: b.id, c: c.id }) }))]);
    openMenu(el, [{ icon: "circle-off", label: "No board", check: !cur, run: () => onPick(null) }, ...(rows.length ? ["-", ...rows] : [])]);
  }
  // put an element on a board (at = { b, c } or { make: true } for a new "Goals" board)
  function putOnBoard(at, t, id, sp) {
    if (!at) return;
    const b = at.make ? newBoard("goals", sp) : board(at.b); if (!b) return;
    const c = b.cols.find(x => x.id === at.c) || b.cols[0]; if (!c) return;
    b.cards.push({ id: uid("bk"), col: c.id, t, ref: id });
  }
  function viewPlan(parts) {
    const page = { roadmap: "timelines" }[parts[1]] || parts[1] || "timelines";
    if (page === "timelines") {
      // one lane per folder in tree order; folders with nothing dated only with "Empty folders", project folders always;
      // "Add" and each lane's "+" create only the existing kinds (ToDo, event, goal) or put a deck on a timeline
      const order = [], walk = pid => kids(pid).forEach(f => { order.push(f.id); walk(f.id); }); walk(null);
      const chart = tlChart(order.concat(null), f => !!(f && (f.project || S.tlEmpty)));
      return header("Timeline", { lead: ic("chart-gantt", 16, "var(--text-secondary)"), actions: `<button class="btn sm" data-a="tl-add-any">${ic("plus", 13)}Add</button>` }) + tlToolbar(true) +
        (chart ? `<div class="scroll tlv-scroll" data-keepx="all">${chart}</div>`
          : emptyState("chart-gantt", "Nothing dated yet", "Every folder is a timeline of its ToDos with a due date, events, goals with a target date, flashcard reviews and logged time. Add one here or date something elsewhere.",
            `${D.folders.length ? `<button class="btn" data-a="tl-empty">Show empty folders</button>` : ""}<button class="btn primary" data-a="tl-add-any">Add something</button>`));
    }
    if (page === "boards" || page === "goals" || page === "horizons") return viewBoards(parts[2]);
    if (page === "time") {
      return viewTime();
    }
    if (page === "calendar") return viewCalendar();
    return viewPlan(["plan", "timelines"]);
  }
  function viewFiles(parts) {
    if (parts[1] === "file") { // single file: preview placeholder + details (also for a file in the trash)
      const id = parts[2], live = find("file", id), tr = !live && D.trash.find(e => e.type === "file" && e.item.id === id), f = live || (tr && tr.item);
      if (!f) return header("Not found") + emptyState("file", "File not found", "It may have been moved or deleted.");
      const path = fpath(f.folder);
      const row = (k, v) => `<div class="box-row"><div class="l"><span>${k}</span></div><span style="color:var(--text-secondary)">${v}</span></div>`;
      return header(path.map(p => `<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="openfolder:${p.id}">${esc(p.name)}</span> <span class="crumb-sep">›</span> `).join("") + esc(f.name), { lead: ic(f.icon, 16, "var(--text-secondary)"),
        actions: tr ? `<button class="btn sm" data-a="trash-restore:${D.trash.indexOf(tr)}">${ic("rotate-ccw", 13)}Restore</button>`
          : `${folderChip("file", f)}<button class="ib" data-a="star:file|${f.id}" title="${f.starred ? "Unstar" : "Star"}">${ic("star", 16, f.starred ? "var(--hl)" : "")}</button><button class="ib" data-a="trash:file|${f.id}" title="Move to trash">${ic("trash-2")}</button><button class="btn sm" data-a="toast:Download started">${ic("download", 13)}Download</button>` }) +
        `<div class="scroll"><div class="set">${tr ? `<div class="trash-banner">${ic("trash-2", 15)}This file is in the trash. Restore it to use it again.</div>` : ""}<div class="file-preview">${ic(f.icon, 56, "var(--text-tertiary)")}<span>${esc(f.name)}</span></div>
          <div class="box">${row("Owner", `<span style="display:inline-flex;gap:6px;align-items:center">${av(f.owner, 18)}${esc(f.owner)}</span>`)}${row("Folder", path.length ? path.map(p => esc(p.name)).join(" / ") : "–")}${row("Modified", ago(f.modified))}${row("Size", f.size)}${row("Sharing", f.shared ? "Shared with workspace" : "Only you")}</div></div></div>`;
    }
    if (!parts[1] || parts[1] === "folders" || parts[1] === "all") return viewFinder(null);
    const page = parts[1];
    if (page === "folder") return viewFolder(parts[2]);
    if (page === "trash") return viewTrash();
    if (page === "kb") return viewKnowledge(parts[2]);
    if (page === "starred") return viewStarred();
    const list = page === "recent" ? liveFiles().slice().sort((a, b) => ageMin(a.modified) - ageMin(b.modified)).slice(0, 6) : liveFiles();
    const title = { all: "Files", recent: "Recent" }[page] || "Files";
    const rows = list.map(f => `<div class="prow frow" data-a="go:files/file/${f.id}" data-drag="file:${f.id}" draggable="true"><span class="fname">${ic(f.icon, 16, "var(--text-secondary)")}<span>${esc(f.name)}</span>${f.starred ? ic("star", 12, "var(--hl)") : ""}</span><span style="display:flex;gap:6px;align-items:center;color:var(--text-secondary)">${av(f.owner, 18)}${esc(f.owner)}</span><span class="mono" style="color:var(--text-tertiary)">${f.modified}</span><span class="mono" style="color:var(--text-tertiary);text-align:right">${f.size}</span><button class="ib sm frow-x" data-a="trash:file|${f.id}" title="Move to trash">${ic("trash-2", 13)}</button></div>`).join("");
    return header(esc(title), { lead: ic(page === "recent" ? "clock" : "files", 16, "var(--text-secondary)"), count: list.length, actions: `<button class="btn sm primary" data-a="upload">${ic("upload", 13)}Upload</button>` }) +
      (list.length ? `<div class="scroll"><div class="prow frow head"><span>Name</span><span>Owner</span><span>Modified</span><span style="text-align:right">Size</span><span></span></div>${rows}</div>` : emptyState("files", "Nothing here", "Files you upload show up here."));
  }
  // starred: every element type, grouped by type
  function viewStarred() {
    const items = allItems().filter(i => i.x.starred);
    return header("Starred", { lead: ic("star", 16, "var(--text-secondary)"), count: items.length }) + `<div class="scroll"><div class="coll">
      <div class="coll-head"><span class="coll-icon">${ic("star", 24)}</span><h1>Starred</h1></div>
      <p class="coll-desc">Everything you starred — ToDos, notes, decks, files and more.</p>
      ${items.length ? `<div class="coll-table">${itemGroups(items, { folderCol: true })}</div>` : emptyState("star", "Nothing starred yet", "Star anything from its “…” menu to keep it close.")}
    </div></div>`;
  }
  // sizes like "820 KB" / "4.2 MB" → bytes; ages like "12m" / "2h" / "1d" / "1w" → minutes (for "newest")
  const toBytes = s => { const [n, u] = s.split(" "); return +n * ({ KB: 1e3, MB: 1e6, GB: 1e9 }[u] || 1); };
  const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? (b / 1e6).toFixed(1).replace(/\.0$/, "") + " MB" : Math.round(b / 1e3) + " KB";
  const ageMin = a => a === "now" ? 0 : parseFloat(a) * ({ m: 1, h: 60, d: 1440, w: 10080 }[a.slice(-1)] || 1);
  // knowledge base: home table of collections, or one collection's files
  function viewKnowledge(id) {
    const kbIcon = `<span class="coll-icon">${ic("library-big", 24)}</span>`;
    const k = id && D.knowledge.find(x => x.id === id);
    if (k) {
      const files = kbTree(k).items;
      const rows = files.map(f => `<div class="prow frow" data-a="go:files/file/${f.id}"><span class="fname">${ic(f.icon, 16, "var(--text-secondary)")}<span>${esc(f.name)}</span></span><span style="display:flex;gap:6px;align-items:center;color:var(--text-secondary)">${av(f.owner, 18)}${esc(f.owner)}</span><span class="mono" style="color:var(--text-tertiary)">${f.modified}</span><span class="mono" style="color:var(--text-tertiary);text-align:right">${f.size}</span><button class="ib sm frow-x" data-a="kb-remove:${k.id}|${esc(f.name)}" title="Remove from collection">${ic("x", 13)}</button></div>`).join("");
      return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:files/kb">Knowledge base</span> <span class="crumb-sep">›</span> ${esc(k.name)}`, { lead: ic("book-marked", 16, "var(--text-secondary)"), count: files.length }) +
        (files.length ? `<div class="scroll"><div class="prow frow head"><span>Name</span><span>Owner</span><span>Modified</span><span style="text-align:right">Size</span><span></span></div>${rows}</div>`
          : emptyState("book-marked", "Empty collection", "Collections point to files you want to keep as reference — they are not copies."));
    }
    const rows = D.knowledge.map(x => { const files = kbTree(x).items, newest = files.slice().sort((a, b) => ageMin(a.modified) - ageMin(b.modified))[0];
      return `<div class="coll-row c5" data-a="go:files/kb/${x.id}">
        <span class="coll-name">${ic("book-marked", 16, "var(--text-secondary)")}<span>${esc(x.name)}</span></span>
        <span class="mono">${files.length}</span><span class="mono">${files.length ? fmtBytes(files.reduce((s, f) => s + toBytes(f.size), 0)) : "–"}</span>
        <span style="color:var(--text-secondary)">${newest ? newest.modified + " ago" : "–"}</span>
        <button class="ib sm" data-a="kb-menu:${x.id}" title="More">${ic("ellipsis", 14)}</button></div>`; }).join("");
    const refs = new Set(D.knowledge.flatMap(x => kbTree(x).items));
    return header("Knowledge base", { lead: ic("library-big", 16, "var(--text-secondary)"), actions: `<button class="ib" data-a="palette" title="Search  ${MOD}+S">${ic("search")}</button>` }) +
      `<div class="scroll"><div class="coll">
        <div class="coll-head">${kbIcon}<h1>Knowledge base</h1><span class="chip" style="cursor:default">${ic("users", 12)}Workspace</span><span class="spacer"></span>
          <button class="btn primary" data-a="newcollection">New collection</button></div>
        <p class="coll-desc">Curated reference material for your team and the AI assistant · ${D.knowledge.length} collections · ${refs.size} files.</p>
        ${D.knowledge.length ? `<div class="coll-table"><div class="coll-row c5 head"><span>Collection</span><span>Files</span><span>Size</span><span>Last updated</span><span></span></div>${rows}</div>`
          : emptyState("library-big", "No collections yet", "Group the files your team keeps coming back to.", `<button class="btn primary" data-a="newcollection">New collection</button>`)}
      </div></div>`;
  }
  // one trash for every element type
  function viewTrash() {
    const rows = D.trash.map((e, n) => { const T = TYPES[e.type], x = e.item;
      return `<div class="coll-row c-trash"${e.type === "file" ? ` data-a="go:files/file/${x.id}"` : ""}>
        <span class="coll-name">${ic(T.icon(x), 16, "var(--text-tertiary)")}<span>${esc(T.name(x))}</span></span>
        <span style="color:var(--text-secondary)">${T.label}${folder(x.folder) ? " · " + esc(folderName(x.folder)) : ""}</span>
        <span style="color:var(--text-secondary)">${ago(e.at)}</span>
        <span class="mono" style="color:var(--text-tertiary)">${e.type === "file" ? x.size : ""}</span>
        <span class="trash-acts"><button class="ib sm" data-a="trash-restore:${n}" title="Restore">${ic("rotate-ccw", 14)}</button><button class="ib sm danger" data-a="trash-purge:${n}" title="Delete forever">${ic("x", 14)}</button></span></div>`; }).join("");
    return header("Trash", { lead: ic("trash-2", 16, "var(--text-secondary)"), count: D.trash.length }) + `<div class="scroll"><div class="coll">
      <div class="coll-head"><span class="coll-icon">${ic("trash-2", 24)}</span><h1>Trash</h1><span class="spacer"></span>
        ${D.trash.length ? `<button class="btn danger-btn" data-a="trash-empty">${ic("trash-2", 14)}Empty trash</button>` : ""}</div>
      <p class="coll-desc">Everything you delete — ToDos, notes, decks, files and more — lands here first. Restored items go back to their folder.</p>
      ${D.trash.length ? `<div class="coll-table"><div class="coll-row c-trash head"><span>Name</span><span>Type · folder</span><span>Deleted</span><span>Size</span><span></span></div>${rows}</div>`
        : emptyState("trash-2", "Trash is empty", "Things you delete land here first, so you can still restore them.")}
    </div></div>`;
  }
  // ToDos filters: search, priorities (none picked = all), folder (with its subfolders) and due date; all but the search are kept
  const TD_DUE = [["", "Any date", "calendar"], ["over", "Overdue", "calendar-x"], ["today", "Today", "calendar-check"], ["week", "Next 7 days", "calendar-range"], ["later", "Later", "calendar-arrow-up"], ["none", "No date", "calendar-off"]];
  function todoFilter() {
    const f = S.todoF = S.todoF || store.get("todoF", {}) || {};
    f.prio = (Array.isArray(f.prio) ? f.prio : []).filter(p => D.priorities.some(x => x.id === p));
    if (!f.folder || (f.folder !== "none" && !folder(f.folder))) f.folder = "";
    if (!TD_DUE.some(([k]) => k === f.due)) f.due = "";
    f.q = f.q || "";
    return f;
  }
  const todoFSet = () => { const F = S.todoF; store.set("todoF", { prio: F.prio, folder: F.folder, due: F.due }); render(); };
  function todoMatch(F = todoFilter()) {
    const q = F.q.trim().toLowerCase();
    const inFolder = F.folder === "" ? () => true : F.folder === "none" ? t => !t.folder : (ids => t => ids.has(t.folder))(new Set(subtreeIds(F.folder)));
    const dueOk = t => { if (!F.due) return true; if (F.due === "none") return !t.due; if (!t.due) return false; const dd = dayDiff(t.due); return F.due === "over" ? !t.done && dd < 0 : F.due === "today" ? dd === 0 : F.due === "week" ? dd >= 0 && dd <= 7 : dd > 7; };
    return t => (!F.prio.length || F.prio.includes(t.prio || 0)) && inFolder(t) && dueOk(t) && (!q || t.text.toLowerCase().includes(q));
  }
  function viewTodos() {
    const F = todoFilter(), match = todoMatch(F), filtered = !!(F.prio.length || F.folder || F.due || F.q.trim());
    const allOpen = D.todos.filter(t => !t.done), open = allOpen.filter(match), done = D.todos.filter(t => t.done && match(t));
    const prios = [...D.priorities.filter(p => p.id), ...D.priorities.filter(p => !p.id)], due = TD_DUE.find(([k]) => k === F.due);
    const fName = F.folder === "" ? "Folder" : F.folder === "none" ? "No folder" : esc(folderName(F.folder));
    const bar = `<div class="td-bar">
      <div class="tlv-layers td-prios${F.prio.length ? " has-on" : ""}" role="group" aria-label="Priority">${prios.map(p => `<button class="tlv-ly${F.prio.includes(p.id) ? " on" : ""}" data-a="td-prio:${p.id}" aria-pressed="${F.prio.includes(p.id)}" title="Show ${p.id ? p.name.toLowerCase() + " priority" : "ToDos without a priority"}">${ic(p.icon, 12, p.color)}${p.id ? p.name : "No priority"}</button>`).join("")}</div>
      <button class="tlv-ly ibx-fsel${F.folder ? " on" : ""}" data-a="td-folder" aria-haspopup="menu">${F.folder && F.folder !== "none" ? folderIcon(folder(F.folder), 12) : ic(F.folder ? "folder-x" : "folders", 12)}<span>${fName}</span>${ic("chevron-down", 12)}</button>
      <button class="tlv-ly td-due${F.due ? " on" : ""}" data-a="td-due" aria-haspopup="menu">${ic(due[2], 12)}<span>${F.due ? due[1] : "Due"}</span>${ic("chevron-down", 12)}</button>
      ${filtered ? `<button class="btn sm ghost" data-a="td-reset">Clear</button>` : ""}
    </div>`;
    const row = t => { const pr = prio(t.prio); return `<div class="todo${t.done ? " done" : ""}${selRow(t.id)}" data-a="todo-edit:${t.id}" data-drag="todo:${t.id}" draggable="true"><button class="todo-ck" data-a="todo:${t.id}" role="checkbox" aria-checked="${!!t.done}" title="${t.done ? "Mark as open" : "Mark as done"}">${t.done ? ic("check", 12) : ""}</button><span class="todo-t" data-tt="${t.id}">${esc(t.text)}</span>${pr.id ? `<span class="todo-pr" title="${pr.name}">${ic(pr.icon, 13, pr.color)}</span>` : ""}${t.due ? `<span class="mono" style="color:${!t.done && dayDiff(t.due) < 0 ? "var(--danger)" : "var(--text-tertiary)"}">${t.due}</span>` : ""}<button class="ib sm todo-x" data-a="imenu:todo|${t.id}" title="More">${ic("ellipsis", 13)}</button></div>`; };
    const search = `<label class="cal-search td-search">${ic("search", 14)}<input id="td-q" placeholder="Filter ToDos" value="${esc(F.q)}" autocomplete="off">${F.q ? `<button class="ib sm" data-a="td-q-clear" title="Clear search">${ic("x", 13)}</button>` : ""}</label>`;
    return header("ToDos", { lead: ic("list-checks", 16, "var(--text-secondary)"), mid: filtered ? `<span class="td-count mono">${open.length} of ${allOpen.length} open</span>` : "", actions: `${search}<button class="btn sm primary" data-a="newtodo">${ic("plus", 13)}New ToDo</button>` }) +
      `<div class="scroll"><div class="todos">${bar}
        <div class="todo add">${ic("plus", 14, "var(--text-tertiary)")}<input id="todo-new" placeholder="Add a to-do…" autocomplete="off"></div>
        ${open.map(row).join("") || `<div class="todo"><span class="todo-t" style="color:var(--text-tertiary)">${filtered && allOpen.length ? "No open ToDos match this filter" : "Nothing left to do"}</span></div>`}
        ${done.length ? `<div class="label-mono" style="padding:18px 0 6px">Done</div>${done.map(row).join("")}` : ""}
      </div></div>`;
  }
  // ticking off on the ToDos page: the box fills, the text is struck through, the row folds away and shows up under Done
  function todoTickOff(row, t) {
    if (row.classList.contains("is-checking")) return;
    const ck = row.querySelector(".todo-ck"), tt = row.querySelector(".todo-t");
    ck.innerHTML = ic("check", 12); ck.setAttribute("aria-checked", "true");
    if (tt) tt.innerHTML = `<span class="todo-strike">${tt.innerHTML}</span>`;
    row.classList.add("is-checking");
    setTimeout(() => { if (!row.isConnected) return; row.style.height = row.offsetHeight + "px"; void row.offsetHeight; row.classList.add("is-leaving"); }, 420);
    setTimeout(() => { if (t.done) return; t.done = true; render(); todoArrive(t.id); }, 700);
  }
  function todoArrive(id) {
    const tt = document.querySelector(`.todos [data-tt="${id}"]`), row = tt && tt.closest(".todo");
    if (row) row.classList.add("is-arrived");
  }
  function viewPinned(parts) {
    if (parts[1] === "calendar") return viewPlan(["plan", "calendar"]);
    if (parts[1] === "todos") return viewTodos();
    return viewInbox();
  }
  function viewSettings(parts) {
    const page = parts[1] || "general";
    const sw = k => `<button class="switch${S.prefs[k] ? " on" : ""}" data-a="pref:${k}" role="switch" aria-checked="${S.prefs[k]}"></button>`;
    const row = (t, d, ctl) => `<div class="box-row"><div class="l"><b>${t}</b><span>${d}</span></div>${ctl}</div>`;
    let body;
    if (page === "general") body = `<h1>General</h1><p class="desc">Workspace name, address and defaults.</p>
      <div class="box">${row("Workspace name", "Shown in the switcher and emails.", `<input class="input" id="wsname" value="${esc(D.workspace.name)}">`)}
      ${row("URL", "Members reach the workspace here.", `<span class="mono" style="color:var(--text-secondary)">chameleon.app/${esc(D.workspace.name.toLowerCase())}</span>`)}
      ${row("Auto-assign", "Assign new work items to their creator.", sw("autoAssign"))}
      ${row("Public links", "Allow sharing read-only links outside the workspace.", sw("publicLinks"))}
      ${row("Workspace data", "Everything is saved in this browser. Start over with only the sample folder.", `<button class="btn sm danger-btn" data-a="reset-data">${ic("rotate-ccw", 13)}Reset</button>`)}</div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end"><button class="btn primary" data-a="savews">Save changes</button></div>`;
    else if (page === "members") body = `<h1>Members</h1><p class="desc">${Object.keys(D.people).length} people have access to this workspace.</p><div class="box">${Object.keys(D.people).map((n, k) => row(`<span style="display:flex;gap:8px;align-items:center">${av(n, 20)}${esc(n)}</span>`, n.toLowerCase().replace(" ", ".") + "@chameleon.app", `<span class="chip">${k === 0 ? "Owner" : "Member"}${ic("chevron-down", 12)}</span>`)).join("")}</div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end"><button class="btn primary" data-a="toast:Invite link copied">${ic("plus", 14)}Invite people</button></div>`;
    else if (page === "preferences" || page === "profile") body = `<h1>${page === "profile" ? "Profile" : "Preferences"}</h1><p class="desc">Settings that only apply to you.</p>
      <div class="box">${page === "profile" ? row("Name", "Shown on work items and comments.", `<input class="input" value="${esc(D.me)}">`) : ""}
      ${row("Theme", "Kestrel is dark-first; a light variant is available.", `<div class="seg"><button class="${S.theme === "dark" ? "on" : ""}" data-a="settheme:dark">Dark</button><button class="${S.theme === "light" ? "on" : ""}" data-a="settheme:light">Light</button></div>`)}
      ${row("Notifications", "Send desktop notifications for mentions.", sw("notifications"))}
      ${row("Weekly digest", "Email a summary every Monday.", sw("digest"))}</div>`;
    else if (page === "billing") body = `<h1>Billing and plans</h1><p class="desc">You are on the ${D.workspace.plan.toLowerCase()} — 14 days left.</p><div class="box">${row("Business", "Unlimited projects, SSO, audit log.", `<span class="badge">Current</span>`)}${row("Seats", Object.keys(D.people).length + " of 10 used", `<button class="btn sm">Manage</button>`)}</div>`;
    else if (page === "space") { const sp = spaceById(parts[2]); body = sp ? spaceSettings(sp) : emptyState("layers", "Space not found", "It may have been deleted."); }
    else if (page === "sidebar") body = navSettings();
    else body = emptyState("settings", page[0].toUpperCase() + page.slice(1), "Nothing to configure here yet.");
    return header("Settings", { lead: ic("settings", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="set">${body}</div></div>`;
  }

  /* ---------- calendar: day / week / 4 days / month / year / schedule, recurring events, drag to create, move and resize ---------- */
  const CAL_COLORS = { blue: "var(--blue-500)", violet: "var(--violet-500)", green: "var(--green-500)", amber: "var(--amber-500)", red: "var(--red-500)", ice: "var(--ice-300)", copper: "var(--copper-300)", graphite: "var(--kestrel-600)" };
  const CAL_COLOR_NAMES = { blue: "Peacock", violet: "Lavender", green: "Sage", amber: "Tangerine", red: "Tomato", ice: "Ice", copper: "Copper", graphite: "Graphite" };
  const CAL_VIEWS = [["day", "Day", "D", "calendar-1"], ["week", "Week", "W", "calendar-range"], ["month", "Month", "M", "calendar-days"], ["year", "Year", "Y", "layout-grid"], ["schedule", "Schedule", "S", "list"], ["4day", "4 days", "X", "columns-3"]];
  const DAYS_LONG = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
  const MONTHS_LONG = "January February March April May June July August September October November December".split(" ");
  const REM_OPTS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
  const HOUR = 48; // px per hour in the day / week grid
  // older saves may miss the calendar or newer preferences; the holiday calendar is always there (its events are computed)
  D.events = D.events || []; D.calendars = D.calendars && D.calendars.length ? D.calendars : [{ id: "cal-me", name: D.me, color: "blue" }];
  D.calPrefs = Object.assign({ weekStart: 1, weekends: true, weekNums: false, h12: false, duration: 60, dimPast: true, declined: true, doneTasks: true, tasksHidden: false, hideFolders: [], loose: true, workStart: 480, workEnd: 1080, reminder: 10 }, D.calPrefs);
  if (!D.calendars.some(c => c.id === "cal-hol")) D.calendars.push({ id: "cal-hol", name: "Holidays in Germany", color: "red", readonly: true, other: true });
  const CP = () => D.calPrefs;
  // the calendars and the ToDos switch left the calendar's side (folders took their place): nothing stays hidden that could not be shown again
  D.calendars.forEach(c => { delete c.hidden; }); D.calPrefs.tasksHidden = false;
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const fromIso = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const addIso = (s, n) => iso(addD(fromIso(s), n));
  const isoDiff = (a, b) => Math.round((fromIso(b) - fromIso(a)) / 864e5);
  const TODAY_ISO = iso(TODAY);

  /* review schedule and time log: what the folder timelines show besides ToDos, events and goals */
  // decks: sr = { on, every (days), next (ISO) } and the sessions studied so far; older saves start from "last studied"
  const agoDays = s => { const m = /^(\d+)([hdw])$/.exec(s || ""); return !m ? 0 : m[2] === "d" ? +m[1] : m[2] === "w" ? +m[1] * 7 : 0; };
  D.decks.forEach(k => { k.sessions = k.sessions || []; if (!k.sr) k.sr = { on: true, every: 2, next: addIso(TODAY_ISO, 2 - agoDays(k.last)) }; });
  // time log: { id, date, min, start? (minutes after midnight), folder?, todo?, deck?, note?, tags? } — the folder comes from the ToDo or deck unless it is set
  D.timeLog = D.timeLog || [];
  // the running timer survives a reload; #words in its note become tags when it stops
  D.timer = Object.assign({ running: false, start: 0, note: "", folder: null, todo: null, deck: null, entry: null, pomo: false, pomoMin: 25 }, D.timer); // entry: the session it continues
  D.timeGoal = D.timeGoal || 0; // minutes per week, 0 = no goal
  const tmIn = (from, to) => D.timeLog.filter(e => e.date >= from && e.date <= to);
  const tmSum = list => list.reduce((s, e) => s + e.min, 0);
  const logFolder = e => "folder" in e ? e.folder || null : e.todo ? (todo(e.todo) || {}).folder || null : e.deck ? (D.decks.find(k => k.id === e.deck) || {}).folder || null : null;
  // a finished session: well known (80%+) doubles the gap to the next review, otherwise it is due again tomorrow
  function deckReviewed(k, good, total, min) {
    k.sessions.push({ date: TODAY_ISO, good, total });
    const sr = k.sr; sr.on = true;
    sr.every = good / Math.max(1, total) >= .8 ? Math.min(60, Math.max(1, sr.every || 1) * 2) : 1; sr.next = addIso(TODAY_ISO, sr.every);
    D.timeLog.push({ id: uid("tm"), date: TODAY_ISO, min, deck: k.id });
  }
  // minutes per day for one folder
  function heatOf(fid) {
    const out = {}, add = (d, m) => { out[d] = (out[d] || 0) + m; };
    D.timeLog.forEach(e => { if (logFolder(e) === fid) add(e.date, e.min); });
    return out;
  }
  const fmtMin = m => m < 1 ? Math.round(m * 60) + " s" : m < 59.5 ? Math.round(m) + " min" : fmtH(m / 60) + "h";
  // older saves kept this week's hours in a time sheet: they move into the log; study minutes hold one week and start empty in a new one
  const thisMonday = iso(addD(TODAY, -TODAY_IDX));
  (D.timeEntries || []).forEach(e => e.hours.forEach((h, i) => { if (h) D.timeLog.push({ id: uid("tm"), date: addIso(D.timeWeek || thisMonday, i), min: Math.round(h * 60), todo: e.todo }); }));
  delete D.timeEntries;
  if (D.timeWeek && D.timeWeek !== thisMonday) D.studyMinutes = [0, 0, 0, 0, 0, 0, 0];
  D.timeWeek = thisMonday;
  // the sample folder (demo.js) is written as if today were 13 Oct 2026: once, all its dates move so they sit around the real today
  if ((D.demosAdded || []).length && !D.demoDated) {
    const n = isoDiff("2026-10-13", TODAY_ISO), mine = x => String(x.id).startsWith("demo-"), day = d => d && addIso(d, n);
    const label = d => { const [dd, mon] = d.split(" "), x = addD(new Date(2026, MONTHS.indexOf(mon), +dd), n); return String(x.getDate()).padStart(2, "0") + " " + MONTHS[x.getMonth()]; };
    D.todos.filter(mine).forEach(t => { if (t.due) t.due = label(t.due); });
    D.events.filter(mine).forEach(e => { e.date = day(e.date); if (e.endDate) e.endDate = day(e.endDate); });
    D.horizons.filter(mine).forEach(g => { if (g.target) g.target = day(g.target); });
    D.decks.filter(mine).forEach(k => { k.sr.next = day(k.sr.next); k.sessions.forEach(x => { x.date = day(x.date); }); });
    D.timeLog.filter(mine).forEach(e => { e.date = day(e.date); });
    D.folders.filter(mine).forEach(f => { if (f.project && f.project.target) f.project.target = label(f.project.target); if (f.desc) f.desc = f.desc.replace(" on 20 November", ""); });
    D.demoDated = true;
  }
  // projects saved before they had a start begin at their earliest dated element
  D.folders.filter(f => f.project && !f.project.start).forEach(f => {
    const ids = new Set(subtreeIds(f.id));
    f.project.start = [...D.todos.filter(t => ids.has(t.folder) && t.due).map(t => iso(parseDue(t.due))), ...D.events.filter(e => ids.has(e.folder)).map(e => e.date), ...D.timeLog.filter(e => ids.has(logFolder(e))).map(e => e.date), ...D.decks.filter(k => ids.has(k.folder)).flatMap(k => k.sessions.map(x => x.date)), TODAY_ISO].sort()[0];
  });
  S.cal = { view: store.get("calView", "week"), date: TODAY_ISO, mini: null, q: "", ghost: null, scroll: true, ed: null, custom: false, cdraft: null, scopeCb: null };
  const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
  const fmtT = m => { const h = Math.floor(m / 60) % 24, mm = String(m % 60).padStart(2, "0"); return CP().h12 ? `${h % 12 || 12}${m % 60 ? ":" + mm : ""}${h < 12 ? "am" : "pm"}` : `${String(h).padStart(2, "0")}:${mm}`; };
  const fmtLong = s => { const d = fromIso(s); return `${DAYS_LONG[d.getDay()]}, ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}${d.getFullYear() !== TODAY.getFullYear() ? " " + d.getFullYear() : ""}`; };
  const fmtShort = s => { const d = fromIso(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
  const minToInput = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const inputToMin = v => { const [h, m] = (v || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  const tzLabel = () => { const o = -new Date().getTimezoneOffset(), a = Math.abs(o); return (o < 0 ? "-" : "+") + String(Math.floor(a / 60)).padStart(2, "0") + (a % 60 ? ":" + String(a % 60).padStart(2, "0") : ""); };
  const dueIso = t => t.due ? iso(parseDue(t.due)) : null;
  const isoWeek = d => { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), day = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - day); return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
  const remText = m => m === 0 ? "At start" : m % 10080 === 0 ? `${m / 10080} week${m > 10080 ? "s" : ""} before` : m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? "s" : ""} before` : m % 60 === 0 ? `${m / 60} hour${m > 60 ? "s" : ""} before` : `${m} minutes before`;
  const calOf = id => D.calendars.find(c => c.id === id);
  const calCol = c => CAL_COLORS[(c || {}).color] || CAL_COLORS.graphite;
  const evColor = ev => CAL_COLORS[ev.color] || calCol(calOf(ev.cal));
  const evLocked = ev => !!(calOf(ev.cal) || {}).readonly;
  const evIcon = ev => ev.todo ? ((todo(ev.todo) || {}).done ? "circle-check" : "circle") : ev.type === "focus" ? "headphones" : "";
  // a done ToDo in the calendar: a filled circle with the tick cut out, easier to spot than the outline
  const doneMark = size => `<span class="ck-done" style="--s:${size}px">${ic("check", Math.max(7, Math.round(size * .6)))}</span>`;
  const evMark = (ev, size) => ev.todo && (todo(ev.todo) || {}).done ? doneMark(size) : evIcon(ev) ? ic(evIcon(ev), size) : "";
  const evTitle = ev => esc(ev.title || "(No title)");
  const isBar = o => o.ev.allDay || o.end !== o.date; // all-day and multi-day events sit in the all-day row
  const weekStartOf = d => addD(d, -((d.getDay() - CP().weekStart + 7) % 7));
  const showDay = d => CP().weekends || d.getDay() % 6 !== 0;
  const defCal = () => (D.calendars.find(c => !c.readonly && !c.hidden) || D.calendars.find(c => !c.readonly) || {}).id;

  // public holidays in Germany, computed per year (Easter after the anonymous Gregorian algorithm)
  const holCache = {};
  function holidays(y) {
    if (holCache[y]) return holCache[y];
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const easter = new Date(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1), ea = n => iso(addD(easter, n));
    return holCache[y] = [[`${y}-01-01`, "New Year's Day"], [ea(-2), "Good Friday"], [ea(1), "Easter Monday"], [`${y}-05-01`, "Labour Day"], [ea(39), "Ascension Day"], [ea(50), "Whit Monday"], [`${y}-10-03`, "German Unity Day"], [`${y}-12-25`, "Christmas Day"], [`${y}-12-26`, "Boxing Day"]]
      .map(([date, title]) => ({ id: "hol-" + date, title, cal: "cal-hol", date, allDay: true }));
  }
  const eventsFor = (from, to) => { const out = D.events.slice(); for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) out.push(...holidays(y)); return out; };

  // start days of an event's occurrences that overlap [from, to] (ISO, inclusive)
  function occurs(ev, from, to) {
    const span = ev.endDate ? isoDiff(ev.date, ev.endDate) : 0, r = ev.rrule, out = [];
    const hit = s => s <= to && addIso(s, span) >= from;
    if (!r) return hit(ev.date) ? [ev.date] : out;
    const start = fromIso(ev.date), lim = fromIso(to), ex = new Set(ev.exdates || []), iv = Math.max(1, r.interval || 1);
    let n = 0;
    const push = d => { const s = iso(d); if ((r.until && s > r.until) || (r.count && n >= r.count)) return false; n++; if (!ex.has(s) && hit(s)) out.push(s); return true; };
    if (r.freq === "daily") { for (let d = start; d <= lim; d = addD(d, iv)) if (!push(d)) break; }
    else if (r.freq === "weekly") {
      const days = (r.days && r.days.length ? r.days : [start.getDay()]).slice().sort();
      outer: for (let w = addD(start, -start.getDay()); w <= lim; w = addD(w, 7 * iv)) for (const k of days) { const d = addD(w, k); if (d < start) continue; if (d > lim || !push(d)) break outer; }
    } else { // monthly / yearly on the same day of the month; months without that day are skipped
      const step = r.freq === "yearly" ? 12 * iv : iv;
      for (let k = 0; ; k += step) { const d = new Date(start.getFullYear(), start.getMonth() + k, start.getDate()); if (d > lim) break; if (d.getDate() !== start.getDate()) continue; if (!push(d)) break; }
    }
    return out;
  }
  // visible occurrences in [from, to], sorted: bars first, then by start time
  // the calendar shows a folder's things unless it (or a folder above it) is switched off on the side; things without a folder follow their own switch
  const calShows = fid => { const f = fid && folder(fid); return f ? !fpath(fid).some(x => CP().hideFolders.includes(x.id)) : CP().loose; };
  // all: every event, also of folders switched off (for clashes, free slots and reminders)
  function calOccs(from, to, all) {
    const P = CP(), out = [];
    eventsFor(from, to).forEach(ev => {
      const c = calOf(ev.cal); if (!c || c.hidden || (ev.rsvp === "no" && !P.declined) || (!all && !calShows(ev.folder))) return;
      const span = ev.endDate ? isoDiff(ev.date, ev.endDate) : 0;
      occurs(ev, from, to).forEach(date => out.push({ ev, date, end: addIso(date, span), key: ev.id + "@" + date }));
    });
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || (isBar(b) - isBar(a)) || ((a.ev.start || 0) - (b.ev.start || 0)));
  }
  const calTasks = (from, to) => CP().tasksHidden ? [] : D.todos.filter(t => t.due && (CP().doneTasks || !t.done) && !planned(t) && calShows(t.folder)).map(t => ({ t, date: dueIso(t) })).filter(x => x.date >= from && x.date <= to);
  function occFind(key) {
    const [id, date] = key.split("@"), ev = id.startsWith("hol-") ? holidays(+id.slice(4, 8)).find(h => h.id === id) : D.events.find(e => e.id === id);
    return ev ? { ev, date, end: addIso(date, ev.endDate ? isoDiff(ev.date, ev.endDate) : 0), key } : null;
  }
  const isPast = o => o.end < TODAY_ISO || (o.end === TODAY_ISO && !o.ev.allDay && (o.ev.end || 0) <= nowMin());
  const dimCls = o => (isPast(o) && CP().dimPast ? " past" : "") + (o.ev.rsvp === "no" ? " declined" : o.ev.rsvp === "maybe" ? " maybe" : "");
  function repText(r, date) {
    if (!r) return "Does not repeat";
    const d = fromIso(date), iv = r.interval || 1, days = (r.days && r.days.length ? r.days : [d.getDay()]).slice().sort();
    let s = iv === 1 ? { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Annually" }[r.freq] : `Every ${iv} ${{ daily: "days", weekly: "weeks", monthly: "months", yearly: "years" }[r.freq]}`;
    if (r.freq === "weekly") s += days.join() === "1,2,3,4,5" ? " on weekdays" : " on " + days.map(k => DAYS_LONG[k]).join(", ");
    if (r.freq === "monthly") s += " on day " + d.getDate();
    if (r.freq === "yearly") s += ` on ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}`;
    return s + (r.count ? `, ${r.count} times` : r.until ? ", until " + fmtShort(r.until) + " " + r.until.slice(0, 4) : "");
  }
  function occWhen(o) {
    const ev = o.ev;
    if (ev.allDay) return o.end === o.date ? fmtLong(o.date) : `${fmtLong(o.date)} – ${fmtLong(o.end)}`;
    if (o.end !== o.date) return `${fmtLong(o.date)}, ${fmtT(ev.start)} – ${fmtLong(o.end)}, ${fmtT(ev.end)}`;
    return `${fmtLong(o.date)} · ${fmtT(ev.start)} – ${fmtT(ev.end)}`;
  }
  // timed events of mine that overlap the draft (shown in the editor); guests are busy if they are on such an event
  const overlaps = (d, pred = () => true) => d.allDay || (d.endDate && d.endDate !== d.date) ? []
    : calOccs(d.date, d.date, true).filter(o => o.ev.id !== d.id && !isBar(o) && o.ev.start < d.end && o.ev.end > d.start && o.ev.rsvp !== "no" && o.ev.busy !== "free" && pred(o));

  /* the days shown as columns, the header label and paging */
  function calCols() {
    const a = fromIso(S.cal.date), v = S.cal.view;
    if (v === "day") return [a];
    if (v === "4day") return [0, 1, 2, 3].map(n => addD(a, n));
    const f = weekStartOf(a); return [0, 1, 2, 3, 4, 5, 6].map(n => addD(f, n)).filter(showDay);
  }
  function calLabel() {
    const a = fromIso(S.cal.date), v = S.cal.view;
    if (S.cal.q.trim()) return "Search";
    if (v === "year") return String(a.getFullYear());
    if (v === "month") return `${MONTHS_LONG[a.getMonth()]} ${a.getFullYear()}`;
    if (v === "day") return `${DAYS_LONG[a.getDay()]}, ${a.getDate()} ${MONTHS_LONG[a.getMonth()]} ${a.getFullYear()}`;
    if (v === "schedule") return `From ${fmtShort(S.cal.date)} ${a.getFullYear()}`;
    const cols = calCols(), f = cols[0], l = cols[cols.length - 1];
    return f.getMonth() === l.getMonth() ? `${f.getDate()} – ${l.getDate()} ${MONTHS[l.getMonth()]} ${l.getFullYear()}` : `${f.getDate()} ${MONTHS[f.getMonth()]}${f.getFullYear() !== l.getFullYear() ? " " + f.getFullYear() : ""} – ${l.getDate()} ${MONTHS[l.getMonth()]} ${l.getFullYear()}`;
  }
  function calStep(dir) {
    const a = fromIso(S.cal.date), v = S.cal.view;
    if (v === "month") S.cal.date = iso(new Date(a.getFullYear(), a.getMonth() + dir, 1));
    else if (v === "year") S.cal.date = iso(new Date(a.getFullYear() + dir, 0, 1));
    else S.cal.date = iso(addD(a, dir * { day: 1, "4day": 4, week: 7, schedule: 7 }[v]));
    S.cal.mini = null; closeCalPop(true); render();
  }
  function setView(v) { S.cal.view = v; S.cal.q = ""; S.cal.scroll = true; store.set("calView", v); closeCalPop(true); render(); }
  function calGoto(s, view) { S.cal.date = s; S.cal.mini = null; S.cal.q = ""; if (view) { S.cal.view = view; store.set("calView", view); S.cal.scroll = true; } closeCalPop(true); render(); }

  /* event pieces */
  function occBlock(x) {
    const o = x.o, ev = o.ev, short = x.e - x.s < 45, icon = evIcon(ev);
    return `<div class="cal-ev${short ? " short" : ""}${dimCls(o)}" data-occ="${o.key}" style="${evPos(x)};--c:${evColor(ev)}" title="${evTitle(ev)}"><b>${evMark(ev, 11)}${evTitle(ev)}</b><span>${fmtT(ev.start)} – ${fmtT(ev.end)}${ev.loc && !short ? ", " + esc(ev.loc) : ""}</span>${evLocked(ev) ? "" : '<i class="cal-rs"></i>'}</div>`;
  }
  function occChip(o, style = "", bar = false) {
    const ev = o.ev, timed = !ev.allDay && o.end === o.date, icon = evIcon(ev);
    return `<div class="cal-chip ${bar || !timed ? "cal-bar" : "dot"}${dimCls(o)}" data-occ="${o.key}" style="${style};--c:${evColor(ev)}" title="${evTitle(ev)}">${timed ? `<i class="cal-dot"></i><span class="cal-tm">${fmtT(ev.start)}</span>` : icon ? evMark(ev, 11) : ""}<span class="cal-tt">${evTitle(ev)}</span></div>`;
  }
  const taskChip = (t, style = "") => `<div class="cal-chip task${t.done ? " done" : ""}" data-task="${t.id}" style="${style}" title="${esc(t.text)}">${t.done ? doneMark(12) : ic("circle", 12)}<span class="cal-tt">${esc(t.text)}</span></div>`;
  const evPos = x => `top:${x.s / 60 * HOUR}px;height:${(x.e - x.s) / 60 * HOUR - 2}px;left:calc(${x.col / x.ncol * 100}% + 1px);width:calc(${100 / x.ncol}% - 4px)`;
  // overlapping events in one day column share its width side by side
  function layoutDay(list) {
    list.sort((a, b) => a.s - b.s || b.e - a.e);
    let group = [], end = -1;
    const flush = () => { const cols = []; group.forEach(o => { let c = cols.findIndex(e => e <= o.s); if (c < 0) { c = cols.length; cols.push(0); } cols[c] = o.e; o.col = c; }); group.forEach(o => o.ncol = cols.length); group = []; };
    list.forEach(o => { if (o.s >= end) { flush(); end = -1; } group.push(o); end = Math.max(end, o.e); });
    flush();
  }

  /* views */
  function calWeekView() {
    const P = CP(), cols = calCols(), n = cols.length, from = iso(cols[0]), to = iso(cols[n - 1]), g = S.cal.ghost;
    const occs = calOccs(from, to), tasks = calTasks(from, to), colIdx = {}; cols.forEach((d, i) => colIdx[iso(d)] = i);
    const idxFrom = s => { for (let i = 0; i < n; i++) if (iso(cols[i]) >= s) return i; return n; };
    const idxTo = s => { for (let i = n - 1; i >= 0; i--) if (iso(cols[i]) <= s) return i; return -1; };
    // all-day row: bars packed into lanes
    const bars = occs.filter(isBar).map(o => ({ o, a: idxFrom(o.date), b: idxTo(o.end) })).filter(x => x.a <= x.b);
    tasks.forEach(x => { const i = colIdx[x.date]; if (i != null) bars.push({ task: x.t, a: i, b: i }); });
    if (g && g.allDay) { const a = idxFrom(g.date), b = idxTo(g.end || g.date); if (a <= b) bars.push({ ghost: true, a, b }); }
    bars.sort((x, y) => x.a - y.a || (y.b - y.a) - (x.b - x.a));
    const lanes = []; bars.forEach(x => { let l = lanes.findIndex(e => e < x.a); if (l < 0) { l = lanes.length; lanes.push(-1); } lanes[l] = x.b; x.lane = l; });
    const bar = x => { const st = `grid-column:${x.a + 1}/${x.b + 2};grid-row:${x.lane + 1}`; return x.ghost ? `<div class="cal-chip cal-bar ghost" style="${st}">${esc(g.title || "(No title)")}</div>` : x.task ? taskChip(x.task, st) : occChip(x.o, st, true); };
    const head = cols.map(d => { const s = iso(d); return `<button class="cal-dh${s === TODAY_ISO ? " today" : ""}" data-a="cal-open:${s}" title="Open day"><span class="dow label-mono">${WEEKDAYS[(d.getDay() + 6) % 7]}</span><span class="dn">${d.getDate()}</span></button>`; }).join("");
    const hours = Array.from({ length: 23 }, (_, h) => `<div class="cal-hr" style="top:${(h + 1) * HOUR}px">${fmtT((h + 1) * 60)}</div>`).join("");
    const body = cols.map(d => {
      const s = iso(d), list = occs.filter(o => !isBar(o) && o.date === s).map(o => ({ o, s: o.ev.start, e: Math.max(o.ev.end, o.ev.start + 20) }));
      if (g && !g.allDay && g.date === s) list.push({ ghost: true, s: g.start, e: Math.max(g.end, g.start + 20) });
      layoutDay(list);
      const evs = list.map(x => x.ghost ? `<div class="cal-ev ghost" style="${evPos(x)}"><b>${esc(g.title || "(No title)")}</b><span>${fmtT(g.start)} – ${fmtT(g.end)}</span></div>` : occBlock(x)).join("");
      const off = `<div class="cal-off" style="top:0;height:${P.workStart / 60 * HOUR}px"></div><div class="cal-off" style="top:${P.workEnd / 60 * HOUR}px;bottom:0"></div>`;
      return `<div class="cal-col${s === TODAY_ISO ? " today" : ""}" data-day="${s}">${off}${evs}${s === TODAY_ISO ? `<div class="cal-now" style="top:${nowMin() / 60 * HOUR}px"></div>` : ""}</div>`;
    }).join("");
    return `<div class="cal-wk" style="--n:${n}">
      <div class="cal-wk-head"><div class="cal-gut mono" title="Your time zone">GMT${tzLabel()}</div><div class="cal-days">${head}</div></div>
      <div class="cal-ad"><div class="cal-gut label-mono">All day</div><div class="cal-ad-grid">${cols.map((d, i) => `<div class="cal-ad-bg" style="grid-column:${i + 1};grid-row:1/${lanes.length + 2}" data-day="${iso(d)}"></div>`).join("")}${bars.map(bar).join("")}</div></div>
      <div class="scroll cal-tg" id="cal-tg"><div class="cal-tg-in" style="height:${24 * HOUR}px"><div class="cal-gut cal-hours">${hours}</div><div class="cal-cols">${body}</div></div></div>
    </div>`;
  }
  function calMonthView() {
    const P = CP(), a = fromIso(S.cal.date), first = new Date(a.getFullYear(), a.getMonth(), 1), start = weekStartOf(first), g = S.cal.ghost, MAXC = 4;
    const weeks = Math.ceil((isoDiff(iso(start), iso(first)) + new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate()) / 7);
    const days = Array.from({ length: weeks * 7 }, (_, k) => addD(start, k)), vis = days.filter(showDay), per = vis.length / weeks;
    const from = iso(days[0]), to = iso(days[days.length - 1]), occs = calOccs(from, to), tasks = calTasks(from, to);
    const cells = vis.map((d, k) => {
      const s = iso(d), items = occs.filter(o => o.date <= s && o.end >= s).map(o => occChip(o, "", isBar(o))).concat(tasks.filter(x => x.date === s).map(x => taskChip(x.t)));
      if (g && g.date <= s && (g.end || g.date) >= s) items.unshift(`<div class="cal-chip cal-bar ghost">${esc(g.title || "(No title)")}</div>`);
      const shown = items.length > MAXC ? items.slice(0, MAXC - 1) : items;
      return `<div class="cal-mc${d.getMonth() !== a.getMonth() ? " out" : ""}${s === TODAY_ISO ? " today" : ""}" data-day="${s}">${P.weekNums && k % per === 0 ? `<span class="cal-wn mono">W${isoWeek(d)}</span>` : ""}<button class="cal-mn" data-a="cal-open:${s}" title="Open day">${d.getDate() === 1 ? MONTHS[d.getMonth()] + " " : ""}${d.getDate()}</button>${shown.join("")}${items.length > MAXC ? `<button class="cal-more" data-a="cal-daypop:${s}">${items.length - MAXC + 1} more</button>` : ""}</div>`;
    }).join("");
    return `<div class="cal-month" style="--n:${per};--w:${weeks}"><div class="cal-mhead">${vis.slice(0, per).map(d => `<div class="cal-mh label-mono">${WEEKDAYS[(d.getDay() + 6) % 7]}</div>`).join("")}</div><div class="cal-mgrid">${cells}</div></div>`;
  }
  // one month of small day buttons (sidebar mini calendar and year view)
  function miniGrid(m, o = {}) {
    const P = CP(), start = weekStartOf(m), last = new Date(m.getFullYear(), m.getMonth() + 1, 0), sel = o.sel || new Set();
    let html = (P.weekNums ? '<span class="wn"></span>' : "") + [0, 1, 2, 3, 4, 5, 6].map(k => `<span class="wd">${WEEKDAYS[(addD(start, k).getDay() + 6) % 7][0]}</span>`).join("");
    for (let w = 0; w < 6; w++) {
      const ws = addD(start, w * 7); if (ws > last) break;
      if (P.weekNums) html += `<span class="wn">${isoWeek(ws)}</span>`;
      for (let k = 0; k < 7; k++) { const d = addD(ws, k), s = iso(d), out = d.getMonth() !== m.getMonth();
        html += `<button class="md${out ? " out" : ""}${s === TODAY_ISO ? " today" : ""}${sel.has(s) ? " sel" : ""}${o.busy && !out && o.busy.has(s) ? " busy" : ""}" data-a="${o.act || "cal-goto"}:${s}">${d.getDate()}</button>`; }
    }
    return `<div class="cal-mini-g${P.weekNums ? " wk" : ""}">${html}</div>`;
  }
  function calYearView() {
    const y = fromIso(S.cal.date).getFullYear(), from = `${y}-01-01`, to = `${y}-12-31`, busy = new Set();
    calOccs(from, to).forEach(o => { for (let s = o.date; s <= o.end; s = addIso(s, 1)) busy.add(s); });
    calTasks(from, to).forEach(x => busy.add(x.date));
    return `<div class="scroll"><div class="cal-year">${MONTHS_LONG.map((name, m) => `<div class="cal-ym"><button class="cal-ym-t" data-a="cal-month:${y}-${String(m + 1).padStart(2, "0")}-01">${name}</button>${miniGrid(new Date(y, m, 1), { busy, act: "cal-open" })}</div>`).join("")}</div></div>`;
  }
  // schedule: the next 90 days as a list; with a search query, matching events of the past and next year
  function calScheduleView(q) {
    const s = q.toLowerCase(), from = q ? addIso(TODAY_ISO, -365) : S.cal.date, to = q ? addIso(TODAY_ISO, 365) : addIso(S.cal.date, 90);
    let occs = calOccs(from, to), tasks = calTasks(from, to);
    if (q) { occs = occs.filter(o => [o.ev.title, o.ev.desc, o.ev.loc].some(v => v && v.toLowerCase().includes(s))); tasks = tasks.filter(x => x.t.text.toLowerCase().includes(s)); }
    const byDay = {};
    occs.forEach(o => { const d = o.date < from ? from : o.date; (byDay[d] = byDay[d] || []).push(o); });
    tasks.forEach(x => (byDay[x.date] = byDay[x.date] || []).push(x));
    const when = o => o.ev.allDay ? "All day" : o.end !== o.date ? fmtT(o.ev.start) + " →" : `${fmtT(o.ev.start)} – ${fmtT(o.ev.end)}`;
    const row = it => it.t ? `<div class="cal-srow" data-task="${it.t.id}"><span class="cal-stime">ToDo</span>${it.t.done ? doneMark(13) : ic("circle", 13, "var(--text-tertiary)")}<span class="cal-stt${it.t.done ? " done" : ""}">${esc(it.t.text)}</span></div>`
      : `<div class="cal-srow${dimCls(it)}" data-occ="${it.key}" style="--c:${evColor(it.ev)}"><span class="cal-stime">${when(it)}</span><i class="cal-dot"></i><span class="cal-stt">${evIcon(it.ev) ? evMark(it.ev, 12) + " " : ""}${evTitle(it.ev)}</span>${it.ev.loc ? `<span class="cal-sloc">${esc(it.ev.loc)}</span>` : ""}</div>`;
    const body = Object.keys(byDay).sort().map(k => { const d = fromIso(k); return `<div class="cal-sday${k === TODAY_ISO ? " today" : ""}"><button class="cal-sdate" data-a="cal-open:${k}"><span class="dn">${d.getDate()}</span><span class="label-mono">${MONTHS[d.getMonth()]}, ${WEEKDAYS[(d.getDay() + 6) % 7]}${d.getFullYear() !== TODAY.getFullYear() ? " " + d.getFullYear() : ""}</span></button><div class="cal-sitems">${byDay[k].map(row).join("")}</div></div>`; }).join("");
    return `<div class="scroll"><div class="cal-sched">${q ? `<div class="cal-sres label-mono">${occs.length + tasks.length} ${occs.length + tasks.length === 1 ? "result" : "results"} for “${esc(q)}”</div>` : ""}${body || emptyState(q ? "calendar-search" : "calendar", q ? "No matching events" : "Nothing planned", q ? "Titles, places and descriptions are searched." : "Nothing in the next 90 days. Press C to create an event.")}</div></div>`;
  }
  function calInsights() {
    const f = weekStartOf(fromIso(S.cal.date)), from = iso(f), to = iso(addD(f, 6));
    const occs = calOccs(from, to).filter(o => !isBar(o) && !evLocked(o.ev) && o.ev.rsvp !== "no");
    const h = list => list.reduce((s, o) => s + (o.ev.end - o.ev.start) / 60, 0), total = h(occs), meet = h(occs.filter(o => (o.ev.guests && o.ev.guests.length) || o.ev.org));
    const rows = D.calendars.filter(c => !c.other && !c.hidden).map(c => ({ c, v: h(occs.filter(o => o.ev.cal === c.id)) })), max = Math.max(1, ...rows.map(r => r.v));
    return `<div class="cal-sec"><div class="cal-sec-h label-mono">Time insights</div>
      <div class="cal-ins-big">${fmtH(total)}h<small>in events · ${fmtShort(from)} – ${fmtShort(to)}</small></div>
      <div class="cal-ins-sub">${fmtH(meet)}h with guests · ${fmtH(total - meet)}h on your own</div>
      ${rows.map(r => `<div class="cal-ins-row"><i class="cal-dot" style="--c:${calCol(r.c)}"></i><span class="lbl">${esc(r.c.name)}</span><span class="cal-ins-track"><span style="width:${r.v / max * 100}%;background:${calCol(r.c)}"></span></span><span class="mono">${fmtH(r.v)}h</span></div>`).join("")}</div>`;
  }
  // ToDos to plan: open ToDos without a time block; drag one into the calendar to give it one
  const planned = t => D.events.some(e => e.todo === t.id);
  const fmtDur = m => m < 1 ? Math.round(m * 60) + "s" : m < 59.5 ? Math.round(m) + "m" : fmtH(m / 60) + "h";
  const DUR_OPTS = [15, 30, 45, 60, 90, 120, 180, 240];
  function calTodoList() {
    const open = store.get("calTodos", true), list = D.todos.filter(t => !t.done && !planned(t) && calShows(t.folder));
    const row = t => `<div class="cal-todo" data-sched="${t.id}" data-a="cal-tdmenu:${t.id}" title="Drag into the calendar · click to set the duration">${ic("circle", 13, "var(--text-tertiary)")}<span class="lbl">${esc(t.text)}</span>${t.dur ? `<span class="mono">${fmtDur(t.dur)}</span>` : ""}</div>`;
    return `<div class="cal-sec"><button class="cal-sec-h label-mono cal-fold${open ? " open" : ""}" data-a="cal-todos-fold" aria-expanded="${open}"><span>ToDos to plan${list.length ? " · " + list.length : ""}</span>${ic("chevron-down", 13)}</button>
      ${open ? list.map(row).join("") || `<div class="cal-tdempty">Every open ToDo has a time in the calendar.</div>` : ""}</div>`;
  }
  // first free slot of that length on a day, from the start of the working day
  function firstFree(date, dur) {
    const busy = calOccs(date, date, true).filter(o => !isBar(o) && o.ev.rsvp !== "no" && o.ev.busy !== "free");
    for (let s = CP().workStart; s + dur <= 1440; s += 15) if (!busy.some(o => o.ev.start < s + dur && o.ev.end > s)) return s;
    return CP().workStart;
  }
  function scheduleTodo(id, date, start, dur) {
    const t = todo(id); if (!t) return;
    const snap = calSnap(), s = start == null ? firstFree(date, dur) : start;
    t.dur = t.dur || dur;
    D.events.push({ id: uid("e"), title: t.text, todo: t.id, cal: defCal(), date, start: s, end: Math.min(1440, s + dur), reminders: CP().reminder ? [CP().reminder] : [], guests: [], exdates: [] });
    closeCalPop(true); render(); undoToast(`Planned ${fmtShort(date)}, ${fmtT(s)} – ${fmtT(Math.min(1440, s + dur))}`, snap);
  }
  // dropped without a duration: ask how long it takes (presets or hours typed in)
  function askDuration(id, date, start) {
    const t = todo(id); if (!t) return;
    S.cal.pend = { id, date, start };
    if (calPop) { calPop.remove(); calPop = null; }
    S.cal.ghost = start == null ? { date, end: date, allDay: true, title: t.text } : { date, start, end: Math.min(1440, start + 60), title: t.text };
    render();
    const el = document.querySelector(".cal-main .ghost") || document.querySelector(".cal-main");
    openCalPop(el, `<div class="cp-acts"><span class="cp-dayt">How long will it take?</span><button class="ib" data-a="cal-popx" title="Close  Esc">${ic("x", 15)}</button></div>
      <div class="cp-sub cd-what">${esc(t.text)} · ${fmtLong(date)}${start == null ? "" : ", " + fmtT(start)}</div>
      <div class="cd-opts">${DUR_OPTS.map(m => `<button class="btn sm" data-a="cal-tdur:${m}">${fmtDur(m)}</button>`).join("")}</div>
      <div class="cd-custom"><input class="input ce-num" id="cd-h" inputmode="decimal" placeholder="1.5" autocomplete="off"><span>hours</span><span style="flex:1"></span><button class="btn sm primary" data-a="cal-tdur:custom">Plan</button></div>`, "dur");
    calPop.querySelector("#cd-h").focus();
  }
  function calSide() {
    const m = fromIso(S.cal.mini || S.cal.date); m.setDate(1);
    const sel = new Set(["day", "week", "4day"].includes(S.cal.view) ? calCols().map(iso) : [S.cal.date]);
    const P = CP(), hid = new Set(P.hideFolders), roots = kids(null);
    const frow = f => { const on = !hid.has(f.id), col = FOLDER_COLORS[f.color || ""] || "var(--text-secondary)";
      return `<div class="cal-crow"><button class="cal-ck${on ? " on" : ""}" data-a="cal-fvis:${f.id}" style="--c:${col}" role="checkbox" aria-checked="${on}" title="${on ? "Hide" : "Show"} ${esc(f.name)}">${ic("check", 11)}</button><span class="lbl" data-a="cal-fvis:${f.id}">${esc(f.name)}</span><button class="ib sm" data-a="cal-fonly:${f.id}" title="Show only ${esc(f.name)}">${ic("eye", 14)}</button></div>`; };
    return `<aside class="cal-side">
      <button class="btn cal-create" data-a="cal-create">${ic("plus", 16)}Create${ic("chevron-down", 13, "var(--text-tertiary)")}</button>
      <div class="cal-mini"><div class="cal-mini-h"><span>${MONTHS_LONG[m.getMonth()]} ${m.getFullYear()}</span><button class="ib sm" data-a="cal-mini:-1" title="Previous month">${ic("chevron-left", 14)}</button><button class="ib sm" data-a="cal-mini:1" title="Next month">${ic("chevron-right", 14)}</button></div>${miniGrid(m, { sel })}</div>
      <div class="cal-sec"><div class="cal-sec-h label-mono">My folders</div>
        ${roots.map(frow).join("") || `<div class="cal-tdempty">No folders in this space yet.</div>`}
        <div class="cal-crow cal-loose"><span class="lbl" data-a="cal-loose">No folder</span><button class="switch sm${P.loose ? " on" : ""}" data-a="cal-loose" role="switch" aria-checked="${P.loose}" aria-label="Show things with no folder"></button></div></div>
      ${calTodoList()}
      ${calInsights()}
    </aside>`;
  }
  function viewCalendar() {
    const v = S.cal.view, q = S.cal.q.trim();
    const main = q ? calScheduleView(q) : v === "month" ? calMonthView() : v === "year" ? calYearView() : v === "schedule" ? calScheduleView("") : calWeekView();
    return header("Calendar", { lead: ic("calendar", 16, "var(--text-secondary)"),
      mid: `<button class="ib cal-side-btn${S.cal.side ? " on" : ""}" data-a="cal-side" title="Mini calendar and folders">${ic("calendar-days")}</button><button class="btn sm cal-today" data-a="cal-today" title="Today  T">Today</button><button class="ib" data-a="cal-step:-1" title="Previous  K">${ic("chevron-left")}</button><button class="ib" data-a="cal-step:1" title="Next  J">${ic("chevron-right")}</button><span class="cal-range">${calLabel()}</span>`,
      actions: `<label class="cal-search">${ic("search", 14)}<input id="cal-q" placeholder="Search events" value="${esc(S.cal.q)}" autocomplete="off">${S.cal.q ? `<button class="ib sm" data-a="cal-q-clear" title="Clear search">${ic("x", 13)}</button>` : ""}</label>
        <button class="btn sm" data-a="cal-viewmenu">${CAL_VIEWS.find(x => x[0] === v)[1]}${ic("chevron-down", 13, "var(--text-tertiary)")}</button>
        <button class="ib" data-a="cal-settings" title="Calendar settings">${ic("settings")}</button>
        <button class="ib" data-a="cal-more" title="More">${ic("ellipsis")}</button>` }) +
      `<div class="cal-page${S.cal.side ? " side-on" : ""}"><div class="cal-main" data-view="${v}">${main}</div>${calSide()}</div>`;
  }
  // after a render: scroll the time grid to the start of the working day when the view or range was just opened
  function calAfterRender() {
    const tg = document.getElementById("cal-tg");
    if (tg && S.cal.scroll) tg.scrollTop = Math.max(0, CP().workStart / 60 - .5) * HOUR;
    if (S.route === "pin/calendar") S.cal.scroll = false;
  }

  /* popovers: event details, ToDo details, quick create, "more" list of a day */
  let calPop = null;
  function closeCalPop(silent) {
    if (calPop) { calPop.remove(); calPop = null; }
    if (S.cal.ghost) { S.cal.ghost = null; if (!silent) render(); }
  }
  function openCalPop(anchor, html, cls = "") {
    if (calPop) calPop.remove();
    calPop = document.createElement("div"); calPop.className = "cal-pop " + cls; calPop.innerHTML = html;
    document.body.appendChild(calPop);
    const r = anchor.getBoundingClientRect(), w = calPop.offsetWidth, h = calPop.offsetHeight;
    let x = r.right + 10, y = Math.min(Math.max(8, r.top), innerHeight - h - 8);
    if (x + w > innerWidth - 8) x = r.left - w - 10;
    if (x < 8) { x = Math.max(8, Math.min(r.left, innerWidth - w - 8)); y = r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6; }
    calPop.style.left = x + "px"; calPop.style.top = y + "px";
  }
  function occPopHtml(o) {
    const ev = o.ev, c = calOf(ev.cal), locked = evLocked(ev), org = ev.org || D.me;
    const row = (icon, body) => `<div class="cp-row">${icon[0] === "<" ? icon : ic(icon, 15, "var(--text-tertiary)")}<div>${body}</div></div>`;
    const people = (ev.guests && ev.guests.length) || ev.org ? [{ name: org, org: true, rsvp: "yes" }].concat(ev.org ? [{ name: D.me, rsvp: ev.rsvp }] : [], (ev.guests || []).filter(g => g.name !== org && g.name !== D.me)) : [];
    const count = ["yes", "maybe", "no"].map(k => [people.filter(p => p.rsvp === k).length, k]).filter(x => x[0]).map(([n, k]) => n + " " + k).concat(people.some(p => !p.rsvp) ? [people.filter(p => !p.rsvp).length + " awaiting"] : []).join(", ");
    const rsvpIc = r => r === "yes" ? ic("check", 12, "var(--success)") : r === "no" ? ic("x", 12, "var(--danger)") : ic("circle-help", 12, "var(--text-tertiary)");
    return `<div class="cp-acts">${locked ? "" : `<button class="ib" data-a="cal-edit:${o.key}" title="Edit event  E">${ic("pencil", 15)}</button><button class="ib" data-a="cal-del:${o.key}" title="Delete event  Del">${ic("trash-2", 15)}</button><button class="ib" data-a="cal-omenu:${o.key}" title="Options">${ic("ellipsis", 15)}</button>`}<button class="ib" data-a="cal-popx" title="Close  Esc">${ic("x", 15)}</button></div>
      <div class="cp-head"><span class="cp-sw" style="background:${evColor(ev)}"></span><div><div class="cp-t">${evMark(ev, 16)}${evTitle(ev)}</div><div class="cp-sub">${occWhen(o)}</div>${ev.rrule ? `<div class="cp-sub">${ic("repeat", 11)} ${repText(ev.rrule, ev.date)}</div>` : ""}</div></div>
      ${ev.todo && todo(ev.todo) ? row(todo(ev.todo).done ? doneMark(15) : "circle", `<div>Time for a ToDo${todo(ev.todo).done ? " · done" : ""}</div><div class="cp-foot cp-left"><button class="btn sm" data-a="cal-task-done:${ev.todo}">${todo(ev.todo).done ? "Mark as open" : "Mark ToDo complete"}</button><button class="btn sm ghost" data-a="go:pin/todos">Open ToDos</button></div>`) : ""}
      ${ev.meet ? row("video", `<button class="btn sm primary" data-a="cal-join:${esc(ev.meet)}">Join with Chameleon Meet</button><div class="cp-sub mono">${esc(ev.meet)}</div>`) : ""}
      ${ev.loc ? row("map-pin", esc(ev.loc)) : ""}
      ${people.length ? row("users", `<div>${people.length} guests</div><div class="cp-sub">${count}</div><div class="cp-guests">${people.map(p => `<div class="cp-g">${av(p.name, 20)}<span class="cp-gn">${esc(p.name)}${p.org ? ' <span class="cp-sub">· Organizer</span>' : ""}</span>${rsvpIc(p.rsvp)}</div>`).join("")}</div>`) : ""}
      ${ev.desc ? row("align-left", `<div class="cp-desc">${esc(ev.desc)}</div>`) : ""}
      ${ev.reminders && ev.reminders.length ? row("bell", ev.reminders.map(remText).join(", ")) : ""}
      ${row(ev.type === "focus" ? "headphones" : "calendar", `${esc(c ? c.name : "")}${ev.type === "focus" ? " · Focus time" : ""}${ev.busy === "free" ? " · Free" : ""}${ev.vis === "private" ? " · Private" : ev.vis === "public" ? " · Public" : ""}`)}
      ${ev.org && !locked ? `<div class="cp-rsvp"><span>Going?</span>${[["yes", "Yes"], ["no", "No"], ["maybe", "Maybe"]].map(([k, l]) => `<button class="${ev.rsvp === k ? "on" : ""}" data-a="cal-rsvp:${o.key}|${k}">${l}</button>`).join("")}</div>` : ""}`;
  }
  function taskPopHtml(t) {
    const f = folder(t.folder), pr = prio(t.prio);
    return `<div class="cp-acts"><button class="ib" data-a="cal-task-del:${t.id}" title="Move to trash">${ic("trash-2", 15)}</button><button class="ib" data-a="cal-popx" title="Close  Esc">${ic("x", 15)}</button></div>
      <div class="cp-head"><span class="cp-sw task">${t.done ? doneMark(15) : ic("circle", 15)}</span><div><div class="cp-t${t.done ? " done" : ""}">${esc(t.text)}</div><div class="cp-sub">${fmtLong(dueIso(t))} · ToDo</div></div></div>
      ${f ? `<div class="cp-row">${folderIcon(f, 15)}<div>${esc(fpath(f.id).map(p => p.name).join(" / "))}</div></div>` : ""}
      ${pr.id ? `<div class="cp-row">${ic(pr.icon, 15, pr.color)}<div>${pr.name}</div></div>` : ""}
      <div class="cp-foot"><button class="btn sm" data-a="go:pin/todos">Open ToDos</button><button class="btn sm primary" data-a="cal-task-done:${t.id}">${t.done ? "Mark as open" : "Mark complete"}</button></div>`;
  }
  const openOccPop = (el, key) => { const o = occFind(key); if (!o) return; openCalPop(el, occPopHtml(o)); calPop.dataset.key = key; };
  const openTaskPop = (el, id) => { const t = todo(id); if (t) openCalPop(el, taskPopHtml(t)); };
  const CQ_TYPES = [["event", "Event"], ["focus", "Focus time"], ["task", "Task"]];
  function quickHtml() {
    const g = S.cal.ghost, c = calOf(g.cal) || {};
    const when = g.allDay ? (g.end && g.end !== g.date ? `${fmtLong(g.date)} – ${fmtLong(g.end)}` : fmtLong(g.date)) : `${fmtLong(g.date)} · ${fmtT(g.start)} – ${fmtT(g.end)}`;
    return `<div class="cp-acts"><button class="ib" data-a="cal-popx" title="Close  Esc">${ic("x", 15)}</button></div>
      <input id="cq-title" class="cq-title" placeholder="${g.type === "task" ? "Add a ToDo" : "Add title"}" autocomplete="off" value="${esc(g.title || "")}">
      <div class="seg cq-types">${CQ_TYPES.map(([k, l]) => `<button class="${g.type === k ? "on" : ""}" data-a="cq-type:${k}">${l}</button>`).join("")}</div>
      <div class="cp-row">${ic("clock", 15, "var(--text-tertiary)")}<div>${when}</div></div>
      ${g.type === "task" && g.allDay ? "" : `<div class="cp-row">${ic("calendar", 15, "var(--text-tertiary)")}<div><button class="chip" data-a="cq-cal"><i class="cal-dot" style="--c:${calCol(c)}"></i>${esc(c.name || "Calendar")}${ic("chevron-down", 12)}</button></div></div>`}
      <div class="cp-row">${ic("folder", 15, "var(--text-tertiary)")}<div>${folderField(g.folder, "cq-folder")}</div></div>
      <div class="cp-foot"><button class="btn sm ghost" data-a="cq-more">More options</button><button class="btn sm primary" data-a="cq-save">Save</button></div>`;
  }
  // new things in the calendar start in the folder picked last time
  S.cal.folder = folder(store.get("calFolder", null)) ? store.get("calFolder", null) : null;
  function startQuick(g) {
    if (calPop) { calPop.remove(); calPop = null; }
    S.cal.ghost = Object.assign({ cal: defCal(), type: "event", folder: S.cal.folder }, g, g.allDay ? { end: g.end || g.date } : {});
    render();
    const el = document.querySelector(".cal-main .ghost"); if (!el) return;
    openCalPop(el, quickHtml(), "qc"); calPop.querySelector("#cq-title").focus();
  }
  function redrawQuick() {
    const t = calPop && calPop.querySelector("#cq-title"); if (!t) return;
    S.cal.ghost.title = t.value; calPop.innerHTML = quickHtml();
    const n = calPop.querySelector("#cq-title"); n.focus(); n.setSelectionRange(n.value.length, n.value.length);
  }
  const newEvent = (g, title = "") => ({ id: uid("e"), title: title || (g.type === "focus" ? "Focus time" : ""), type: g.type !== "event" ? g.type : undefined, cal: g.cal || defCal(), date: g.date,
    endDate: g.end && g.allDay && g.end !== g.date ? g.end : undefined, allDay: !!g.allDay, start: g.allDay ? undefined : g.start, end: g.allDay ? undefined : g.end,
    reminders: !g.allDay && CP().reminder ? [CP().reminder] : [], guests: [], exdates: [], busy: g.type === "focus" ? "busy" : undefined, folder: g.folder || undefined });
  // a task with a time becomes a ToDo and its time block (shown in the grid); an all-day task is only the ToDo (shown in the all-day row)
  function saveQuick() {
    const g = S.cal.ghost; if (!g) return;
    const title = calPop.querySelector("#cq-title").value.trim(), snap = calSnap(), fid = g.folder || null;
    S.cal.folder = fid; store.set("calFolder", fid);
    if (g.type === "task") {
      const t = { id: uid("t"), text: title || "Untitled ToDo", due: fmtDay(fromIso(g.date)), prio: 0, folder: fid };
      // the folder sits on the ToDo only, so the block doesn't show twice in the folder
      if (!g.allDay) { t.dur = g.end - g.start; D.events.push(Object.assign(newEvent(Object.assign({}, g, { type: "event", folder: null }), t.text), { todo: t.id })); }
      D.todos.unshift(t);
    } else D.events.push(newEvent(g, title));
    if (fid) revealFolder(fid);
    closeCalPop(true); render(); undoToast((g.type === "task" ? (g.allDay ? "ToDo created" : "ToDo planned") : "Event saved") + (fid ? " in " + folderName(fid) : ""), snap);
  }
  // from the Create menu: the full editor at the next hour (a task there gets its time block too)
  function openNew(type = "event") {
    const s = S.cal.date === TODAY_ISO ? Math.min(1380, Math.ceil((nowMin() + 1) / 60) * 60) : 540;
    openEditor(null, newEvent({ type, date: S.cal.date, start: s, end: Math.min(1440, s + CP().duration), allDay: false, folder: S.cal.folder }));
  }

  /* undo: a snapshot of events and ToDos taken before each change */
  let calUndo = null;
  const calSnap = () => JSON.stringify({ events: D.events, todos: D.todos });
  function undoToast(text, snap) {
    calUndo = snap; document.querySelectorAll(".toast").forEach(t => t.remove());
    const t = document.createElement("div"); t.className = "toast"; t.innerHTML = ic("check", 14, "var(--success)") + esc(text) + `<button class="btn sm ghost" data-a="cal-undo">Undo</button>`;
    document.body.appendChild(t); setTimeout(() => t.remove(), 6000);
  }

  /* event editor (full dialog) */
  const MEET = () => "meet.chameleon.app/" + [3, 4, 3].map(n => Array.from({ length: n }, () => "abcdefghijkmnpqrstuvwxyz"[Math.floor(Math.random() * 24)]).join("")).join("-");
  function repKey(r, date) {
    if (!r) return "none";
    if ((r.interval || 1) > 1 || r.count || r.until) return "custom";
    if (r.freq !== "weekly") return r.freq;
    const days = (r.days && r.days.length ? r.days : [fromIso(date).getDay()]).slice().sort();
    return days.join() === "1,2,3,4,5" ? "weekdays" : days.length === 1 && days[0] === fromIso(date).getDay() ? "weekly" : "custom";
  }
  function setRep(v) {
    const d = S.cal.ed.d, dow = fromIso(d.date).getDay();
    S.cal.custom = v === "custom";
    d.rrule = { none: undefined, daily: { freq: "daily", interval: 1 }, weekly: { freq: "weekly", interval: 1, days: [dow] }, weekdays: { freq: "weekly", interval: 1, days: [1, 2, 3, 4, 5] }, monthly: { freq: "monthly", interval: 1 }, yearly: { freq: "yearly", interval: 1 }, custom: d.rrule || { freq: "weekly", interval: 1, days: [dow] } }[v];
  }
  function editorHtml() {
    const d = S.cal.ed.d, isNew = !D.events.some(e => e.id === d.id), c = calOf(d.cal) || {}, day = fromIso(d.date), r = d.rrule;
    const repVal = S.cal.custom && r ? "custom" : repKey(r, d.date);
    const repOpts = [["none", "Does not repeat"], ["daily", "Daily"], ["weekly", "Weekly on " + DAYS_LONG[day.getDay()]], ["weekdays", "Every weekday (Monday to Friday)"], ["monthly", "Monthly on day " + day.getDate()], ["yearly", `Annually on ${day.getDate()} ${MONTHS_LONG[day.getMonth()]}`], ["custom", "Custom…"]];
    const ends = !r ? "never" : r.until ? "on" : r.count ? "after" : "never";
    const custom = repVal === "custom" ? `<div class="ce-custom"><span>Repeat every</span><input class="input ce-num" id="ce-iv" type="number" min="1" value="${r.interval || 1}">
        <select class="input ce-sel" id="ce-freq">${[["daily", "days"], ["weekly", "weeks"], ["monthly", "months"], ["yearly", "years"]].map(([f, l]) => `<option value="${f}"${r.freq === f ? " selected" : ""}>${l}</option>`).join("")}</select>
        ${r.freq === "weekly" ? `<div class="ce-wds">${[1, 2, 3, 4, 5, 6, 0].map(k => `<button class="${(r.days || [day.getDay()]).includes(k) ? "on" : ""}" data-a="ce-wd:${k}" title="${DAYS_LONG[k]}">${DAYS_LONG[k][0]}</button>`).join("")}</div>` : ""}
        <div class="ce-ends"><span>Ends</span><div class="seg">${[["never", "Never"], ["on", "On"], ["after", "After"]].map(([k, l]) => `<button class="${ends === k ? "on" : ""}" data-a="ce-ends:${k}">${l}</button>`).join("")}</div>
        ${ends === "on" ? `<input class="input ce-date" id="ce-until" type="date" value="${r.until}">` : ends === "after" ? `<input class="input ce-num" id="ce-count" type="number" min="1" value="${r.count}"><span>occurrences</span>` : ""}</div></div>` : "";
    const clash = overlaps(d), busyGuest = name => overlaps(d, o => o.ev.org === name || (o.ev.guests || []).some(g => g.name === name)).length > 0;
    const guests = d.guests.map(g => `<span class="chip ce-guest"${busyGuest(g.name) ? ' title="Busy at this time"' : ""}>${av(g.name, 16)}${esc(g.name)}${busyGuest(g.name) ? '<i class="ce-busy"></i>' : ""}<span class="ce-x" data-a="ce-guest-x:${esc(g.name)}" title="Remove">${ic("x", 11)}</span></span>`).join("");
    const rems = (d.reminders || []).map((m, i) => `<div class="ce-rem"><select class="input ce-sel" data-rem="${i}">${REM_OPTS.concat(REM_OPTS.includes(m) ? [] : [m]).map(v => `<option value="${v}"${v === m ? " selected" : ""}>${remText(v)}</option>`).join("")}</select><button class="ib sm" data-a="ce-rem-x:${i}" title="Remove notification">${ic("x", 13)}</button></div>`).join("");
    const field = (icon, body) => `<div class="ce-f">${ic(icon, 16, "var(--text-tertiary)")}<div class="ce-fb">${body}</div></div>`;
    const seg = (act, cur, opts) => `<div class="seg">${opts.map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-a="${act}:${k}">${l}</button>`).join("")}</div>`;
    return `<div class="dialog cal-ed" role="dialog" aria-modal="true">
      <div class="dh"><span class="pill-crumb">${ic("calendar", 13)}Calendar</span><span class="crumb-sep">›</span><span style="font:var(--type-ui);font-weight:600">${d.type === "task" ? "New task" : isNew ? "New event" : "Edit event"}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="db">
        <input class="big" id="ce-title" placeholder="${d.type === "task" ? "Add a ToDo" : "Add title"}" value="${esc(d.title || "")}" autocomplete="off">
        <div class="ce-types">${seg("ce-type", d.type || "event", CQ_TYPES)}</div>
        ${field("clock", `<div class="ce-when"><input class="input ce-date" id="ce-date" type="date" value="${d.date}">${d.allDay ? "" : `<input class="input ce-time" id="ce-start" type="time" step="900" value="${minToInput(d.start)}"><span>–</span>${d.endDate ? `<input class="input ce-date" id="ce-enddate" type="date" value="${d.endDate}">` : ""}<input class="input ce-time" id="ce-end" type="time" step="900" value="${minToInput(d.end)}">`}${d.allDay ? `<span>–</span><input class="input ce-date" id="ce-enddate" type="date" value="${d.endDate || d.date}">` : ""}</div>
          <div class="ce-when"><label class="ce-check"><button class="switch${d.allDay ? " on" : ""}" data-a="ce-allday" role="switch" aria-checked="${!!d.allDay}"></button>All day</label>${d.allDay ? "" : `<label class="ce-check"><button class="switch${d.endDate ? " on" : ""}" data-a="ce-multi" role="switch" aria-checked="${!!d.endDate}"></button>Ends another day</label>`}<span class="mono ce-tz">GMT${tzLabel()}</span></div>
          ${clash.length ? `<div class="ce-hint">${ic("circle-alert", 13)}Overlaps with ${clash.map(o => `${evTitle(o.ev)} (${fmtT(o.ev.start)})`).join(", ")}</div>` : ""}
          <select class="input ce-sel" id="ce-rep">${repOpts.map(([k, l]) => `<option value="${k}"${repVal === k ? " selected" : ""}>${l}</option>`).join("")}</select>${custom}`)}
        ${field("users", `<div class="ce-guests">${guests}<input class="input ce-gin" id="ce-guest" placeholder="Add guests — name or email, then Enter" autocomplete="off"></div>`)}
        ${field("video", d.meet ? `<span class="chip">${ic("video", 13)}<span class="mono">${esc(d.meet)}</span><span class="ce-x" data-a="ce-meet-x" title="Remove">${ic("x", 11)}</span></span>` : `<button class="btn sm" data-a="ce-meet">${ic("video", 13)}Add Chameleon Meet video conferencing</button>`)}
        ${field("map-pin", `<input class="input ce-wide" id="ce-loc" placeholder="Add location" value="${esc(d.loc || "")}" autocomplete="off">`)}
        ${field("bell", `${rems}<button class="btn sm ghost" data-a="ce-rem-add">${ic("plus", 13)}Add notification</button>`)}
        ${field("calendar", `<div class="ce-row"><button class="chip" data-a="ce-cal"><i class="cal-dot" style="--c:${calCol(c)}"></i>${esc(c.name || "Calendar")}${ic("chevron-down", 12)}</button>
          <div class="ce-colors"><button class="fd-color${!d.color ? " on" : ""}" data-a="ce-color:none" title="Calendar colour" style="background:${calCol(c)}"></button><span class="ce-csep"></span>${Object.keys(CAL_COLORS).map(k => `<button class="fd-color${d.color === k ? " on" : ""}" data-a="ce-color:${k}" title="${CAL_COLOR_NAMES[k]}" style="background:${CAL_COLORS[k]}"></button>`).join("")}</div></div>`)}
        ${field("folder", folderField(d.folder, "ce-folder"))}
        ${field("briefcase", `<div class="ce-row">${seg("ce-busy", d.busy || "busy", [["busy", "Busy"], ["free", "Free"]])}<select class="input ce-sel" id="ce-vis">${[["default", "Default visibility"], ["public", "Public"], ["private", "Private"]].map(([k, l]) => `<option value="${k}"${(d.vis || "default") === k ? " selected" : ""}>${l}</option>`).join("")}</select></div>`)}
        ${field("align-left", `<textarea id="ce-desc" class="ce-desc" placeholder="Add description">${esc(d.desc || "")}</textarea>`)}
      </div>
      <div class="df">${isNew ? "" : `<button class="btn danger-btn" data-a="ce-del">${ic("trash-2", 14)}Delete</button>`}<span style="flex:1"></span><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="ce-save">Save ${kbd([MOD, "⏎"])}</button></div></div>`;
  }
  function openEditor(occKey, draft) {
    closeCalPop(true);
    const o = occKey && occFind(occKey); if (!o && !draft) return;
    const d = draft || JSON.parse(JSON.stringify(o.ev));
    if (o && !draft) { const span = d.endDate ? isoDiff(d.date, d.endDate) : 0; d.date = o.date; if (span) d.endDate = addIso(o.date, span); } // edit the clicked occurrence's dates
    if (!d.allDay && d.start == null) { d.start = 540; d.end = 600; }
    d.reminders = d.reminders || []; d.guests = d.guests || [];
    S.cal.ed = { d, occ: o ? occKey : null }; S.cal.custom = false;
    openLayer(editorHtml(), l => l.querySelector("#ce-title").focus());
    render();
  }
  // keep what was typed, then redraw the dialog in place
  function syncEd() {
    if (!layer || !S.cal.ed || !layer.querySelector(".cal-ed")) return;
    const d = S.cal.ed.d, v = id => { const el = layer.querySelector("#" + id); return el ? el.value : null; };
    d.title = v("ce-title") ?? d.title;
    if (v("ce-date")) d.date = v("ce-date");
    if (v("ce-start") != null) { d.start = inputToMin(v("ce-start")); d.end = inputToMin(v("ce-end")) || 1440; }
    if (v("ce-enddate")) d.endDate = v("ce-enddate");
    if (d.endDate && d.endDate < d.date) d.endDate = d.date;
    d.loc = v("ce-loc") ?? d.loc; d.desc = v("ce-desc") ?? d.desc; d.vis = v("ce-vis") || d.vis;
    layer.querySelectorAll("[data-rem]").forEach(s => d.reminders[+s.dataset.rem] = +s.value);
    const r = d.rrule;
    if (r && v("ce-iv")) { r.interval = Math.max(1, +v("ce-iv") || 1); r.freq = v("ce-freq") || r.freq; if (v("ce-until")) r.until = v("ce-until"); if (v("ce-count")) r.count = Math.max(1, +v("ce-count") || 1); }
  }
  function redrawEd() {
    syncEd(); if (!layer || !layer.querySelector(".cal-ed")) return;
    const st = layer.querySelector(".db").scrollTop; layer.innerHTML = editorHtml(); layer.firstElementChild.style.animation = "none"; layer.querySelector(".db").scrollTop = st;
  }
  function addGuest(name) {
    const d = S.cal.ed.d; name = name.trim(); if (!name || name === D.me || d.guests.some(g => g.name.toLowerCase() === name.toLowerCase())) return;
    d.guests.push({ name }); if (!D.people[name]) D.people[name] = "var(--gray-6)"; redrawEd(); const i = layer.querySelector("#ce-guest"); i && i.focus();
  }
  function saveEd() {
    syncEd(); const { d, occ } = S.cal.ed;
    S.cal.folder = d.folder || null; store.set("calFolder", S.cal.folder);
    let taskSnap = null;
    if (d.type === "task") {
      if (d.allDay) { closeLayer(); openTodoDialog({ due: fmtDay(fromIso(d.date)), folder: d.folder || null, name: d.title || "" }); return; }
      // a task at a time: the ToDo plus its time block, which keeps it out of the all-day row
      taskSnap = calSnap(); d.title = (d.title || "").trim() || "Untitled ToDo";
      const t = { id: uid("t"), text: d.title, due: fmtDay(fromIso(d.date)), prio: 0, folder: d.folder || null };
      if (!d.endDate && d.end > d.start) t.dur = d.end - d.start;
      D.todos.unshift(t); delete d.type; delete d.folder; d.todo = t.id; // the folder sits on the ToDo only
      if (t.folder) revealFolder(t.folder);
    }
    if (d.allDay) { delete d.start; delete d.end; if (d.endDate === d.date) delete d.endDate; }
    else { if (d.endDate === d.date) delete d.endDate; if (!d.endDate && d.end <= d.start) d.end = Math.min(1440, d.start + CP().duration); }
    d.title = (d.title || "").trim(); ["loc", "desc", "folder"].forEach(k => { if (!(d[k] || "").trim()) delete d[k]; });
    if (d.folder) revealFolder(d.folder);
    if (d.vis === "default") delete d.vis; if (d.type === "event") delete d.type; if (d.busy === "busy") delete d.busy;
    if (d.rrule && d.rrule.freq !== "weekly") delete d.rrule.days;
    const orig = D.events.find(e => e.id === d.id);
    if (!orig) { const snap = taskSnap || calSnap(); D.events.push(d); return finishEd(taskSnap ? "ToDo planned" : "Event saved", snap); }
    if (orig.rrule && occ) return askScope("Edit recurring event", scope => applyEdit(orig, occ.split("@")[1], d, scope));
    const snap = taskSnap || calSnap(); Object.keys(orig).forEach(k => delete orig[k]); Object.assign(orig, d); finishEd(taskSnap ? "ToDo planned" : "Event saved", snap);
  }
  function finishEd(text, snap) { S.cal.ed = null; closeLayer(); render(); undoToast(text, snap); }
  // apply a changed occurrence `d` of the series `ev` to this occurrence, this and the following ones, or the whole series
  function applyEdit(ev, occDate, d, scope) {
    const snap = calSnap();
    if (scope === "all" || (scope === "following" && occDate === ev.date)) {
      const shift = isoDiff(occDate, d.date), span = d.endDate ? isoDiff(d.date, d.endDate) : 0, start = addIso(ev.date, shift);
      if (shift && d.rrule && d.rrule.freq === "weekly" && d.rrule.days && d.rrule.days.length === 1) d.rrule.days = [fromIso(d.date).getDay()];
      Object.keys(ev).forEach(k => delete ev[k]); Object.assign(ev, d, { date: start, endDate: span ? addIso(start, span) : undefined, exdates: shift ? [] : (d.exdates || []) });
    } else if (scope === "following") {
      ev.rrule = Object.assign({}, ev.rrule, { until: addIso(occDate, -1) });
      const next = Object.assign({}, d, { id: uid("e"), exdates: [] }); if (next.rrule) { next.rrule = Object.assign({}, next.rrule); delete next.rrule.count; }
      D.events.push(next);
    } else { // this event only: it leaves the series as a single event
      ev.exdates = (ev.exdates || []).concat(occDate);
      const one = Object.assign({}, d, { id: uid("e"), of: ev.id }); delete one.rrule; delete one.exdates; D.events.push(one);
    }
    finishEd("Event saved", snap);
  }
  function askScope(title, cb) {
    S.cal.scopeCb = cb;
    openLayer(`<div class="dialog" style="width:min(380px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">${esc(title)}</span></div>
      <div class="db cal-scope">${[["this", "This event"], ["following", "This and following events"], ["all", "All events"]].map(([k, l], i) => `<label><input type="radio" name="scope" value="${k}"${i ? "" : " checked"}>${l}</label>`).join("")}</div>
      <div class="df"><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="cal-scope">OK</button></div></div>`, l => l.querySelector(".btn.primary").focus());
  }
  function delOcc(key) {
    const o = occFind(key); if (!o || evLocked(o.ev)) return;
    closeCalPop(true);
    const ev = o.ev, drop = () => { D.events = D.events.filter(e => e !== ev && e.of !== ev.id); };
    if (!ev.rrule) { const snap = calSnap(); drop(); S.cal.ed = null; closeLayer(); render(); return undoToast("Event deleted", snap); }
    askScope("Delete recurring event", scope => {
      const snap = calSnap();
      if (scope === "all" || (scope === "following" && o.date === ev.date)) drop();
      else if (scope === "following") ev.rrule = Object.assign({}, ev.rrule, { until: addIso(o.date, -1) });
      else ev.exdates = (ev.exdates || []).concat(o.date);
      S.cal.ed = null; render(); undoToast("Event deleted", snap);
    });
  }
  // move / resize from dragging: shift in days and/or new start and end minutes
  function patchOcc(o, p) {
    const ev = o.ev, shift = p.shift != null ? p.shift : isoDiff(o.date, p.day);
    if (!shift && (p.s == null || (p.s === ev.start && p.e === ev.end))) return render();
    const change = d => { d.date = addIso(o.date, shift); if (ev.endDate) d.endDate = addIso(o.end, shift); if (p.s != null) { d.start = p.s; d.end = p.e; } };
    if (!ev.rrule) { const snap = calSnap(); change(ev); render(); return undoToast("Event updated", snap); }
    const d = JSON.parse(JSON.stringify(ev)); change(d);
    render(); askScope("Change recurring event", scope => applyEdit(ev, o.date, d, scope));
  }
  function moveTask(id, day) { const t = todo(id); if (!t) return; const snap = calSnap(); t.due = fmtDay(fromIso(day)); render(); undoToast("ToDo moved to " + fmtShort(day), snap); }
  // the same menu from the "…" in the details popover and from a right-click on an event
  function occMenu(el, key) {
    const o = occFind(key); if (!o || evLocked(o.ev)) return;
    const ev = o.ev, set = (k, v) => { const snap = calSnap(); if (v == null) delete ev[k]; else ev[k] = v; closeCalPop(true); render(); undoToast("Event updated", snap); };
    openMenu(el, [
      { icon: "pencil", label: "Edit", kbd: ["E"], run: () => openEditor(key) },
      { icon: "copy", label: "Duplicate", run: () => { const d = JSON.parse(JSON.stringify(ev)); Object.assign(d, { id: uid("e"), date: o.date, endDate: ev.endDate ? o.end : undefined, exdates: [], title: ev.title }); delete d.of; openEditor(null, d); } },
      { icon: "trash-2", color: "var(--danger)", label: "Delete", kbd: ["Del"], run: () => delOcc(key) },
      { head: "Calendar" }, ...D.calendars.filter(c => !c.readonly).map(c => ({ lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${calCol(c)}"></i></span>`, label: c.name, check: ev.cal === c.id, run: () => set("cal", c.id) })),
      { head: "Colour" }, { lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${calCol(calOf(ev.cal))}"></i></span>`, label: "Calendar colour", check: !ev.color, run: () => set("color", null) },
      ...Object.keys(CAL_COLORS).map(k => ({ lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${CAL_COLORS[k]}"></i></span>`, label: CAL_COLOR_NAMES[k], check: ev.color === k, run: () => set("color", k) })),
    ]);
  }

  /* calendars: create, rename, colour, delete */
  function calDialogHtml() {
    const d = S.cal.cdraft;
    return `<div class="dialog" style="width:min(420px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">${d.id ? "Calendar settings" : "Create new calendar"}</span><span style="flex:1"></span><button class="ib" data-a="close">${ic("x")}</button></div>
      <div class="db"><input class="big" id="cc-name" placeholder="Calendar name" value="${esc(d.name)}" autocomplete="off"${d.readonly ? " disabled" : ""}>
        <div class="label-mono" style="margin:12px 0 8px">Colour</div><div class="fd-colors">${Object.keys(CAL_COLORS).map(k => `<button class="fd-color${d.color === k ? " on" : ""}" data-a="cc-color:${k}" title="${CAL_COLOR_NAMES[k]}" style="background:${CAL_COLORS[k]}"></button>`).join("")}</div></div>
      <div class="df"><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="cc-save">${d.id ? "Save" : "Create calendar"}</button></div></div>`;
  }
  function openCalDialog(id) {
    const c = id ? calOf(id) : { name: "", color: "amber" };
    S.cal.cdraft = { id: id || null, name: c.name, color: c.color, readonly: !!c.readonly };
    openLayer(calDialogHtml(), l => { const n = l.querySelector("#cc-name"); n.focus(); n.select(); });
  }
  function saveCalDialog() {
    const d = S.cal.cdraft, inp = layer.querySelector("#cc-name"), name = inp.value.trim();
    if (!name) { inp.focus(); return; }
    if (d.id) { const c = calOf(d.id); if (!c.readonly) c.name = name; c.color = d.color; toast("Calendar saved"); }
    else { D.calendars.splice(D.calendars.filter(c => !c.other).length, 0, { id: uid("cal"), name, color: d.color }); toast("Calendar created"); }
    S.cal.cdraft = null; closeLayer(); render();
  }

  /* settings dialog */
  function calSettingsHtml() {
    const P = CP(), sw = k => `<button class="switch${P[k] ? " on" : ""}" data-a="calp:${k}" role="switch" aria-checked="${!!P[k]}"></button>`;
    const row = (t, d, ctl) => `<div class="box-row"><div class="l"><b>${t}</b>${d ? `<span>${d}</span>` : ""}</div>${ctl}</div>`;
    const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${P[key] === v ? "on" : ""}" data-a="calp-set:${key}|${v}">${l}</button>`).join("")}</div>`;
    const sel = (id, opts, cur) => `<select class="input ce-sel" id="${id}">${opts.map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>${l}</option>`).join("")}</select>`;
    return `<div class="dialog cal-set" role="dialog" aria-modal="true"><div class="dh"><span style="font:var(--type-heading)">Calendar settings</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div><div class="db">
      <div class="label-mono cal-set-h">View options</div><div class="box">
        ${row("Start of week", "First column in week and month views.", seg("weekStart", [[6, "Sat"], [0, "Sun"], [1, "Mon"]]))}
        ${row("Time format", "", seg("h12", [[false, "13:00"], [true, "1pm"]]))}
        ${row("Show weekends", "Week and month views.", sw("weekends"))}
        ${row("Show week numbers", "Month view and mini calendar.", sw("weekNums"))}
        ${row("Dim past events", "", sw("dimPast"))}
        ${row("Show declined events", "", sw("declined"))}
        ${row("Show completed ToDos", "", sw("doneTasks"))}</div>
      <div class="label-mono cal-set-h">Event settings</div><div class="box">
        ${row("Default duration", "Used when you click a time slot or press C.", sel("calp-dur", [15, 30, 45, 60, 90, 120].map(m => [m, m + " minutes"]), P.duration))}
        ${row("Default notification", "Added to new timed events.", sel("calp-rem", [[0, "None"], [5, "5 minutes before"], [10, "10 minutes before"], [30, "30 minutes before"], [60, "1 hour before"]], P.reminder))}
        ${row("Working hours", "Hours outside are shaded in day and week views.", `<span class="ce-when"><input class="input ce-time" id="calp-ws" type="time" step="1800" value="${minToInput(P.workStart)}"><span>–</span><input class="input ce-time" id="calp-we" type="time" step="1800" value="${minToInput(P.workEnd)}"></span>`)}</div>
      <div class="label-mono cal-set-h">Import and export</div><div class="box">
        ${row("Import", "Add events from an .ics file — Google Calendar, Outlook or Apple Calendar.", `<button class="btn sm" data-a="cal-import">${ic("upload", 13)}Choose file</button>`)}
        ${row("Export", "Download your events as an .ics file.", `<button class="btn sm" data-a="cal-export">${ic("download", 13)}Export</button>`)}</div>
    </div></div>`;
  }
  function redrawSettings() { if (!layer || !layer.querySelector(".cal-set")) return; const st = layer.querySelector(".db").scrollTop; layer.innerHTML = calSettingsHtml(); layer.firstElementChild.style.animation = "none"; layer.querySelector(".db").scrollTop = st; render(); }
  function goToDate() {
    openLayer(`<div class="dialog" style="width:min(340px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">Go to date</span></div>
      <div class="db"><input class="input" id="gd-date" type="date" value="${S.cal.date}" style="width:100%"></div>
      <div class="df"><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="cal-gd">Go</button></div></div>`, l => l.querySelector("#gd-date").focus());
  }

  /* .ics import and export */
  const ICS_DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const icsEsc = s => String(s).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const icsD = s => s.replace(/-/g, "");
  const icsDT = (s, m) => m >= 1440 ? icsDT(addIso(s, 1), m - 1440) : `${icsD(s)}T${String(Math.floor(m / 60)).padStart(2, "0")}${String(m % 60).padStart(2, "0")}00`;
  function calExport() {
    const evs = D.events.filter(ev => !evLocked(ev)), L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Chameleon//Calendar//EN", "CALSCALE:GREGORIAN"];
    evs.forEach(ev => {
      const end = ev.endDate || ev.date, r = ev.rrule;
      L.push("BEGIN:VEVENT", `UID:${ev.id}@chameleon.app`, "SUMMARY:" + icsEsc(ev.title || ""));
      if (ev.allDay) L.push("DTSTART;VALUE=DATE:" + icsD(ev.date), "DTEND;VALUE=DATE:" + icsD(addIso(end, 1)));
      else L.push("DTSTART:" + icsDT(ev.date, ev.start), "DTEND:" + icsDT(end, ev.end));
      if (r) L.push("RRULE:" + [`FREQ=${r.freq.toUpperCase()}`, r.interval > 1 ? "INTERVAL=" + r.interval : "", r.freq === "weekly" && r.days ? "BYDAY=" + r.days.map(k => ICS_DAYS[k]).join(",") : "", r.count ? "COUNT=" + r.count : "", r.until ? `UNTIL=${icsD(r.until)}T235959` : ""].filter(Boolean).join(";"));
      (ev.exdates || []).forEach(x => L.push(ev.allDay ? "EXDATE;VALUE=DATE:" + icsD(x) : "EXDATE:" + icsDT(x, ev.start)));
      if (ev.loc) L.push("LOCATION:" + icsEsc(ev.loc));
      if (ev.desc) L.push("DESCRIPTION:" + icsEsc(ev.desc));
      (ev.reminders || []).forEach(m => L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Reminder", `TRIGGER:-PT${m}M`, "END:VALARM"));
      L.push("END:VEVENT");
    });
    L.push("END:VCALENDAR");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([L.join("\r\n")], { type: "text/calendar" })); a.download = "chameleon-calendar.ics"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast(`Exported ${evs.length} ${evs.length === 1 ? "event" : "events"}`);
  }
  function calImport() {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".ics,text/calendar";
    inp.onchange = () => { const f = inp.files[0]; if (f) f.text().then(importIcs); };
    inp.click();
  }
  function importIcs(txt) {
    const un = s => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1"), snap = calSnap(), cal = defCal();
    const dt = v => { const m = v.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{0,2}(Z)?)?/); if (!m) return null; if (!m[4]) return { date: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
      if (m[6]) { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); return { date: iso(d), min: d.getHours() * 60 + d.getMinutes() }; }
      return { date: `${m[1]}-${m[2]}-${m[3]}`, min: +m[4] * 60 + +m[5] }; };
    let cur = null, alarm = false, n = 0;
    txt.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).forEach(line => {
      const i = line.indexOf(":"); if (i < 0) return;
      const key = line.slice(0, i).split(";")[0].toUpperCase(), val = line.slice(i + 1);
      if (key === "BEGIN" && val === "VEVENT") { cur = { id: uid("e"), title: "", cal, reminders: [], exdates: [] }; return; }
      if (!cur) return;
      if (key === "BEGIN" && val === "VALARM") alarm = true;
      else if (key === "END" && val === "VALARM") alarm = false;
      else if (key === "END" && val === "VEVENT") {
        const e = cur._end; delete cur._end;
        if (cur.date) {
          if (cur.allDay) { if (e && e.allDay && addIso(e.date, -1) > cur.date) cur.endDate = addIso(e.date, -1); }
          else if (e && !e.allDay) { cur.end = e.min; if (e.date !== cur.date) { if (e.min === 0 && isoDiff(cur.date, e.date) === 1) cur.end = 1440; else cur.endDate = e.date; } }
          else cur.end = Math.min(1440, cur.start + 60);
          if (!cur.reminders.length) delete cur.reminders;
          D.events.push(cur); n++;
        }
        cur = null;
      } else if (alarm) { const m = key === "TRIGGER" && val.match(/-P(?:(\d+)W)?(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/); if (m) cur.reminders.push((+m[1] || 0) * 10080 + (+m[2] || 0) * 1440 + (+m[3] || 0) * 60 + (+m[4] || 0)); }
      else if (key === "SUMMARY") cur.title = un(val);
      else if (key === "LOCATION") cur.loc = un(val);
      else if (key === "DESCRIPTION") cur.desc = un(val);
      else if (key === "DTSTART") { const d = dt(val); if (d) { cur.date = d.date; if (d.allDay) cur.allDay = true; else cur.start = d.min; } }
      else if (key === "DTEND") cur._end = dt(val);
      else if (key === "EXDATE") val.split(",").forEach(x => { const d = dt(x); if (d) cur.exdates.push(d.date); });
      else if (key === "RRULE") {
        const p = {}; val.split(";").forEach(kv => { const [k, v] = kv.split("="); p[k] = v; });
        const fr = (p.FREQ || "").toLowerCase();
        if (["daily", "weekly", "monthly", "yearly"].includes(fr)) cur.rrule = { freq: fr, interval: +p.INTERVAL || 1, days: fr === "weekly" && p.BYDAY ? p.BYDAY.split(",").map(x => ICS_DAYS.indexOf(x.slice(-2))).filter(x => x >= 0) : undefined, count: +p.COUNT || undefined, until: p.UNTIL ? (dt(p.UNTIL) || {}).date : undefined };
      }
    });
    closeLayer(); render();
    n ? undoToast(`Imported ${n} ${n === 1 ? "event" : "events"}`, snap) : toast("No events found in that file");
  }

  /* reminders: a notification lands in the inbox when an event of today is about to start */
  function calReminderTick() {
    const now = nowMin(), fired = D.calFired = D.calFired || []; let hit = false;
    calOccs(TODAY_ISO, TODAY_ISO, true).forEach(o => {
      const ev = o.ev; if (ev.allDay || o.date !== TODAY_ISO || ev.rsvp === "no") return;
      (ev.reminders || []).forEach(r => {
        const k = o.key + "|" + r; if (fired.includes(k) || now < ev.start - r || now >= ev.start + 1) return;
        fired.push(k); hit = true;
        D.inbox.unshift({ id: Date.now() + fired.length, kind: "reminder", title: ev.title || "(No title)", body: `Starts at ${fmtT(ev.start)}${ev.loc ? " · " + ev.loc : ""}`, time: "now", unread: true, link: "pin/calendar" });
        toast(`${ev.title || "(No title)"} starts at ${fmtT(ev.start)}`);
      });
    });
    if (!hit) return;
    const a = document.activeElement; if (!layer && !calPop && !(a && /INPUT|TEXTAREA/.test(a.tagName))) render(); else save();
  }
  setInterval(calReminderTick, 30000); setTimeout(calReminderTick, 1500);
  // a new day: reload so every date follows, unless something is being edited
  setInterval(() => { const a = document.activeElement; if (new Date().getDate() !== TODAY.getDate() && !layer && !menuEl && !calPop && !(a && /INPUT|TEXTAREA/.test(a.tagName))) { store.set("data", D); location.reload(); } }, 60000);
  // the inbox follows the clock while nothing is being edited
  setInterval(() => { const a = document.activeElement; if (S.route === "pin/inbox" && !layer && !menuEl && !(a && /INPUT|TEXTAREA/.test(a.tagName))) render(); }, 60000);
  setInterval(() => document.querySelectorAll(".cal-now").forEach(n => n.style.top = nowMin() / 60 * HOUR + "px"), 60000);

  // keyboard shortcuts on the calendar page (Google Calendar's keys); returns true when handled
  function calKey(e) {
    const k = e.key, pk = calPop && calPop.dataset.key, views = { d: "day", w: "week", m: "month", y: "year", s: "schedule", x: "4day" };
    const act = { t: () => calGoto(TODAY_ISO), j: () => calStep(1), n: () => calStep(1), ArrowRight: () => calStep(1), k: () => calStep(-1), p: () => calStep(-1), ArrowLeft: () => calStep(-1), c: () => openCreate({ t: "event", date: S.cal.date, folder: S.cal.folder || null }), g: goToDate, "/": () => { const q = document.getElementById("cal-q"); q && q.focus(); } };
    if (pk && k === "e") openEditor(pk);
    else if (pk && (k === "Delete" || k === "Backspace")) delOcc(pk);
    else if (views[k]) setView(views[k]);
    else if (act[k]) act[k]();
    else return false;
    e.preventDefault(); return true;
  }

  // pointer interactions: drag on empty time to create, drag events to move (also across days), drag the bottom edge to resize;
  // in month view and the all-day row, drag across days to create a multi-day event or drag a chip to another day
  let cdrag = null, calSwallow = 0;
  const snap15 = m => Math.round(m / 15) * 15;
  const yToMin = (col, y) => Math.max(0, Math.min(1440, (y - col.getBoundingClientRect().top) / HOUR * 60));
  const colAt = x => [...document.querySelectorAll(".cal-main .cal-col")].find(c => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });
  const dayAt = (x, y) => [...document.querySelectorAll(".cal-main [data-day]:not(.cal-col)")].find(c => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; });
  document.addEventListener("pointerdown", e => {
    if (e.button !== 0 || S.route !== "pin/calendar") return;
    const st = e.target.closest(".cal-todo[data-sched]");
    if (st) { e.preventDefault(); cdrag = { mode: "todo", id: st.dataset.sched, x0: e.clientX, y0: e.clientY }; return; }
    const main = e.target.closest(".cal-main"), inPop = e.target.closest(".cal-pop"), item = e.target.closest("[data-occ],[data-task]");
    if (item && (main || inPop)) {
      const o = item.dataset.occ && occFind(item.dataset.occ), drag = main && !inPop && /cal-(ev|chip)/.test(item.className) && (item.dataset.task || (o && !evLocked(o.ev)));
      cdrag = { mode: !drag ? "tap" : e.target.classList.contains("cal-rs") ? "resize" : item.classList.contains("cal-ev") ? "move" : "dmove", el: item, o, task: item.dataset.task, x0: e.clientX, y0: e.clientY };
      if (drag) e.preventDefault();
      return;
    }
    if (!main || menuEl || e.target.closest("button,a,input,select")) return;
    if (calPop) { closeCalPop(); calSwallow = Date.now(); return; } // a click next to an open popover only closes it
    const col = e.target.closest(".cal-col"), cell = !col && e.target.closest("[data-day]");
    if (col) { e.preventDefault(); cdrag = { mode: "create", col, day: col.dataset.day, m0: Math.floor(yToMin(col, e.clientY) / 15) * 15, x0: e.clientX, y0: e.clientY }; }
    else if (cell) { e.preventDefault(); cdrag = { mode: "dcreate", day: cell.dataset.day, end: cell.dataset.day, x0: e.clientX, y0: e.clientY }; }
  });
  document.addEventListener("pointermove", e => {
    const d = cdrag; if (!d || d.mode === "tap") return;
    if (!d.moved) { if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) < 5) return; d.moved = true; document.body.classList.add("cal-dragging"); }
    if (d.mode === "todo") { // a ToDo from the side panel: a time slot in day / week, or a whole day (month, all-day row)
      const t = todo(d.id); if (!t) return;
      if (!d.float) { d.float = document.createElement("div"); d.float.className = "cal-float"; d.float.innerHTML = ic("circle", 12) + esc(t.text); document.body.appendChild(d.float); if (S.cal.side) { S.cal.side = false; document.querySelector(".cal-page").classList.remove("side-on"); } }
      d.float.style.left = e.clientX + 12 + "px"; d.float.style.top = e.clientY + 10 + "px";
      document.querySelectorAll(".cal-main .drop-hi,.cal-main .cal-ev.ghost").forEach(x => x.classList.contains("ghost") ? x.remove() : x.classList.remove("drop-hi"));
      const tg = document.getElementById("cal-tg"), r = tg && tg.getBoundingClientRect(), col = r && e.clientY >= r.top && e.clientY < r.bottom && colAt(e.clientX);
      d.col = col || null; d.cell = null;
      if (col) {
        const dur = t.dur || 60; d.s = Math.min(1440 - 15, Math.floor(yToMin(col, e.clientY) / 15) * 15);
        const g = document.createElement("div"); g.className = "cal-ev ghost";
        Object.assign(g.style, { top: d.s / 60 * HOUR + "px", height: Math.min(dur, 1440 - d.s) / 60 * HOUR - 2 + "px", left: "1px", width: "calc(100% - 4px)" });
        g.innerHTML = `<b>${esc(t.text)}</b><span>${fmtT(d.s)}${t.dur ? " – " + fmtT(Math.min(1440, d.s + dur)) : ""}</span>`; col.appendChild(g);
      } else { const cell = dayAt(e.clientX, e.clientY); if (cell) { d.cell = cell.dataset.day; cell.classList.add("drop-hi"); } }
      return;
    }
    if (d.mode === "move" || d.mode === "resize") {
      const ev = d.o.ev, dm = snap15((e.clientY - d.y0) / HOUR * 60), dur = ev.end - ev.start;
      if (d.mode === "resize") { d.s = ev.start; d.e = Math.max(ev.start + 15, Math.min(1440, ev.end + dm)); d.day = d.o.date; }
      else { d.s = Math.max(0, Math.min(1440 - dur, ev.start + dm)); d.e = d.s + dur; const col = colAt(e.clientX); d.day = col ? col.dataset.day : d.o.date; if (col && d.el.parentNode !== col) col.appendChild(d.el); }
      Object.assign(d.el.style, { top: d.s / 60 * HOUR + "px", height: Math.max(d.e - d.s, 20) / 60 * HOUR - 2 + "px", left: "1px", width: "calc(100% - 4px)" });
      d.el.classList.add("dragging"); const t = d.el.querySelector("span"); if (t) t.textContent = `${fmtT(d.s)} – ${fmtT(d.e)}`;
    } else if (d.mode === "create") {
      const m = yToMin(d.col, e.clientY); d.s = Math.min(d.m0, Math.floor(m / 15) * 15); d.e = Math.max(d.m0 + 15, Math.ceil(m / 15) * 15);
      let g = d.col.querySelector(".cal-ev.ghost"); if (!g) { g = document.createElement("div"); g.className = "cal-ev ghost"; d.col.appendChild(g); }
      Object.assign(g.style, { top: d.s / 60 * HOUR + "px", height: (d.e - d.s) / 60 * HOUR - 2 + "px", left: "1px", width: "calc(100% - 4px)" });
      g.innerHTML = `<b>(No title)</b><span>${fmtT(d.s)} – ${fmtT(d.e)}</span>`;
    } else {
      const cell = dayAt(e.clientX, e.clientY); if (!cell) return;
      if (d.mode === "dmove") { d.target = cell.dataset.day; d.el.classList.add("drag-src"); }
      else d.end = cell.dataset.day;
      const [a, b] = d.mode === "dmove" ? [d.target, d.target] : [d.day, d.end].sort();
      document.querySelectorAll(".cal-main [data-day]:not(.cal-col)").forEach(x => x.classList.toggle("drop-hi", x.dataset.day >= a && x.dataset.day <= b));
    }
  });
  document.addEventListener("pointerup", () => {
    const d = cdrag; if (!d) return;
    cdrag = null; document.body.classList.remove("cal-dragging"); calSwallow = Date.now();
    if (d.mode === "todo") {
      if (d.float) d.float.remove();
      if (!d.moved) { calSwallow = 0; return; } // a plain click opens the duration menu
      document.querySelectorAll(".cal-main .drop-hi,.cal-main .cal-ev.ghost").forEach(x => x.classList.contains("ghost") ? x.remove() : x.classList.remove("drop-hi"));
      const t = todo(d.id), day = d.col ? d.col.dataset.day : d.cell, start = d.col ? d.s : null;
      if (!t || !day) return;
      return t.dur ? scheduleTodo(d.id, day, start, t.dur) : askDuration(d.id, day, start);
    }
    if (!d.moved) {
      if (d.mode === "create") { const s = Math.floor(d.m0 / 30) * 30; return startQuick({ date: d.day, start: s, end: Math.min(1440, s + CP().duration) }); }
      if (d.mode === "dcreate") return startQuick({ date: d.day, allDay: true });
      if (d.task) return openTaskPop(d.el, d.task);
      if (d.o) return openOccPop(d.el, d.o.key);
      return;
    }
    if (d.mode === "create") return startQuick({ date: d.day, start: d.s, end: d.e });
    if (d.mode === "dcreate") { const [a, b] = [d.day, d.end].sort(); return startQuick({ date: a, end: b, allDay: true }); }
    if (d.mode === "dmove") return !d.target ? render() : d.task ? moveTask(d.task, d.target) : patchOcc(d.o, { shift: isoDiff(d.o.date, d.target) });
    patchOcc(d.o, { day: d.day, s: d.s, e: d.e });
  });
  // the click that ends a press on the calendar was already handled on pointerup
  document.addEventListener("click", e => { if (Date.now() - calSwallow < 400 && e.target.closest(".cal-page,.cal-pop")) { calSwallow = 0; e.stopPropagation(); } }, true);
  document.addEventListener("contextmenu", e => {
    const el = e.target.closest(".cal-main [data-occ]"); if (!el) return;
    e.preventDefault(); occMenu({ getBoundingClientRect: () => ({ left: e.clientX, top: e.clientY, bottom: e.clientY }) }, el.dataset.occ);
  });
  document.addEventListener("input", e => {
    if (e.target.id !== "cal-q") return;
    const pos = e.target.selectionStart; S.cal.q = e.target.value; render();
    const q = document.getElementById("cal-q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
  });
  document.addEventListener("change", e => {
    const id = e.target.id, ed = S.cal.ed && S.cal.ed.d;
    if (ed && id === "ce-rep") { syncEd(); setRep(e.target.value); redrawEd(); }
    else if (ed && id === "ce-freq") { syncEd(); if (ed.rrule.freq === "weekly" && !ed.rrule.days) ed.rrule.days = [fromIso(ed.date).getDay()]; redrawEd(); }
    else if (ed && id === "ce-start") { const dur = ed.end - ed.start; syncEd(); ed.end = Math.min(1440, ed.start + dur); redrawEd(); }
    else if (ed && id === "ce-date") { const span = ed.endDate ? isoDiff(ed.date, ed.endDate) : 0; syncEd(); if (span) ed.endDate = addIso(ed.date, span); if (ed.rrule && repKey(ed.rrule, ed.date) === "custom" && !S.cal.custom && ed.rrule.days && ed.rrule.days.length === 1) ed.rrule.days = [fromIso(ed.date).getDay()]; redrawEd(); }
    else if (ed && (id === "ce-end" || id === "ce-enddate")) redrawEd();
    else if (id === "sp-name") { const sp = spaceById(e.target.dataset.sp), v = e.target.value.trim(); if (sp && v && v !== sp.name) { sp.name = v; render(); toast("Space renamed"); } else if (sp) e.target.value = sp.name; }
    else if (id === "calp-dur" || id === "calp-rem") { CP()[id === "calp-dur" ? "duration" : "reminder"] = +e.target.value; save(); }
    else if (id === "calp-ws" || id === "calp-we") { CP()[id === "calp-ws" ? "workStart" : "workEnd"] = inputToMin(e.target.value); render(); }
  });

  const CAL_A = {
    "cal-today": () => calGoto(TODAY_ISO),
    "cal-step": (v) => calStep(+v),
    "cal-open": (v) => calGoto(v, "day"),
    "cal-goto": (v) => calGoto(v),
    "cal-month": (v) => calGoto(v, "month"),
    "cal-mini": (v) => { const m = fromIso(S.cal.mini || S.cal.date); S.cal.mini = iso(new Date(m.getFullYear(), m.getMonth() + +v, 1)); render(); },
    "cal-q-clear": () => { S.cal.q = ""; render(); },
    "cal-side": () => { S.cal.side = !S.cal.side; render(); },
    "cal-todos-fold": () => { store.set("calTodos", !store.get("calTodos", true)); render(); },
    "cal-tdmenu": (v, el) => { const t = todo(v); if (!t) return;
      openMenu(el, [{ head: "Duration" }, ...DUR_OPTS.map(m => ({ icon: "timer", label: fmtDur(m), check: t.dur === m, run: () => { t.dur = m; render(); } })), "-", { icon: "timer-off", label: "No duration", check: !t.dur, run: () => { delete t.dur; render(); } }]); },
    "cal-tdur": (v) => { const p = S.cal.pend; if (!p) return;
      const m = v === "custom" ? Math.round((parseFloat((calPop.querySelector("#cd-h").value || "").replace(",", ".")) || 0) * 4) * 15 : +v;
      if (!m) { calPop.querySelector("#cd-h").focus(); return; }
      S.cal.pend = null; scheduleTodo(p.id, p.date, p.start, Math.min(m, 1440)); },
    "cal-viewmenu": (v, el) => { const P = CP(), tog = k => () => { P[k] = !P[k]; render(); };
      openMenu(el, CAL_VIEWS.map(([k, l, key, icon]) => ({ icon, label: l, check: S.cal.view === k && !S.cal.q, kbd: [key], run: () => setView(k) }))
        .concat(["-", { icon: "calendar-days", label: "Show weekends", check: P.weekends, run: tog("weekends") }, { icon: "calendar-off", label: "Show declined events", check: P.declined, run: tog("declined") }, { icon: "circle-check", label: "Show completed ToDos", check: P.doneTasks, run: tog("doneTasks") }])); },
    "cal-more": (v, el) => openMenu(el, [
      { icon: "calendar-search", label: "Go to date", kbd: ["G"], run: goToDate },
      { icon: "settings", label: "Settings", run: () => A["cal-settings"]() }, "-",
      { icon: "upload", label: "Import .ics", run: calImport },
      { icon: "download", label: "Export .ics", run: calExport }, "-",
      { icon: "keyboard", label: "Keyboard shortcuts", run: openShortcuts }]),
    "cal-settings": () => openLayer(calSettingsHtml()),
    "calp": (k) => { CP()[k] = !CP()[k]; redrawSettings(); },
    "calp-set": (v) => { const [k, x] = v.split("|"); CP()[k] = x === "true" ? true : x === "false" ? false : +x; redrawSettings(); },
    "cal-import": () => calImport(),
    "cal-export": () => calExport(),
    "cal-gd": () => { const v = layer.querySelector("#gd-date").value; closeLayer(); if (v) { S.cal.scroll = true; calGoto(v); } },
    "cal-create": (v, el) => openMenu(el, [{ icon: "calendar-plus", label: "Event", kbd: ["C"], run: () => openCreate({ t: "event", date: S.cal.date, folder: S.cal.folder || null }) }, { icon: "headphones", label: "Focus time", run: () => openNew("focus") }, { icon: "circle", label: "Task (ToDo)", run: () => openNew("task") }]),
    "cal-vis": (v) => { const c = calOf(v); c.hidden = !c.hidden; render(); },
    "cal-tasks": () => { CP().tasksHidden = !CP().tasksHidden; render(); },
    "cal-fvis": v => { const h = CP().hideFolders, i = h.indexOf(v); if (i < 0) h.push(v); else h.splice(i, 1); render(); },
    // Show only: that folder alone (nothing without a folder); again on the only one shows everything
    "cal-fonly": v => { const P = CP(), others = scoped(() => kids(null).map(f => f.id)).filter(id => id !== v);
      const only = !P.loose && !P.hideFolders.includes(v) && others.every(id => P.hideFolders.includes(id));
      if (only) { P.hideFolders = []; P.loose = true; } else { P.hideFolders = P.hideFolders.filter(id => id !== v && !others.includes(id)).concat(others); P.loose = false; }
      render(); },
    "cal-loose": () => { CP().loose = !CP().loose; render(); },
    "cal-add": () => openCalDialog(null),
    "cal-cmenu": (v, el) => { const c = calOf(v), own = D.calendars.filter(x => !x.other);
      openMenu(el, [
        { icon: "eye", label: "Display this only", run: () => { D.calendars.forEach(x => x.hidden = x.id !== v); CP().tasksHidden = true; render(); } },
        { icon: c.hidden ? "eye" : "eye-off", label: c.hidden ? "Show" : "Hide", run: () => A["cal-vis"](v) },
        { icon: "settings-2", label: "Settings…", run: () => openCalDialog(v) },
        { head: "Colour" }, ...Object.keys(CAL_COLORS).map(k => ({ lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${CAL_COLORS[k]}"></i></span>`, label: CAL_COLOR_NAMES[k], check: c.color === k, run: () => { c.color = k; render(); } })),
        ...(c.readonly ? [] : ["-", { icon: "trash-2", color: "var(--danger)", label: "Delete calendar…", run: () => {
          if (own.length < 2) return toast("Keep at least one calendar");
          const n = D.events.filter(e => e.cal === v).length;
          confirmDelete("Delete calendar?", `“${c.name}”${n ? ` and its ${n} ${n === 1 ? "event" : "events"}` : ""} will be removed. This can’t be undone.`, () => { D.calendars = D.calendars.filter(x => x.id !== v); D.events = D.events.filter(e => e.cal !== v); render(); toast("Calendar deleted"); });
        } }])]); },
    "cc-color": (v) => { S.cal.cdraft.name = layer.querySelector("#cc-name").value; S.cal.cdraft.color = v; layer.innerHTML = calDialogHtml(); layer.firstElementChild.style.animation = "none"; },
    "cc-save": () => saveCalDialog(),
    "cal-daypop": (v, el) => { const occs = calOccs(v, v), tasks = calTasks(v, v);
      openCalPop(el, `<div class="cp-acts"><span class="cp-dayt">${fmtLong(v)}</span><button class="ib" data-a="cal-open:${v}" title="Open day">${ic("calendar-1", 15)}</button><button class="ib" data-a="cal-popx" title="Close  Esc">${ic("x", 15)}</button></div><div class="cp-day">${occs.map(o => occChip(o, "", isBar(o))).join("")}${tasks.map(x => taskChip(x.t)).join("")}</div>`, "day"); },
    "cal-popx": () => closeCalPop(),
    "cal-edit": (v) => openEditor(v),
    "cal-del": (v) => delOcc(v),
    "cal-omenu": (v, el) => occMenu(el, v),
    "cal-join": (v) => toast("Opening " + v + " (prototype)"),
    "cal-rsvp": (v) => { const [key, k] = v.split("|"), o = occFind(key); if (!o) return; o.ev.rsvp = k; render(); if (calPop) calPop.innerHTML = occPopHtml(o); toast({ yes: "You're going", no: "Declined", maybe: "Maybe" }[k]); },
    "cal-task-done": (v) => { const t = todo(v); if (!t) return; t.done = !t.done; closeCalPop(true); render(); toast(t.done ? "ToDo completed" : "ToDo reopened"); },
    "cal-task-del": (v) => { closeCalPop(true); trashItem("todo", v); render(); },
    "cal-undo": (v, el) => { if (!calUndo) return; Object.assign(D, JSON.parse(calUndo)); calUndo = null; el.closest(".toast").remove(); closeCalPop(true); render(); toast("Undone"); },
    "cal-scope": () => { const v = layer.querySelector("input[name=scope]:checked").value, cb = S.cal.scopeCb; S.cal.scopeCb = null; closeLayer(); if (cb) cb(v); },
    "cq-type": (v) => { S.cal.ghost.type = v; redrawQuick(); },
    "cq-folder": (v, el) => folderPicker(el, S.cal.ghost.folder || null, fid => { S.cal.ghost.folder = fid; redrawQuick(); }),
    "cq-cal": (v, el) => openMenu(el, D.calendars.filter(c => !c.readonly).map(c => ({ lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${calCol(c)}"></i></span>`, label: c.name, check: S.cal.ghost.cal === c.id, run: () => { S.cal.ghost.cal = c.id; redrawQuick(); } }))),
    "cq-save": () => saveQuick(),
    "cq-more": () => { const g = S.cal.ghost, title = calPop.querySelector("#cq-title").value.trim(); openEditor(null, newEvent(g, title)); },
    "ce-save": () => saveEd(),
    "ce-del": () => { const { d, occ } = S.cal.ed; delOcc(occ || d.id + "@" + d.date); },
    "ce-type": (v) => { syncEd(); const d = S.cal.ed.d; d.type = v; if (v === "focus" && !d.title) d.title = "Focus time"; redrawEd(); },
    "ce-allday": () => { syncEd(); const d = S.cal.ed.d; d.allDay = !d.allDay; delete d.endDate; if (!d.allDay && d.start == null) { d.start = 540; d.end = 540 + CP().duration; } redrawEd(); },
    "ce-multi": () => { syncEd(); const d = S.cal.ed.d; if (d.endDate) delete d.endDate; else d.endDate = addIso(d.date, 1); redrawEd(); },
    "ce-wd": (v) => { syncEd(); const r = S.cal.ed.d.rrule, k = +v; r.days = r.days || [fromIso(S.cal.ed.d.date).getDay()]; r.days = r.days.includes(k) ? (r.days.length > 1 ? r.days.filter(x => x !== k) : r.days) : r.days.concat(k); redrawEd(); },
    "ce-ends": (v) => { syncEd(); const r = S.cal.ed.d.rrule; delete r.until; delete r.count; if (v === "on") r.until = addIso(S.cal.ed.d.date, 90); if (v === "after") r.count = 10; redrawEd(); },
    "ce-guest-x": (v) => { syncEd(); S.cal.ed.d.guests = S.cal.ed.d.guests.filter(g => g.name !== v); redrawEd(); },
    "ce-meet": () => { syncEd(); S.cal.ed.d.meet = MEET(); redrawEd(); },
    "ce-meet-x": () => { syncEd(); delete S.cal.ed.d.meet; redrawEd(); },
    "ce-rem-add": () => { syncEd(); const d = S.cal.ed.d; d.reminders.push(d.allDay ? 1440 : CP().reminder || 10); redrawEd(); },
    "ce-rem-x": (v) => { syncEd(); S.cal.ed.d.reminders.splice(+v, 1); redrawEd(); },
    "ce-cal": (v, el) => { syncEd(); openMenu(el, D.calendars.filter(c => !c.readonly).map(c => ({ lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${calCol(c)}"></i></span>`, label: c.name, check: S.cal.ed.d.cal === c.id, run: () => { S.cal.ed.d.cal = c.id; redrawEd(); } }))); },
    "ce-color": (v) => { syncEd(); if (v === "none") delete S.cal.ed.d.color; else S.cal.ed.d.color = v; redrawEd(); },
    "ce-busy": (v) => { syncEd(); S.cal.ed.d.busy = v; redrawEd(); },
    "ce-folder": (v, el) => { syncEd(); folderPicker(el, S.cal.ed.d.folder || null, fid => { S.cal.ed.d.folder = fid; redrawEd(); }); },
  };

  // goals moved onto boards: every space with goals gets a board "Goals" with Now, Next and Later, each goal in its old column
  function initBoards() {
    D.boards = [];
    D.spaces.forEach(sp => {
      const gs = D.horizons.filter(g => g.space === sp.id); if (!gs.length) return;
      const b = newBoard("goals", sp.id);
      gs.forEach(g => b.cards.push({ id: uid("bk"), col: b.cols[Math.max(0, GOAL_HS.findIndex(c => c.id === g.h))].id, t: "goal", ref: g.id }));
    });
    D.horizons.forEach(g => { delete g.h; });
    D.trash.forEach(e => { if (e.type === "goal") delete e.item.h; });
  }

  /* ---------- render ---------- */
  function render() {
    spaceSync(); syncDone();
    document.documentElement.setAttribute("data-theme", S.theme);
    if (!D.boards) { initBoards(); spaceSync(); }
    const rm = routeMod(S.route); if (rm && S.space && !modOn(S.space, rm)) S.route = "pin/inbox";
    // Start is a page of its own over the full width: no rail, no sidebar; settings and every page in a space have both
    const parts = S.route.split("/"), start = !S.space && parts[0] !== "settings", prod = parts[0] === "settings" ? "settings" : start ? "start" : areaNow();
    const view = { start: viewStart, pin: viewPinned, folder: p => viewFolder(p[1]), plan: viewPlan, work: viewWork, wiki: viewWiki, files: viewFiles, ai: viewAI, settings: viewSettings }[parts[0]] || viewWork;
    const scrollEl = root.querySelector(".content .scroll"), keep = scrollEl ? scrollEl.scrollTop : 0, sameRoute = root.dataset.route === S.route;
    const oldSb = root.querySelector(".sidebar"), sbKeep = oldSb && oldSb.dataset.prod === prod ? oldSb.scrollTop : 0;
    const folds = {}; root.querySelectorAll("[data-fold]").forEach(el => folds[el.dataset.fold] = el.classList.contains("open") || el.classList.contains("closed"));
    root.innerHTML = scoped(() => `<div class="app${start ? " no-rail" : ""}${S.asst.open ? " with-asst" : ""}">${topbar(start)}${start ? "" : rail(prod)}<div class="frame">${start ? "" : `<aside class="sidebar${S.collapsed ? " collapsed" + (sbPeek ? " peek is-held" : "") : ""}" data-prod="${prod}">${prod === "settings" ? sidebarSettings() : sidebarArea(prod)}</aside>${S.collapsed ? "" : `<div class="sb-resize" title="Drag to resize · double-click for the default width" aria-hidden="true"></div>`}`}<main class="content">${view(parts)}</main>${panelHtml()}</div>${S.asst.open ? assistant() : ""}</div>`);
    root.dataset.route = S.route;
    root.querySelectorAll("[data-fold]").forEach(el => {
      const cls = el.classList.contains("tree") ? "open" : "closed", now = el.classList.contains(cls), was = folds[el.dataset.fold];
      if (was === undefined || was === now) return;
      el.classList.add("no-anim"); el.classList.toggle(cls, was); void el.offsetHeight; // start from the old state…
      el.classList.remove("no-anim"); el.classList.toggle(cls, now); // …and animate to the new one
    });
    if (sbKeep) root.querySelector(".sidebar").scrollTop = sbKeep;
    if (sameRoute) { const s = root.querySelector(".content .scroll"); if (s) s.scrollTop = keep; }
    calAfterRender(); tlAfterRender(); ibxAfterRender();
    const stk = !sameRoute && root.querySelector(".sticky-card.sel"); if (stk) stk.scrollIntoView({ block: "nearest" });
    const log = document.getElementById("chatlog"); if (log) log.scrollTop = log.scrollHeight;
    const alog = document.getElementById("asstlog"); if (alog) alog.scrollTop = alog.scrollHeight;
    store.set("route", S.route); store.set("theme", S.theme); store.set("prod", S.curProd); store.set("openFolders", [...S.openFolders]);
    store.set("space", S.space); store.set("lastSpace", S.lastSpace); store.set("spaceAt", S.spaceAt); store.set("lastRoutes", S.lastRoutes);
    save();
  }
  function go(route) {
    if (!route) return;
    if (/^plan\/(horizons|goals)/.test(route)) route = "plan/boards"; // Horizons became Goals, Goals became Boards, and stickies are notes now
    if (route === "settings/spaces") route = "settings/space/" + (S.space || lastSpaceId()); // each space has its own settings page now
    if (/^plan\/time\/(entries|week)$/.test(route)) route = "plan/time/sessions"; // Entries and Week became one page
    if (route === "plan/time") route = "plan/time/" + (S.tmTab === "reports" ? "reports" : "sessions"); // Time tracking opens on its last tab
    if (route.startsWith("plan/time/")) { S.tmTab = route.split("/")[2]; store.set("tmTab", S.tmTab); }
    if (route === "plan/analytics") route = "start"; // Analytics became the weekly review on Start
    const p = route.split("/")[0];
    // the space of the page: Start is above all spaces, a folder or an element opens in its own space, settings and the
    // Inbox, Calendar and ToDos keep the current one (on Start they cover every space), any other page needs a space
    if (p === "start") S.space = null;
    else if (p !== "settings") { const sp = routeSpace(route); if (sp) S.space = sp; else if (!S.space && p !== "pin") S.space = lastSpaceId(); }
    if (S.space) S.lastSpace = S.space;
    const rm = routeMod(route); if (rm && S.space && !modOn(S.space, rm)) return go("pin/inbox");
    const pg = pageOf(route);
    if (p === "settings") { if (S.curProd !== "settings") S.prodBack = S.curProd; S.curProd = "settings"; S.lastRoute.settings = route; }
    else if (S.curProd === "settings") S.curProd = S.prodBack || "plan"; // leaving settings brings back the area from before
    if (pg && !D.nav.pinned.includes(pg.k)) { S.curProd = pg.area; S.lastRoute[pg.area] = route; } // a pinned page keeps the area you are in
    if (pg && pg.kids && route !== pg.r) S.openFolders.add("x-" + pg.k); // a sub-page shows inside its page
    if (S.space && p !== "settings") S.spaceAt[S.space] = route;
    if (p === "folder") { revealFolder(route.split("/")[1]); if (route !== S.route) S.ftab = "list"; }
    // leaving Notes / Canvas collapses their sidebar branch (caret or a click on the row reopens it)
    let closed = false;
    PAGES.filter(x => x.kids).forEach(x => { const id = "x-" + x.k; if (S.openFolders.has(id) && !(route + "/").startsWith(x.r + "/")) { S.openFolders.delete(id); closed = true; } });
    if (closed) store.set("openFolders", [...S.openFolders]);
    if (route === "pin/calendar" && S.route !== route) S.cal.scroll = true;
    if (route !== S.route) { // Files: back and forward, and coming back out of a folder selects it
      if (fxRoute(S.route) && fxRoute(route)) { if (!S.fnav) { S.fback = S.fback.concat(S.route).slice(-50); S.ffwd = []; } S.fsel = S.route.startsWith("folder/") ? "folder:" + S.route.split("/")[1] : null; }
      else S.fsel = null;
      S.frename = null;
    }
    if (route !== S.route) S.panel = null;
    S.route = route; closeMenu(); closeCalPop(true); render();
    if (route === "ai/new") setTimeout(() => { const p = document.getElementById("prompt"); p && p.focus(); });
  }

  /* ---------- menus ---------- */
  let menuEl = null, menuItems = [];
  /* ---------- the pinned sidebar's width: drag its edge, double-click it for the default ---------- */
  const SB_MIN = 180, SB_MAX = 420, sbWidth = w => { if (w) document.documentElement.style.setProperty("--w-sidebar", w + "px"); else document.documentElement.style.removeProperty("--w-sidebar"); };
  sbWidth(store.get("sbW", 0));
  document.addEventListener("pointerdown", e => {
    const h = e.button === 0 && e.target.closest && e.target.closest(".sb-resize"), sb = h && document.querySelector(".sidebar"); if (!sb) return;
    e.preventDefault(); try { h.setPointerCapture(e.pointerId); } catch (_) { /* the document still hears the moves */ } document.body.classList.add("is-sb-resizing");
    const left = sb.getBoundingClientRect().left; let w = 0;
    const move = ev => { w = Math.round(Math.min(SB_MAX, Math.max(SB_MIN, ev.clientX - left))); sbWidth(w); };
    const up = () => { document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up); void sb.offsetWidth; /* the last width is drawn before the slide comes back */ document.body.classList.remove("is-sb-resizing"); if (w) store.set("sbW", w); };
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  });
  document.addEventListener("dblclick", e => { if (e.target.closest && e.target.closest(".sb-resize")) { sbWidth(0); store.set("sbW", 0); } });
  /* ---------- a collapsed sidebar peeks out from the rail ---------- */
  // on the rail it comes out after a short pause (a pointer just passing by does not open it); it stays while the pointer is on the rail,
  // the sidebar, or a menu or dialog opened from it, and slides away a moment after the pointer reaches the page
  let sbPeek = false, sbPeekT = 0;
  const SB_IN = 70, SB_OUT = 60, sbMouse = e => e.pointerType === "mouse" || e.pointerType === "pen"; // a mouse, not a finger
  function sbPeekShow() {
    clearTimeout(sbPeekT); if (sbPeek || !S.collapsed) return;
    sbPeekT = setTimeout(() => { const el = document.querySelector(".sidebar"); if (!el || !S.collapsed) return; sbPeek = true; el.style.transition = ""; el.classList.remove("peek-out", "is-held"); el.classList.add("peek"); }, SB_IN);
  }
  function sbPeekHide(wait = SB_OUT) {
    clearTimeout(sbPeekT); if (!sbPeek) return;
    sbPeekT = setTimeout(() => {
      if (menuEl || layer) return; // still choosing something from it
      const el = document.querySelector(".sidebar"); sbPeek = false; if (!el) return;
      el.classList.remove("is-held"); el.classList.add("peek-out");
      // back to plain collapsed without the width sliding (it only floated over the page)
      setTimeout(() => { if (sbPeek) return; el.style.transition = "none"; el.classList.remove("peek", "peek-out"); void el.offsetWidth; el.style.transition = ""; }, 130);
    }, wait);
  }
  {
    document.addEventListener("pointerover", e => {
      const t = e.target; if (!sbMouse(e) || !t.closest) return;
      if (t.closest(".rail")) return sbPeekShow();
      if (t.closest(".sidebar.peek, .menu, .scrim")) return clearTimeout(sbPeekT);
      sbPeekHide();
    });
    document.addEventListener("pointerout", e => { if (sbMouse(e) && !e.relatedTarget) sbPeekHide(); }); // the pointer left the window
  }
  function openMenu(anchor, items) {
    closeMenu();
    menuItems = items;
    menuEl = document.createElement("div");
    menuEl.className = "menu";
    menuEl.innerHTML = items.map((it, n) => it === "-" ? '<div class="msep"></div>' : it.head ? `<div class="mh label-mono">${esc(it.head)}</div>` : `<div class="mi" data-mi="${n}">${it.lead || (it.icon ? ic(it.icon, 15, it.color) : "")}<span>${esc(it.label)}</span>${it.check ? `<span class="ck">${ic("check", 14)}</span>` : it.kbd ? `<span style="margin-left:auto;display:flex;gap:3px">${kbd(it.kbd)}</span>` : ""}</div>`).join("");
    document.body.appendChild(menuEl);
    const r = anchor.getBoundingClientRect(), mw = menuEl.offsetWidth, mh = menuEl.offsetHeight;
    menuEl.style.left = Math.max(8, Math.min(r.left, innerWidth - mw - 8)) + "px";
    menuEl.style.top = (r.bottom + 4 + mh > innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + "px";
  }
  let menuClosedAt = 0;
  function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; menuClosedAt = Date.now(); } document.querySelectorAll(".asst-mode.on").forEach(b => b.classList.remove("on")); }

  function toast(text) {
    document.querySelectorAll(".toast").forEach(t => t.remove());
    const t = document.createElement("div"); t.className = "toast"; t.innerHTML = ic("check", 14, "var(--success)") + esc(text);
    document.body.appendChild(t); setTimeout(() => t.remove(), 2200);
  }

  /* ---------- dialogs ---------- */
  let layer = null;
  function closeLayer() { if (layer) { layer.remove(); layer = null; } }
  function openLayer(html, onMount) {
    closeLayer(); closeMenu(); closeCalPop(true);
    layer = document.createElement("div"); layer.className = "scrim"; layer.innerHTML = html;
    layer.addEventListener("mousedown", e => { if (e.target === layer) closeLayer(); });
    document.body.appendChild(layer); onMount && onMount(layer);
  }

  const fmtDay = d => String(d.getDate()).padStart(2, "0") + " " + MONTHS[d.getMonth()];
  const plusDays = n => { const d = new Date(TODAY); d.setDate(d.getDate() + n); return fmtDay(d); };
  /* "New": the one way to make something (key C). Space and folder come filled in from where you are; the type is picked with a
     click or Alt + 1 to 8, and each type asks only for what it needs */
  const NEW_TYPES = [["todo", "circle", "ToDo"], ["event", "calendar", "Event"], ["note", "file-text", "Note"], ["sticky", "sticky-note", "Sticky"], ["goal", "goal", "Goal"], ["deck", "gallery-vertical-end", "Deck"], ["canvas", "layout-dashboard", "Canvas"], ["file", "upload", "File"], ["folder", "folder", "Folder"]];
  const newTypes = sp => NEW_TYPES.filter(([t]) => !TYPE_MOD[t] || modOn(sp, TYPE_MOD[t]));
  const NEW_PH = { todo: "What needs to be done?", event: "Event title", note: "Note title", goal: "What do you want to reach?", deck: "Deck name", canvas: "Canvas name (optional)", folder: "Folder name" };
  // what "New" makes by default on this page
  const ctxType = () => { const r = S.route; return r.startsWith("work/notes") ? "note" : r.startsWith("work/stickies") ? "sticky" : r.startsWith("work/canvas") ? "canvas" : r === "pin/calendar" ? "event" : r.startsWith("wiki/flashcards") ? "deck" : r.startsWith("files") ? "file" : "todo"; };
  function openCreate(preset = {}) {
    const fid = "folder" in preset ? preset.folder || null : ctxFolder(), hour = Math.min(1380, Math.ceil((nowMin() + 1) / 60) * 60);
    S.draft = Object.assign({ t: ctxType(), name: "", space: S.space || lastSpaceId(), due: null, dur: null, prio: 0, more: false, date: TODAY_ISO, start: minToInput(hour), evdur: CP().duration, body: "", color: "amber", conf: "idea", target: "", cards: "" }, preset, { folder: fid });
    if (fid && folder(fid)) S.draft.space = folder(fid).space || S.draft.space;
    const need = TYPE_MOD[S.draft.t]; // a type whose module is off here: on Start the first space that has it, else a ToDo
    const onBoard = S.route.match(/^plan\/boards\/([^/]+)/), bd = onBoard && board(onBoard[1]); // "New" on a board page puts it on that board
    if (!("board" in preset) && bd && bd.cols.length) S.draft.board = { b: bd.id, c: bd.cols[0].id };
    if (need && !modOn(S.draft.space, need)) { const alt = !S.space && !fid && D.spaces.find(sp => sp.mods.includes(need)); if (alt) S.draft.space = alt.id; else S.draft.t = "todo"; }
    openLayer(createHtml(), focusCreate);
  }
  const focusCreate = l => { const i = l.querySelector("#dtitle") || l.querySelector(".nd-sticky"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } else { const b = l.querySelector('[data-a="create"]'); b && b.focus(); } };
  function createCrumb() {
    const d = S.draft, f = folder(d.folder), sp = spaceById(d.space);
    const spc = D.spaces.length > 1 ? (S.space ? `<span class="nd-c">${sp ? spaceTile(sp, 14) + esc(sp.name) : ""}</span>` : `<button class="nd-c pick" data-a="nd-space" title="Space">${sp ? spaceTile(sp, 14) + esc(sp.name) : "Space"}${ic("chevron-down", 12, "var(--text-tertiary)")}</button>`) + `<span class="crumb-sep">›</span>` : "";
    return spc + `<button class="nd-c pick" data-a="d-folder" title="${d.t === "folder" ? "Inside folder" : "Folder"}">${f ? folderIcon(f, 13) + esc(f.name) : ic("folder", 13, "var(--text-tertiary)") + (d.t === "folder" ? "Top level" : "No folder")}${ic("chevron-down", 12, "var(--text-tertiary)")}</button>`;
  }
  function createBody() {
    const d = S.draft, pr = prio(d.prio);
    const chip = (act, icon, text, set, color) => `<span class="chip${set ? "" : " is-empty"}" data-a="${act}">${ic(icon, 13, color)}${text}</span>`;
    const at = modOn(d.space, "boards") && draftBoard(d), bchip = at || d.t === "goal" && modOn(d.space, "boards") ? chip("nd-board", "square-kanban", esc(boardLabel(at)), !!at) : "";
    if (d.t === "todo") return `<div class="nd-chips">${bchip}${chip("d-due", "calendar", d.due || "Due date", d.due)}${chip("d-dur", "timer", d.dur ? fmtDur(d.dur) : "Duration", d.dur)}${chip("d-prio", pr.icon, pr.id ? pr.name : "Priority", pr.id, pr.color)}</div>`;
    if (d.t === "event") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<div class="nd-chips"><input class="input nd-in" id="nd-date" type="date" value="${d.date}" aria-label="Day"><input class="input nd-in" id="nd-start" type="time" step="300" value="${d.start}" aria-label="Start time">${chip("nd-evdur", "timer", fmtDur(d.evdur), true)}</div><p class="nd-note">Leave the time empty for an all-day event.</p>`;
    if (d.t === "note") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<textarea id="nd-body" class="fd-desc nd-text" rows="4" placeholder="Write something… (optional)">${esc(d.body)}</textarea>`;
    if (d.t === "goal") { const st = goalSt(d); return `<div class="nd-chips">${bchip}${chip("nd-conf", st[2], st[1], d.conf !== "idea", GOAL_C[d.conf])}<label class="nd-lbl nd-sep" for="nd-target">${ic("target", 13)}Target</label><input class="input nd-in" id="nd-target" type="date" value="${d.target}" title="Target date (optional)"></div>`; }
    if (d.t === "sticky") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<textarea id="nd-body" class="fd-desc nd-text nd-sticky" rows="4" placeholder="Write a sticky…" style="--c:${stkCol(d)[0]};--b:${stkCol(d)[1]}">${esc(d.body)}</textarea>
      <div class="nd-chips nd-stcs" role="radiogroup" aria-label="Colour">${Object.keys(STICKY_COLORS).map(k => `<button class="nd-stc${(d.color || "amber") === k ? " on" : ""}" data-a="nd-set:color|${k}" title="${k[0].toUpperCase() + k.slice(1)}" role="radio" aria-checked="${(d.color || "amber") === k}" style="--b:${STICKY_COLORS[k][1]}"></button>`).join("")}</div>`;
    if (d.t === "deck") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<textarea id="nd-cards" class="fd-desc nd-text" rows="5" placeholder="One card per line: question | answer">${esc(d.cards)}</textarea>`;
    if (d.t === "canvas") return `<p class="nd-note">A free-form board for cards. It opens right after.</p>`;
    if (d.t === "file") return `<p class="nd-note">Pick one or more files from your computer${d.folder ? " for " + esc(folderName(d.folder)) : ""}.</p>`;
    if (d.t === "folder") return !modOn(d.space, "projects") ? "" : `<div class="nd-chips"><label class="nd-lbl" for="nd-target">${ic("target", 13)}Target date</label><input class="input nd-in" id="nd-target" type="date" value="${d.target}"></div><p class="nd-note">Optional: a folder with a target date is a project, with a countdown and its progress.</p>`;
    return "";
  }
  function createHtml() {
    const d = S.draft, types = newTypes(d.space); if (!types.some(x => x[0] === d.t)) d.t = "todo";
    const T = types.find(x => x[0] === d.t), file = d.t === "file", what = d.t === "todo" ? "ToDo" : T[2].toLowerCase();
    return `<div class="dialog nd" role="dialog" aria-modal="true" aria-label="New">
      <div class="dh"><span class="nd-crumb">${createCrumb()}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="nd-types" role="radiogroup" aria-label="Type">${types.map(([t, icon, label], n) => `<button class="nd-type${d.t === t ? " on" : ""}" role="radio" aria-checked="${d.t === t}" data-a="nd-type:${t}" title="${label}  ·  Alt ${n + 1}">${ic(icon, 14)}${label}</button>`).join("")}</div>
      <div class="db">${file || d.t === "sticky" ? "" : `<input class="big" id="dtitle" placeholder="${NEW_PH[d.t]}" autocomplete="off" value="${esc(d.name)}">`}${createBody()}</div>
      <div class="df">${d.t === "event" ? `<button class="btn sm" data-a="nd-evmore">More options…</button>` : ""}${d.t === "todo" ? `<span class="nd-more"><button class="switch${d.more ? " on" : ""}" data-a="d-more" role="switch" aria-checked="${!!d.more}"></button>Create more</span>` : ""}<span style="flex:1"></span>
        <button class="btn primary" data-a="create">${file ? "Choose files…" : "Create " + what + " " + kbd([MOD, "⏎"])}</button></div></div>`;
  }
  function syncCreate() {
    const d = S.draft, v = id => { const el = layer && layer.querySelector("#" + id); return el ? el.value : null; };
    d.name = v("dtitle") ?? d.name; d.date = v("nd-date") ?? d.date; d.start = v("nd-start") ?? d.start; d.body = v("nd-body") ?? d.body; d.target = v("nd-target") ?? d.target; d.cards = v("nd-cards") ?? d.cards;
  }
  // redraw after a change, keeping the field that had the focus
  function refreshDraftChips() {
    if (!layer || !S.draft || !layer.querySelector(".nd")) return;
    syncCreate(); const was = document.activeElement && layer.contains(document.activeElement) && document.activeElement.id;
    layer.innerHTML = createHtml(); layer.firstElementChild.style.animation = "none";
    const el = was && layer.querySelector("#" + was);
    if (el) { el.focus(); if (el.type === "text") el.setSelectionRange(el.value.length, el.value.length); } else focusCreate(layer);
  }
  const setCreateType = t => { if (!S.draft) return; syncCreate(); S.draft.t = t; refreshDraftChips(); };
  function submitCreate() {
    syncCreate();
    const d = S.draft, name = (d.name || "").trim(), fid = d.folder || null, sp = fid ? (folder(fid) || {}).space : d.space, title = layer.querySelector("#dtitle");
    const put = x => { if (!fid && sp) x.space = sp; if (fid) revealFolder(fid); return x; };
    const at = modOn(sp, "boards") ? draftBoard(Object.assign({}, d, { space: sp })) : null, onBoard = (t, id) => { if (at && ["todo", "event", "note", "sticky", "goal", "deck", "file"].includes(t)) putOnBoard(at, t, id, sp); };
    const done = () => { S.draft = null; closeLayer(); };
    if (d.t === "file") { done(); return pickFiles(fid, ids => ids.forEach(id => { const f = find("file", id); if (f) { put(f); onBoard("file", id); } })); }
    if (d.t === "sticky") {
      const text = (d.body || "").trim(); if (!text) { const b = layer.querySelector("#nd-body"); b && b.focus(); return; }
      const x = put({ id: uid("s"), text, color: d.color || "amber", updated: "now", folder: fid }); D.stickies.unshift(x); onBoard("sticky", x.id);
      done(); render(); return toast("Sticky created" + (fid ? " in " + folderName(fid) : ""));
    }
    if (!name && d.t !== "canvas") { title && title.focus(); return; }
    if (d.t === "todo") {
      const t = put({ id: uid("t"), text: name, due: d.due || undefined, dur: d.dur || undefined, prio: d.prio || 0, folder: fid }); D.todos.unshift(t); onBoard("todo", t.id);
      toast("ToDo created" + (fid ? " in " + folderName(fid) : ""));
      if (d.more) { d.name = ""; render(); if (title) { title.value = ""; title.focus(); } return; }
    } else if (d.t === "event") {
      const s = d.start ? inputToMin(d.start) : null, all = s == null;
      const ev = newEvent({ type: "event", date: d.date || TODAY_ISO, start: all ? 0 : s, end: all ? 0 : Math.min(1440, s + (d.evdur || CP().duration)), allDay: all }, name);
      if (all) { delete ev.start; delete ev.end; }
      if (fid) ev.folder = fid;
      D.events.push(put(ev)); onBoard("event", ev.id); toast("Event created");
    } else if (d.t === "note") {
      const id = uid("n"); D.notes.unshift(put({ id, title: name, body: (d.body || "").trim(), labels: [], updated: "now", folder: fid }));
      onBoard("note", id); done(); if (at) { render(); return toast("Note created"); } S.openFolders.add("x-notes"); return go("work/notes/" + id);
    } else if (d.t === "canvas") {
      const id = uid("b"); D.canvases.push(put({ id, name: name || "Untitled canvas", items: [], updated: "now", folder: fid }));
      done(); S.openFolders.add("x-canvas"); return go("work/canvas/" + id);
    } else if (d.t === "goal") {
      const g = put({ id: uid("g"), title: name, conf: d.conf || "idea", steps: [], folder: fid });
      if (d.target) g.target = d.target;
      D.horizons.push(g); onBoard("goal", g.id); toast(at ? "Goal created on " + boardLabel(at).replace("New board ", "") : "Goal created");
    } else if (d.t === "deck") {
      const cards = (d.cards || "").split("\n").map(s => s.split("|").map(p => p.trim())).filter(([q, a]) => q && a).map(([q, a]) => ({ q, a }));
      if (!cards.length) { const c = layer.querySelector("#nd-cards"), fromTitle = document.activeElement === title; c && c.focus(); if (!fromTitle) toast("Add at least one card: question | answer"); return; }
      const k = put({ id: uid("d"), name, last: "now", folder: fid, cards, sessions: [], sr: { on: false, every: 2, next: addIso(TODAY_ISO, 2) } }); D.decks.unshift(k); onBoard("deck", k.id); toast("Deck created");
    } else if (d.t === "folder") {
      const proj = d.target && modOn(sp, "projects");
      const f = { id: uid("f"), name, parent: fid, icon: proj ? "folder-kanban" : "folder", color: "", desc: "" };
      if (!fid && sp) f.space = sp;
      if (proj) f.project = { target: fmtDay(fromIso(d.target)), start: TODAY_ISO };
      D.folders.push(f); done(); revealFolder(f.id); toast(f.project ? "Project created" : "Folder created");
      return go("folder/" + f.id);
    }
    done(); render();
  }
  // a ToDo from anywhere (the calendar's all-day task, the palette): "New" with ToDo picked
  const openTodoDialog = (preset = {}) => openCreate(Object.assign({ t: "todo" }, preset));

  /* folder picker: the whole tree, indented; disabled ids (a folder itself and its children) are left out */
  // in a space: its own folders; on Start: every space's, each under its name
  function folderPicker(el, cur, onPick, exclude = []) {
    const skip = new Set(exclude), rows = [], heads = !S.space && D.spaces.length > 1;
    const walk = (list, depth) => list.forEach(f => { if (skip.has(f.id)) return; rows.push({ lead: `<span style="display:inline-flex;align-items:center;margin-left:${Math.min(depth, 6) * 14}px">${folderIcon(f, 15)}</span>`, label: f.name, check: cur === f.id, run: () => onPick(f.id) }); walk(kids(f.id), depth + 1); });
    (S.space ? [S.space] : D.spaces.map(s => s.id)).forEach(sp => { const top = roots(sp).filter(f => !skip.has(f.id)); if (heads && top.length) rows.push({ head: spaceById(sp).name }); walk(top, 0); });
    openMenu(el, [{ icon: "folder-x", label: "No folder", check: !cur, run: () => onPick(null) }, "-"].concat(rows.length ? rows : [{ icon: "folder", label: "No folders yet" }]));
  }
  // move any element into a folder (or out of all folders)
  function moveItem(t, id, fid) {
    const x = find(t, id); if (!x || (x.folder || null) === fid) return;
    x.folder = fid; if ("updated" in x) x.updated = "now";
    if (fid) revealFolder(fid);
    render(); toast(fid ? "Moved to " + folderName(fid) : "Removed from folder");
  }
  // move a folder under another one (never into itself or its own subfolders)
  function moveFolder(id, pid) {
    const f = folder(id); if (!f || id === pid || subtreeIds(id).includes(pid) || (f.parent || null) === pid) return false;
    f.parent = pid; if (pid) revealFolder(pid);
    render(); toast(pid ? "Moved into " + folderName(pid) : "Moved to the top level"); return true;
  }
  // trash: elements leave their list and wait in D.trash until restored or purged
  function trashItem(t, id) {
    const list = TYPES[t].list(), n = list.findIndex(x => x.id === id); if (n < 0) return;
    const [x] = list.splice(n, 1);
    D.trash.unshift({ type: t, item: x, at: "now" });
    if (t === "chat" && S.asst.chatId === id) S.asst.chatId = null;
    toast(TYPES[t].label + " moved to trash");
  }
  function restoreTrash(n) {
    const e = D.trash[n]; if (!e) return;
    D.trash.splice(n, 1);
    if (e.item.folder && !folder(e.item.folder)) e.item.folder = null;
    TYPES[e.type].list().unshift(e.item);
    toast(TYPES[e.type].name(e.item) + " restored");
  }
  // the same "…" / right-click menu for every element
  function itemMenu(el, t, id) {
    const x = find(t, id); if (!x) return;
    const T = TYPES[t];
    openMenu(el, [
      ...(t === "todo" ? todoMenuItems(el, x) : [{ icon: T.icon(x), label: "Open", run: () => openItem(t, id) }]),
      { icon: "folder-input", label: "Move to folder…", run: () => folderPicker(el, x.folder || null, fid => moveItem(t, id, fid)) },
      ...(D.spaces.length > 1 ? [{ icon: "layers", label: "Move to space…", run: () => spacePicker(el, x.space, sp => moveToSpace(t, id, sp)) }] : []),
      { icon: "star", color: x.starred ? "var(--hl)" : "", label: x.starred ? "Unstar" : "Star", run: () => { x.starred = !x.starred; render(); } },
      ...(t === "todo" ? [{ icon: x.done ? "circle" : "circle-check", label: x.done ? "Mark as open" : "Mark as done", run: () => { x.done = !x.done; render(); } }] : []),
      ...(t === "deck" ? [{ icon: "repeat", label: "Review schedule  ·  " + srLabel(x) + "…", run: () => deckSrMenu(el, x) }] : []),
      "-",
      { icon: "trash-2", color: "var(--danger)", label: "Move to trash", run: () => { const here = S.route === T.route(x) && T.fam === "content"; trashItem(t, id); here ? go(t === "note" ? "work/notes" : t === "sticky" ? "work/stickies" : t === "canvas" ? "work/canvas" : t === "chat" ? "ai/new" : t === "file" ? "files/trash" : S.lastRoute[S.curProd] || "pin/inbox") : render(); } },
    ]);
  }
  // a ToDo's fields one at a time, as menus: the row menu and the details panel share them
  const todoSet = (x, k, v) => { if (v == null) delete x[k]; else x[k] = v; render(); };
  const todoDueMenu = (el, x) => openMenu(el, [["Today", 0], ["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]].map(([l, n]) => ({ icon: "calendar", label: l + "  ·  " + plusDays(n), check: x.due === plusDays(n), run: () => todoSet(x, "due", plusDays(n)) })).concat(["-", { icon: "calendar-x", label: "No date", check: !x.due, run: () => todoSet(x, "due", null) }]));
  const todoDurMenu = (el, x) => openMenu(el, DUR_OPTS.map(m => ({ icon: "timer", label: fmtDur(m), check: x.dur === m, run: () => todoSet(x, "dur", m) })).concat(["-", { icon: "timer-off", label: "No duration", check: !x.dur, run: () => todoSet(x, "dur", null) }]));
  const todoPrioMenu = (el, x) => openMenu(el, D.priorities.map(p => ({ icon: p.icon, color: p.color, label: p.name, check: (x.prio || 0) === p.id, run: () => todoSet(x, "prio", p.id) })));
  const todoTiming = x => D.timer.running && D.timer.todo === x.id;
  function todoTimer(x) {
    if (todoTiming(x)) return tmStop();
    if (D.timer.running) tmStop();
    Object.assign(D.timer, { note: "", todo: x.id, folder: x.folder || null, deck: null, entry: null }); tmStart(); toast("Timer started on " + x.text);
  }
  function todoMenuItems(el, x) {
    return [
      { icon: "panel-right", label: "Open details", run: () => openPanel("todo", x.id) },
      ...(modOn(x.space, "time") || todoTiming(x) ? [{ icon: todoTiming(x) ? "square" : "play", label: todoTiming(x) ? "Stop timer" : "Start timer", run: () => todoTimer(x) }] : []),
      { icon: "calendar", label: "Due date" + (x.due ? "  ·  " + x.due : "") + "…", run: () => todoDueMenu(el, x) },
      { icon: "timer", label: "Duration" + (x.dur ? "  ·  " + fmtDur(x.dur) : "") + "…", run: () => todoDurMenu(el, x) },
      { icon: prio(x.prio).icon, color: prio(x.prio).color, label: "Priority" + (prio(x.prio).id ? "  ·  " + prio(x.prio).name : "") + "…", run: () => todoPrioMenu(el, x) },
    ];
  }

  /* ---------- details panel: a click on a ToDo shows all its properties on the right, each one changes right there ---------- */
  function openPanel(t, id) { if (!find(t, id)) return; S.panel = { t, id }; closeMenu(); render(); setTimeout(() => { const p = document.querySelector(".dp"); p && p.focus({ preventScroll: true }); }); }
  function closePanel() { if (!S.panel) return; S.panel = null; render(); }
  const selRow = (id, t = "todo") => S.panel && S.panel.t === t && S.panel.id === id ? " is-sel" : "";
  // a goal in the details panel: title and description, status, horizon, target date, folder, then its milestones
  function goalPanel(g) {
    const st = goalSt(g), f = folder(g.folder), sp = spaceById(g.space), at = goalPlace(g), pct = goalPct(g), steps = g.steps || [], c = GOAL_C[g.conf] || GOAL_C.idea;
    const prop = (label, act, lead, text, set) => `<div class="dp-k">${label}</div><button class="dp-v${set ? "" : " unset"}" data-a="${act}">${lead}<span>${text}</span></button>`;
    const crumb = (sp && D.spaces.length > 1 ? spaceTile(sp, 16) + `<span>${esc(sp.name)}</span><span class="crumb-sep">›</span>` : "") + (at ? ic("square-kanban", 14) + `<span>${esc(at.b.name)}</span>` : ic("goal", 14) + "<span>Goal</span>");
    const step = s => `<div class="gs${s.done ? " done" : ""}"><button class="todo-ck${s.done ? " on" : ""}" data-a="gs-done:${g.id}|${s.id}" role="checkbox" aria-checked="${!!s.done}" title="${s.done ? "Mark as open" : "Mark as reached"}">${s.done ? ic("check", 11) : ""}</button>
      <div class="gs-t editable" contenteditable="true" data-edit="goal-step:${g.id}:${s.id}" data-ph="Milestone" spellcheck="false">${esc(s.text)}</div><button class="ib sm gs-x" data-a="gs-del:${g.id}|${s.id}" title="Remove milestone">${ic("x", 13)}</button></div>`;
    return `<aside class="dp" tabindex="-1" aria-label="Goal details">
      <div class="dp-h"><span class="dp-crumb">${crumb}</span><span class="spacer"></span>
        <button class="ib sm" data-a="imenu:goal|${g.id}" title="More">${ic("ellipsis", 14)}</button><button class="ib sm" data-a="dp-close" title="Close  Esc">${ic("x", 14)}</button></div>
      <div class="dp-b">
        <div class="dp-top"><span class="dp-glyph">${ic(st[2], 18, c)}</span>
          <div class="dp-title editable" contenteditable="true" data-edit="goal-title:${g.id}" data-ph="Goal title" spellcheck="false">${esc(g.title)}</div></div>
        <div class="dp-desc editable" contenteditable="true" data-edit="goal-desc:${g.id}" data-ph="Add a description…">${esc(g.desc || "")}</div>
        <div class="dp-props">
          ${prop("Status", "dg-set:conf", ic(st[2], 14, c), st[1], g.conf !== "idea")}
          ${modOn(g.space, "boards") ? prop("Board", "dg-set:board", ic("square-kanban", 14, "var(--text-secondary)"), at ? `${esc(at.b.name)}${at.c ? ` <span class="dp-dim">· ${esc(at.c.name)}</span>` : ""}` : "Not on a board", !!at) : ""}
          <div class="dp-k">Target date</div><label class="dp-v${g.target ? "" : " unset"}">${ic("flag", 14, "var(--text-secondary)")}<input type="date" class="dp-date" data-goal-target="${g.id}" value="${g.target || ""}" aria-label="Target date"></label>
          ${prop("Folder", "dg-set:folder", f ? folderIcon(f, 14) : ic("folder", 14, "var(--text-secondary)"), f ? esc(f.name) : "No folder", f)}
          ${D.spaces.length > 1 ? prop("Space", "dg-set:space", sp ? spaceTile(sp, 14) : ic("layers", 14), sp ? esc(sp.name) : "No space", sp) : ""}
        </div>
        <div class="dp-sec gs-head"><span>Milestones</span>${pct != null ? `<span class="gs-prog"><span class="bar"><span style="width:${pct}%"></span></span>${steps.filter(s => s.done).length} of ${steps.length}</span>` : ""}</div>
        ${steps.map(step).join("")}
        <div class="gs gs-add">${ic("plus", 14, "var(--text-tertiary)")}<input id="gs-new" data-goal="${g.id}" placeholder="Add a milestone…" autocomplete="off"></div>
      </div>
      <div class="dp-f"><span class="spacer"></span><button class="ib sm dp-del" data-a="dg-trash" title="Move to trash">${ic("trash-2", 14)}</button></div>
    </aside>`;
  }
  function panelHtml() {
    const p = S.panel, x = p && ["todo", "goal"].includes(p.t) && find(p.t, p.id);
    if (!x) { S.panel = null; return ""; }
    if (p.t === "goal") return goalPanel(x);
    const pr = prio(x.prio), f = folder(x.folder), sp = spaceById(x.space), dd = x.due ? dayDiff(x.due) : null, late = !x.done && dd != null && dd < 0;
    const prop = (label, act, lead, text, set, extra = "") => `<div class="dp-k">${label}</div><button class="dp-v${set ? "" : " unset"}" data-a="${act}"${extra}>${lead}<span>${text}</span></button>`;
    const blocks = D.events.filter(e => e.todo === x.id).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || 0) - (b.start || 0));
    const tracked = D.timeLog.filter(e => e.todo === x.id).reduce((s, e) => s + e.min, 0);
    const crumb = (sp && D.spaces.length > 1 ? spaceTile(sp, 16) + `<span>${esc(sp.name)}</span><span class="crumb-sep">›</span>` : "") + (f ? folderIcon(f, 14) + `<span>${esc(f.name)}</span>` : ic("list-checks", 14) + "<span>ToDos</span>");
    return `<aside class="dp" tabindex="-1" aria-label="ToDo details">
      <div class="dp-h"><span class="dp-crumb">${crumb}</span><span class="spacer"></span>
        <button class="ib sm" data-a="imenu:todo|${x.id}" title="More">${ic("ellipsis", 14)}</button><button class="ib sm" data-a="dp-close" title="Close  Esc">${ic("x", 14)}</button></div>
      <div class="dp-b">
        <div class="dp-top"><button class="todo-ck${x.done ? " on" : ""}" data-a="todo:${x.id}" role="checkbox" aria-checked="${!!x.done}" title="${x.done ? "Mark as open" : "Mark as done"}">${x.done ? ic("check", 12) : ""}</button>
          <div class="dp-title editable${x.done ? " is-done" : ""}" contenteditable="true" data-edit="todo-text:${x.id}" data-ph="ToDo title" spellcheck="false">${esc(x.text)}</div></div>
        <div class="dp-props">
          ${prop("Status", "todo:" + x.id, ic(x.done ? "circle-check" : "circle", 14, x.done ? "var(--hl)" : "var(--text-secondary)"), x.done ? "Done" : "Open", true)}
          ${prop("Priority", "dp-set:prio", ic(pr.icon, 14, pr.color), pr.id ? pr.name : "Set priority", pr.id)}
          ${prop("Due date", "dp-set:due", ic("calendar", 14, late ? "var(--danger)" : "var(--text-secondary)"), x.due ? (late ? `<span style="color:var(--danger)">${fmtShort(dueIso(x))} · overdue</span>` : dueText(x) + (dd > 1 ? " · " + fmtShort(dueIso(x)) : "")) : "Set due date", x.due)}
          ${prop("Duration", "dp-set:dur", ic("timer", 14, "var(--text-secondary)"), x.dur ? fmtDur(x.dur) : "Set duration", x.dur)}
          ${prop("Folder", "dp-set:folder", f ? folderIcon(f, 14) : ic("folder", 14, "var(--text-secondary)"), f ? esc(f.name) : "No folder", f)}
          ${D.spaces.length > 1 ? prop("Space", "dp-set:space", sp ? spaceTile(sp, 14) : ic("layers", 14), sp ? esc(sp.name) : "No space", sp) : ""}
        </div>
        ${blocks.length ? `<div class="dp-sec">In the calendar</div>${blocks.map(e => `<div class="dp-line">${ic("calendar-clock", 14, "var(--text-tertiary)")}<span>${fmtShort(e.date)}${e.allDay ? "" : " · " + fmtT(e.start) + " – " + fmtT(e.end)}</span></div>`).join("")}` : ""}
        ${tracked ? `<div class="dp-sec">Tracked time</div><div class="dp-line">${ic("timer", 14, "var(--text-tertiary)")}<span>${tmDur(tracked)}</span></div>` : ""}
      </div>
      <div class="dp-f">${modOn(x.space, "time") || todoTiming(x) ? `<button class="btn sm" data-a="dp-timer">${ic(todoTiming(x) ? "square" : "play", 13)}${todoTiming(x) ? "Stop timer" : "Start timer"}</button>` : ""}<span class="spacer"></span>
        <button class="ib sm dp-del" data-a="dp-trash" title="Move to trash">${ic("trash-2", 14)}</button></div>
    </aside>`;
  }
  function openItem(t, id) {
    if (t === "deck") return A.study(id);
    const x = find(t, id); if (!x) return;
    if (t === "event") return openEditor(null, JSON.parse(JSON.stringify(x)));
    if (t === "goal") return openPanel(t, id);
    if (t === "todo") return openPanel(t, id);
    go(TYPES[t].route(x));
  }

  /* tracked time: a day, a duration, an optional note and a folder; shows on the folder's Plan tab and its timeline */
  function openTimeDialog(fid, editId, date) {
    const e = editId && D.timeLog.find(x => x.id === editId); if (editId && !e) return;
    S.tdraft = e ? { id: e.id, note: tmText(e), date: e.date, start: e.start != null ? minToInput(e.start) : "", h: Math.floor(Math.round(e.min) / 60), m: Math.round(e.min) % 60, exact: e.min, folder: logFolder(e), todo: e.todo || null } : { note: "", date: date || TODAY_ISO, start: "", h: "", m: "", folder: fid || null, todo: null };
    openLayer(timeDialogHtml(), l => l.querySelector(e ? "#tm-note" : "#tm-h").focus());
  }
  // a length in hours and minutes (the weekly goal, the countdown); save returns false to keep the dialog open
  function openDurDialog(title, hint, g, max, save) {
    S.durSave = min => save(Math.min(max, min));
    openLayer(`<div class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="width:min(380px,calc(100vw - 32px))">
      <div class="dh"><span style="font:var(--type-ui);font-weight:600">${esc(title)}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close">${ic("x")}</button></div>
      <div class="db"><div class="ce-when"><input class="input tm-num" id="tg-h" type="number" min="0" max="${Math.floor(max / 60)}" step="1" placeholder="0" value="${Math.floor(g / 60) || ""}" aria-label="Hours"><span>h</span>
        <input class="input tm-num" id="tg-m" type="number" min="0" max="59" step="5" placeholder="0" value="${g % 60 || ""}" aria-label="Minutes"><span>min</span><span class="pd-hint">${esc(hint)}</span></div></div>
      <div class="df"><span style="flex:1"></span><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="dur-save">Save</button></div></div>`, l => { const i = l.querySelector(g >= 60 ? "#tg-h" : "#tg-m"); i.focus(); i.select(); });
  }
  const openGoalDialog = () => openDurDialog("Weekly goal", "a week", D.timeGoal || 0, 168 * 60, min => { D.timeGoal = min; toast(min ? "Weekly goal: " + tmDur(min) : "Weekly goal removed"); });
  const openPomoDialog = () => openDurDialog("Count down from", "then the timer saves itself", tmPomo(), 600, min => {
    if (!min) { toast("Enter how long to count down"); return false; }
    Object.assign(D.timer, { pomo: true, pomoMin: min }); toast("Countdown: " + tmDur(min));
  });
  function timeDialogHtml() {
    const d = S.tdraft, f = folder(d.folder), td = todo(d.todo), field = (icon, body) => `<div class="ce-f">${ic(icon, 16, "var(--text-tertiary)")}<div class="ce-fb">${body}</div></div>`;
    return `<div class="dialog" role="dialog" aria-modal="true">
      <div class="dh"><span class="pill-crumb">${f ? folderIcon(f, 13) + esc(f.name) : ic("timer", 13) + "Time tracking"}</span><span class="crumb-sep">›</span><span style="font:var(--type-ui);font-weight:600">${d.id ? "Edit" : "Add"} tracked time</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="db"><input class="big" id="tm-note" placeholder="What did you work on? Add #tags" value="${esc(d.note)}" autocomplete="off">
        ${field("timer", `<div class="ce-when"><input class="input tm-num" id="tm-h" type="number" min="0" step="1" placeholder="0" value="${d.h}" aria-label="Hours"><span>h</span><input class="input tm-num" id="tm-m" type="number" min="0" max="59" step="1" placeholder="0" value="${d.m}" aria-label="Minutes"><span>min</span></div>`)}
        ${field("calendar", `<div class="ce-when"><input class="input ce-date" id="tm-date" type="date" value="${d.date}" aria-label="Day"><input class="input ce-time" id="tm-start" type="time" step="60" value="${d.start}" aria-label="Start time (optional)"><span class="pd-hint">Start time is optional</span></div>`)}
        ${field("folder", folderField(d.folder, "tm-folder"))}
        ${field("circle", `<span class="chip tm-td${td ? "" : " is-empty"}" data-a="tm-todo" title="ToDo">${ic("circle", 13)}<span>${td ? esc(td.text) : "No ToDo"}</span></span>`)}</div>
      <div class="df">${d.id ? `<button class="btn danger-btn" data-a="tm-del:${d.id}">${ic("trash-2", 14)}Delete</button>` : ""}<span style="flex:1"></span><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="tm-save">${d.id ? "Save" : "Add time"}</button></div></div>`;
  }
  function syncTimeDraft() {
    const d = S.tdraft, v = id => layer.querySelector("#" + id).value;
    d.note = v("tm-note"); d.h = v("tm-h"); d.m = v("tm-m"); d.date = v("tm-date") || d.date; d.start = v("tm-start");
  }
  function saveTimeDialog() {
    syncTimeDraft();
    const d = S.tdraft, typed = Math.max(0, Math.round(+d.h || 0)) * 60 + Math.max(0, Math.round(+d.m || 0)), { note, tags } = tmSplit(d.note);
    const min = d.exact != null && typed === Math.round(d.exact) ? d.exact : typed; // an unchanged length keeps its seconds
    if (!min) { layer.querySelector("#tm-h").focus(); return toast("Enter how long you worked"); }
    const e = d.id ? D.timeLog.find(x => x.id === d.id) : { id: uid("tm") }; if (!e) return;
    if (!d.id) D.timeLog.push(e);
    Object.assign(e, { date: d.date, min, folder: d.folder });
    if (note) e.note = note; else delete e.note;
    if (tags.length) e.tags = tags; else delete e.tags;
    if (d.start) e.start = inputToMin(d.start); else delete e.start;
    if (d.todo) e.todo = d.todo; else delete e.todo;
    if (d.folder) revealFolder(d.folder);
    S.tdraft = null; closeLayer(); render();
    toast(tmDur(min) + (d.id ? " saved" : " tracked") + (d.folder ? " in " + folderName(d.folder) : ""));
  }
  function deleteTime(id) {
    const e = D.timeLog.find(x => x.id === id); if (!e) return;
    confirmDelete("Delete tracked time?", `${tmDur(e.min)} on ${fmtShort(e.date)} will be removed permanently. This can’t be undone.`, () => { D.timeLog.splice(D.timeLog.indexOf(e), 1); render(); toast("Tracked time deleted"); });
  }

  // a goal put on a timeline: it gets a target date a month out if it has none, and the folder of the lane; then its details open
  function goalOnTimeline(id, fid) { const g = find("goal", id); if (!g) return; if (!g.target) g.target = addIso(TODAY_ISO, 30); if (fid && !g.folder) g.folder = fid; openPanel("goal", id); }

  // folder "…" / right-click menu
  function folderMenu(el, id) {
    const f = folder(id); if (!f) return;
    openMenu(el, [
      { icon: "folder-open", label: "Open", run: () => go("folder/" + id) },
      ...(document.querySelector(`.fx [data-fsel="folder:${id}"]`) ? [{ icon: "pencil", label: "Rename", kbd: ["F2"], run: () => fxRename(id) }] : []),
      { icon: "folder-plus", label: "New subfolder", run: () => openFolderSettings(null, { parent: id }) },
      ...(modOn(f.space, "projects") ? [{ icon: "chart-gantt", label: "Timeline", run: () => A["tl-show"](id) }] : []),
      { icon: "settings-2", label: "Settings…", run: () => openFolderSettings(id) },
      { icon: "folder-input", label: "Move to…", run: () => folderPicker(el, f.parent || null, pid => moveFolder(id, pid), subtreeIds(id)) },
      ...(D.spaces.length > 1 ? [{ icon: "layers", label: "Move to space…", run: () => spacePicker(el, f.space, sp => moveToSpace("folder", id, sp)) }] : []),
      "-",
      { icon: "trash-2", color: "var(--danger)", label: "Delete folder…", run: () => deleteFolderDialog(id) },
    ]);
  }

  /* spaces: create, edit, delete, and move folders and elements between them */
  // a space's modules as rows with switches: the core is always on, AI comes later
  function modRows(mods, act) {
    const row = (icon, name, desc, ctl) => `<div class="box-row"><div class="l"><b>${ic(icon, 14)} ${name}</b><span>${desc}</span></div>${ctl}</div>`;
    return row("layers", "Core", "ToDos, events, notes, files and folders", `<span class="sd-tag">Always on</span>`)
      + MODULES.map(m => row(m.icon, m.name, m.desc, m.later ? `<span class="sd-tag">Later</span>` : `<button class="switch${mods.includes(m.id) ? " on" : ""}" data-a="${act}${m.id}" role="switch" aria-checked="${mods.includes(m.id)}" aria-label="${m.name}"></button>`)).join("");
  }
  function spaceDialogHtml() {
    const d = S.sdraft, isNew = !d.id, c = FOLDER_COLORS[d.color || ""] || "", tpl = tplOf(d.mods);
    const icons = SPACE_ICONS.map(n => `<button class="ib${d.icon === n ? " on" : ""}" data-a="sd-icon:${n}" title="${n}">${ic(n, 16, c)}</button>`).join("");
    const colors = Object.keys(FOLDER_COLORS).map(k => `<button class="fd-color${(d.color || "") === k ? " on" : ""}" data-a="sd-color:${k || "none"}" title="${k || "Default"}" style="background:${FOLDER_COLORS[k] || "var(--text-secondary)"}"></button>`).join("");
    const tpls = SPACE_TPLS.map(t => `<button class="sd-tpl${tpl === t ? " on" : ""}" data-a="sd-tpl:${t.id}" aria-pressed="${tpl === t}">${ic(t.icon, 16)}<b>${t.name}</b><span>${t.desc}</span></button>`).join("");
    return `<div class="dialog fd-dialog sd-dialog" role="dialog" aria-modal="true">
      <div class="dh"><span class="pill-crumb">${ic("layers", 13)}Spaces</span><span class="crumb-sep">›</span><span style="font:var(--type-ui);font-weight:600">${isNew ? "New space" : "Space settings"}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="db">
        <div style="display:flex;align-items:center;gap:12px">${spaceTile(d, 36)}<input class="big" id="sd-name" placeholder="Space name, e.g. School" value="${esc(d.name)}" autocomplete="off"></div>
        <p class="coll-desc" style="margin:10px 0 16px">One space per area of your life, with its own folders and modules. Start shows what is due in every space.</p>
        ${isNew ? `<div class="label-mono" style="margin:4px 0 8px">Template</div><div class="sd-tpls">${tpls}</div>` : ""}
        <div class="label-mono" style="margin:${isNew ? 18 : 4}px 0 8px">Modules</div><div class="box sd-mods">${modRows(d.mods, "sd-mod:")}</div>
        <p class="sd-note">A module you switch off disappears from this space. Nothing is deleted: its elements come back when you switch it on again.</p>
        <div class="label-mono" style="margin:16px 0 8px">Icon</div><div class="fd-icons">${icons}</div>
        <div class="label-mono" style="margin:14px 0 8px">Colour</div><div class="fd-colors">${colors}</div></div>
      <div class="df">${!isNew && D.spaces.length > 1 ? `<button class="btn danger-btn" data-a="sd-del" style="margin-right:auto">${ic("trash-2", 14)}Delete space</button>` : ""}<button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="sd-save">${isNew ? "Create space" : "Save"}</button></div></div>`;
  }
  function openSpaceDialog(id) {
    const s = spaceById(id), n = D.spaces.length;
    S.sdraft = s ? Object.assign({}, s, { mods: s.mods.slice() }) : { id: null, name: "", icon: SPACE_ICONS[n % SPACE_ICONS.length], color: ["blue", "green", "amber", "violet", "red"][n % 5], mods: [] };
    openLayer(spaceDialogHtml(), l => { const i = l.querySelector("#sd-name"); i.focus(); i.select(); });
  }
  const toggleMod = (mods, m) => mods.includes(m) ? mods.filter(x => x !== m) : MODULES.filter(x => mods.includes(x.id) || x.id === m).map(x => x.id);
  const syncSpaceDraft = () => { const i = layer && layer.querySelector("#sd-name"); if (i && S.sdraft) S.sdraft.name = i.value; };
  function redrawSpaceDialog() { if (!layer || !S.sdraft) return; layer.innerHTML = spaceDialogHtml(); layer.firstElementChild.style.animation = "none"; }
  function saveSpaceDialog() {
    syncSpaceDraft();
    const d = S.sdraft; if (!d) return;
    d.name = d.name.trim();
    if (!d.name) { const i = layer.querySelector("#sd-name"); i && i.focus(); return; }
    S.sdraft = null; closeLayer(); delete d.iconPicked;
    if (d.id) { Object.assign(spaceById(d.id), d); render(); return toast("Space saved"); }
    d.id = uid("sp"); D.spaces.push(d); A.space(d.id); toast("Space created");
  }
  function spaceMenu(el, id) {
    if (!spaceById(id)) return;
    openMenu(el, [
      ...(S.space === id ? [] : [{ icon: "arrow-right", label: "Open", run: () => A.space(id) }]),
      { icon: "settings-2", label: "Settings", run: () => go("settings/space/" + id) },
      { icon: "folder-plus", label: "New folder", run: () => openFolderSettings(null, { space: id }) },
      "-",
      { icon: "trash-2", color: "var(--danger)", label: "Delete space…", run: () => deleteSpace(id) },
    ]);
  }
  // deleting a space never deletes its content: folders and elements move to another space
  function deleteSpace(id) {
    const s = spaceById(id); if (!s) return;
    if (D.spaces.length < 2) return toast("Keep at least one space");
    const to = D.spaces.find(x => x.id !== id), nf = roots(id).length, ni = allItems().filter(({ x }) => x.space === id).length;
    const what = [nf ? `${nf} ${nf === 1 ? "folder" : "folders"}` : "", ni ? `${ni} ${ni === 1 ? "element" : "elements"}` : ""].filter(Boolean).join(" and ");
    confirmDelete("Delete space?", `“${s.name}” will be removed.${what ? ` Its ${what} move to “${to.name}”.` : ""}`, () => {
      [...D.folders, ...allItems().map(i => i.x), ...D.timeLog, ...D.boards, ...D.trash.map(e => e.item)].forEach(x => { if (x && x.space === id) x.space = to.id; });
      D.spaces = D.spaces.filter(x => x.id !== id); delete S.spaceAt[id]; delete S.lastRoutes[id];
      if (S.lastSpace === id) S.lastSpace = to.id;
      if (S.route.startsWith("settings/")) { if (S.space === id) S.space = to.id; go(S.route === "settings/space/" + id ? "settings/space/" + to.id : S.route); }
      else S.space === id ? go("start") : render();
      toast("Space deleted");
    }, "Delete space");
  }
  const spacePicker = (el, cur, onPick) => openMenu(el, [{ head: "Move to space" }, ...D.spaces.map(s => ({ lead: spaceTile(s, 16), label: s.name, check: s.id === cur, run: () => onPick(s.id) }))]);
  // a folder moves with everything inside it and lands at the top level; an element leaves its folder
  function moveToSpace(t, id, sp) {
    const s = spaceById(sp); if (!s) return;
    if (t === "folder") { const f = folder(id); if (!f || f.space === sp) return; f.parent = null; f.space = sp; descendants(id).forEach(k => { k.space = sp; }); }
    else { const x = TYPES[t] && find(t, id); if (!x || x.space === sp) return; x.folder = null; x.space = sp; if ("updated" in x) x.updated = "now"; }
    spaceSync(); toast(`Moved to ${s.name}`);
    const rs = routeSpace(S.route); rs && rs !== S.space ? go(S.route) : render(); // the page that moved opens in its new space
  }

  /* folder settings dialog (also creates folders) */
  function folderDialogHtml() {
    const d = S.fdraft, isNew = !d.id, parent = folder(d.parent), projOn = modOn((parent && parent.space) || d.space || S.space || lastSpaceId(), "projects");
    const inherited = (() => { for (let x = parent; x; x = folder(x.parent)) if (x.kb != null) return { on: x.kb, from: x }; return { on: false, from: null }; })();
    const kbOn = d.kb != null ? d.kb : inherited.on;
    const kbDesc = d.kb == null
      ? (inherited.from ? `Inherited from <b>${esc(inherited.from.name)}</b>.` : "Adds this folder and all its subfolders to the raw part of the Knowledge Base.")
      : `Set on this folder · applies to all subfolders.${inherited.from ? ` <span class="link" data-a="fd-kb-inherit">Use inherited (${inherited.on ? "on" : "off"})</span>` : ""}`;
    const sw = (on, a) => `<button class="switch${on ? " on" : ""}" data-a="${a}" role="switch" aria-checked="${on}"></button>`;
    const row = (t, desc, ctl) => `<div class="box-row"><div class="l"><b>${t}</b><span>${desc}</span></div>${ctl}</div>`;
    const icons = FOLDER_ICONS.map(n => `<button class="ib${!d.emoji && (d.icon || "folder") === n ? " on" : ""}" data-a="fd-icon:${n}" title="${n}">${ic(n, 16, FOLDER_COLORS[d.color || ""] || "")}</button>`).join("");
    const colors = Object.keys(FOLDER_COLORS).map(c => `<button class="fd-color${(d.color || "") === c ? " on" : ""}" data-a="fd-color:${c || "none"}" title="${c || "Default"}" style="background:${FOLDER_COLORS[c] || "var(--text-secondary)"}"></button>`).join("");
    return `<div class="dialog fd-dialog" role="dialog" aria-modal="true">
      <div class="dh"><span class="pill-crumb" data-a="fd-parent" title="Location" style="cursor:pointer">${parent ? folderIcon(parent, 13) + esc(fpath(parent.id).map(p => p.name).join(" / ")) : ic("folders", 13) + "Top level"}${ic("chevron-down", 12)}</span><span class="crumb-sep">›</span><span style="font:var(--type-ui);font-weight:600">${isNew ? (d.project ? "New project" : "New folder") : "Folder settings"}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="db">
        <div style="display:flex;align-items:center;gap:12px"><span class="coll-icon">${d.emoji ? `<span style="font-size:20px">${d.emoji}</span>` : ic(d.icon || "folder", 22, FOLDER_COLORS[d.color || ""] || "")}</span><input class="big" id="fd-name" placeholder="Folder name" value="${esc(d.name)}" autocomplete="off"></div>
        <textarea id="fd-desc" class="fd-desc" placeholder="Add a short description…">${esc(d.desc || "")}</textarea>
        <div class="label-mono" style="margin:4px 0 8px">Icon</div><div class="fd-icons">${icons}</div>
        <div class="label-mono" style="margin:14px 0 8px">Colour</div><div class="fd-colors">${colors}</div>
        <div class="box" style="margin-top:18px"${projOn ? "" : " hidden"}>
          ${!projOn ? "" : row(`${ic("folder-kanban", 14)} Project`, "Track progress and a target date for everything in this folder.", sw(!!d.project, "fd-project"))}
          ${d.project && projOn ? row("Target date", "Day and optional time. Without a time the target is the moment that day begins (00:00).", `<span class="fd-when"><input class="input" id="fd-target" value="${esc(d.project.target || "")}" placeholder="e.g. 15 Dec" aria-label="Target day"><input class="input ce-time" id="fd-time" type="time" step="60" value="${esc(d.project.time || "")}" aria-label="Target time"></span>`) : ""}
        </div></div>
      <div class="df"><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="fd-save">${isNew ? "Create folder" : "Save"}</button></div></div>`;
  }
  function openFolderSettings(id, preset = {}) {
    const f = folder(id);
    S.fdraft = f ? JSON.parse(JSON.stringify(f)) : Object.assign({ id: null, name: "", parent: null, icon: "folder", color: "", desc: "" }, preset);
    if (S.fdraft.project === true) S.fdraft.project = { target: "", start: TODAY_ISO };
    openLayer(folderDialogHtml(), l => { const n = l.querySelector("#fd-name"); n.focus(); n.select(); });
  }
  // keep typed values, then redraw the dialog in place
  function syncFolderDraft() {
    if (!layer || !S.fdraft) return;
    const v = sel => { const el = layer.querySelector(sel); return el ? el.value : null; };
    const d = S.fdraft; d.name = v("#fd-name") ?? d.name; d.desc = v("#fd-desc") ?? d.desc;
    if (d.project && v("#fd-target") != null) d.project.target = v("#fd-target").trim();
    if (d.project && v("#fd-time") != null) { if (v("#fd-time")) d.project.time = v("#fd-time"); else delete d.project.time; }
  }
  function redrawFolderDialog() { syncFolderDraft(); if (!layer) return; layer.innerHTML = folderDialogHtml(); layer.firstElementChild.style.animation = "none"; }
  function saveFolderDialog() {
    syncFolderDraft();
    const d = S.fdraft, name = d.name.trim();
    if (!name) { const n = layer.querySelector("#fd-name"); n && n.focus(); return; }
    d.name = name; d.desc = (d.desc || "").trim();
    if (!d.project) delete d.project;
    if (d.kb == null) delete d.kb;
    let id = d.id;
    if (!id) { id = d.id = uid("f"); D.folders.push(d); toast((d.project ? "Project" : "Folder") + " created"); }
    else { const f = folder(id); Object.keys(f).forEach(k => delete f[k]); Object.assign(f, d); toast("Folder saved"); }
    S.fdraft = null; closeLayer(); revealFolder(id);
    if (S.route === "folder/" + id) render(); else go("folder/" + id);
  }
  function deleteFolderDialog(id) {
    const f = folder(id), subs = descendants(id), items = deepItems(id);
    const what = [subs.length ? `${subs.length} ${subs.length === 1 ? "subfolder" : "subfolders"}` : "", items.length ? `${items.length} ${items.length === 1 ? "element" : "elements"}` : ""].filter(Boolean).join(" and ");
    openLayer(`<div class="dialog" style="width:min(460px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">Delete “${esc(f.name)}”?</span></div>
      <div class="db"><p style="margin:0;color:var(--text-secondary)">${what ? `It contains ${what}. Keep the contents in ${f.parent ? "“" + esc(folderName(f.parent)) + "”" : "the top level"}, or move the elements to the trash together with the folder.` : "This folder is empty."}</p></div>
      <div class="df"><button class="btn" data-a="close">Cancel</button>${what ? `<button class="btn" data-a="fdel-keep:${id}">Keep contents</button>` : ""}<button class="btn danger-btn" data-a="fdel-all:${id}">${what ? "Delete with contents" : "Delete folder"}</button></div></div>`);
  }
  function deleteFolder(id, withContents) {
    const f = folder(id), parent = f.parent || null, ids = subtreeIds(id);
    if (withContents) { deepItems(id).forEach(({ t, x }) => trashItem(t, x.id)); D.folders = D.folders.filter(x => !ids.includes(x.id)); }
    else { // children move up one level; the folder's own elements move to its parent
      kids(id).forEach(k => k.parent = parent);
      itemsIn(id).forEach(({ x }) => x.folder = parent);
      D.folders = D.folders.filter(x => x.id !== id);
    }
    closeLayer(); toast("Folder deleted");
    if (S.route.startsWith("folder/") && ids.includes(S.route.split("/")[1])) go(parent ? "folder/" + parent : S.lastRoute[S.curProd] || "pin/inbox"); else render();
  }

  /* quick create: one menu for everything, split into Plan and Content; fid preselects the folder */
  const ctxFolder = () => S.route.startsWith("folder/") ? S.route.split("/")[1] : null;
  // make an element: everything goes through "New", except tracked time (its own dialog) and chats
  function createItem(t, fid = null, name = "") {
    if (t === "time") return openTimeDialog(fid);
    if (t === "project") return openCreate({ t: "folder", folder: fid, target: addIso(TODAY_ISO, 30) });
    if (t === "chat") { const id = uid("c"); D.chats.unshift({ id, title: "New chat", log: [], folder: fid }); return go("ai/" + id); }
    if (NEW_TYPES.some(x => x[0] === t)) openCreate({ t, folder: fid, name });
  }
  // the "+" buttons and the C key: "New", with the type that fits where they sit
  function quickCreate(el, fid, fams) {
    const p = {}; if (fid !== undefined) p.folder = fid || null;
    if (fams && fams.length === 1) p.t = { plan: "todo", elements: "note", content: "file" }[fams[0]];
    openCreate(p);
  }
  const FILE_ICONS = { pdf: "file-text", doc: "file-text", docx: "file-text", txt: "file-text", ppt: "presentation", pptx: "presentation", key: "presentation", xls: "file-spreadsheet", xlsx: "file-spreadsheet", csv: "file-spreadsheet", zip: "file-archive" };
  const fileSize = b => b < 1024 ? b + " B" : b < 1048576 ? Math.round(b / 1024) + " KB" : (b / 1048576).toFixed(1) + " MB";
  // choose files from the computer; only their details are kept (name, size, type), the prototype has nowhere to store the content
  function pickFiles(fid, onAdded) {
    const inp = document.createElement("input"); inp.type = "file"; inp.multiple = true;
    inp.onchange = () => {
      const list = [...inp.files]; if (!list.length) return;
      const ids = list.map(() => uid("f"));
      list.forEach((f, n) => D.files.unshift({ id: ids[n], name: f.name, icon: /^image\//.test(f.type) ? "image" : FILE_ICONS[f.name.split(".").pop().toLowerCase()] || "file", size: fileSize(f.size), owner: D.me, modified: "now", folder: fid || null }));
      if (fid) revealFolder(fid);
      onAdded && onAdded(ids);
      render(); toast(`${list.length === 1 ? list[0].name : list.length + " files"} added${fid ? " to " + folderName(fid) : ""}`);
    };
    inp.click();
  }

  /* command palette */
  function paletteItems() {
    const out = [];
    const add = (group, icon, label, run, k) => out.push({ group, icon, label, run, kbd: k });
    add("Actions", "plus", "New…", () => openCreate(), ["C"]);
    add("Actions", "circle", "Create ToDo", () => openCreate({ t: "todo" }));
    add("Actions", "calendar-plus", "Create event", () => openCreate({ t: "event" }));
    if (modHere("boards")) { add("Actions", "goal", "Create goal", () => openCreate({ t: "goal" })); add("Actions", "square-kanban", "Create board", () => A["board-add"]()); }
    add("Actions", "file-text", "Create note", () => openCreate({ t: "note" }));
    add("Actions", "sticky-note", "Create sticky", () => openCreate({ t: "sticky" }));
    add("Actions", "folder-plus", "New folder here", () => fxRoute(S.route) ? fxNewFolder(ctxFolder()) : createItem("folder", ctxFolder()));
    add("Actions", "folder-plus", "Create folder", () => openCreate({ t: "folder" }));
    if (modHere("projects")) add("Actions", "folder-kanban", "Create project folder", () => createItem("project", ctxFolder()));
    add("Actions", S.theme === "dark" ? "sun" : "moon", "Switch to " + (S.theme === "dark" ? "light" : "dark") + " theme", () => { S.theme = S.theme === "dark" ? "light" : "dark"; render(); });
    add("Actions", "panel-left", "Toggle sidebar", () => { S.collapsed = !S.collapsed; sbPeek = false; render(); }, ["["]);
    [["pin/inbox", "inbox", "Inbox"], ["pin/calendar", "calendar", "Calendar"], ["pin/todos", "list-checks", "ToDos"], ["work/notes", "notebook-pen", "Notes"], ["files/all", "files", "Files"], ["work/stickies", "sticky-note", "Stickies"], ["files/recent", "clock", "Recent files"], ["work/canvas", "shapes", "Canvas"], ["plan/timelines", "chart-gantt", "Timeline"], ["plan/boards", "square-kanban", "Boards"], ["plan/time", "timer", "Time tracking"], ["start", "house", "Start"], ["wiki/flashcards", "gallery-vertical-end", "Flashcards"], ["wiki/practice", "dumbbell", "Practice"], ["wiki/practice/test", "clipboard-check", "Practice test"], ["wiki/practice/braindump", "brain", "Brain dump"], ["wiki/tutor", "graduation-cap", "AI Tutor"], ["wiki/tutor/chat", "messages-square", "Tutor conversation"], ["wiki/tutor/summary", "scroll-text", "Tutor summary"], ["wiki/progress", "trending-up", "Track & progress"], ["files/starred", "star", "Starred"], ["files/trash", "trash-2", "Trash"], ["files/kb", "library-big", "Knowledge base"], ["ai/new", "bot", "AI"], ["settings/general", "settings", "Settings"], ["settings/sidebar", "sliders-horizontal", "Customize sidebar"]]
      .filter(([r]) => !routeMod(r) || modHere(routeMod(r))).forEach(([r, i, l]) => add("Go to", i, l, () => go(r)));
    D.spaces.forEach(sp => add("Go to", "settings-2", "Settings: " + sp.name, () => go("settings/space/" + sp.id)));
    D.boards.filter(b => modOn(b.space, "boards")).forEach(b => add("Boards", "square-kanban", b.name, () => go("plan/boards/" + b.id)));
    D.folders.forEach(f => add("Folders", f.icon || "folder", fpath(f.id).map(p => p.name).join(" / "), () => go("folder/" + f.id)));
    TYPE_KEYS.forEach(t => TYPES[t].list().filter(x => !TYPE_MOD[t] || modOn(x.space, TYPE_MOD[t])).forEach(x => add(TYPES[t].plural, TYPES[t].icon(x), TYPES[t].name(x), () => openItem(t, x.id))));
    return out;
  }
  function openPalette(all = paletteItems(), placeholder = "Search or type a command…") {
    let hits = all, hi = 0;
    openLayer(`<div class="palette"><input id="pq" placeholder="${esc(placeholder)}" autocomplete="off"><div class="res" id="pres"></div></div>`, l => {
      const q = l.querySelector("#pq"), res = l.querySelector("#pres");
      const draw = () => {
        let g = "";
        res.innerHTML = hits.length ? hits.slice(0, 40).map((it, n) => {
          const head = it.group !== g ? `<div class="grp-l label-mono">${(g = it.group)}</div>` : "";
          return head + `<div class="opt${n === hi ? " hi" : ""}" data-pi="${n}">${it.icon ? ic(it.icon, 15) : '<span style="width:15px"></span>'}<span>${esc(it.label)}</span>${it.kbd ? `<span class="r">${kbd(it.kbd)}</span>` : ""}</div>`;
        }).join("") : `<div class="opt">Nothing found</div>`;
        const h = res.querySelector(".opt.hi"); h && h.scrollIntoView({ block: "nearest" });
      };
      const run = n => { const it = hits[n]; if (!it) return; closeLayer(); it.run(); };
      q.addEventListener("input", () => { const s = q.value.toLowerCase().trim(); hits = s ? all.filter(it => it.label.toLowerCase().includes(s) || it.group.toLowerCase().includes(s)) : all; hi = 0; draw(); });
      q.addEventListener("keydown", e => {
        if (e.key === "ArrowDown") { hi = Math.min(hi + 1, Math.min(hits.length, 40) - 1); draw(); e.preventDefault(); }
        else if (e.key === "ArrowUp") { hi = Math.max(hi - 1, 0); draw(); e.preventDefault(); }
        else if (e.key === "Enter") { run(hi); e.preventDefault(); }
      });
      res.addEventListener("mousemove", e => { const o = e.target.closest("[data-pi]"); if (o && +o.dataset.pi !== hi) { hi = +o.dataset.pi; draw(); } });
      res.addEventListener("click", e => { const o = e.target.closest("[data-pi]"); if (o) run(+o.dataset.pi); });
      draw(); q.focus();
    });
  }
  function confirmDelete(title, text, onOk, okLabel = "Delete forever") {
    openLayer(`<div class="dialog" style="width:min(420px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">${esc(title)}</span></div>
      <div class="db"><p style="margin:0;color:var(--text-secondary)">${esc(text)}</p></div>
      <div class="df"><button class="btn" data-a="close">Cancel</button><button class="btn danger-btn" id="confirm-ok">${esc(okLabel)}</button></div></div>`,
      l => { const b = l.querySelector("#confirm-ok"); b.focus(); b.addEventListener("click", () => { closeLayer(); onOk(); }); });
  }
  function openShortcuts() {
    const rows = [["Search / command menu", [MOD, "S"]], ["New (ToDo, event, note, goal…)", ["C"]], ["Type in “New”", ["Alt", "1", "–", "8"]], ["Toggle sidebar", ["["]], ["Start", ["0"]], ["Open a space", ["1", "–", "9"]], ["Settings", [","]], ["Close dialog or menu", ["Esc"]], ["Create from dialog", [MOD, "⏎"]], ["Element actions", ["Right-click"]], ["Move into a folder", ["Drag"]],
      ["Calendar: day / week / month / year", ["D", "W", "M", "Y"]], ["Calendar: schedule / 4 days", ["S", "X"]], ["Calendar: today / next / previous", ["T", "J", "K"]], ["Calendar: new / edit / delete event", ["C", "E", "Del"]], ["Calendar: search / go to date", ["/", "G"]]];
    openLayer(`<div class="dialog" style="width:min(440px,calc(100vw - 32px))"><div class="dh"><span style="font:var(--type-heading)">Keyboard shortcuts</span><span style="flex:1"></span><button class="ib" data-a="close">${ic("x")}</button></div><div class="db">${rows.map(([l, k]) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border-subtle)"><span style="color:var(--text-secondary)">${l}</span><span style="display:flex;gap:3px">${kbd(k)}</span></div>`).join("")}</div></div>`);
  }

  /* ---------- AI (local, rule-based replies over sample data) ---------- */
  function answer(q) {
    const s = q.toLowerCase(), li = list => "<ul>" + list.map(t => `<li>${esc(t.text)}${t.folder ? ` — <span class="mono">${esc(folderName(t.folder))}</span>` : ""}${t.due ? ` · ${t.due}` : ""}</li>`).join("") + "</ul>";
    const open = D.todos.filter(t => !t.done);
    if (/overdue|late|fällig|überfällig/.test(s)) { const o = open.filter(t => t.due && dayDiff(t.due) < 0); return o.length ? (o.length === 1 ? "1 ToDo is overdue:" : `${o.length} ToDos are overdue:`) + li(o) : "Nothing is overdue."; }
    if (/urgent|dringend/.test(s)) { const u = open.filter(t => t.prio === 1); return u.length ? `Note drafted with ${u.length} urgent ToDos:` + li(u) : "There are no urgent ToDos."; }
    if (/week|summar|woche|zusammen/.test(s)) { const w = open.filter(t => t.due && dayDiff(t.due) >= 0 && dayDiff(t.due) <= 7), d = D.todos.filter(t => t.done); return `${open.length} ToDos are open and ${d.length} are done. Due in the next 7 days:` + (w.length ? li(w) : " nothing."); }
    if (/release|notes/.test(s)) { const d = D.todos.filter(t => t.done); return "<b>Release notes (draft)</b><ul>" + d.map(t => `<li>${esc(t.text)}</li>`).join("") + "<li>One global folder tree across the whole app</li></ul>"; }
    if (/folder|ordner|who|wer|working|open per/.test(s)) return "<ul>" + kids(null).map(f => `<li><b>${esc(f.name)}</b>: ${deepItems(f.id, ["todo"]).filter(i => !i.x.done).length} open ToDos, ${deepItems(f.id, famTypes("content")).length} content elements</li>`).join("") + "</ul>";
    return `I looked through ${D.todos.length} ToDos, ${D.folders.length} folders and ${D.notes.length} notes. Try asking what is overdue, what is open per folder, or for a summary of this week.`;
  }
  /* ---------- AI assistant side panel (opened from the top bar, keeps the current page) ---------- */
  const MODELS = ["Claude Sonnet 5.5", "Claude Opus 5.5", "Claude Haiku 5.5"];
  // Assistant modes: Ask answers questions, Build creates things, Autopilot runs multi-step tasks
  const ASST_MODES = [
    { id: "ask", label: "Ask", icon: "search", ph: "Ask anything about your workspace…" },
    { id: "build", label: "Build", icon: "wand-sparkles", ph: "How can I help you today?" },
    { id: "autopilot", label: "Autopilot", icon: "sparkles", ph: "Describe a task to run on autopilot…" },
  ];
  const asstMode = () => ASST_MODES.find(m => m.id === S.asst.mode);
  const ASST_SUGGEST = ["Create a note with all urgent ToDos", "What is overdue?", "Summarise this week for the team"];
  function assistant() {
    const chat = D.chats.find(c => c.id === S.asst.chatId), log = chat ? chat.log : [];
    const body = log.length
      ? `<div class="asst-msgs">${log.map(m => `<div class="bubble ${m.me ? "me" : "ai"}">${m.me ? esc(m.text) : m.text}</div>`).join("")}</div>`
      : `<div class="asst-sugg"><div class="asst-sugg-h">Suggestions</div>${ASST_SUGGEST.map(s => `<button class="asst-sugg-i" data-a="asst-ask:${esc(s)}">${ic("corner-down-right", 16, "var(--text-tertiary)")}<span>${esc(s)}</span></button>`).join("")}</div>`;
    return `<aside class="asst" aria-label="AI assistant">
      <div class="asst-head">${ic("bot", 18)}<span class="title">${esc(D.workspace.name)} AI</span><span class="spacer"></span>
        <button class="ib" data-a="asst-new" title="New chat">${ic("square-pen")}</button>
        <button class="ib" data-a="asst-history" title="Chat history">${ic("history")}</button>
        <button class="ib" data-a="asst-more" title="More">${ic("ellipsis")}</button></div>
      <div class="asst-log" id="asstlog">${body}</div>
      <div class="asst-compose"><div class="asst-box">
        <span class="asst-ws"><span class="ws-logo">${D.workspace.initial}</span>${esc(D.workspace.name)}</span>
        <textarea id="asst-prompt" rows="2" placeholder="${asstMode().ph}">${esc(S.asst.draft)}</textarea>
        <div class="asst-tools">
          <button class="ib" data-a="toast:Attachments are not available in this prototype" title="Attach">${ic("plus")}</button>
          <button class="ib asst-mode" data-a="asst-mode" title="Mode: ${asstMode().label}">${ic(asstMode().icon)}</button>
          <span class="spacer"></span>
          <button class="asst-model" data-a="asst-model">${ic("asterisk", 15, "#d97757")}${S.asst.model}${ic("chevron-down", 13, "var(--text-tertiary)")}</button>
          <button class="ib" data-a="toast:Voice input is not available in this prototype" title="Voice input">${ic("mic")}</button>
          <button class="ib asst-send" data-a="asst-send" title="Send  ⏎">${ic("arrow-up")}</button>
        </div></div>
        <div class="asst-note">AI can make mistakes, please double-check responses.</div></div>
    </aside>`;
  }
  function askPanel(text) {
    if (!text.trim()) return;
    let chat = D.chats.find(c => c.id === S.asst.chatId);
    if (!chat) { chat = { id: "c" + S.chatSeq++, title: text.slice(0, 32), log: [] }; D.chats.unshift(chat); S.asst.chatId = chat.id; }
    chat.log.push({ me: true, text }, { me: false, text: answer(text) });
    S.asst.draft = ""; render(); focusAsst();
  }
  function focusAsst() { setTimeout(() => { const p = document.getElementById("asst-prompt"); if (p) { p.focus(); p.setSelectionRange(p.value.length, p.value.length); } }); }
  function ask(text) {
    if (!text.trim()) return;
    let chat = D.chats.find(c => "ai/" + c.id === S.route);
    if (!chat) { chat = { id: "c" + S.chatSeq++, title: text.slice(0, 32), log: [] }; D.chats.unshift(chat); }
    chat.log.push({ me: true, text }, { me: false, text: answer(text) });
    go("ai/" + chat.id);
  }

  /* ---------- actions ---------- */

  const A = {
    go: (v) => go(v),
    product: (v) => go(v === "settings" ? S.lastRoute.settings || "settings/general" : areaRoute(v)),
    back: () => go(S.space ? S.spaceAt[S.space] || "pin/inbox" : "start"),
    space: (v) => { if (!spaceById(v)) return; const r = S.spaceAt[v], rs = r && routeSpace(r); S.space = v; go(r && (!rs || rs === v) ? r : "pin/inbox"); }, // a page that moved to another space since opens the inbox instead
    "space-new": () => openSpaceDialog(null),
    "space-menu": (v, el) => spaceMenu(el, v),
    "sd-icon": (v) => { syncSpaceDraft(); S.sdraft.icon = v; S.sdraft.iconPicked = true; redrawSpaceDialog(); },
    "sd-tpl": (v) => { const t = SPACE_TPLS.find(x => x.id === v); if (!t) return; syncSpaceDraft(); S.sdraft.mods = t.mods.slice(); if (!S.sdraft.iconPicked && t.id !== "blank") S.sdraft.icon = t.icon; redrawSpaceDialog(); },
    "sd-mod": (v) => { syncSpaceDraft(); S.sdraft.mods = toggleMod(S.sdraft.mods, v); redrawSpaceDialog(); },
    "spmod": (v) => { const [id, m] = v.split("|"), sp = spaceById(id); if (!sp) return; sp.mods = toggleMod(sp.mods, m); render(); toast((MODULES.find(x => x.id === m) || {}).name + (sp.mods.includes(m) ? " on" : " off") + " in " + sp.name); },
    "space-edit": (v) => go("settings/space/" + v),
    "space-del": (v) => deleteSpace(v),
    "sp-look": (v) => { const [id, k, val] = v.split("|"), sp = spaceById(id); if (!sp) return; sp[k] = val; render(); },
    "nav-move": (v) => { const [k, d] = v.split("|"); navMove(k, +d, true); },
    "nav-pin": (v) => navPin(v, !D.nav.pinned.includes(v)),
    "nav-show": (v) => navHide(v, !D.nav.hidden.includes(v)),
    "nav-reset": () => { D.nav = NAV_DEFAULT(); render(); toast("Sidebar reset"); },

    "sd-color": (v) => { syncSpaceDraft(); S.sdraft.color = v === "none" ? "" : v; redrawSpaceDialog(); },
    "sd-save": () => saveSpaceDialog(),
    "sd-del": () => { const id = S.sdraft && S.sdraft.id; S.sdraft = null; closeLayer(); deleteSpace(id); },
    sec: (k) => { S.closedSecs.has(k) ? S.closedSecs.delete(k) : S.closedSecs.add(k); store.set("closedSecs", [...S.closedSecs]); render(); },
    collapse: () => { S.collapsed = !S.collapsed; sbPeek = false; render(); },
    theme: () => { S.theme = S.theme === "dark" ? "light" : "dark"; render(); },
    settheme: (v) => { S.theme = v; render(); },
    palette: () => openPalette(),
    shortcuts: () => openShortcuts(),
    newproject: () => createItem("project", ctxFolder()),
    newtodo: () => openTodoDialog({ folder: ctxFolder() }),
    newgoal: () => openCreate({ t: "goal", folder: ctxFolder() }),
    "board-add": (v, el) => { const mk = t => { const b = newBoard(t); go("plan/boards/" + b.id); focusEdit(`[data-edit="board-name:${b.id}"]`); };
      if (!el) return mk("kanban");
      openMenu(el, [{ head: "New board" }, ...BOARD_TPLS.map(([t, icon, cols, name]) => ({ icon, label: name === "Goals" ? "Goals  ·  " + cols : cols, run: () => mk(t) }))]); },
    "board-menu": (v, el) => boardMenu(el, v),
    "fx-view": (v) => { S.fview = v; store.set("fview", v); render(); },
    "fx-sort": (v, el) => openMenu(el, [{ head: "Sort by" }, ...[["kind", "shapes", "Kind"], ["name", "a-large-small", "Name"]].map(([k, icon, label]) => ({ icon, label, check: (S.fsort === "name" ? "name" : "kind") === k, run: () => { S.fsort = k; store.set("fsort", k); render(); } }))]),
    "fx-back": () => { const r = S.fback.pop(); if (!r) return; S.ffwd.push(S.route); S.fnav = true; go(r); S.fnav = false; },
    "fx-fwd": () => { const r = S.ffwd.pop(); if (!r) return; S.fback.push(S.route); S.fnav = true; go(r); S.fnav = false; },
    "fx-newfolder": (v) => fxNewFolder(v || null),
    "sticky-add": () => { const id = uid("s"); D.stickies.unshift({ id, text: "", color: "amber", updated: "now", folder: ctxFolder(), fresh: true }); if (S.route.startsWith("work/stickies")) render(); else go("work/stickies/" + id); focusEdit(`[data-edit="sticky:${id}"]`); },
    "sticky-color": (v, el) => { const x = find("sticky", v); if (!x) return; openMenu(el, Object.keys(STICKY_COLORS).map(k => ({ lead: `<span style="width:15px;display:grid;place-items:center"><span style="width:11px;height:11px;border-radius:3px;background:${STICKY_COLORS[k][1]}"></span></span>`, label: k[0].toUpperCase() + k.slice(1), check: (x.color || "amber") === k, run: () => { x.color = k; render(); } }))); },
    "bcol-add": (v) => { const b = board(v); if (!b) return; const c = { id: uid("bc"), name: "New column" }; b.cols.push(c); render(); focusEdit(`[data-edit="bcol-name:${b.id}:${c.id}"]`); },
    "bcol-menu": (v, el) => { const [bid, cid] = v.split("|"); boardColMenu(el, bid, cid); },
    "bcard-add": (v, el) => { const [bid, cid] = v.split("|"), b = board(bid); if (b) boardAddMenu(el, b, cid); },
    "bk-edit": (v) => { S.bEdit = v.split("|")[1]; render(); bkFocus(); },
    "bk-menu": (v, el) => { const [bid, kid] = v.split("|"); boardCardMenu(el, bid, kid); },
    "tm-open": (v) => openTimeDialog(null, v),
    "tm-menu": (v, el) => openMenu(el, [{ icon: "play", label: "Continue", run: () => tmContinue(v) }, { icon: "pencil", label: "Edit", run: () => openTimeDialog(null, v) },
      { icon: "copy-plus", label: "Duplicate", run: () => { const e = D.timeLog.find(x => x.id === v); if (e) { D.timeLog.push(Object.assign(JSON.parse(JSON.stringify(e)), { id: uid("tm") })); render(); } } }, "-", { icon: "trash-2", color: "var(--danger)", label: "Delete…", run: () => deleteTime(v) }]),
    "tm-folder": (v, el) => { syncTimeDraft(); folderPicker(el, S.tdraft.folder, fid => { S.tdraft.folder = fid; if (layer) { layer.innerHTML = timeDialogHtml(); layer.firstElementChild.style.animation = "none"; } }); },
    "tm-todo": (v, el) => { syncTimeDraft(); const d = S.tdraft, redraw = () => { if (layer) { layer.innerHTML = timeDialogHtml(); layer.firstElementChild.style.animation = "none"; } };
      openMenu(el, [{ icon: "circle-off", label: "No ToDo", check: !d.todo, run: () => { d.todo = null; redraw(); } }, "-", ...D.todos.filter(t => !t.done || t.id === d.todo).map(t => ({ icon: "circle", label: t.text, check: d.todo === t.id, run: () => { d.todo = t.id; if (!d.folder && t.folder) d.folder = t.folder; redraw(); } }))]); },
    "tm-add": (v) => { const [date, fid] = (v || "").split("|"); openTimeDialog(fid || null, null, date || null); },
    "tm-cont": (v) => tmContinue(v),
    "tm-tab": (v) => go("plan/time/" + v),
    "tm-day": (v) => { const el = document.getElementById("tw-" + v); if (!el) return openTimeDialog(null, null, v); el.scrollIntoView({ block: "start", behavior: "smooth" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); },
    "tm-week": (v) => { S.tmWeek = v === "0" ? 0 : Math.max(0, S.tmWeek + +v); render(); },
    "tm-range": (v) => { S.tmRange = v; store.set("tmRange", v); render(); },
    "tm-t-folder": (v, el) => folderPicker(el, D.timer.folder, fid => { D.timer.folder = fid; render(); }),
    "tm-t-todo": (v, el) => openMenu(el, [{ icon: "circle-off", label: "No ToDo", check: !D.timer.todo, run: () => { D.timer.todo = null; render(); } }, "-", ...D.todos.filter(t => !t.done).map(t => ({ icon: "circle", label: t.text, check: D.timer.todo === t.id, run: () => { D.timer.todo = t.id; if (!D.timer.folder && t.folder) D.timer.folder = t.folder; render(); } }))]),
    "tm-pomo": (v, el) => { if (D.timer.running) return toast("Stop the timer to change this");
      const T = D.timer, pre = [15, 25, 45, 60, 90], own = !pre.includes(tmPomo()), pick = m => () => { T.pomo = true; T.pomoMin = m; render(); };
      openMenu(el, [{ head: "Count down from" }, ...pre.map(m => ({ icon: "hourglass", label: tmDur(m), check: T.pomo && tmPomo() === m, run: pick(m) })),
        { icon: "pencil", label: own ? "Custom · " + tmDur(tmPomo()) : "Custom…", check: T.pomo && own, run: openPomoDialog }, "-", { icon: "timer", label: "Count up", check: !T.pomo, run: () => { T.pomo = false; render(); } }]); },
    "tm-goal": (v, el) => { const pre = [5, 10, 15, 20, 30, 40], g = D.timeGoal, own = g && !pre.includes(g / 60);
      openMenu(el, [{ head: "Hours a week" }, ...pre.map(h => ({ icon: "target", label: h + "h", check: g === h * 60, run: () => { D.timeGoal = h * 60; render(); } })),
        { icon: "pencil", label: own ? "Custom · " + tmDur(g) : "Custom…", check: !!own, run: openGoalDialog }, "-", { icon: "x", label: "No goal", check: !g, run: () => { D.timeGoal = 0; render(); } }]); },
    "dur-save": () => { const v = id => Math.max(0, Math.round(+layer.querySelector("#" + id).value || 0)), min = v("tg-h") * 60 + Math.min(59, v("tg-m"));
      if (S.durSave && S.durSave(min) === false) return; S.durSave = null; closeLayer(); render(); },
    "tm-f-folder": (v, el) => { const seen = [...new Set(D.timeLog.map(logFolder))].filter(Boolean); openMenu(el, [{ icon: "folders", label: "All folders", check: S.tmFolder === undefined, run: () => { S.tmFolder = undefined; render(); } }, { icon: "folder-x", label: "No folder", check: S.tmFolder === null, run: () => { S.tmFolder = null; render(); } }, "-", ...seen.map(id => ({ lead: folderIcon(folder(id), 15), label: folderName(id), check: S.tmFolder === id, run: () => { S.tmFolder = id; render(); } }))]); },
    "tm-f-tag": (v, el) => openMenu(el, [{ icon: "hash", label: "All tags", check: !S.tmTag, run: () => { S.tmTag = null; render(); } }, ...(tmAllTags().length ? ["-"] : []), ...tmAllTags().map(t => ({ icon: "hash", label: t, check: S.tmTag === t, run: () => { S.tmTag = t; render(); } }))]),
    "tm-csv": () => tmExport(),
    "tm-away": (v) => { D.timer.start += +v; closeLayer(); render(); toast("Away time removed"); },
    "tm-save": () => saveTimeDialog(),
    "tm-del": (v) => deleteTime(v),
    "tl-todo": (v) => openPanel("todo", v),
    "tl-layer": (v) => { S.tlLayers[v] = !S.tlLayers[v]; store.set("tlLayers", S.tlLayers); render(); },
    "tl-empty": () => { S.tlEmpty = !S.tlEmpty; store.set("tlEmpty", S.tlEmpty); render(); },
    "tl-add": (v, el) => tlAddMenu(el, v || null),
    // the folder is picked in each dialog; a deck gets a folder so its reviews show
    "tl-time": (v, el) => {
      const [a, b, fid] = v.split("|"), es = D.timeLog.filter(e => e.date >= a && e.date <= b && logFolder(e) === (fid || null)).sort((p, q) => p.date.localeCompare(q.date) || (p.start ?? -1) - (q.start ?? -1));
      openMenu(el, [{ head: (a === b ? fmtShort(a) : "Week of " + fmtShort(a)) + " · " + fmtMin(tmSum(es)) },
        ...es.map(e => ({ icon: "timer", label: tmWhat(e) + " · " + (a !== b ? fmtShort(e.date) + ", " : "") + tmDur(e.min), run: () => openTimeDialog(null, e.id) })), "-",
        { icon: "plus", label: "Add time", run: () => openTimeDialog(fid || null, null, a === b ? a : null) }, { icon: "clock", label: "Open time tracking", run: () => go("plan/time/sessions") }]);
    },
    "tl-add-any": (v, el) => openMenu(el, [{ head: "Add to a timeline" }, ...tlNewItems(null),
      { icon: "repeat", label: "Flashcard deck reviews…", run: () => openMenu(el, D.decks.length ? [{ head: "Which deck?" }, ...D.decks.map(k => ({ icon: "gallery-vertical-end", label: k.name + (k.folder ? "  ·  " + folderName(k.folder) : ""), run: () => A["deck-folder"](k.id, el) }))] : [{ icon: "gallery-vertical-end", label: "No decks yet" }]) }]),
    "tl-scale": (v) => { S.tlPx = TL_PX[v]; store.set("tlPx", S.tlPx); Object.keys(tlKeep).forEach(k => delete tlKeep[k]); render(); },
    "tl-today": () => document.querySelectorAll("[data-keepx]").forEach(el => { const tl = el.querySelector(".tlv"); tl && el.scrollTo({ left: Math.max(0, +tl.dataset.now - (el.clientWidth - TL_SIDE) * .3), behavior: "smooth" }); }),
    // markers that share a spot: a menu to open one of them
    "tl-cl": (v, el) => openMenu(el, (tlClusters[+v] || []).map(p => ({ icon: p.k === "todo" ? (p.x.done ? "circle-check" : "circle") : p.k === "event" ? "calendar" : "repeat", label: tlTip(p).split("\n")[0], run: () => { const [n, arg] = tlAct(p).split(/:(.*)/); A[n](arg, el); } }))),
    // the folder's own page, on its Timeline tab
    "tl-show": (v) => { if (!folder(v)) return; if (S.route !== "folder/" + v) go("folder/" + v); S.ftab = modOn(folder(v).space, "projects") ? "timeline" : "list"; render(); },
    "deck-sr": (v, el) => { const k = D.decks.find(x => x.id === v); k && deckSrMenu(el, k); },
    // pick a folder for a deck; its reviews then show on that folder's timeline
    "deck-folder": (v, el) => { const k = D.decks.find(x => x.id === v); if (!k) return;
      folderPicker(el || document.querySelector(".content .ph"), k.folder || null, fid => { k.folder = fid; k.sr.on = true; if (k.sr.next < TODAY_ISO) k.sr.next = TODAY_ISO; if (fid) revealFolder(fid); render(); toast(fid ? `${k.name} reviews now show on ${folderName(fid)}` : `${k.name} removed from its folder`); }); },
    qc: (v, el) => quickCreate(el, v || ctxFolder()),
    qcfam: (v, el) => { const [fam, fid] = v.split("|"); quickCreate(el, fid, [fam]); },
    close: () => closeLayer(),
    create: () => submitCreate(),
    "todo-edit": (v) => openPanel("todo", v),
    "dp-close": () => closePanel(),
    "dp-set": (v, el) => { const x = S.panel && todo(S.panel.id); if (!x) return;
      if (v === "prio") todoPrioMenu(el, x); else if (v === "due") todoDueMenu(el, x); else if (v === "dur") todoDurMenu(el, x);
      else if (v === "folder") folderPicker(el, x.folder || null, fid => moveItem("todo", x.id, fid));
      else if (v === "space") spacePicker(el, x.space, sp => moveToSpace("todo", x.id, sp)); },
    "dp-timer": () => { const x = S.panel && todo(S.panel.id); if (x) todoTimer(x); },
    "dp-trash": () => { const x = S.panel && todo(S.panel.id); if (!x) return; S.panel = null; trashItem("todo", x.id); render(); },
    "dg-set": (v, el) => { const g = S.panel && S.panel.t === "goal" && find("goal", S.panel.id); if (!g) return;
      if (v === "conf") openMenu(el, GOAL_ST.map(([k, l, icon]) => ({ icon, color: GOAL_C[k], label: l, check: g.conf === k, run: () => { g.conf = k; render(); } })));
      else if (v === "board") { const at = goalPlace(g); boardPicker(el, g.space, at && { b: at.b.id, c: at.k.col }, to => {
        if (at) at.b.cards.splice(at.b.cards.indexOf(at.k), 1);
        if (to) putOnBoard(to, "goal", g.id, g.space); render(); toast(to ? "On " + boardLabel(to) : at ? "Removed from " + at.b.name : "Not on a board"); }); }
      else if (v === "folder") folderPicker(el, g.folder || null, fid => moveItem("goal", g.id, fid));
      else if (v === "space") spacePicker(el, g.space, sp => moveToSpace("goal", g.id, sp)); },
    "dg-trash": () => { const g = S.panel && find("goal", S.panel.id); if (!g) return; S.panel = null; trashItem("goal", g.id); render(); },
    "gs-done": (v) => { const [gid, sid] = v.split("|"), g = find("goal", gid), s = g && (g.steps || []).find(x => x.id === sid); if (s) { s.done = !s.done; render(); } },
    "gs-del": (v) => { const [gid, sid] = v.split("|"), g = find("goal", gid); if (g) { g.steps = (g.steps || []).filter(x => x.id !== sid); render(); } },
    "todo-done": (v) => { const t = todo(v); if (!t) return; t.done = !t.done; closeLayer(); render(); toast(t.done ? "ToDo done" : "ToDo reopened"); },
    toast: (v) => toast(v),
    upload: () => pickFiles(ctxFolder()),
    study: (v) => { S.study = { deck: v, i: 0, flipped: false, good: 0, started: Date.now() }; go("wiki/flashcards/" + v); },
    flip: () => { S.study.flipped = !S.study.flipped; render(); },
    rate: (v) => { const k = D.decks.find(x => x.id === S.study.deck), card = k.cards[S.study.i]; card.known = v === "good"; if (v === "good") S.study.good++; S.study.i++; S.study.flipped = false; k.last = "now";
      if (S.study.i >= k.cards.length) { logLearning("study", k.name, S.study.good, k.cards.length); deckReviewed(k, S.study.good, k.cards.length, S.study.started ? Math.max(1, Math.round((Date.now() - S.study.started) / 1000)) / 60 : k.cards.length); }
      render(); },
    pick: (v) => { const p = S.practice; if (p.picked !== null) return; p.picked = +v; if (p.qs[p.i].options[p.picked] === p.qs[p.i].a) p.score++; render(); },
    "practice-next": () => { const p = S.practice; p.i++; p.picked = null; if (p.i >= p.qs.length) logLearning("practice", "Mixed decks", p.score, p.qs.length); render(); },
    "dump-deck": (v) => { S.dump = { deck: v, text: "", result: null }; render(); },
    "dump-check": () => { const t = document.getElementById("dump-text").value; if (!t.trim()) { toast("Write something first"); return; }
      const b = S.dump, deck = D.decks.find(k => k.id === b.deck) || D.decks[0]; b.text = t; b.result = t;
      logLearning("braindump", deck.name, deck.cards.filter(x => recalled(t, x.a)).length, deck.cards.length); render(); },
    "dump-reset": () => { S.dump.text = ""; S.dump.result = null; render(); },
    "practice-restart": () => { S.practice = null; render(); },
    "tutor-ask": (v) => tutorAsk(v),
    open: (v) => { const [t, id] = v.split("|"); openItem(t, id); },
    imenu: (v, el) => { const [t, id] = v.split("|"); itemMenu(el, t, id); },
    move: (v, el) => { const [t, id] = v.split("|"), x = find(t, id); if (x) folderPicker(el, x.folder || null, fid => moveItem(t, id, fid)); },
    star: (v) => { const [t, id] = v.split("|"), x = find(t, id); if (x) { x.starred = !x.starred; render(); toast(x.starred ? "Starred" : "Unstarred"); } },
    trash: (v) => { const [t, id] = v.split("|"), x = find(t, id); if (!x) return; const here = S.route === TYPES[t].route(x); trashItem(t, id); here ? go("files/trash") : render(); },
    "trash-restore": (v) => { const e = D.trash[+v]; restoreTrash(+v); if (e && e.type === "file" && S.route === "files/file/" + e.item.id) render(); else render(); },
    "trash-purge": (v) => { const e = D.trash[+v]; if (!e) return; confirmDelete("Delete forever?", `“${TYPES[e.type].name(e.item)}” will be removed permanently. This can’t be undone.`, () => { D.trash.splice(D.trash.indexOf(e), 1); go("files/trash"); toast("Deleted forever"); }); },
    "trash-empty": () => { const n = D.trash.length;
      confirmDelete("Empty trash?", `${n} ${n === 1 ? "element" : "elements"} will be removed permanently. This can’t be undone.`, () => { D.trash = []; render(); toast("Trash emptied"); }); },
    openfolder: (v) => { S.openFolders.add(v); go("folder/" + v); },
    fmenu: (v, el) => folderMenu(el, v),
    fsettings: (v) => openFolderSettings(v),
    ftab: (v) => { S.ftab = v; render(); },
    "fd-save": () => saveFolderDialog(),
    "fd-icon": (v) => { S.fdraft.icon = v; delete S.fdraft.emoji; redrawFolderDialog(); },
    "fd-color": (v) => { S.fdraft.color = v === "none" ? "" : v; redrawFolderDialog(); },
    "fd-kb": () => { syncFolderDraft(); const d = S.fdraft, parent = folder(d.parent), inh = parent ? kbState(parent).on : false; d.kb = !(d.kb != null ? d.kb : inh); redrawFolderDialog(); },
    "fd-kb-inherit": () => { syncFolderDraft(); delete S.fdraft.kb; redrawFolderDialog(); },
    "cd-toggle": (v) => { const f = folder(v); if (!f || !f.project) return; if (f.project.noCountdown) delete f.project.noCountdown; else f.project.noCountdown = true; render(); },
    "fd-project": () => { syncFolderDraft(); S.fdraft.project = S.fdraft.project ? null : { target: "", start: TODAY_ISO }; redrawFolderDialog(); },
    "fd-parent": (v, el) => { syncFolderDraft(); folderPicker(el, S.fdraft.parent || null, pid => { S.fdraft.parent = pid; redrawFolderDialog(); }, S.fdraft.id ? subtreeIds(S.fdraft.id) : []); },
    "fdel-keep": (v) => deleteFolder(v, false),
    "fdel-all": (v) => deleteFolder(v, true),
    "reset-data": () => confirmDelete("Reset workspace?", "Everything saved in this browser is deleted and the workspace starts over with only the sample folder.", () => { clearTimeout(saveTimer); store.set("data", null); store.set("route", "pin/inbox"); location.reload(); }),
    opensec: (v) => { const [key, route] = v.split("|"); S.closedSecs.delete(key); store.set("closedSecs", [...S.closedSecs]); go(route); },
    "kb-menu": (v, el) => openMenu(el, [
      { icon: "book-marked", label: "Open", run: () => go("files/kb/" + v) }, "-",
      { icon: "trash-2", color: "var(--danger)", label: "Delete collection", run: () => { D.knowledge.splice(D.knowledge.findIndex(x => x.id === v), 1); render(); toast("Collection deleted — its files are untouched"); } }]),
    "kb-remove": (v) => { const [id, name] = v.split("|"), k = D.knowledge.find(x => x.id === id); k.files = k.files.filter(n => n !== name); render(); toast("Removed from " + k.name); },
    "summary-src": (v) => { S.summary = v; render(); },
    "summary-note": () => { const s = summarySource(S.summary), id = "n" + Date.now().toString(36);
      D.notes.unshift({ id, title: "Summary: " + s.title, body: s.points.map(x => "• " + x).join("\n"), labels: [], updated: "now", folder: null }); toast("Saved to Notes"); },
    "tutor-send": () => tutorAsk(document.getElementById("tutor-prompt").value),
    "tutor-clear": () => { D.tutorLog.length = 0; render(); },
    "note-add": () => openCreate({ t: "note", folder: null }),
    "note-labels": (v, el) => { const n = D.notes.find(x => x.id === v); n.labels = n.labels || [];
      openMenu(el, Object.keys(D.labels).map(l => ({ lead: `<span style="width:15px;display:grid;place-items:center"><span style="width:8px;height:8px;border-radius:99px;background:${D.labels[l]}"></span></span>`, label: l, check: n.labels.includes(l),
        run: () => { n.labels = n.labels.includes(l) ? n.labels.filter(x => x !== l) : n.labels.concat(l); n.updated = "now"; render(); } }))); },
    "note-menu": (v, el) => itemMenu(el, "note", v),
    "note-new-menu": (v, el) => openMenu(el, [
      { icon: "file-text", label: "Blank note", run: () => A["note-add"]() },
      { icon: "layout-template", label: "Meeting notes template", run: () => { const n = { id: uid("n"), title: "", body: "", labels: [], updated: "now", folder: null }; D.notes.unshift(n); S.openFolders.add("x-notes"); go("work/notes/" + n.id); n.title = "Meeting notes " + TODAY.getDate() + " " + MONTHS[TODAY.getMonth()]; n.body = "Attendees:\nAgenda:\nDecisions:\nNext steps:"; render(); } }]),
    "notes-filter": (v, el) => openMenu(el, [{ icon: "list", label: "All labels", check: !S.notesLabel, run: () => { S.notesLabel = null; render(); } }, "-"].concat(Object.keys(D.labels).map(l => ({ lead: `<span style="width:15px;display:grid;place-items:center"><span style="width:8px;height:8px;border-radius:99px;background:${D.labels[l]}"></span></span>`, label: l, check: S.notesLabel === l, run: () => { S.notesLabel = l; render(); } })))),
    "notes-clear": () => { S.notesLabel = null; render(); },
    "notes-more": (v, el) => openMenu(el, [{ icon: "plus", label: "New note", run: () => A["note-add"]() }, { icon: "link", label: "Copy link to collection", run: () => toast("Link copied") }]),
    "note-del": (v) => { trashItem("note", v); go("work/notes"); },
    "cv-add": (kind) => { const wrap = document.querySelector(".canvas-wrap"), n = curBoard().items.length; addCanvasItem(kind, (wrap ? wrap.scrollLeft : 0) + 60 + n * 24 % 240, (wrap ? wrap.scrollTop : 0) + 60 + n * 24 % 240); },
    "cv-del": (v) => { const b = boardOf(v); b.items.splice(b.items.findIndex(c => c.id === v), 1); render(); },
    openrow: (v) => { const [id, route] = v.split("|"); S.openFolders.add(id); store.set("openFolders", [...S.openFolders]); go(route); },
    "canvas-menu": (v, el) => openMenu(el, [
      { icon: "layout-dashboard", label: "Open", run: () => go("work/canvas/" + v) },
      { icon: "copy-plus", label: "Duplicate", run: () => { const b = D.canvases.find(x => x.id === v), s = Date.now().toString(36);
        D.canvases.splice(D.canvases.indexOf(b) + 1, 0, { id: "b" + s, name: b.name + " (copy)", updated: "now", folder: b.folder || null, items: b.items.map((c, n) => Object.assign({}, c, { id: "cv" + s + n })) }); render(); toast("Canvas duplicated"); } },
      { icon: "folder-input", label: "Move to folder…", run: () => A.move("canvas|" + v, el) }, "-",
      { icon: "trash-2", color: "var(--danger)", label: "Move to trash", run: () => { trashItem("canvas", v); S.route === "work/canvas/" + v ? go("work/canvas") : render(); } }]),
    "canvas-add": () => openCreate({ t: "canvas", folder: null }),
    tfold: (v) => { S.openFolders.has(v) ? S.openFolders.delete(v) : S.openFolders.add(v); store.set("openFolders", [...S.openFolders]); render(); },
    newfolder: (v) => createItem("folder", v || null),
    newcollection: () => { const id = uid("kb"); D.knowledge.push({ id, name: "New collection", files: [] }); S.openFolders.add(id); S.closedSecs.delete("kbase"); render(); toast("Collection created"); },
    timer: () => D.timer.running ? tmStop() : tmStart(),
    "asst-toggle": () => { S.asst.open = !S.asst.open; render(); if (S.asst.open) focusAsst(); },
    "asst-send": () => askPanel(document.getElementById("asst-prompt").value),
    "asst-ask": (v) => askPanel(v),
    "asst-new": () => { S.asst.chatId = null; S.asst.draft = ""; render(); focusAsst(); },
    "asst-mode": (v, el) => { el.classList.add("on"); openMenu(el, ASST_MODES.map(m => ({ icon: m.icon, label: m.label, check: S.asst.mode === m.id, run: () => { S.asst.mode = m.id; render(); focusAsst(); } }))); },
    "asst-model": (v, el) => openMenu(el, MODELS.map(m => ({ icon: "asterisk", color: "#d97757", label: m, check: S.asst.model === m, run: () => { S.asst.model = m; render(); } }))),
    "asst-history": (v, el) => openMenu(el, D.chats.length ? D.chats.map(c => ({ icon: "message-square", label: c.title, check: S.asst.chatId === c.id, run: () => { S.asst.chatId = c.id; render(); } })) : [{ icon: "message-square", label: "No chats yet" }]),
    "asst-more": (v, el) => openMenu(el, [
      { icon: "maximize-2", label: "Open as full page", run: () => { const id = S.asst.chatId; S.asst.open = false; go(id ? "ai/" + id : "ai/new"); } },
      { icon: "eraser", label: "Clear conversation", run: () => { const c = D.chats.find(x => x.id === S.asst.chatId); if (c) c.log = []; render(); } }, "-",
      { icon: "x", label: "Close", run: () => { S.asst.open = false; render(); } }]),
    todo: (v, el) => {
      const t = todo(v), row = t && !t.done && el && el.closest(".todos .todo");
      if (!t) return;
      if (row && !matchMedia("(prefers-reduced-motion: reduce)").matches) { todoTickOff(row, t); return; }
      t.done = !t.done; render(); todoArrive(t.id);
    },
    "todo-del": (v) => { trashItem("todo", v); render(); },
    "rev-open": (v) => openRev(v),
    "ibx-type": (v) => { const F = ibxFilter(); F.types[v] = !F.types[v]; ibxSet(); },
    "ibx-folder": (v, el) => ibxFolderMenu(el),
    "td-prio": v => { const F = todoFilter(), p = +v; F.prio = F.prio.includes(p) ? F.prio.filter(x => x !== p) : [...F.prio, p]; todoFSet(); },
    "td-folder": (v, el) => { const F = todoFilter(); folderPickMenu(el, F.folder, id => { F.folder = id; todoFSet(); }); },
    "td-due": (v, el) => { const F = todoFilter(), item = ([k, l, i]) => ({ icon: i, label: l, check: F.due === k, run: () => { F.due = k; todoFSet(); } }); openMenu(el, [item(TD_DUE[0]), "-", ...TD_DUE.slice(1).map(item)]); },
    "td-reset": () => { Object.assign(todoFilter(), { prio: [], folder: "", due: "", q: "" }); todoFSet(); },
    "td-q-clear": () => { todoFilter().q = ""; render(); const q = document.getElementById("td-q"); if (q) q.focus(); },
    "ibx-order": (v) => { ibxFilter().order = v; ibxSet(); },
    "ibx-sortmenu": (v, el) => { const F = ibxFilter(); openMenu(el, [{ head: "Sort by" }, ...IBX_ORDERS.map(([k, l]) => ({ icon: { time: "clock", type: "shapes", folder: "folder", prio: "circle-arrow-up" }[k], label: l, check: F.order === k, run: () => { F.order = k; ibxSet(); } }))]); },
    "ibx-reset": () => { const F = ibxFilter(); F.types = Object.fromEntries(IBX_KINDS.map(([k]) => [k, true])); F.folder = ""; ibxSet(); },
    "rev-done": (v) => revDone(v),
    "rev-later": (v) => openReschedule(v),
    "rv-quick": (v) => { const i = layer && layer.querySelector("#rv-date"); if (i) i.value = addIso(TODAY_ISO, +v); },
    "rv-save": () => saveReschedule(),
    pref: (k) => { S.prefs[k] = !S.prefs[k]; render(); },
    savews: () => { const v = document.getElementById("wsname").value.trim(); if (v) { D.workspace.name = v; D.workspace.initial = v[0].toUpperCase(); } render(); toast("Workspace saved"); },
    ask: (v) => ask(v),
    send: () => { const p = document.getElementById("prompt"); ask(p.value); },
    // the space switcher: Start, every space, a new one; then the open space's own settings and the workspace's
    wsmenu: (v, el) => openMenu(el, [
      { lead: START_TILE(16), label: "Start", check: !S.space, kbd: S.space ? ["0"] : null, run: () => go("start") },
      { head: "Spaces" },
      ...D.spaces.map(s => ({ lead: spaceTile(s, 16), label: s.name, check: S.space === s.id, run: () => A.space(s.id) })),
      { icon: "plus", label: "New space…", run: () => openSpaceDialog(null) },
      "-",
      { icon: "settings", label: "Settings", run: () => go(S.space ? "settings/space/" + S.space : "settings/general") },
      { icon: "users", label: "Invite members", run: () => go("settings/members") },
      "-", { icon: "panel-left", label: "Collapse sidebar", kbd: ["["], run: () => A.collapse() }]),
    usermenu: (v, el) => openMenu(el, [{ icon: "user-round", label: "Profile", run: () => go("settings/profile") }, { icon: "palette", label: "Preferences", run: () => go("settings/preferences") }, { icon: "settings", label: "Settings", kbd: [","], run: () => go("settings/general") }, { icon: "keyboard", label: "Keyboard shortcuts", run: openShortcuts }, "-", { icon: "log-out", label: "Sign out", run: () => toast("Signed out (prototype)") }]),
    "d-prio": (v, el) => openMenu(el, D.priorities.map(p => ({ icon: p.icon, color: p.color, label: p.name, check: S.draft.prio === p.id, run: () => { S.draft.prio = p.id; refreshDraftChips(); } }))),
    "d-due": (v, el) => openMenu(el, [["Today", 0], ["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]].map(([l, n]) => ({ icon: "calendar", label: l + "  ·  " + plusDays(n), check: S.draft.due === plusDays(n), run: () => { S.draft.due = plusDays(n); refreshDraftChips(); } })).concat(["-", { icon: "calendar-x", label: "No date", check: !S.draft.due, run: () => { S.draft.due = null; refreshDraftChips(); } }])),
    "d-dur": (v, el) => openMenu(el, DUR_OPTS.map(m => ({ icon: "timer", label: fmtDur(m), check: S.draft.dur === m, run: () => { S.draft.dur = m; refreshDraftChips(); } })).concat(["-", { icon: "timer-off", label: "No duration", check: !S.draft.dur, run: () => { S.draft.dur = null; refreshDraftChips(); } }])),
    "d-folder": (v, el) => folderPicker(el, S.draft.folder, fid => { S.draft.folder = fid; if (fid && folder(fid)) S.draft.space = folder(fid).space; refreshDraftChips(); }),
    "d-more": (v, el) => { S.draft.more = !S.draft.more; el.classList.toggle("on", S.draft.more); },
    "nd-type": (v) => setCreateType(v),
    "nd-evmore": () => { // the full event editor (repeat, guests, reminders), with what was typed so far
      syncCreate(); const d = S.draft, st = d.start ? inputToMin(d.start) : null, all = st == null;
      const ev = newEvent({ type: "event", date: d.date || TODAY_ISO, start: all ? 0 : st, end: all ? 0 : Math.min(1440, st + (d.evdur || CP().duration)), allDay: all, folder: d.folder }, (d.name || "").trim());
      S.draft = null; closeLayer(); openEditor(null, ev);
    },
    "nd-space": (v, el) => openMenu(el, D.spaces.map(sp => ({ lead: spaceTile(sp, 16), label: sp.name, check: sp.id === S.draft.space, run: () => { syncCreate(); S.draft.space = sp.id; const f = folder(S.draft.folder); if (f && f.space !== sp.id) S.draft.folder = null; refreshDraftChips(); } }))),
    "nd-board": (v, el) => { syncCreate(); const d = S.draft; boardPicker(el, d.space, draftBoard(d), at => { d.board = at; refreshDraftChips(); }); },
    "nd-set": (v) => { const [k, val] = v.split("|"); syncCreate(); S.draft[k] = val; refreshDraftChips(); },
    "nd-conf": (v, el) => openMenu(el, GOAL_ST.map(([k, l, icon]) => ({ icon, color: GOAL_C[k], label: l, check: S.draft.conf === k, run: () => { syncCreate(); S.draft.conf = k; refreshDraftChips(); } }))),
    "nd-evdur": (v, el) => openMenu(el, DUR_OPTS.map(m => ({ icon: "timer", label: fmtDur(m), check: S.draft.evdur === m, run: () => { syncCreate(); S.draft.evdur = m; refreshDraftChips(); } }))),
  };
  Object.assign(A, CAL_A);

  document.addEventListener("click", e => {
    const mi = e.target.closest("[data-mi]");
    if (mi) { const it = menuItems[+mi.dataset.mi]; closeMenu(); it && it.run && it.run(); return; }
    if (menuEl && !e.target.closest(".menu")) { const wasOpen = menuEl; closeMenu(); if (wasOpen && !e.target.closest("[data-a]")) return; }
    if (calPop && !e.target.closest(".cal-pop,.scrim,.toast")) { closeCalPop(); if (!e.target.closest("[data-a]")) return; }
    const el = e.target.closest("[data-a]");
    if (!el) return;
    e.stopPropagation();
    const a = el.dataset.a, k = a.indexOf(":"), name = k < 0 ? a : a.slice(0, k), val = k < 0 ? undefined : a.slice(k + 1);
    A[name] && A[name](val, el);
  });

  // right-click on any element or folder opens its actions menu (text fields keep the browser menu); so does a page in the sidebar,
  // a card or a board
  document.addEventListener("contextmenu", e => {
    if (e.target.closest("[contenteditable='true'],input,textarea")) return;
    const at = { getBoundingClientRect: () => ({ left: e.clientX, top: e.clientY, bottom: e.clientY }) };
    const nv = e.target.closest("[data-nav]"), bk = e.target.closest("[data-bcard]"), bm = e.target.closest("[data-bmenu]");
    if (nv) { e.preventDefault(); return navMenu(at, nv.dataset.nav); }
    if (bk) { e.preventDefault(); const [bid, kid] = bk.dataset.bcard.split("|"); return boardCardMenu(at, bid, kid); }
    if (bm) { e.preventDefault(); return boardMenu(at, bm.dataset.bmenu); }
    const el = e.target.closest("[data-drag]");
    if (!el) return;
    e.preventDefault();
    const [t, id] = el.dataset.drag.split(":");
    t === "folder" ? folderMenu(at, id) : itemMenu(at, t, id);
  });
  // drag elements or folders onto a folder row (sidebar, folder page, timelines) to move them there
  let dragKey = null;
  document.addEventListener("dragstart", e => {
    const el = e.target.closest && e.target.closest("[data-drag]");
    if (!el || el.getAttribute("draggable") !== "true") return;
    dragKey = el.dataset.drag; e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", dragKey); } catch (err) {}
    setTimeout(() => el.classList.add("drag-src"));
  });
  document.addEventListener("dragend", () => { dragKey = null; document.querySelectorAll(".drag-src,.drop-hi").forEach(x => x.classList.remove("drag-src", "drop-hi")); });
  document.addEventListener("dragover", e => {
    const el = dragKey && e.target.closest("[data-drop]"); if (!el) return;
    const [t, id] = dragKey.split(":"); if (t === "folder" && subtreeIds(id).includes(el.dataset.drop)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move";
    document.querySelectorAll(".drop-hi").forEach(x => x !== el && x.classList.remove("drop-hi")); el.classList.add("drop-hi");
  });
  document.addEventListener("dragleave", e => { const el = e.target.closest && e.target.closest("[data-drop]"); if (el && !el.contains(e.relatedTarget)) el.classList.remove("drop-hi"); });
  document.addEventListener("drop", e => {
    const el = dragKey && e.target.closest("[data-drop]"); if (!el) return;
    e.preventDefault();
    const [t, id] = dragKey.split(":"), fid = el.dataset.drop || null; dragKey = null;
    t === "folder" ? moveFolder(id, fid) : moveItem(t, id, fid);
  });
  // a folder or an element dropped on a space's card on Start moves to that space
  const spaceDrop = e => { const el = dragKey && e.target.closest && e.target.closest("[data-drop-space]"), t = dragKey && dragKey.split(":")[0]; return el && (t === "folder" || TYPES[t]) ? el : null; };
  document.addEventListener("dragover", e => { const el = spaceDrop(e); if (!el) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; el.classList.add("drop-hi"); });
  document.addEventListener("dragleave", e => { const el = e.target.closest && e.target.closest("[data-drop-space]"); if (el && !el.contains(e.relatedTarget)) el.classList.remove("drop-hi"); });
  document.addEventListener("drop", e => {
    const el = spaceDrop(e); if (!el) return;
    e.preventDefault(); el.classList.remove("drop-hi");
    const [t, id] = dragKey.split(":"); dragKey = null;
    moveToSpace(t, id, el.dataset.dropSpace);
  });
  // sidebar: drag a page to a new place in its group, into the pinned group (pins it), or out of it into its own area (unpins it)
  let navDrag = null;
  const navClear = () => document.querySelectorAll(".nv-ins-top,.nv-ins-bot,.nv-over").forEach(x => x.classList.remove("nv-ins-top", "nv-ins-bot", "nv-over"));
  const navSpot = e => {
    const grp = navDrag && e.target.closest && e.target.closest("[data-navgrp]"); if (!grp) return null;
    const g = grp.dataset.navgrp, p = pageByKey(navDrag), from = D.nav.pinned.includes(navDrag) ? "pinned" : p.area;
    if (g !== "pinned" && g !== p.area) return null; // a page only goes to the top or back to its own area
    const rows = [...grp.querySelectorAll(":scope > [data-nav], :scope > .tree > [data-nav]")].filter(x => x.dataset.nav !== navDrag);
    const before = rows.find(x => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    return { grp, g, from, before, last: rows[rows.length - 1] };
  };
  document.addEventListener("dragstart", e => {
    const el = e.target.closest && e.target.closest("[data-nav]"); if (!el) return;
    navDrag = el.dataset.nav; e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", navDrag); } catch (err) {}
    setTimeout(() => el.classList.add("drag-src"));
  });
  document.addEventListener("dragover", e => {
    const s = navSpot(e); if (!s) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move"; navClear(); s.grp.classList.add("nv-over");
    if (s.before) s.before.classList.add("nv-ins-top"); else if (s.last) s.last.classList.add("nv-ins-bot");
  });
  document.addEventListener("drop", e => {
    const s = navSpot(e); if (!s) return;
    e.preventDefault(); navClear();
    const k = navDrag, ref = s.before ? s.before.dataset.nav : s.last ? s.last.dataset.nav : null, after = !s.before; navDrag = null;
    if (s.g !== s.from) return navPin(k, s.g === "pinned", ref, after);
    if (ref) { navPlace(k, ref, after); render(); }
  });
  document.addEventListener("dragend", () => { navDrag = null; navClear(); });

  // boards: drag a card within its column or into another one; a line shows where it lands
  let bkDrag = null;
  const bkClear = () => document.querySelectorAll(".bk-ins-top,.bk-ins-bot,.bd-over").forEach(x => x.classList.remove("bk-ins-top", "bk-ins-bot", "bd-over"));
  const bkSpot = e => {
    const col = bkDrag && e.target.closest && e.target.closest("[data-bcol]"); if (!col || col.dataset.bcol.split("|")[0] !== bkDrag.split("|")[0]) return null;
    const cards = [...col.querySelectorAll("[data-bcard]")].filter(x => x.dataset.bcard !== bkDrag);
    const before = cards.find(x => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    return { col, before, last: cards[cards.length - 1] };
  };
  document.addEventListener("dragstart", e => {
    const el = e.target.closest && e.target.closest("[data-bcard]"); if (!el || el.getAttribute("draggable") !== "true") return;
    bkDrag = el.dataset.bcard; e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", bkDrag); } catch (err) {}
    setTimeout(() => el.classList.add("drag-src"));
  });
  document.addEventListener("dragover", e => {
    const s = bkSpot(e); if (!s) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move"; bkClear(); s.col.classList.add("bd-over");
    if (s.before) s.before.classList.add("bk-ins-top"); else if (s.last) s.last.classList.add("bk-ins-bot");
  });
  document.addEventListener("drop", e => {
    const s = bkSpot(e); if (!s) return;
    e.preventDefault(); bkClear();
    const [bid, kid] = bkDrag.split("|"), b = board(bid), k = b && b.cards.find(x => x.id === kid); bkDrag = null; if (!k) return;
    b.cards.splice(b.cards.indexOf(k), 1); k.col = s.col.dataset.bcol.split("|")[1];
    const ref = s.before && b.cards.find(x => x.id === s.before.dataset.bcard.split("|")[1]);
    b.cards.splice(ref ? b.cards.indexOf(ref) : b.cards.length, 0, k);
    render();
  });
  document.addEventListener("dragend", () => { bkDrag = null; bkClear(); });
  // a text card saves when it loses the focus; one left empty goes away
  document.addEventListener("focusout", e => {
    if (e.target.id !== "bk-edit") return;
    const [bid, kid] = e.target.dataset.bk.split("|"), b = board(bid), k = b && b.cards.find(x => x.id === kid), card = e.target.closest(".bd-card");
    S.bEdit = null; if (!k) return;
    k.text = e.target.value.trim();
    if (!k.text) { b.cards.splice(b.cards.indexOf(k), 1); const n = card && card.closest(".bd-col") && card.closest(".bd-col").querySelector(".bd-count"); if (n) n.textContent = Math.max(0, +n.textContent - 1); card && card.remove(); }
    else if (card) card.outerHTML = boardCard(b, k);
    save();
  });

  // a goal's target date is picked right in the details panel
  document.addEventListener("change", e => {
    const id = e.target.dataset && e.target.dataset.goalTarget, g = id && find("goal", id); if (!g) return;
    if (e.target.value) g.target = e.target.value; else { delete g.target; delete g.targetTime; }
    render();
  });

  // canvas: add a card where you double-click, drag cards by their handle (moves the element directly, saves on release)
  function addCanvasItem(kind, x, y) {
    const id = "cv" + Date.now().toString(36);
    curBoard().items.push({ id, kind, text: "", x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), w: kind === "sticky" ? 180 : 220, color: "amber" });
    render(); setTimeout(() => { const el = document.querySelector(`[data-edit="canvas:${id}"]`); el && el.focus(); });
  }
  // Files: a click selects, a double-click opens (on a touch screen a tap opens); a click on empty space clears the selection
  const fxTouch = matchMedia("(hover: none)").matches;
  document.addEventListener("click", e => {
    const fx = e.target.closest && e.target.closest(".fx"); if (!fx || e.target.closest("[data-a],[contenteditable='true'],button,input")) return;
    const el = e.target.closest("[data-fsel]");
    if (el && fxTouch) return fxOpen(el.dataset.fsel);
    fxSelect(el ? el.dataset.fsel : null);
  });
  document.addEventListener("dblclick", e => { const el = e.target.closest && e.target.closest(".fx [data-fsel]"); if (!el || e.target.closest("[contenteditable='true'],button")) return; fxOpen(el.dataset.fsel); });
  document.addEventListener("contextmenu", e => { const el = e.target.closest && e.target.closest(".fx [data-fsel]"); if (el) fxSelect(el.dataset.fsel); }, true);
  document.addEventListener("dblclick", e => {
    const cv = e.target.id === "canvas" && e.target; if (!cv) return;
    const r = cv.getBoundingClientRect(); addCanvasItem("card", e.clientX - r.left - 20, e.clientY - r.top - 14);
  });
  let drag = null;
  document.addEventListener("pointerdown", e => {
    const grip = e.target.closest(".cv-grip"); if (!grip || e.target.closest("button")) return;
    const el = grip.closest(".cv-item"); e.preventDefault();
    drag = { el, id: el.dataset.cv, dx: e.clientX - el.offsetLeft, dy: e.clientY - el.offsetTop }; el.classList.add("dragging");
  });
  document.addEventListener("pointermove", e => { if (!drag) return; drag.el.style.left = Math.max(0, e.clientX - drag.dx) + "px"; drag.el.style.top = Math.max(0, e.clientY - drag.dy) + "px"; });
  document.addEventListener("pointerup", () => {
    if (!drag) return; const c = cvFind(drag.id);
    if (c) { c.x = drag.el.offsetLeft; c.y = drag.el.offsetTop; } drag.el.classList.remove("dragging"); drag = null;
  });

  // keep the assistant draft across re-renders
  document.addEventListener("input", e => { const ed = e.target.dataset && e.target.dataset.edit || ""; if (ed.startsWith("goal-title:")) document.querySelectorAll(`[data-gt="${ed.slice(11)}"]`).forEach(n => n.textContent = e.target.innerText.trim()); if (ed.startsWith("todo-text:")) document.querySelectorAll(`[data-tt="${ed.slice(10)}"]`).forEach(n => n.textContent = e.target.innerText.trim());
    if (e.target.id === "asst-prompt") S.asst.draft = e.target.value; if (e.target.id === "dump-text") S.dump.text = e.target.value; });

  // inline edits (titles, descriptions, notes) save on blur
  document.addEventListener("focusout", e => {
    const el = e.target.closest && e.target.closest("[data-edit]");
    if (!el) return;
    const [kind, id, n] = el.dataset.edit.split(":"), text = el.innerText.trim();
    if (kind === "goal-title" || kind === "goal-desc" || kind === "goal-step") { // a goal from the details panel; an empty title keeps the old one
      const g = find("goal", id); if (!g) return;
      if (kind === "goal-title") { if (text) g.title = text; else el.textContent = g.title; }
      else if (kind === "goal-desc") g.desc = text;
      else { const s = (g.steps || []).find(x => x.id === n); if (s) { if (text) s.text = text; else g.steps.splice(g.steps.indexOf(s), 1); } }
    }
    if (kind === "note-title" || kind === "note-body") { // update the list row in place (no re-render, so the next click still lands)
      const note = D.notes.find(x => x.id === id); if (!note) return;
      note[kind === "note-title" ? "title" : "body"] = text; note.updated = "now";
      if (kind === "note-title") document.querySelectorAll(`[data-note-title="${id}"], .sidebar [data-a="go:work/notes/${id}"] .lbl`).forEach(el => el.textContent = text || "Untitled");
    }
    if (kind === "todo-text") { // an empty title keeps the old one; calendar blocks of the ToDo carry its title
      const t = todo(id); if (!t) return;
      if (text) { t.text = text; D.events.forEach(ev => { if (ev.todo === id) ev.title = text; }); } else el.textContent = t.text;
    }
    if (kind === "canvas") { const c = cvFind(id); if (c) c.text = text; }
    if (kind === "sticky") { const x = find("sticky", id); if (!x) return;
      if (!text && x.fresh) { D.stickies.splice(D.stickies.indexOf(x), 1); const card = el.closest(".sticky-card"); card && card.remove(); }
      else { if (x.text !== text) x.updated = "now"; x.text = text; delete x.fresh; } }
    if (kind === "folder-name") { // no re-render here, so a click that ended the edit still lands
      const f = folder(id); S.frename = null; if (!f) return;
      if (text) f.name = text; else el.textContent = f.name;
      el.removeAttribute("contenteditable"); el.classList.remove("editable"); delete el.dataset.edit;
      const tile = el.closest("[data-fsel]"); if (tile) { tile.setAttribute("draggable", "true"); tile.title = f.name; }
      document.querySelectorAll(`.sidebar [data-a="openfolder:${id}"] .lbl`).forEach(x => x.textContent = f.name);
    }
    if (kind === "board-name") { const b = board(id); if (b) { if (text) b.name = text; else el.textContent = b.name; document.querySelectorAll(`.sidebar [data-a="go:plan/boards/${id}"] .lbl`).forEach(x => x.textContent = b.name); } }
    if (kind === "bcol-name") { const b = board(id), c = b && b.cols.find(x => x.id === n); if (c) { if (text) c.name = text; else el.textContent = c.name; } }
    save();
  });

  document.addEventListener("keydown", e => {
    const typing = /INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") { e.preventDefault(); if (!layer) openPalette(); else if (layer.querySelector(".palette")) closeLayer(); return; } // search; the browser's "save page" never shows
    if (e.key === "Escape" && /^folder-name:/.test((e.target.dataset && e.target.dataset.edit) || "")) { const f = folder(e.target.dataset.edit.split(":")[1]); if (f) e.target.textContent = f.name; e.target.blur(); return; }
    if (e.key === "Escape") { if (menuEl) closeMenu(); else if (layer) closeLayer(); else if (calPop) closeCalPop(); else if (typing) e.target.blur(); else if (S.panel) closePanel(); return; }
    if (e.altKey && layer && S.draft && layer.querySelector(".nd") && /^Digit[1-9]$/.test(e.code)) { e.preventDefault(); const T = newTypes(S.draft.space)[+e.code.slice(5) - 1]; if (T) setCreateType(T[0]); return; }
    if (e.key === "Enter" && e.target.dataset && /^todo-text:/.test(e.target.dataset.edit || "")) { e.preventDefault(); e.target.blur(); return; }
    if (e.target.id === "gs-new" && e.key === "Enter") { // a new milestone; the field stays ready for the next one
      e.preventDefault(); const g = find("goal", e.target.dataset.goal), text = e.target.value.trim();
      if (g && text) { (g.steps = g.steps || []).push({ id: uid("gs"), text, done: false }); render(); const n = document.getElementById("gs-new"); n && n.focus(); }
      return;
    }
    if (e.key === "Enter" && e.target.dataset && /^(goal-title|goal-step|board-name|bcol-name|folder-name):/.test(e.target.dataset.edit || "")) { e.preventDefault(); e.target.blur(); return; }
    if (e.target.id === "bk-edit" && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.target.blur(); return; }
    if (e.target.id === "sp-name" && e.key === "Enter") { e.preventDefault(); e.target.blur(); return; }
    if (layer && layer.querySelector(".cal-ed") && ((e.metaKey || e.ctrlKey) && e.key === "Enter" || (e.target.id === "ce-title" && e.key === "Enter"))) { e.preventDefault(); saveEd(); return; }
    if (layer && S.tdraft && layer.querySelector("#tm-note") && e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); saveTimeDialog(); return; }
    if (e.target.id === "ce-guest" && (e.key === "Enter" || e.key === ",")) { e.preventDefault(); syncEd(); addGuest(e.target.value); return; }
    if (e.target.id === "cd-h" && e.key === "Enter") { e.preventDefault(); A["cal-tdur"]("custom"); return; }
    if (e.target.id === "cq-title" && e.key === "Enter") { e.preventDefault(); saveQuick(); return; }
    if (e.target.id === "cc-name" && e.key === "Enter") { e.preventDefault(); saveCalDialog(); return; }
    if (e.target.id === "sd-name" && e.key === "Enter") { e.preventDefault(); saveSpaceDialog(); return; }
    if ((e.key === "Enter" || e.key === " ") && e.target.classList && e.target.classList.contains("st-space")) { e.preventDefault(); e.target.click(); return; }
    if (layer && S.rev && layer.querySelector(".rv") && e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); saveReschedule(); return; }
    if (e.target.id === "gd-date" && e.key === "Enter") { e.preventDefault(); A["cal-gd"](); return; }
    if (e.target.id === "cal-q" && e.key === "Enter") { e.preventDefault(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && layer && S.draft && layer.querySelector(".nd")) { e.preventDefault(); submitCreate(); return; }
    if (e.target.id === "fd-name" && e.key === "Enter") { e.preventDefault(); saveFolderDialog(); return; }
    if (e.target.id === "prompt" && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(e.target.value); return; }
    if (e.target.id === "tutor-prompt" && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); tutorAsk(e.target.value); return; }
    if (e.target.id === "asst-prompt" && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); askPanel(e.target.value); return; }
    if (e.target.id === "dtitle" && e.key === "Enter") { e.preventDefault(); submitCreate(); return; }
    if (e.target.id === "todo-new" && e.key === "Enter" && e.target.value.trim()) {
      const F = todoFilter(), t = { id: uid("t"), text: e.target.value.trim(), prio: F.prio.length === 1 ? F.prio[0] : 0, folder: F.folder && F.folder !== "none" ? F.folder : null };
      D.todos.unshift(t); render();
      if (!todoMatch()(t)) toast("ToDo added · the filter hides it");
      const inp = document.getElementById("todo-new"); inp && inp.focus(); return;
    }
    if (!typing && !layer && fxKey(e)) { e.preventDefault(); return; }
    if (typing || layer || e.metaKey || e.ctrlKey || e.altKey) return;
    if (S.route === "pin/calendar" && calKey(e)) return;
    if (/^wiki\/flashcards\/./.test(S.route) && S.study.deck) {
      if (e.key === " ") { e.preventDefault(); A.flip(); return; }
      if (S.study.flipped && (e.key === "1" || e.key === "2")) { A.rate(e.key === "1" ? "again" : "good"); return; }
    }
    if (S.route === "wiki/practice/test" && S.practice) {
      const n = "abcd".indexOf(e.key.toLowerCase()); if (n >= 0 && S.practice.picked === null && S.practice.qs[S.practice.i]) { A.pick(n); return; }
      if (e.key === "Enter" && S.practice.picked !== null) { A["practice-next"](); return; }
    }
    if (e.key === "c") { e.preventDefault(); openCreate(); }
    else if (e.key === "[") { S.collapsed = !S.collapsed; sbPeek = false; render(); }
    else if (e.key === "0") go("start");
    else if (/^[1-9]$/.test(e.key)) { const sp = D.spaces[+e.key - 1]; if (sp) A.space(sp.id); }
    else if (e.key === ",") A.product("settings");
  });

  // tick the Target tile's countdown and ring without re-rendering the page; once it reaches zero the tile is drawn anew
  setInterval(() => document.querySelectorAll("[data-cd]").forEach(el => {
    const f = folder(el.dataset.cd), t = f && f.project && tgtView(f); if (!t) return;
    if (el.dataset.live === "1" && !t.live) { const a = document.activeElement; if (!layer && !menuEl && !(a && /INPUT|TEXTAREA/.test(a.tagName))) render(); return; }
    const v = el.querySelector(".v"), k = el.querySelector(".tgt-t"), arc = el.querySelector(".tgt-ring .a");
    if (v.innerHTML !== t.v) v.innerHTML = t.v;
    if (k) k.textContent = t.k;
    if (arc) arc.setAttribute("stroke-dasharray", t.pct.toFixed(1) + " 100");
  }), 1000);
  // move the timelines' today line along with the clock
  setInterval(() => document.querySelectorAll(".tlv").forEach(tl => {
    const x = +tl.dataset.t0 + +tl.dataset.px * tlNowMin() / 1440; tl.dataset.now = x;
    tl.querySelectorAll(".tlv-now,.tlv-nowpill").forEach(n => { n.style.left = x + "px"; });
  }), 60000);
  // tick the running timer label without re-rendering the page
  setInterval(() => {
    if (!D.timer.running) return;
    if (D.timer.pomo && tmElapsed() >= tmPomo() * 6e4) { const len = tmPomo(); tmStop(); return toast(`${tmDur(len)} done · time for a short break`); }
    document.querySelectorAll("[data-tm-clock]").forEach(c => { c.textContent = tmClock(); });
    document.querySelectorAll("[data-tm-up]").forEach(c => { c.textContent = fmtClock(tmElapsed()); });
  }, 1000);
  setTimeout(tmAwayCheck);
  // the timer's note saves as it is typed; Enter starts the timer
  document.addEventListener("input", e => { if (e.target.id === "tm-q") { D.timer.note = e.target.value; save(); } });
  document.addEventListener("input", e => {
    if (e.target.id !== "td-q") return;
    const pos = e.target.selectionStart; todoFilter().q = e.target.value; render();
    const q = document.getElementById("td-q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
  });
  document.addEventListener("keydown", e => { if ((e.target.id === "tg-h" || e.target.id === "tg-m") && e.key === "Enter") { e.preventDefault(); A["dur-save"](); } });
  document.addEventListener("keydown", e => { if (e.target.id === "tm-q" && e.key === "Enter") { e.preventDefault(); if (D.timer.running) e.target.blur(); else tmStart(); } });

  // a saved space that is gone means Start; a page that needs a space opens in its own (or the last one)
  if (S.route === "start" || (S.space && !spaceById(S.space))) S.space = null;
  if (!S.space && !/^(start|pin|settings)$/.test(S.route.split("/")[0])) S.space = routeSpace(S.route) || lastSpaceId();
  render();
})();
