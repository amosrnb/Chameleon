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
    (D.hzRefs || []).filter(r => r.t === "box" && (r.text || "").trim()).forEach(r => { const lines = r.text.trim().split("\n"); D.notes.unshift({ id: r.id, title: lines[0].trim(), body: lines.slice(1).join("\n").trim(), updated: "now", folder: r.folder || null }); });
    D.trash = D.trash.filter(e => e.type !== "hzpage");
    delete D.hzPages; delete D.hzRefs;
  }
  D.horizons.forEach(g => { if (!D.boards && !GOAL_HS.some(c => c.id === g.h)) g.h = "now"; if (!["on", "risk", "off", "idea"].includes(g.conf)) g.conf = "idea"; if (!g.steps) g.steps = []; delete g.page; });
  D.trash.forEach(e => { if (e.type === "goal") delete e.item.page; });
  // Learn pages are gone: what older saves hold in them becomes notes, also in the trash
  const pageToNote = p => ({ id: p.id, title: p.title === "Untitled" ? "" : p.title, body: p.body.join("\n\n").trim(), updated: "now", folder: p.folder || null, starred: p.starred });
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
  const LAST_DEFAULT = { plan: "plan/timelines", work: "work/notes", wiki: "wiki/flashcards", files: "files/all", ai: "ai/home", settings: "settings/general" };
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
    fxQ: {}, fxQOpen: new Set(), // a folder's boxes: what is typed in each search, and the boxes whose search is open
    prefs: { notifications: true, digest: false, autoAssign: true, publicLinks: false },
    chatSeq: 3,
    ai: { busy: null, ctl: null, ready: null, model: "", draft: "", slash: null }, // the AI chat: the chat answering now, its stop, is a key there
    study: { deck: null }, // a round of learning a deck: see stBegin
    dkEdit: null, // the card being changed on a deck page: its id
    fcNew: null, // the New cards page: { deck, qh, ah (what is written on each side), added (ids of cards made on this visit), edit (a card being changed), keep (the draft meanwhile), from ("deck" when the deck page sent it) }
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
    board: { fam: "plan", label: "Board", plural: "Boards", icon: () => "square-kanban", list: () => D.boards || [], name: x => x.name || "Untitled board", route: x => "plan/boards/" + x.id },
    note: { fam: "content", label: "Note", plural: "Notes", icon: () => "file-text", list: () => D.notes, name: x => x.title || (x.body || "").split("\n")[0].slice(0, 48) || "Untitled", route: x => "work/notes/" + x.id },
    sticky: { fam: "content", label: "Sticky", plural: "Stickies", icon: () => "sticky-note", list: () => D.stickies, name: x => (x.text || "").split("\n")[0].slice(0, 48) || "Empty sticky", route: x => "work/stickies/" + x.id },
    canvas: { fam: "content", label: "Canvas", plural: "Canvases", icon: () => "layout-dashboard", list: () => D.canvases, name: x => x.name, route: x => "work/canvas/" + x.id },
    deck: { fam: "content", label: "Deck", plural: "Decks", icon: () => "gallery-vertical-end", list: () => D.decks, name: x => x.name, route: x => "wiki/flashcards/" + x.id },
    file: { fam: "content", label: "File", plural: "Files", icon: x => x.icon || "file", list: () => D.files, name: x => x.name, route: x => "files/file/" + x.id },
    chat: { fam: "content", label: "Chat", plural: "Chats", icon: () => "message-square", list: () => D.chats, name: x => x.title, route: x => "ai/" + x.id },
  };
  const TYPE_KEYS = Object.keys(TYPES);
  /* tags: one list for every element (ToDos, events, notes, goals, decks, files, tracked time …); an element keeps the names in `tags`.
     Notes had labels of their own: the ones in use became tags */
  const TAG_COLORS = ["var(--blue-500)", "var(--green-500)", "var(--violet-500)", "var(--amber-500)", "var(--red-500)", "var(--ice-300)", "var(--copper-300)", "var(--kestrel-600)"];
  const TAG_COLOR_NAMES = ["Blue", "Green", "Violet", "Amber", "Red", "Ice", "Copper", "Graphite"];
  if (!Array.isArray(D.tags)) { const used = new Set(D.notes.flatMap(n => n.labels || [])); D.tags = Object.entries(D.labels || {}).filter(([n]) => used.has(n)).map(([name, color]) => ({ name, color })); }
  D.notes.forEach(n => { if (n.labels) { if (n.labels.length) n.tags = [...new Set((n.tags || []).concat(n.labels))]; delete n.labels; } });
  delete D.labels;
  const tagKey = s => String(s || "").trim().replace(/^#+/, "").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 40);
  const tagFind = n => D.tags.find(t => t.name.toLowerCase() === String(n).toLowerCase());
  const tagColor = n => (tagFind(n) || {}).color || "var(--text-tertiary)";
  // a name into the list (a new one takes the next colour); returns the name as the list spells it
  function tagEnsure(n) { n = tagKey(n); if (!n) return null; const t = tagFind(n); if (t) return t.name; D.tags.push({ name: n, color: TAG_COLORS[D.tags.length % TAG_COLORS.length] }); return n; }
  const tagHolders = () => TYPE_KEYS.flatMap(t => TYPES[t].list() || []).concat(D.timeLog || []);
  const tagUses = n => tagHolders().filter(x => (x.tags || []).includes(n)).length;
  const tagsSet = (x, tags) => { if (tags.length) x.tags = tags; else delete x.tags; };
  // rename everywhere; onto a name that is taken, the two become one. Returns [new name, merged] or null
  function tagRename(old, name) {
    name = tagKey(name); const t = D.tags.find(x => x.name === old); if (!t || !name || name === old) return null;
    const other = D.tags.find(x => x !== t && x.name.toLowerCase() === name.toLowerCase()), to = other ? other.name : name;
    if (other) D.tags.splice(D.tags.indexOf(t), 1); else t.name = name;
    tagHolders().forEach(x => { if ((x.tags || []).includes(old)) x.tags = [...new Set(x.tags.map(n => n === old ? to : n))]; });
    return [to, !!other];
  }
  // a tag leaves the list and every element; the elements stay
  function tagDelete(n) { tagHolders().forEach(x => { if ((x.tags || []).includes(n)) tagsSet(x, x.tags.filter(k => k !== n)); }); D.tags = D.tags.filter(t => t.name !== n); }
  const tagDots = tags => tags.map(n => `<span class="tg-i"><span class="dot" style="background:${tagColor(n)}"></span>${esc(n)}</span>`).join("");
  const tagChip = (act, tags = []) => `<span class="chip tg-chip${tags.length ? "" : " is-empty"}" data-a="${act}" title="Tags">${ic("tag", 13)}${tags.length ? tagDots(tags) : "Tags"}</span>`;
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
  const routeMod = r => { const [p, a] = r.split("/"); return p === "wiki" ? "learn" : p === "files" && a === "kb" ? "ai" : p === "work" && a === "canvas" ? "canvas" : p === "plan" ? { timelines: "projects", roadmap: "projects", goals: "boards", boards: "boards", time: "time" }[a || "timelines"] || null : null; };
  const TYPE_MOD = { goal: "boards", board: "boards", deck: "learn", canvas: "canvas" };
  const LIST_MOD = { horizons: "boards", boards: "boards", decks: "learn", canvases: "canvas", timeLog: "time" };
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
  const AREAS = [["plan", "route", "Plan"], ["work", "kanban", "Work"], ["wiki", "notebook-text", "Learn"], ["files", "folder-open", "Files"], ["ai", "sparkles", "AI"]];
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
    { k: "ai", area: "ai", r: "ai/home", icon: "square-pen", label: "New chat", act: r => r === "ai/home" || r === "ai/new" },
  ];
  const NAV_DEFAULT = () => ({ pinned: ["inbox", "calendar", "todos"], hidden: [], order: {} });
  D.nav = Object.assign(NAV_DEFAULT(), D.nav);
  const pageByKey = k => PAGES.find(p => p.k === k);
  const pageOf = r => PAGES.find(p => r === p.r || r.startsWith(p.r + "/")) || (r.startsWith("files/file/") ? pageByKey("files") : r.startsWith("ai/") ? pageByKey("ai") : null);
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
        <button class="ib compose" data-a="qc" title="New  ${MOD}+C">${ic("square-pen")}</button>
      </div><div class="sb-group pinned" data-navgrp="pinned">${pinnedPages().map(navRow).join("")}</div></div>
      ${list.length ? `<div class="sb-group" data-navgrp="${a}">${list.map(navRow).join("")}</div>` : ""}
      ${a === "ai" ? section("chats", "Chats", aiChatList(), `<span class="ib sm sec-act" data-a="go:ai/home" title="New chat">${ic("plus", 14)}</span>`) : ""}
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
      ${section("adm", "Workspace", s("general", "building-2", "General") + s("tags", "tag", "Tags") + s("members", "users", "Members") + s("billing", "credit-card", "Billing and plans") + s("imports", "download", "Imports") + s("exports", "upload", "Exports"))}
      ${section("spc", "Spaces", D.spaces.map(sp => nav("settings/space/" + sp.id, "", sp.name, { lead: spaceTile(sp, 16) })).join("") + `<button class="nav" data-a="space-new">${ic("plus", 16, "var(--text-tertiary)")}<span class="lbl">New space</span></button>`)}
      ${section("acct", "Account", s("profile", "user-round", "Profile") + s("preferences", "palette", "Preferences") + s("sidebar", "sliders-horizontal", "Sidebar"))}
      ${sbFoot()}`;
  }
  // Settings › Sidebar: every page by group, to pin, hide and order
  // Settings › Tags: the one list. Rename in place (onto a taken name the two merge), pick a colour, see how often each is used, delete
  function tagSettings() {
    const rows = D.tags.map(t => { const n = tagUses(t.name); return `<div class="box-row tg-row"><button class="tg-col" data-a="tag-color:${esc(t.name)}" title="Colour" aria-label="Colour of ${esc(t.name)}"><span class="dot" style="background:${t.color}"></span></button>
      <input class="input tg-name" data-tag="${esc(t.name)}" value="${esc(t.name)}" aria-label="Tag name" autocomplete="off" spellcheck="false"><span class="tg-uses">${n ? n + (n === 1 ? " element" : " elements") : "Not used"}</span>
      <button class="ib sm" data-a="tag-del:${esc(t.name)}" title="Delete tag" aria-label="Delete ${esc(t.name)}">${ic("trash-2", 14)}</button></div>`; }).join("");
    return `<h1>Tags</h1><p class="desc">One list for everything: ToDos, events, notes, goals, decks, files and tracked time. Add tags when you create or edit something, or type #name in time tracking.</p>
      <div class="box">${rows}<div class="box-row tg-row tg-add"><span class="tg-col">${ic("plus", 14, "var(--text-tertiary)")}</span><input class="input tg-name" id="tag-new" placeholder="New tag, then Enter" autocomplete="off" spellcheck="false"></div></div>`;
  }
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
    if (t === "board") { const n = x.cards.filter(cardLive).length; return n + (n === 1 ? " card" : " cards"); }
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
    if (t === "note") return esc((x.tags || []).join(", "));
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
    let proj = "";
    if (f.project && modOn(f.space, "projects")) {
      const t = tgtView(f), pct = projProgress(f), over = t && t.p.left < 0, n = t ? Math.abs(t.p.left) : 0;
      const when = !t ? "No target date" : t.p.left === 0 ? "Target today" : `${fmtShort(iso(t.p.date))} · ${n} ${n === 1 ? "day" : "days"} ${over ? "over" : "left"}`;
      proj = `<button class="fd-proj" data-a="fsettings:${id}" title="Project settings">${ic("target", 14, over ? "var(--danger)" : "var(--text-tertiary)")}<span${over ? ' style="color:var(--danger)"' : ""}>${when}</span><span class="fd-prog"><span class="bar"><span style="width:${pct}%"></span></span>${pct}%</span></button>`;
    }
    // on top, like the inbox: the timeline of the folder, its subfolders' under it (opened from its lane)
    const tl = modOn(f.space, "projects") ? `<section class="ibx-card ibx-tl-card fx-tl"><div class="ibx-card-h"><h2 class="ibx-h2">Timeline</h2><div class="ibx-bar">${tlLayerChips()}
      <span class="ibx-bar-end"><button class="ib sm" data-a="tl-add:${id}" title="Add to this timeline">${ic("plus", 14)}</button><button class="ib sm" data-a="tl-today" title="Back to today  ·  Ctrl + wheel zooms, Shift + wheel scrolls">${ic("locate-fixed", 14)}</button></span></div></div>
      <div class="ibx-tl-scroll" data-keepx="f-${id}">${tlChart(subtreeIds(id), x => !!(x && x.id === id), { base: id })}</div></section>` : "";
    return viewFinder(id, (f.desc ? `<p class="coll-desc fx-desc">${esc(f.desc)}</p>` : "") + proj + tl);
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
      const due = srDue().length; // cards due in spaced repetition
      week += wkSec("Studied", `${seen} ${seen === 1 ? "card" : "cards"}`, ses.length ? `${ses.length} ${ses.length === 1 ? "session" : "sessions"} · ${seen ? Math.round(good / seen * 100) : 0}% known` : "No study sessions yet",
        due ? `<button class="btn sm wk-due" data-a="go:wiki/flashcards/${SR_ID}">${ic("repeat", 13)}${due} ${due === 1 ? "card" : "cards"} due in spaced repetition</button>` : "");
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
  const FX_MAX = 7;
  S.fxOrd = store.get("fxOrd", {}); // per kind: "name", "next" (what is coming first) or "late" (what is overdue first) // what a box on a folder page shows before "Show more"
  // an event still ahead: the day it (next) happens, today while it has not ended; null once it is over
  function evAhead(ev) {
    const now = nowMin(), span = ev.endDate ? isoDiff(ev.date, ev.endDate) : 0;
    const over = d => { const end = addIso(d, span); return end < TODAY_ISO || (end === TODAY_ISO && !ev.allDay && ev.end != null && ev.end <= now); };
    if (!ev.rrule) return over(ev.date) ? null : ev.date;
    return occurs(ev, TODAY_ISO, addIso(TODAY_ISO, 400)).find(d => !over(d)) || null;
  }
  const goalDone = g => !!g.done || goalPct(g) === 100; // marked done, or every milestone reached
  function viewFinder(fid, head = "") {
    const list = S.fview === "list", byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    const subs = kids(fid).map(x => ({ t: "folder", x })).sort((a, b) => byName(a.x.name, b.x.name));
    const done = e => e.t === "todo" && !!e.x.done; // ToDos that are done go last
    const items = fxItems(fid).sort((a, b) => (fid ? done(a) - done(b) : 0) || byName(fxName(a.t, a.x), fxName(b.t, b.x)));
    // by kind: a group per kind, folders first; by name: folders on top, then everything else in one list
    const groups = !fid && S.fsort === "name" ? [["", subs.concat(items)]] : [["folder", subs], ...TYPE_KEYS.map(t => [t, items.filter(i => i.t === t)])].filter(g => g[1].length);
    const key = e => e.t + ":" + e.x.id, ren = e => e.t === "folder" && S.frename === e.x.id;
    const sub = ({ t, x }) => t === "folder" ? (n => n + (n === 1 ? " item" : " items"))(fxCount(x)) : t === "sticky" ? "" : itemDetail(t, x);
    const small = ({ t, x }) => t === "folder" ? folderIcon(x, 16) : t === "sticky" ? ic("sticky-note", 16, stkCol(x)[1]) : ic(TYPES[t].icon(x), 16, "var(--text-secondary)");
    const big = ({ t, x }) => t === "folder" ? folderIcon(x, 46) : t === "sticky" ? `<span class="fx-stk" style="--c:${stkCol(x)[0]};--b:${stkCol(x)[1]}">${esc((x.text || "").slice(0, 70))}</span>` : ic(TYPES[t].icon(x), 32);
    const name = e => ren(e) ? `<span class="fx-name editable" contenteditable="true" data-edit="folder-name:${e.x.id}" spellcheck="false">${esc(e.x.name)}</span>` : `<span class="fx-name">${esc(fxName(e.t, e.x))}</span>`;
    const attrs = e => `data-fsel="${key(e)}" data-drag="${key(e)}"${e.t === "folder" ? ` data-drop="${e.x.id}"` : ""} draggable="${ren(e) ? "false" : "true"}"`;
    const cls = e => ` k-${e.t}${S.fsel === key(e) ? " sel" : ""}${e.t === "todo" && e.x.done ? " done" : ""}`;
    const tick = x => `data-a="todo:${x.id}" role="checkbox" aria-checked="${!!x.done}" title="${x.done ? "Mark as open" : "Mark as done"}"`; // in a folder a ToDo's circle ticks it off and on
    const tile = e => `<div class="fx-tile${cls(e)}" ${attrs(e)} title="${esc(fxName(e.t, e.x))}"><span class="fx-ic">${fid && e.t === "todo" ? `<button class="fx-tck" ${tick(e.x)}>${ic(e.x.done ? "circle-check" : "circle", 32)}</button>` : big(e)}</span>${name(e)}<span class="fx-sub">${sub(e)}</span></div>`;
    // a box per kind, one above the other (by name: one box for everything); a box shows FX_MAX and opens for the rest.
    // A box also opens by itself when what is selected or being renamed sits further down
    const row = e => `<div class="fx-row${cls(e)}" ${attrs(e)}><span class="fx-n">${small(e)}${name(e)}</span><span class="fx-k">${e.t === "folder" ? "Folder" : TYPES[e.t].label}</span><span class="fx-i">${sub(e)}</span>
      <button class="ib sm" data-a="${e.t === "folder" ? "fmenu:" + e.x.id : "imenu:" + e.t + "|" + e.x.id}" title="More">${ic("ellipsis", 14)}</button></div>`;
    const flat = () => groups.map(([t, es]) => {
      const closed = !!t && S.closedSecs.has("fx-" + t);
      const gh = t ? `<button class="fx-gh" data-a="sec:fx-${t}" aria-expanded="${!closed}">${ic(closed ? "chevron-right" : "chevron-down", 12)}<span class="label-mono">${t === "folder" ? "Folders" : TYPES[t].plural}</span><span class="fx-gn">${es.length}</span></button>` : "";
      return gh + (closed ? "" : list ? `<div class="fx-list">${es.map(row).join("")}</div>` : `<div class="fx-grid">${es.map(tile).join("")}</div>`);
    }).join("");
    const more = S.fxMore = S.fxMore || new Set();
    const t0 = !!fid || S.fsort !== "name"; // by kind: the box says the kind, by name each row does
    const brow = (e, s, c = "") => `<div class="fx-brow${cls(e)}${c}" ${attrs(e)}><span class="fx-bi">${e.t === "todo" ? `<button class="todo-ck${e.x.done ? " on" : ""}" ${tick(e.x)}>${e.x.done ? ic("check", 11) : ""}</button>` : small(e)}</span><span class="fx-bt">${name(e)}<span class="fx-bs">${[!t0 && (e.t === "folder" ? "Folder" : TYPES[e.t].label), s || sub(e)].filter(Boolean).join(" · ")}</span></span>
      <button class="ib sm" data-a="${e.t === "folder" ? "fmenu:" + e.x.id : "imenu:" + e.t + "|" + e.x.id}" title="More">${ic("ellipsis", 14)}</button></div>`;
    // up to FX_MAX of a list and its "Show more"; k names the list, so it stays open
    const part = (k, es, subOf, clsOf, all) => {
      const need = es.findIndex(e => ren(e) || S.fsel === key(e)) >= FX_MAX, open = all || more.has(k) || need, hidden = all ? 0 : es.length - FX_MAX;
      const shown = open || hidden <= 0 ? es : es.slice(0, FX_MAX);
      return (list ? `<div class="fx-blist">${shown.map(e => brow(e, subOf && subOf(e), clsOf ? clsOf(e) : "")).join("")}</div>` : `<div class="fx-grid">${shown.map(tile).join("")}</div>`)
        + (hidden > 0 ? `<button class="fx-more" data-a="fx-more:${k}" aria-expanded="${open}">${open ? "Show less" : `Show ${hidden} more`}${ic(open ? "chevron-up" : "chevron-down", 14)}</button>` : "");
    };
    // ToDos and goals: one box, two lists side by side, what is still open on the left, what is done on the right
    const SPLIT = {
      todo: [["Open", "Nothing open"], ["Done", "Nothing done yet"], e => !e.x.done],
      goal: [["Open", "No open goals"], ["Reached", "No goal reached yet"], e => !goalDone(e.x)],
    };
    // what has a date can be ordered by it: open ToDos and open goals by when they are due, subfolders by their target,
    // decks by their next learning time. "Upcoming first": the next first, then what is overdue (the latest first);
    // "Overdue first": the longest overdue first, then what is coming; without a date last, by name
    const whenOf = { todo: x => dueIso(x), goal: x => x.target || null, folder: x => { const p = x.project && projTime(x); return p ? iso(p.date) : null; }, deck: x => { const ev = deckEv(x.id); return ev ? evAhead(ev) : null; } };
    const byWhen = (t, l) => {
      const m = S.fxOrd[t]; if (!whenOf[t] || !m || m === "name") return l;
      const d = new Map(l.map(e => [e, whenOf[t](e.x)])), asc = (a, b) => d.get(a).localeCompare(d.get(b));
      const up = l.filter(e => d.get(e) && d.get(e) >= TODAY_ISO).sort(asc), late = l.filter(e => d.get(e) && d.get(e) < TODAY_ISO).sort(asc), none = l.filter(e => !d.get(e));
      return (m === "late" ? late.concat(up) : up.concat(late.reverse())).concat(none);
    };
    const addBtn = (t, act) => act ? `<button class="ib sm" data-a="${act}" title="New ${t === "folder" ? "folder" : t === "todo" ? "ToDo" : TYPES[t].label.toLowerCase()}${fid ? " here" : ""}">${ic("plus", 14)}</button>` : "";
    const box = (title, n, acts, inner, cls = "", lead = "") => `<section class="ibx-card fx-box${cls}"><div class="ibx-card-h"><h2 class="ibx-h2">${title}</h2><span class="ibx-n">${n}</span>${lead}<span class="ibx-acts">${acts}</span></div>${inner}</section>`;
    const boxFor = ([t, es]) => {
      const k = (fid || "") + ":" + (t || "all"), sp = t0 && SPLIT[t], title = t === "folder" ? "Folders" : t ? TYPES[t].plural : "Everything", what = t === "todo" ? "ToDos" : title.toLowerCase();
      const add = t === "folder" ? `fx-newfolder:${fid || ""}` : t && (t === "chat" || NEW_TYPES.some(x => x[0] === t)) ? `fx-new:${t}|${fid || ""}` : "";
      // search by name, open and done alike: the magnifier beside the "+" grows into a field, each letter narrows the lists (every match shows)
      const q = (S.fxQ[k] || "").trim().toLowerCase(), hits = q ? es.filter(e => fxName(e.t, e.x).toLowerCase().includes(q)) : es, n = q ? `${hits.length} of ${es.length}` : es.length;
      const P = (kk, l, so, co) => part(kk, l, so, co, !!q);
      const seek = S.fxQOpen.has(k) ? `<span class="fx-q${S.fxQNew === k ? " is-new" : ""}">${ic("search", 14)}<input class="fx-qin" data-fxq="${k}" value="${esc(S.fxQ[k] || "")}" placeholder="Search ${what}" aria-label="Search ${what} by name" spellcheck="false" autocomplete="off"><button class="ib sm" data-a="fx-q:${k}" title="Close the search  ·  Esc">${ic("x", 13)}</button></span>`
        : `<button class="ib fx-qb" data-a="fx-q:${k}" title="Search ${what} by name">${ic("search", 14)}</button>`;
      const ord = t0 && whenOf[t] ? S.fxOrd[t] || "name" : null, ordBtn = ord ? `<button class="ib sm${ord !== "name" ? " on" : ""}" data-a="fx-ord:${t}" title="Sort${ord === "name" ? "" : ord === "next" ? ": upcoming first" : ": overdue first"}" aria-haspopup="menu">${ic("arrow-up-down", 14)}</button>` : "";
      const lead = "", acts = ordBtn + seek + addBtn(t, add), none = q ? "No matches" : "";
      if (t0 && t === "event") { // one list: the next one first (with its next day), then the rest of what is coming, then the past ones, the latest first
        const nx = new Map(hits.map(e => [e, evAhead(e.x)])), up = hits.filter(e => nx.get(e) != null), past = hits.filter(e => nx.get(e) == null);
        up.sort((a, b) => nx.get(a).localeCompare(nx.get(b)) || (a.x.allDay ? -1 : a.x.start || 0) - (b.x.allDay ? -1 : b.x.start || 0));
        past.sort((a, b) => (b.x.endDate || b.x.date).localeCompare(a.x.endDate || a.x.date));
        const subOf = e => { const d = nx.get(e); if (d == null) return "Past · " + fmtShort(e.x.date) + (e.x.endDate && e.x.endDate !== e.x.date ? " – " + fmtShort(e.x.endDate) : "");
          return d < TODAY_ISO ? "Now · until " + fmtShort(addIso(d, isoDiff(e.x.date, e.x.endDate || e.x.date))) // under way since an earlier day
            : fmtShort(d) + (e.x.allDay ? "" : ", " + fmtT(e.x.start)) + (e.x.rrule ? " · repeats" : ""); };
        return box(title, n, acts, hits.length ? P(k, up.concat(past), subOf, e => nx.get(e) == null ? " is-over" : "") : `<div class="fx-none">${none}</div>`, "", lead);
      }
      if (!sp) { // ordered by date, a deck says its next learning time and a subfolder its target
        const l = byWhen(t, hits), dated = ord && ord !== "name" && (t === "deck" || t === "folder");
        const subOf = dated ? e => { const d = whenOf[t](e.x); return [sub(e), d && (t === "deck" ? "Learn " : "Target ") + fmtShort(d)].filter(Boolean).join(" · "); } : null;
        return box(title, n, acts, l.length ? P(k, l, subOf) : `<div class="fx-none">${none}</div>`, "", lead);
      }
      const ahead = byWhen(t, hits.filter(sp[2])), behind = hits.filter(e => !sp[2](e));
      const col = ([label, empty], l, kk, cls2) => `<div class="fx-col${cls2}"><div class="fx-ch label-mono">${label}<span class="fx-cn">${l.length}</span></div>${l.length ? P(kk, l) : `<div class="fx-none">${none || empty}</div>`}</div>`;
      return box(title, n, acts, `<div class="fx-cols">${col(sp[0], ahead, k + ":a", "")}${col(sp[1], behind, k + ":b", " is-past")}</div>`, " is-split", lead);
    };
    // in a folder by kind: ToDos beside events and goals beside notes (one alone takes the whole width), the other kinds below, the subfolders last
    const made = new Map(groups.map(g => [g[0], boxFor(g)])), PAIRED = ["todo", "event", "goal", "note", "folder"];
    const duo = (a, b) => made.has(a) && made.has(b) ? `<div class="fx-duo">${made.get(a)}${made.get(b)}</div>` : (made.get(a) || "") + (made.get(b) || "");
    const body = !t0 ? [...made.values()].join("") : duo("todo", "event") + duo("goal", "note") + [...made].filter(([t]) => !PAIRED.includes(t)).map(([, h]) => h).join("") + (made.get("folder") || "");
    const path = fid ? fpath(fid) : [];
    const crumb = `<span class="fx-cr${fid ? "" : " cur"}" data-a="go:files/all" data-drop="">Files</span>` + path.map((p, n) => ` <span class="crumb-sep">›</span> <span class="fx-cr${n === path.length - 1 ? " cur" : ""}" data-a="openfolder:${p.id}" data-drop="${p.id}">${esc(p.name)}</span>`).join("");
    const nav = `<span class="fx-nav"><button class="ib" data-a="fx-back" title="Back"${S.fback.length ? "" : " disabled"}>${ic("chevron-left")}</button><button class="ib" data-a="fx-fwd" title="Forward"${S.ffwd.length ? "" : " disabled"}>${ic("chevron-right")}</button></span>`;
    const actions = `<div class="seg fx-view" role="group" aria-label="View"><button class="${list ? "" : "on"}" data-a="fx-view:grid" title="Icons" aria-pressed="${!list}">${ic("layout-grid", 14)}</button><button class="${list ? "on" : ""}" data-a="fx-view:list" title="List" aria-pressed="${list}">${ic("list", 14)}</button></div>
      ${fid ? "" : `<button class="btn sm" data-a="fx-sort" title="Sort">${ic("arrow-up-down", 13)}${S.fsort === "name" ? "Name" : "Kind"}</button>`}
      ${fid ? `<button class="ib" data-a="fmenu:${fid}" title="More">${ic("ellipsis")}</button>` : ""}
      <button class="btn sm" data-a="fx-newfolder:${fid || ""}">${ic("folder-plus", 13)}New folder</button><button class="btn sm primary" data-a="qc:${fid || ""}">${ic("plus", 13)}New</button>`;
    const n = subs.length + items.length;
    const empty = `<div class="fx-empty">${ic("folder-open", 40, "var(--text-tertiary)")}<b>${fid ? "This folder is empty" : "Nothing here yet"}</b><span>Make a folder, or drag something in here.</span>
      <div class="acts"><button class="btn" data-a="fx-newfolder:${fid || ""}">${ic("folder-plus", 14)}New folder</button><button class="btn primary" data-a="qc:${fid || ""}">${ic("plus", 14)}New</button></div></div>`;
    return header(crumb, { lead: nav + (fid ? folderIcon(folder(fid)) : ic("files", 16, "var(--text-secondary)")), actions }) +
      `<div class="scroll"><div class="fx${list ? " is-list" : ""}">${head}
        ${n ? (fid ? `<div class="fx-boxes">${body}</div>` : (list ? `<div class="fx-row head"><span>Name</span><span class="fx-k">Kind</span><span class="fx-i">Info</span><span></span></div>` : "") + flat()) : empty}
        ${n ? `<div class="fx-foot">${[subs.length && `${subs.length} ${subs.length === 1 ? "folder" : "folders"}`, items.length && `${items.length} ${items.length === 1 ? "item" : "items"}${fid ? "" : " without a folder"}`].filter(Boolean).join(" · ")}</div>` : ""}
      </div></div>`;
  }
  // arrows move the selection (up and down to the nearest one in the row above or below), Enter opens it, F2 renames a folder,
  // Delete (or Ctrl + Backspace) moves it to the trash
  function fxKey(e) {
    if (!fxRoute(S.route)) return false;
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
    const ago = u => u === "now" ? "just now" : u + " ago";
    if (!note) { // collection overview: title block + table of notes
      const list = S.notesLabel ? D.notes.filter(n => (n.tags || []).includes(S.notesLabel)) : D.notes;
      const words = n => (n.body.trim() ? n.body.trim().split(/\s+/).length : 0);
      const labels = n => (n.tags || []).length ? tagDots(n.tags) : `${ic("tag", 13)}Add tags`;
      const rows = list.map(n => `<div class="coll-row" data-a="go:work/notes/${n.id}" data-drag="note:${n.id}" draggable="true">
          <span class="coll-name">${ic("file-text", 16, "var(--text-secondary)")}<span>${esc(n.title || "Untitled")}</span>${n.starred ? ic("star", 12, "var(--hl)") : ""}</span>
          <span>${folderChip("note", n)}</span>
          <span class="mono">${words(n)}</span>
          <span><span class="chip tg-chip${(n.tags || []).length ? "" : " is-empty"}" data-a="note-labels:${n.id}">${labels(n)}</span></span>
          <span style="color:var(--text-secondary)">${ago(n.updated)}</span>
          <button class="ib sm" data-a="imenu:note|${n.id}" title="More">${ic("ellipsis", 14)}</button></div>`).join("");
      return header("Notes", { lead: ic("notebook-pen", 16, "var(--text-secondary)"), actions: `<button class="ib" data-a="palette" title="Search  ${MOD}+S">${ic("search")}</button><button class="ib" data-a="notes-more" title="More">${ic("ellipsis")}</button>` }) +
        `<div class="scroll"><div class="coll">
          <div class="coll-head"><span class="coll-icon">${ic("notebook-pen", 24)}</span><h1>Notes</h1><span class="spacer"></span>
            <span class="split-btn"><button class="btn primary" data-a="note-add">New note</button><button class="btn primary" data-a="note-new-menu" title="More ways to create">${ic("chevron-down", 14)}</button></span>
            <button class="ib coll-filter${S.notesLabel ? " on" : ""}" data-a="notes-filter" title="Filter by tag">${ic("list-filter")}</button></div>
          ${S.notesLabel ? `<p class="coll-desc">Filtered by <b>#${esc(S.notesLabel)}</b></p>` : ""}
          ${list.length ? `<div class="coll-table"><div class="coll-row head"><span>Page name</span><span>Folder</span><span>Words</span><span>Tags</span><span>Last activity</span><span></span></div>${rows}</div>`
            : emptyState("notebook-pen", S.notesLabel ? "No notes with this tag" : "No notes yet", S.notesLabel ? "Clear the filter to see all notes." : "Notes are quick, private documents. Capture an idea before it becomes a work item.", `<button class="btn primary" data-a="${S.notesLabel ? "notes-clear" : "note-add"}">${S.notesLabel ? "Clear filter" : "New note"}</button>`)}
        </div></div>`;
    }
    return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:work/notes">Notes</span> <span class="crumb-sep">›</span> <span data-note-title="${note.id}">${esc(note.title || "Untitled")}</span>`, { lead: ic("notebook-pen", 16, "var(--text-secondary)"),
      actions: `${folderChip("note", note)}<button class="ib" data-a="note-set:${note.id}" title="Page settings">${ic("settings-2")}</button>` }) +
      `<div class="scroll"><div class="doc"><h1 class="editable" contenteditable="true" data-edit="note-title:${note.id}" data-ph="Untitled">${esc(note.title)}</h1><div class="label-mono" style="margin:6px 0 18px">Edited ${note.updated === "now" ? "just now" : note.updated + " ago"}<span data-learn-meta="${note.id}">${learnMeta(note)}</span></div>
        <div class="nb note-body" contenteditable="true" data-nb="${note.id}" spellcheck="true" aria-label="Note text"></div></div></div>`;
  }
  /* ---------- Notes: the page editor ----------
     A note is one rich text page. "/" opens the block menu (type on to search, arrows and Enter pick, Esc closes); selected
     text gets a format bar. The page is kept as clean HTML in note.html; note.body keeps its plain text (search, word counts,
     the tutor). Media, embeds, code, formulas and comments are blocks of their own ("atoms": div.nb-w with data-*): only
     their attributes are stored, they are drawn when the page opens. Uploads live in IndexedDB (cham-blobs), not in the data */
  try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch (e) { /* older engines keep divs */ }
  const nbIdb = (() => { let p = null; return () => p || (p = new Promise((ok, no) => { const r = indexedDB.open("cham-blobs", 1); r.onupgradeneeded = () => r.result.createObjectStore("b"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); })); })();
  const nbBlobPut = (id, file) => nbIdb().then(db => new Promise((ok, no) => { const t = db.transaction("b", "readwrite"); t.objectStore("b").put(file, id); t.oncomplete = () => ok(id); t.onerror = () => no(t.error); }));
  const nbBlobUrls = {};
  const nbBlobUrl = id => !id ? Promise.resolve(null) : nbBlobUrls[id] ? Promise.resolve(nbBlobUrls[id]) : nbIdb().then(db => new Promise(ok => { const r = db.transaction("b").objectStore("b").get(id); r.onsuccess = () => ok(r.result ? (nbBlobUrls[id] = URL.createObjectURL(r.result)) : null); r.onerror = () => ok(null); })).catch(() => null);

  /* code blocks: languages and a small highlighter (comments, strings, numbers, keywords, calls, types) */
  const NB_LANGS = ["Plain text", "JavaScript", "TypeScript", "Python", "Java", "C#", "C++", "C", "Go", "Rust", "PHP", "Ruby", "Kotlin", "Swift", "HTML", "CSS", "SQL", "Bash", "PowerShell", "JSON", "YAML", "XML", "Markdown", "LaTeX"];
  const NB_LANG_KW = { "Plain text": "text plain txt", JavaScript: "js javascript node", TypeScript: "ts typescript", Python: "py python", "C#": "cs csharp", "C++": "cpp", C: "c", Go: "go golang", Rust: "rs rust", PHP: "php", Ruby: "rb ruby", Kotlin: "kt kotlin", Swift: "swift", HTML: "html", CSS: "css", SQL: "sql", Bash: "bash sh shell", PowerShell: "ps1 powershell pwsh", JSON: "json", YAML: "yml yaml", XML: "xml", Markdown: "md markdown", LaTeX: "tex latex" };
  const NB_HL = (() => {
    const dq = /"(?:\\.|[^"\\\n])*"/, sq = /'(?:\\.|[^'\\\n])*'/, bt = /`(?:\\.|[^`\\])*`/, slc = /\/\/[^\n]*/, blc = /\/\*[\s\S]*?\*\//, hash = /#[^\n]*/;
    const CC = [[slc, "c"], [blc, "c"]], S2 = [[dq, "s"], [sq, "s"]];
    const JS = "await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield async get set";
    const L = (rules, kw = "", o = {}) => Object.assign({ rules, kw }, o);
    return {
      JavaScript: L([...CC, ...S2, [bt, "s"]], JS),
      TypeScript: L([...CC, ...S2, [bt, "s"]], JS + " interface type enum implements private public protected readonly abstract declare namespace as keyof any number string boolean never unknown"),
      Python: L([[hash, "c"], [/"""[\s\S]*?"""|'''[\s\S]*?'''/, "s"], ...S2, [/@[\w.]+/, "t"]], "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self"),
      Java: L([...CC, ...S2, [/@\w+/, "t"]], "abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package private protected public return short static super switch synchronized this throw throws try void volatile while true false var record"),
      "C#": L([...CC, [/@"(?:""|[^"])*"|\$"(?:\\.|[^"\\\n])*"/, "s"], ...S2], "abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach get goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly record ref return sbyte sealed set short sizeof static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while"),
      "C++": L([...CC, ...S2, [/#\s*\w+/, "t"]], "auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend goto if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while std"),
      C: L([...CC, ...S2, [/#\s*\w+/, "t"]], "auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while NULL true false bool"),
      Go: L([...CC, [dq, "s"], [bt, "s"], [sq, "s"]], "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false string int int64 float64 bool byte rune error any"),
      Rust: L([...CC, [dq, "s"], [/'(?:\\.|[^'\\\n])'/, "s"], [/#!?\[[^\]\n]*\]/, "t"]], "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while Some None Ok Err"),
      PHP: L([...CC, [hash, "c"], ...S2, [/\$\w+/, "v"], [/<\?php|\?>/, "t"]], "abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty extends final finally fn for foreach function global if implements include instanceof interface isset list match namespace new null or print private protected public require require_once return static switch throw trait try unset use var while true false", { i: 1 }),
      Ruby: L([[hash, "c"], ...S2, [/[@$]{1,2}\w+/, "v"], [/:\w+/, "n"]], "alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield puts require attr_accessor attr_reader"),
      Kotlin: L([...CC, [/"""[\s\S]*?"""/, "s"], ...S2, [/@\w+/, "t"]], "as break class continue data do else false for fun if in interface internal is null object open override package private protected public return sealed super suspend this throw true try typealias val var when while"),
      Swift: L([...CC, [/"""[\s\S]*?"""/, "s"], [dq, "s"], [/@\w+/, "t"]], "as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate for func guard if import in init inout internal is let nil open operator private protocol public repeat rethrows return self Self static struct subscript super switch throw throws true try typealias var where while"),
      HTML: L([[/<!--[\s\S]*?-->/, "c"], [/<\/?[A-Za-z][\w:-]*|\/?>/, "t"], [/[\w:-]+(?==)/, "a"], [dq, "s"]], "", { words: false, num: false }),
      XML: L([[/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/, "c"], [/<[?!]?\/?[\w:.-]+|[?/]?>/, "t"], [/[\w:.-]+(?==)/, "a"], ...S2], "", { words: false, num: false }),
      CSS: L([[blc, "c"], ...S2, [/@[\w-]+|!important/, "k"], [/#[\da-fA-F]{3,8}\b/, "n"], [/[\w-]+(?=\s*:[^:{};]*[;}])/, "a"], [/(?<![\w-])-?(?:\d*\.)?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr|ch)?/, "n"]], "", { words: false, num: false }),
      SQL: L([[/--[^\n]*/, "c"], [blc, "c"], ...S2], "add all alter and as asc between by case check column constraint create cross database default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references right select set table then top truncate union unique update values view when where with count sum avg min max coalesce", { i: 1 }),
      Bash: L([[/\$\{[^}\n]*\}|\$\w+|\$[@#?*!$-]/, "v"], [hash, "c"], ...S2], "if then else elif fi for while until do done case esac function in return exit export local echo cd source alias set unset readonly shift true false sudo"),
      PowerShell: L([[/<#[\s\S]*?#>/, "c"], [hash, "c"], ...S2, [/\$[\w:]+/, "v"], [/\b[A-Za-z]+-[A-Za-z]+\b/, "f"], [/(?<![\w-])-[A-Za-z]\w*/, "a"]], "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach function if in param process return switch throw trap try until using while", { i: 1 }),
      JSON: L([[/"(?:\\.|[^"\\\n])*"(?=\s*:)/, "a"], [dq, "s"]], "true false null", { caps: false }),
      YAML: L([[hash, "c"], [/(?<=^[ \t]*(?:-[ \t]+)?)[\w.-]+(?=[ \t]*:(?:[ \t]|$))/, "a"], ...S2], "true false null yes no on off", { caps: false }),
      Markdown: L([[/^#{1,6}[ \t][^\n]*/, "k"], [/^```[^\n]*\n[\s\S]*?^```/, "s"], [/`[^`\n]+`/, "s"], [/^[ \t]*>[^\n]*/, "c"], [/^[ \t]*(?:[-*+]|\d+\.)(?=[ \t])/, "v"], [/\*\*[^*\n]+\*\*|__[^_\n]+__/, "t"], [/\[[^\]\n]*\]\([^)\n]*\)/, "a"]], "", { words: false, num: false }),
      LaTeX: L([[/%[^\n]*/, "c"], [/\\(?:[A-Za-z]+|.)/, "k"], [/\$\$?/, "v"], [/[{}[\]]/, "a"]], "", { words: false }),
    };
  })();
  function nbHl(code, lang) {
    const L = nbOwn(NB_HL, lang) ? NB_HL[lang] : null; code = String(code || ""); if (!L) return esc(code);
    if (!L.re) { // built once per language
      const rules = L.rules.slice(); if (L.num !== false) rules.push([/\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/, "n"]); if (L.words !== false) rules.push([/[A-Za-z_$][\w$]*/, "w"]);
      L.cls = rules.map(r => r[1]); L.re = new RegExp(rules.map(r => "(" + r[0].source + ")").join("|"), "gm" + (L.i ? "i" : ""));
      L.set = new Set((L.i ? L.kw.toLowerCase() : L.kw).split(" ").filter(Boolean));
    }
    const re = L.re; re.lastIndex = 0; let out = "", last = 0, m;
    while ((m = re.exec(code))) {
      if (!m[0]) { re.lastIndex++; continue; }
      let g = 1; while (m[g] === undefined) g++;
      let c = L.cls[g - 1];
      if (c === "w") c = L.set.has(L.i ? m[0].toLowerCase() : m[0]) ? "k" : code[re.lastIndex] === "(" ? "f" : L.caps !== false && /^[A-Z]/.test(m[0]) ? "t" : "";
      out += esc(code.slice(last, m.index)) + (c ? `<span class="hl-${c}">${esc(m[0])}</span>` : esc(m[0])); last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  /* formulas: a small LaTeX reader that writes MathML (fractions, roots, scripts, Greek, operators, big operators, accents) */
  const TEX_MI = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", infty: "∞", partial: "∂", nabla: "∇", hbar: "ℏ", ell: "ℓ", emptyset: "∅", aleph: "ℵ", Re: "ℜ", Im: "ℑ" };
  const TEX_MO = { cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", ast: "∗", star: "⋆", circ: "∘", bullet: "•", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡", sim: "∼", simeq: "≃", cong: "≅", propto: "∝", ll: "≪", gg: "≫", to: "→", rightarrow: "→", leftarrow: "←", gets: "←", Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", iff: "⇔", implies: "⇒", leftrightarrow: "↔", mapsto: "↦", uparrow: "↑", downarrow: "↓", in: "∈", notin: "∉", ni: "∋", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇", cup: "∪", cap: "∩", setminus: "∖", forall: "∀", exists: "∃", nexists: "∄", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨", oplus: "⊕", otimes: "⊗", perp: "⊥", parallel: "∥", mid: "∣", angle: "∠", triangle: "△", ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱", dots: "…", prime: "′", degree: "°", "{": "{", "}": "}", "|": "‖", "#": "#", "%": "%", "&": "&", _: "_", $: "$", lbrace: "{", rbrace: "}", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉" };
  const TEX_SP = { ",": .17, ":": .22, ">": .22, ";": .28, " ": .25, quad: 1, qquad: 2, "!": 0, enspace: .5 };
  const TEX_BIG = { sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮", bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂" };
  const TEX_FN = "sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp lim liminf limsup max min sup inf det gcd deg dim ker arg Pr".split(" ");
  const TEX_ACC = { hat: "^", widehat: "^", bar: "¯", overline: "‾", vec: "→", overrightarrow: "→", dot: "˙", ddot: "¨", tilde: "~", widetilde: "~" };
  const nbOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function tex2mml(src) {
    const s = String(src || ""); let i = 0;
    const sp = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const raw = () => { sp(); if (s[i] !== "{") return s[i++] || ""; let d = 0, out = ""; i++; while (i < s.length) { const c = s[i++]; if (c === "{") d++; else if (c === "}" && !d--) break; out += c; } return out; };
    const name = () => { let n = ""; if (/[A-Za-z]/.test(s[i] || "")) while (/[A-Za-z]/.test(s[i] || "")) n += s[i++]; else n = s[i++] || ""; return n; };
    const delim = () => { sp(); let d = s[i++] || ""; if (d === "\\") { const n = name(); d = { langle: "⟨", rangle: "⟩", "{": "{", "}": "}", "|": "‖", lvert: "|", rvert: "|", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉" }[n] || ""; } return d === "." ? "" : d; };
    const arg = () => { sp(); if (s[i] === "{") { i++; const r = row("}"); i++; return r; } const a = atom(); return a ? a.h : "<mrow></mrow>"; };
    function row(end) {
      let out = "";
      for (;;) {
        sp(); if (i >= s.length || s[i] === end || (end === "\\right" && s.startsWith("\\right", i))) break;
        let a = s[i] === "^" || s[i] === "_" ? { h: "<mrow></mrow>" } : atom(); if (!a) continue;
        let sub = null, sup = null;
        for (;;) { sp();
          if (s[i] === "_" && sub === null) { i++; sub = arg(); }
          else if (s[i] === "^" && sup === null) { i++; sup = arg(); }
          else if (s[i] === "'") { let p = ""; while (s[i] === "'") { p += "′"; i++; } sup = (sup || "") + `<mo>${p}</mo>`; }
          else break; }
        if (sub !== null || sup !== null) { const u = a.lim, tag = sub !== null && sup !== null ? (u ? "munderover" : "msubsup") : sub !== null ? (u ? "munder" : "msub") : (u ? "mover" : "msup");
          a = { h: `<${tag}>${a.h}${sub !== null ? `<mrow>${sub}</mrow>` : ""}${sup !== null ? `<mrow>${sup}</mrow>` : ""}</${tag}>` }; }
        out += a.h;
      }
      return `<mrow>${out}</mrow>`;
    }
    function atom() {
      sp(); const c = s[i]; if (c === undefined) return null;
      if (c === "{") { i++; const r = row("}"); i++; return { h: r }; }
      if (c === "}") { i++; return null; }
      if (c === "&") { i++; return { h: `<mspace width="1em"></mspace>` }; }
      if (c === "\\") {
        i++; const n = name();
        if (n === "frac" || n === "dfrac" || n === "tfrac") { const a = arg(), b = arg(); return { h: `<mfrac>${a}${b}</mfrac>` }; }
        if (n === "binom") { const a = arg(), b = arg(); return { h: `<mrow><mo>(</mo><mfrac linethickness="0">${a}${b}</mfrac><mo>)</mo></mrow>` }; }
        if (n === "sqrt") { sp(); if (s[i] === "[") { i++; const k = row("]"); i++; const b = arg(); return { h: `<mroot>${b}${k}</mroot>` }; } return { h: `<msqrt>${arg()}</msqrt>` }; }
        if (n === "text" || n === "textrm" || n === "mbox") return { h: `<mtext>${esc(raw())}</mtext>` };
        if (n === "mathrm" || n === "operatorname") return { h: `<mi mathvariant="normal">${esc(raw())}</mi>` };
        if (n === "mathbf" || n === "textbf" || n === "boldsymbol") return { h: `<mrow style="font-weight:bold">${arg()}</mrow>` };
        if (n === "mathbb") return { h: `<mi>${esc([...raw()].map(ch => ({ R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ", H: "ℍ" }[ch] || ch)).join(""))}</mi>` };
        if (nbOwn(TEX_ACC, n)) return { h: `<mover accent="true">${arg()}<mo${n === "overline" || /^(wide|overright)/.test(n) ? ' stretchy="true"' : ""}>${TEX_ACC[n]}</mo></mover>` };
        if (n === "underline") return { h: `<munder accentunder="true">${arg()}<mo stretchy="true">_</mo></munder>` };
        if (n === "left") { const l = delim(), body = row("\\right"); if (s.startsWith("\\right", i)) i += 6; const r = delim(); return { h: `<mrow><mo fence="true" stretchy="true">${esc(l)}</mo>${body}<mo fence="true" stretchy="true">${esc(r)}</mo></mrow>` }; }
        if (n === "right") { delim(); return null; }
        if (nbOwn(TEX_MI, n)) return { h: `<mi${/^[A-Z]/.test(n) ? ' mathvariant="normal"' : ""}>${TEX_MI[n]}</mi>` };
        if (nbOwn(TEX_SP, n)) return { h: `<mspace width="${TEX_SP[n]}em"></mspace>` };
        if (nbOwn(TEX_MO, n)) return { h: `<mo>${esc(TEX_MO[n])}</mo>` };
        if (nbOwn(TEX_BIG, n)) return { h: `<mo largeop="true" movablelimits="false">${TEX_BIG[n]}</mo>`, lim: !/int$/.test(n) };
        if (TEX_FN.includes(n)) return { h: `<mi mathvariant="normal">${n}</mi>`, lim: /^(lim|liminf|limsup|max|min|sup|inf|det|gcd|Pr)$/.test(n) };
        if (n === "\\") return { h: "" };
        return { h: `<mtext>\\${esc(n)}</mtext>` }; // unknown: shown as typed
      }
      i++;
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(s[i] || ""))) { let t = c; while (/[0-9.]/.test(s[i] || "")) t += s[i++]; return { h: `<mn>${t}</mn>` }; }
      if (/\p{L}/u.test(c)) return { h: `<mi>${esc(c)}</mi>` };
      return { h: `<mo>${esc({ "-": "−", "*": "∗" }[c] || c)}</mo>` };
    }
    try { return `<math display="block">${row(undefined)}</math>`; } catch (e) { return `<span class="nb-math-err">${esc(s)}</span>`; }
  }

  /* emoji: a picker with search */
  const NB_EMOJI = "😀 grin happy smile|😃 smiley happy|😄 smile laugh|😁 beaming grin|😆 laughing|😅 sweat smile relief|🤣 rofl laugh|😂 joy tears laugh|🙂 slight smile|🙃 upside down|😉 wink|😊 blush smile|😇 angel innocent|🥰 love hearts|😍 heart eyes love|🤩 star struck wow|😘 kiss|😋 yum tasty|😛 tongue|😜 wink tongue crazy|🤪 zany crazy|🤓 nerd glasses study|😎 cool sunglasses|🥳 party celebrate|😏 smirk|😒 unamused|😞 disappointed|😔 pensive sad|😟 worried|😕 confused|🙁 frown sad|😣 persevere|😫 tired|😩 weary|🥺 pleading|😢 cry sad tear|😭 sob cry|😤 triumph huff|😠 angry|😡 rage angry|🤯 mind blown exploding|😳 flushed|🥵 hot|🥶 cold freezing|😱 scream fear|😨 fearful|😰 anxious sweat|🤔 thinking hmm|🤫 shush quiet|🤭 giggle oops|🙄 eye roll|😬 grimace|😴 sleeping tired zzz|😷 mask sick|🤒 thermometer ill|🤕 bandage hurt|🤢 nauseated sick|🤧 sneeze|🥴 woozy|😵 dizzy|🤠 cowboy|😈 devil|👻 ghost|💀 skull dead|🤖 robot bot|👽 alien|💩 poop|👋 wave hello bye|👌 ok okay|✌️ peace victory|🤞 fingers crossed luck|👍 thumbs up yes like|👎 thumbs down no dislike|👏 clap applause|🙌 raised hands hooray|🙏 pray please thanks|💪 muscle strong flex|✍️ writing hand|👀 eyes look see|🧠 brain think smart|❤️ heart love red|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|💔 broken heart|💯 hundred perfect|💥 boom collision|💫 dizzy star|💬 speech bubble comment|💭 thought bubble|✨ sparkles shine new|⭐ star|🌟 glowing star|🔥 fire hot lit|⚡ lightning zap energy|☀️ sun sunny|🌙 moon night|☁️ cloud|🌧️ rain|❄️ snow cold|🌈 rainbow|🌊 wave ocean water|🌱 seedling sprout grow plant|🌳 tree|🌸 blossom flower|🌻 sunflower|🍀 clover luck|🍎 apple fruit|🍕 pizza food|☕ coffee tea|🍰 cake|🎉 party tada celebrate|🎊 confetti|🎁 gift present|🎈 balloon|🏆 trophy win|🥇 gold medal first|🎯 target goal dart|🎨 art palette paint|🎵 music note|🎧 headphones music|🎮 game controller|⚽ soccer football|🏀 basketball|🚀 rocket launch ship|✈️ plane travel|🚗 car|🏠 house home|🏫 school|🏥 hospital|⏰ alarm clock|⌛ hourglass time|⏳ hourglass time|📅 calendar date|🗓️ spiral calendar|📌 pin pushpin|📍 location pin|📎 paperclip attach|🔗 link chain|✂️ scissors cut|📝 memo note write|✏️ pencil|🖊️ pen|📒 notebook ledger|📓 notebook|📕 book red|📗 book green|📘 book blue|📚 books study library|📖 open book read|🔖 bookmark|🏷️ label tag|📁 folder|📂 open folder|📄 page document|📑 tabs|📊 bar chart stats|📈 chart up increase|📉 chart down decrease|📋 clipboard|🗒️ notepad|🗑️ trash wastebasket|🔒 lock locked private|🔓 unlock|🔑 key|🔍 search magnifier|💡 bulb idea light|🔔 bell notification|📣 megaphone announce|✉️ envelope mail|📧 email|📦 package box|💻 laptop computer|🖥️ desktop computer|⌨️ keyboard|📱 phone mobile|☎️ telephone|📷 camera photo|🎥 movie camera video|📺 tv|🔋 battery|🔌 plug|⚙️ gear settings|🛠️ tools|🔧 wrench|🔨 hammer|🧪 test tube lab chemistry|🔬 microscope science biology|🔭 telescope|🧬 dna genetics biology|🧮 abacus math|📐 triangle ruler math|📏 ruler|🧭 compass|🗺️ map|🌍 globe earth world|💰 money bag|💵 dollar money|💳 credit card|🛒 cart shopping|✅ check done yes|☑️ checkbox|✔️ check mark|❌ cross no wrong|❓ question|❗ exclamation important|⚠️ warning caution|🚫 forbidden no|⛔ no entry|🔴 red circle|🟠 orange circle|🟡 yellow circle|🟢 green circle|🔵 blue circle|🟣 purple circle|⚫ black circle|⚪ white circle|➡️ right arrow|⬅️ left arrow|⬆️ up arrow|⬇️ down arrow|🔄 repeat refresh|➕ plus add|➖ minus|✖️ multiply|➗ divide|ℹ️ info information|🆕 new|🏁 finish flag|🚩 red flag|🎓 graduation cap study|🧑‍🏫 teacher|🧑‍💻 coder technologist|👥 people group|🐱 cat|🐶 dog|🦊 fox|🐼 panda|🦄 unicorn|🐝 bee|🦋 butterfly|🐢 turtle slow|🦎 lizard chameleon"
    .split("|").map(x => { const k = x.indexOf(" "); return [x.slice(0, k), x.slice(k + 1)]; });

  /* the "/" menu: blocks to add, grouped; with a query a flat list (code languages only show when searched for) */
  const NB_ITEMS = (() => {
    let g = "";
    return [
      { g: "Basic blocks", icon: "pilcrow", label: "Text", kw: "text paragraph plain", turn: "p" },
      { icon: "heading-1", label: "Heading 1", kw: "h1 heading title big", turn: "h1", hint: "#" },
      { icon: "heading-2", label: "Heading 2", kw: "h2 heading subtitle", turn: "h2", hint: "##" },
      { icon: "heading-3", label: "Heading 3", kw: "h3 heading small", turn: "h3", hint: "###" },
      { icon: "list", label: "Bulleted list", kw: "bullet list ul unordered", turn: "ul", hint: "-" },
      { icon: "list-ordered", label: "Numbered list", kw: "numbered list ol ordered", turn: "ol", hint: "1." },
      { icon: "list-todo", label: "To-do list", kw: "todo to-do task check checkbox", turn: "todo", hint: "[]" },
      { icon: "quote", label: "Quote", kw: "quote blockquote citation", turn: "quote", hint: ">" },
      { icon: "lightbulb", label: "Callout", kw: "callout box info tip note hint merkkasten", turn: "callout" },
      { icon: "minus", label: "Divider", kw: "divider line hr separator rule", run: "hr", hint: "---" },
      { g: "Media & links", icon: "image", label: "Image", kw: "image picture photo upload", atom: "image", up: 1 },
      { icon: "image-plus", label: "Image by URL", kw: "image picture url link web", atom: "image", url: 1 },
      { icon: "video", label: "Video", kw: "video movie film mp4 upload", atom: "video", up: 1 },
      { icon: "music", label: "Audio", kw: "audio sound music mp3 recording", atom: "audio", up: 1 },
      { icon: "paperclip", label: "PDF or file", kw: "pdf file attachment document upload", atom: "file", up: 1 },
      { icon: "link", label: "Web link", kw: "link bookmark url weblink website", atom: "bookmark", url: 1 },
      { icon: "youtube", label: "YouTube or web embed", kw: "youtube embed iframe web video vimeo website", atom: "embed", url: 1 },
      { icon: "smile", label: "Emoji", kw: "emoji emoticon smiley", run: "emoji" },
      { g: "Pages", icon: "file-text", label: "Link to note", kw: "note page link mention", run: "note-link" },
      { icon: "text-quote", label: "Embed note", kw: "note page embed include", run: "note-embed" },
      { icon: "layout-dashboard", label: "Link to canvas", kw: "canvas board link", run: "canvas-link", cv: 1 },
      { icon: "shapes", label: "Embed canvas", kw: "canvas board embed flowchart diagram visual", run: "canvas-embed", cv: 1 },
      { g: "Code & formulas", icon: "code-xml", label: "Code block", kw: "code snippet program block", atom: "code", hint: "```" },
      { icon: "sigma", label: "Formula", kw: "formula math equation latex tex", atom: "math" },
      { g: "Comments", icon: "message-square-text", label: "Comment", kw: "comment remark annotation feedback", atom: "comment" },
    ].concat(NB_LANGS.slice(1).map(l => ({ g: "Code languages", icon: "code-xml", label: "Code · " + l, kw: "code " + NB_LANG_KW[l], atom: "code", lang: l, hidden: 1 })))
      .map(it => (it.g ? (g = it.g) : (it.g = g), it));
  })();
  const nbFilter = q => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), cvOn = !S.space || modOn(S.space, "canvas");
    const hits = NB_ITEMS.filter(it => (cvOn || !it.cv) && (words.length ? words.every(w => (it.label + " " + it.kw).toLowerCase().includes(w)) : !it.hidden));
    return words.length ? hits.map((it, n) => [it, (it.label.toLowerCase().startsWith(words[0]) ? 0 : 1000) + n]).sort((a, b) => a[1] - b[1]).map(x => x[0]) : hits;
  };

  /* storage: clean HTML in, clean HTML out */
  const NB_OK = new Set("P H2 H3 H4 UL OL LI BLOCKQUOTE HR BR B STRONG I EM S STRIKE DEL U SPAN DIV A CODE SUB SUP".split(" "));
  const NB_JUNK = new Set("SCRIPT STYLE IFRAME OBJECT EMBED LINK META TEMPLATE SVG MATH IMG VIDEO AUDIO SOURCE FORM INPUT TEXTAREA BUTTON SELECT NOSCRIPT CANVAS FIGURE".split(" "));
  const NB_CLS = new Set(["nb-callout", "nb-tasks", "nb-w"]);
  const NB_DATA = new Set("data-c data-h data-s data-done data-icon data-w data-src data-blob data-name data-size data-type data-cap data-id data-lang data-code data-tex data-text data-at data-by data-title".split(" "));
  function nbClean(root) {
    root.querySelectorAll("*").forEach(el => {
      if (!root.contains(el)) return;
      const tag = el.tagName.toUpperCase();
      if (NB_JUNK.has(tag)) return el.remove();
      if (tag === "H1" || tag === "H5" || tag === "H6") { const n = document.createElement(tag === "H1" ? "h2" : "h4"); n.append(...el.childNodes); el.replaceWith(n); return; }
      if (!NB_OK.has(tag)) { el.replaceWith(...el.childNodes); return; }
      for (const a of [...el.attributes]) if (!(a.name === "class" || NB_DATA.has(a.name) || (a.name === "href" && tag === "A" && /^(https?:|mailto:)/i.test(a.value.trim())))) el.removeAttribute(a.name);
      if (el.hasAttribute("class")) { const k = [...el.classList].filter(c => NB_CLS.has(c)); if (k.length) el.className = k.join(" "); else el.removeAttribute("class"); }
    });
    return root;
  }
  const nbHtmlOf = n => n.html != null ? n.html : String(n.body || "").split("\n").map(l => l.trim() ? `<p>${esc(l)}</p>` : "<p><br></p>").join("");
  function nbPlain(root) { // one line per text line; code and formulas count, media do not
    const out = [];
    const walk = el => { for (const n of el.children) {
      if (n.classList.contains("nb-w")) { if (n.dataset.w === "code" && n.dataset.code) out.push(n.dataset.code); else if (n.dataset.w === "math" && n.dataset.tex) out.push(n.dataset.tex); continue; }
      if (/^(UL|OL)$/.test(n.tagName) || n.classList.contains("nb-callout")) walk(n);
      else if (n.tagName === "LI") { out.push([...n.childNodes].filter(x => !/^(UL|OL)$/.test(x.nodeName)).map(x => x.textContent).join("")); [...n.children].filter(x => /^(UL|OL)$/.test(x.tagName)).forEach(walk); }
      else if (n.tagName !== "HR") out.push(n.textContent);
    } };
    walk(root); return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  let nbTimer = 0, nbDirty = null;
  function nbClone(ed) { // the page as it is kept: a block by its data only, "==" as typed (the arrow is only drawn)
    const c = ed.cloneNode(true); c.querySelectorAll(".nb-w").forEach(w => { w.innerHTML = ""; w.removeAttribute("contenteditable"); });
    c.querySelectorAll("span.fc-sep").forEach(x => x.replaceWith(x.textContent)); c.normalize(); nbClean(c); return c;
  }
  function nbSave(ed) {
    clearTimeout(nbTimer); if (nbDirty === ed) nbDirty = null;
    if (ed.classList.contains("fcn-ed")) return fcnSync(); // a side of a new card: kept with the page, not in a note
    const note = D.notes.find(n => n.id === ed.dataset.nb); if (!note) return;
    const c = nbClone(ed), html = c.innerHTML; if (html === note.html) return;
    note.html = html; note.body = nbPlain(c); note.updated = "now"; save();
    if (note.learn) learnLive(ed);
  }
  function nbLater(ed) { if (nbDirty && nbDirty !== ed) nbSave(nbDirty); nbDirty = ed; clearTimeout(nbTimer); nbTimer = setTimeout(() => nbSave(ed), 400); }
  function nbFlush() { if (nbDirty) nbSave(nbDirty); }
  addEventListener("pagehide", () => { if (nbDirty) { nbSave(nbDirty); store.set("data", D); } });
  function nbLoad(ed, html) {
    const t = document.createElement("template"); t.innerHTML = html; nbClean(t.content); ed.replaceChildren(t.content);
    ed.querySelectorAll("p,h2,h3,h4,li,blockquote").forEach(b => { if (!b.firstChild) b.appendChild(document.createElement("br")); });
    ed.querySelectorAll(".nb-w").forEach(nbDraw);
    if (!ed.firstElementChild) ed.appendChild(nbP());
  }
  function nbAfterRender() {
    const ed = root.querySelector(".nb[data-nb]"); if (!ed) return;
    const note = D.notes.find(n => n.id === ed.dataset.nb); if (!note) return;
    nbLoad(ed, nbHtmlOf(note)); nbPh(ed); fcArrows(ed); fcMark(ed);
  }

  /* lines and the caret */
  const nbP = () => { const p = document.createElement("p"); p.appendChild(document.createElement("br")); return p; };
  const nbLi = () => { const li = document.createElement("li"); li.appendChild(document.createElement("br")); return li; };
  const nbAfterW = w => w.parentNode && w.parentNode.tagName === "LI" ? w.parentNode.nextElementSibling : w.nextElementSibling; // where typing goes on after a block
  function nbCaretLi(li, end) { // the caret in a point's own line, which ends before its blocks and its sub-list
    if (!li) return;
    const stop = li.tagName === "LI" && [...li.childNodes].find(x => x.nodeType === 1 && (x.classList.contains("nb-w") || /^(UL|OL)$/.test(x.tagName)));
    if (!end || !stop) return nbCaret(li, end ? "end" : "start");
    let at = stop; while (at.previousSibling && at.previousSibling.nodeName === "BR") at = at.previousSibling;
    const ed = li.closest(".nb"); if (ed && document.activeElement !== ed) ed.focus({ preventScroll: true });
    const r = document.createRange(); r.setStartBefore(at); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
  }
  const nbLastPointW = list => { // the block that ends a list's last point (one step in, too), if it ends with one
    let li = list.lastElementChild;
    while (li) { const last = li.lastElementChild; if (last && last.classList.contains("nb-w")) return last; li = last && /^(UL|OL)$/.test(last.tagName) ? last.lastElementChild : null; }
    return null;
  };
  const nbBlank = l => !!l && !l.classList.contains("nb-w") && l.tagName !== "HR" && !l.textContent.trim() && !l.querySelector(".nb-w,hr");
  const nbEdOf = n => { const el = n && (n.nodeType === 3 ? n.parentNode : n); if (!el || !el.closest) return null; const ed = el.closest(".nb"); return ed && !el.closest(".nb-w") ? ed : null; };
  function nbLineOf(ed, node) { // the line the caret is in: a list item, a block of the page, or a paragraph of a callout
    let n = node && (node.nodeType === 3 ? node.parentNode : node);
    if (n === ed) { const s = getSelection(); n = ed.childNodes[s.anchorNode === ed ? s.anchorOffset : 0] || ed.lastChild; if (n && n.nodeType === 3) n = null; }
    if (!n || !ed.contains(n) || n === ed) return null;
    const li = n.closest("li"); if (li && ed.contains(li)) return li;
    while (n.parentNode && n.parentNode !== ed && !(n.parentNode.classList && n.parentNode.classList.contains("nb-callout"))) n = n.parentNode;
    return n.parentNode ? n : null;
  }
  function nbCaret(el, where = "end") {
    if (!el) return; const ed = el.closest(".nb"); if (ed && document.activeElement !== ed) ed.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(el);
    if (where === "end" && el.textContent) { if (el.lastChild && el.lastChild.nodeName === "BR") r.setEndBefore(el.lastChild); r.collapse(false); } else r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function nbCaretRect() {
    const s = getSelection(); if (!s.rangeCount) return { left: 0, top: 0, bottom: 0 };
    const r = s.getRangeAt(0), b = r.getClientRects()[0]; if (b) return b;
    let n = r.startContainer; if (n.nodeType === 3) n = n.parentNode; else if (n.childNodes[r.startOffset] && n.childNodes[r.startOffset].nodeType === 1) n = n.childNodes[r.startOffset];
    const e = n.getBoundingClientRect(); return { left: e.left, top: e.top, bottom: e.top + 22 };
  }
  const nbPopAt = (m, r) => { const mw = m.offsetWidth, mh = m.offsetHeight; m.style.left = Math.max(8, Math.min(r.left, innerWidth - mw - 8)) + "px"; m.style.top = (r.bottom + 6 + mh > innerHeight - 8 ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + "px"; };
  function nbFix(ed) { // text typed straight into the page (after select-all + delete) goes into a paragraph
    const s = getSelection(), an = s.anchorNode, ao = s.anchorOffset; let run = null, moved = false;
    [...ed.childNodes].forEach(n => {
      const inline = n.nodeType === 3 ? !!n.data : n.nodeType === 1 && /^(B|I|S|U|EM|STRONG|SPAN|A|CODE|BR|FONT|STRIKE|SUB|SUP)$/.test(n.tagName);
      if (!inline) { run = null; return; }
      if (!run) { run = document.createElement("p"); n.before(run); } run.appendChild(n); moved = true;
    });
    if (!ed.firstElementChild) { ed.appendChild(nbP()); nbCaret(ed.firstElementChild, "start"); return; }
    if (moved && an && an !== ed && ed.contains(an)) { const r = document.createRange(); r.setStart(an, Math.min(ao, an.nodeType === 3 ? an.length : an.childNodes.length)); r.collapse(true); s.removeAllRanges(); s.addRange(r); }
  }
  function nbPh(ed) { // the hint on the empty line you are on, and on a page with nothing in it yet
    ed.querySelectorAll(".is-ph,.is-ph0").forEach(x => x.classList.remove("is-ph", "is-ph0"));
    const f = ed.firstElementChild;
    if (ed.children.length === 1 && f.tagName === "P" && nbBlank(f)) { f.classList.add("is-ph0"); return; }
    const s = getSelection(); if (document.activeElement !== ed || !s.isCollapsed || !s.anchorNode) return;
    const l = nbLineOf(ed, s.anchorNode); if (l && /^(P|H2|H3|H4|LI|BLOCKQUOTE)$/.test(l.tagName) && nbBlank(l) && !l.querySelector("ul,ol")) l.classList.add("is-ph");
  }

  /* turning a line into another kind of block */
  function nbJoinLists(l) {
    const same = x => x && x.tagName === l.tagName && (x.className || "") === (l.className || "");
    const n = l.nextElementSibling; if (same(n)) { l.append(...n.childNodes); n.remove(); }
    const p = l.previousElementSibling; if (same(p)) { p.append(...l.childNodes); l.remove(); }
  }
  function nbTurn(ed, line, kind, where) {
    if (!line) return;
    const isLi = line.tagName === "LI", sub = isLi ? [...line.children].filter(n => /^(UL|OL)$/.test(n.tagName)) : [];
    const tag = { p: "p", h1: "h2", h2: "h3", h3: "h4", quote: "blockquote", callout: "div" }[kind] || "li";
    const out = isLi && tag !== "li" ? [...line.children].filter(n => n.classList.contains("nb-w")) : []; // blocks in the point go after the new line
    const keep = [...line.childNodes].filter(n => !sub.includes(n) && !out.includes(n));
    const el = document.createElement(tag), inner = kind === "callout" ? el.appendChild(document.createElement("p")) : el;
    if (kind === "callout") { el.className = "nb-callout"; el.dataset.icon = "💡"; }
    inner.append(...keep); if (!inner.textContent && !inner.querySelector("br")) inner.appendChild(document.createElement("br"));
    let node = el;
    if (tag === "li") { node = document.createElement(kind === "ol" ? "ol" : "ul"); if (kind === "todo") node.className = "nb-tasks"; node.appendChild(el); sub.forEach(x => el.appendChild(x)); }
    if (isLi) { // the list splits around the line
      const list = line.parentNode, rest = list.cloneNode(false);
      if (tag !== "li") sub.forEach(x => rest.append(...x.children));
      while (line.nextSibling) rest.appendChild(line.nextSibling);
      list.after(node, ...out); if (rest.firstChild) (out[out.length - 1] || node).after(rest); line.remove(); if (!list.querySelector("li")) list.remove();
    } else line.replaceWith(node);
    if (tag === "li") nbJoinLists(node);
    nbCaret(inner, where || (inner.textContent ? "end" : "start"));
  }
  function nbPutLi(li, el) { // a list point keeps its block (under its text, above its sub-list); an empty point is the block alone
    const sub = [...li.children].find(x => /^(UL|OL)$/.test(x.tagName));
    if (nbBlank(li)) [...li.childNodes].forEach(x => { if (x !== sub) x.remove(); });
    sub ? sub.before(el) : li.appendChild(el);
    if (!li.nextElementSibling) li.after(nbLi());
    return el;
  }
  function nbPut(ed, line, el) { // a block of its own takes the place of an empty line, else it goes after the line's block
    if (line && el.classList.contains("nb-w") && el.dataset.w !== "comment" && learnEd(ed)) { // a learn note: one block per list point, so a card's list can hold a picture in each point
      const prevLi = line.classList.contains("nb-w") && line.parentNode.tagName === "LI" ? line.parentNode : null; // more files at once: each in a point of its own
      if (prevLi) { let nx = prevLi.nextElementSibling; if (!nx || !nbBlank(nx)) { nx = nbLi(); prevLi.after(nx); } return nbPutLi(nx, el); }
      if (line.tagName === "LI") return nbPutLi(line, el);
    }
    let top = line; while (top && top.parentNode !== ed) top = top.parentNode;
    const empty = nbBlank(line);
    if (!top) ed.appendChild(el);
    else if (empty && line === top) top.replaceWith(el);
    else { top.after(el); if (empty && line.tagName === "LI") { const l = line.parentNode; line.remove(); if (!l.querySelector("li")) l.remove(); } }
    const nx = el.nextElementSibling; if (!nx || nx.classList.contains("nb-w") || nx.tagName === "HR") el.after(nbP());
    return el;
  }
  function nbAtom(ed, line, kind, attrs) {
    const w = document.createElement("div"); w.className = "nb-w"; w.dataset.w = kind; Object.assign(w.dataset, attrs || {});
    nbPut(ed, line, w); nbDraw(w); return w;
  }

  /* drawing the blocks of their own */
  const nbUrl = u => /^https?:\/\//i.test(String(u || "").trim()) ? String(u).trim() : "";
  const nbYt = u => { const m = String(u).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/); return m && m[1]; };
  const nbEmbedSrc = u => { const y = nbYt(u); if (y) return [`https://www.youtube-nocookie.com/embed/${y}`, 1]; const v = String(u).match(/vimeo\.com\/(?:video\/)?(\d+)/); return v ? [`https://player.vimeo.com/video/${v[1]}`, 1] : [u, 0]; };
  const nbHost = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return String(u || ""); } };
  const nbSize = b => b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : b >= 1e3 ? Math.round(b / 1e3) + " KB" : (b || 0) + " B";
  const NB_UP = { image: ["image", "Add an image", "image/*", "Upload image", "Paste an image link…"], video: ["video", "Add a video", "video/*", "Upload video", "Paste a video link (YouTube works too)…"], audio: ["music", "Add audio", "audio/*", "Upload audio", "Paste an audio link…"], file: ["paperclip", "Add a PDF or file", "", "Upload file", "Paste a file link…"], bookmark: ["link", "Add a web link", "", "", "Paste a link, e.g. https://…"], embed: ["youtube", "Embed YouTube or a web page", "", "", "Paste a YouTube or web link…"] };
  const nbNoteTitle = id => { const n = D.notes.find(x => x.id === id); return n ? n.title || "Untitled" : null; };
  function nbStatic(html) { // another note shown inside this one: read only, its own embeds as plain lines
    const t = document.createElement("template"); t.innerHTML = html; nbClean(t.content);
    t.content.querySelectorAll(".nb-w").forEach(w => {
      const d = w.dataset, x = document.createElement("div"); x.className = "nb-st";
      if (d.w === "comment") return w.remove();
      if (d.w === "image" && (d.blob || nbUrl(d.src))) x.innerHTML = `<img alt="" ${d.blob ? `data-b="${esc(d.blob)}"` : `src="${esc(nbUrl(d.src))}"`}>`;
      else if (d.w === "code") x.innerHTML = `<pre class="nb-hl nb-st-code">${nbHl(d.code || "", d.lang)}</pre>`;
      else if (d.w === "math") x.innerHTML = d.tex ? tex2mml(d.tex) : "";
      else { const cvb = /^canvas/.test(d.w) && D.canvases.find(b => b.id === d.id), lbl = /^note/.test(d.w) ? nbNoteTitle(d.id) || "Deleted note" : /^canvas/.test(d.w) ? (cvb ? cvb.name : "Deleted canvas") : d.name || nbHost(d.src) || d.w;
        x.innerHTML = `<span class="nb-page is-st">${ic({ video: "video", audio: "music", file: "paperclip", bookmark: "link", embed: "globe" }[d.w] || (/^canvas/.test(d.w) ? "layout-dashboard" : "file-text"), 14)}<span>${esc(lbl)}</span></span>`; }
      w.replaceWith(x);
    });
    const box = document.createElement("div"); box.appendChild(t.content); return box.innerHTML;
  }
  function nbFit(w) { // a canvas shown inside a note: its cards, arrows and drawing scaled to the width of the page, on its own background
    const box = w.querySelector(".nb-cvw"), cv = w.querySelector(".nb-cv"), b = D.canvases.find(x => x.id === w.dataset.id);
    const els = cv ? [...cv.querySelectorAll(":scope > .cv-item")] : [], ib = b && inkBox(b.ink); if (!box || !cv || (!els.length && !ib)) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    els.forEach(e => { x0 = Math.min(x0, e.offsetLeft); y0 = Math.min(y0, e.offsetTop); x1 = Math.max(x1, e.offsetLeft + e.offsetWidth); y1 = Math.max(y1, e.offsetTop + e.offsetHeight); });
    if (ib) { x0 = Math.min(x0, ib[0]); y0 = Math.min(y0, ib[1]); x1 = Math.max(x1, ib[2]); y1 = Math.max(y1, ib[3]); }
    const pad = 24, W = x1 - x0 + pad * 2, H = y1 - y0 + pad * 2, k = Math.min(1, box.clientWidth / W);
    cv.style.width = W + "px"; cv.style.height = H + "px"; cv.style.transform = `scale(${k}) translate(${pad - x0}px, ${pad - y0}px)`; box.style.height = Math.ceil(H * k) + "px";
    box.style.backgroundPosition = `${(pad - x0) * k}px ${(pad - y0) * k}px`; // the pattern lines up with what was drawn on it
    box.style.backgroundSize = b && b.bg === "lines" ? `100% ${32 * k}px` : `${20 * k}px ${20 * k}px`;
    if (b && b.links && b.links.length) cvPaint(cv, b.links);
  }
  const nbRO = typeof ResizeObserver === "function" ? new ResizeObserver(es => es.forEach(e => { const w = e.target.closest(".nb-w"); if (w) nbFit(w); })) : null; // refits when the page gets wider or narrower
  function nbDraw(w) {
    const d = w.dataset, k = d.w, src = nbUrl(d.src); let h = "";
    w.contentEditable = "false"; w.classList.remove("is-missing");
    if (NB_UP[k] && !src && !d.blob) { const [icn, t, , up, ph] = NB_UP[k];
      h = `<div class="nb-upbox"><div class="nb-up">${ic(icn, 18)}<span class="nb-up-t">${t}</span><span class="spacer"></span>${up ? `<button class="btn sm" data-nbw="upload">${ic("upload", 13)}${up}</button>` : ""}</div><div class="nb-up-url"><input class="input nb-url" placeholder="${esc(ph)}" spellcheck="false" autocomplete="off"><button class="btn sm" data-nbw="seturl">${k === "bookmark" ? "Add link" : "Embed"}</button></div></div>`;
    } else switch (k) {
      case "image": h = `<figure class="nb-fig"><img alt="${esc(d.cap || "")}"${src ? ` src="${esc(src)}"` : ""}></figure><div class="nb-cap" contenteditable="true" data-ph="Add a caption…">${esc(d.cap || "")}</div>`; break;
      case "video": h = `<video class="nb-vid" controls preload="metadata"${src ? ` src="${esc(src)}"` : ""}></video>`; break;
      case "audio": h = `<div class="nb-aud">${ic("music", 15)}<span>${esc(d.name || nbHost(src) || "Audio")}</span></div><audio controls preload="metadata"${src ? ` src="${esc(src)}"` : ""}></audio>`; break;
      case "file": { const pdf = /pdf/i.test(d.type || "") || /\.pdf($|[?#])/i.test(src || d.name || "");
        h = `<div class="nb-file">${ic(pdf ? "file-text" : "file", 20)}<div class="nb-file-m"><b>${esc(d.name || nbHost(src) || "File")}</b><span>${esc([d.size ? nbSize(+d.size) : "", pdf ? "PDF" : (d.type || "").split("/").pop().toUpperCase()].filter(Boolean).join(" · ") || nbHost(src))}</span></div><span class="spacer"></span><button class="btn sm" data-nbw="open">${ic("external-link", 13)}Open</button>${d.blob ? `<button class="btn sm" data-nbw="dl">${ic("download", 13)}Download</button>` : ""}</div>${pdf ? `<iframe class="nb-pdf" title="${esc(d.name || "PDF")}"${src ? ` src="${esc(src)}"` : ""}></iframe>` : ""}`; break; }
      case "bookmark": h = `<a class="nb-bm" href="${esc(src)}" target="_blank" rel="noopener noreferrer">${ic("globe", 18)}<span class="nb-bm-m"><b>${esc(d.title || nbHost(src))}</b><span>${esc(src)}</span></span>${ic("arrow-up-right", 14)}</a>`; break;
      case "embed": { const [u, vid] = nbEmbedSrc(src);
        h = `<div class="nb-emb${vid ? " is-vid" : ""}"><iframe src="${esc(u)}" title="Embedded page" loading="lazy" allow="fullscreen; picture-in-picture; encrypted-media; clipboard-write" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"></iframe></div><div class="nb-emb-f">${ic(vid ? "youtube" : "globe", 13)}<span>${esc(nbHost(src))}</span>${vid ? "" : `<span>· some sites don’t allow embedding</span>`}<span class="spacer"></span><a href="${esc(src)}" target="_blank" rel="noopener noreferrer">Open ${ic("arrow-up-right", 12)}</a></div>`; break; }
      case "note-link": case "canvas-link": { const cv = k === "canvas-link", x = cv ? D.canvases.find(b => b.id === d.id) : D.notes.find(n => n.id === d.id);
        h = `<div class="nb-page${x ? "" : " is-gone"}"${x ? ' data-nbw="open"' : ""}>${ic(cv ? "layout-dashboard" : "file-text", 16)}<span>${esc(x ? (cv ? x.name : x.title) || "Untitled" : cv ? "Deleted canvas" : "Deleted note")}</span>${x ? ic("arrow-up-right", 13) : ""}</div>`; break; }
      case "note-embed": { const x = D.notes.find(n => n.id === d.id), host = w.closest("[data-nb]"), own = host && host.dataset.nb === d.id;
        h = (x && !own ? `<div class="nb-sub"><div class="nb-sub-h" data-nbw="open">${ic("file-text", 14)}<span>${esc(x.title || "Untitled")}</span><span class="spacer"></span>${ic("arrow-up-right", 13)}</div><div class="nb-sub-b">${nbStatic(nbHtmlOf(x))}</div></div>`
          : `<div class="nb-page is-gone">${ic("file-text", 16)}<span>${x ? "A note can’t show itself" : "Deleted note"}</span></div>`); break; }
      case "canvas-embed": { const b = D.canvases.find(x => x.id === d.id);
        h = (b ? `<div class="nb-sub"><div class="nb-sub-h" data-nbw="open">${ic("layout-dashboard", 14)}<span>${esc(b.name || "Untitled canvas")}</span><span class="spacer"></span>${ic("arrow-up-right", 13)}</div><div class="nb-cvw${b.bg && b.bg !== "dots" ? " bg-" + b.bg : ""}">${b.items.length || (b.ink || []).length ? `<div class="nb-cv">${inkSvg(b.ink)}${b.items.map(c => `<div class="cv-item${c.kind === "sticky" ? " sticky" : ""}" data-cv="${esc(c.id)}" style="left:${+c.x || 0}px;top:${+c.y || 0}px;width:${+c.w || 200}px${c.kind === "sticky" ? `;background:${stkCol(c)[0]};border-color:${stkCol(c)[1]}` : ""}"><div class="cv-text">${esc(c.text) || "&nbsp;"}</div></div>`).join("")}</div>` : `<div class="nb-cv-e">This canvas is empty.</div>`}</div></div>`
          : `<div class="nb-page is-gone">${ic("layout-dashboard", 16)}<span>Deleted canvas</span></div>`); break; }
      case "code": { const lang = NB_LANGS.includes(d.lang) ? d.lang : "Plain text";
        h = `<div class="nb-code-h"><span class="spacer"></span><button class="nb-lang" data-nbw="lang" title="Language">${esc(lang)}${ic("chevron-down", 12)}</button><button class="ib sm" data-nbw="copy" title="Copy code">${ic("copy", 13)}</button></div><div class="nb-code-ed"><pre class="nb-hl" aria-hidden="true">${nbHl(d.code || "", lang)}\n</pre><textarea class="nb-code-in" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Code" placeholder="Write code…">${esc(d.code || "")}</textarea></div>`; break; }
      case "math": h = `<div class="nb-math-v" data-nbw="math" title="Click to edit the formula"></div><div class="nb-math-e"><textarea class="nb-math-in" spellcheck="false" autocomplete="off" rows="2" placeholder="LaTeX, e.g. E = mc^2 or \\frac{a}{b}">${esc(d.tex || "")}</textarea><button class="btn sm primary" data-nbw="math-done">Done</button></div>`; break;
      case "comment": { const at = d.at ? new Date(d.at) : null, when = at && !isNaN(at) ? `${at.getDate()} ${MONTHS[at.getMonth()]}, ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "";
        h = `<div class="nb-cm">${av(d.by || D.me, 24)}<div class="nb-cm-b"><div class="nb-cm-h"><b>${esc(d.by || D.me)}</b><span>${when}</span></div><div class="nb-cm-t" contenteditable="true" data-ph="Write a comment…">${esc(d.text || "")}</div></div><button class="ib sm" data-nbw="del" title="Resolve and remove">${ic("check", 14)}</button></div>`; break; }
      default: h = "";
    }
    w.innerHTML = h;
    if (k === "math") nbMathView(w);
    if (d.blob) nbBlobUrl(d.blob).then(u => { const m = w.querySelector("img,video,audio,iframe.nb-pdf"); if (u && m) m.src = u; else if (!u) w.classList.add("is-missing"); });
    w.querySelectorAll("img[data-b]").forEach(im => nbBlobUrl(im.dataset.b).then(u => { if (u) im.src = u; }));
    if (k === "canvas-embed") { const box = w.querySelector(".nb-cvw"); if (w.isConnected) nbFit(w); if (box && nbRO) nbRO.observe(box); else requestAnimationFrame(() => nbFit(w)); }
  }
  function nbMathView(w) { const v = w.querySelector(".nb-math-v"), t = (w.dataset.tex || "").trim(); if (v) v.innerHTML = t ? tex2mml(t) : `<span class="nb-math-ph">${ic("sigma", 15)}Add a formula (LaTeX)</span>`; }
  function nbMathEdit(w, on) {
    w.classList.toggle("is-edit", on); const t = w.querySelector(".nb-math-in");
    if (on) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); return; }
    nbMathView(w); const ed = w.closest(".nb"), nx = nbAfterW(w); if (ed && nx) nbCaret(nx, "start");
  }
  function nbCodeSync(w) { const t = w.querySelector(".nb-code-in"), p = w.querySelector(".nb-hl"); if (!t || !p) return; w.dataset.code = t.value; p.innerHTML = nbHl(t.value, w.dataset.lang) + "\n"; }
  function nbFocusAtom(w, it = {}) {
    const k = w.dataset.w;
    if (k === "code") return w.querySelector(".nb-code-in").focus();
    if (k === "math") return nbMathEdit(w, true);
    if (k === "comment") return w.querySelector(".nb-cm-t").focus();
    const u = it.url && w.querySelector(".nb-url"); if (u) return u.focus();
    nbCaret(nbAfterW(w), "start");
  }
  function nbUpload(w) { const inp = document.createElement("input"); inp.type = "file"; const acc = (NB_UP[w.dataset.w] || [])[2]; if (acc) inp.accept = acc; inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) nbSetFile(w, f); }; inp.click(); }
  async function nbSetFile(w, f) {
    const kind = /^image\//.test(f.type) ? "image" : /^video\//.test(f.type) ? "video" : /^audio\//.test(f.type) ? "audio" : "file", id = uid("b");
    try { await nbBlobPut(id, f); } catch (e) { toast("Couldn’t store the file"); return; }
    delete w.dataset.src; Object.assign(w.dataset, { w: kind, blob: id, name: f.name, size: String(f.size), type: f.type || "" });
    nbDraw(w); const ed = w.closest(".nb"); if (ed) nbLater(ed);
  }
  function nbSetUrl(w) {
    const inp = w.querySelector(".nb-url"); let u = (inp && inp.value || "").trim(); if (!u) return inp && inp.focus();
    if (!/^[a-z][\w+.-]*:\/\//i.test(u)) u = "https://" + u;
    if (!nbUrl(u)) { toast("Use a link that starts with https://"); return; }
    if (w.dataset.w === "video" && nbYt(u)) w.dataset.w = "embed";
    if (w.dataset.w === "file") { let n = ""; try { n = decodeURIComponent(u.split(/[?#]/)[0].split("/").pop()); } catch (e) { /* keep the host */ } w.dataset.name = n || nbHost(u); }
    w.dataset.src = u; nbDraw(w); const ed = w.closest(".nb"); if (!ed) return; nbLater(ed); nbCaret(nbAfterW(w), "start");
  }

  /* pickers: a searchable list (notes, canvases, languages) and emoji */
  function nbListPick(rect, items, ph, onPick) {
    closeMenu(); let q = "", act = Math.max(0, items.findIndex(x => x.check)), hits = items;
    const m = menuEl = document.createElement("div"); menuItems = []; m.className = "menu tg-pick nb-pick";
    m.innerHTML = `<label class="tg-pick-q">${ic("search", 13)}<input placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" aria-label="${esc(ph)}"></label><div class="tg-pick-l"></div>`;
    const inp = m.querySelector("input"), list = m.querySelector(".tg-pick-l");
    const draw = () => { hits = items.filter(x => !q || (x.label + " " + (x.kw || "")).toLowerCase().includes(q.toLowerCase())); act = Math.min(act, Math.max(0, hits.length - 1));
      list.innerHTML = hits.map((x, n) => `<div class="mi${n === act ? " on" : ""}" data-pk="${n}">${ic(x.icon || "file-text", 15)}<span>${esc(x.label)}</span>${x.check ? `<span class="ck">${ic("check", 14)}</span>` : ""}</div>`).join("") || `<div class="tg-pick-e">${items.length ? "Nothing found" : "Nothing here yet"}</div>`;
      const on = list.querySelector(".mi.on"); if (on) on.scrollIntoView({ block: "nearest" }); };
    const pick = n => { const x = hits[n]; if (!x) return; closeMenu(); onPick(x); };
    m.addEventListener("click", e => { e.stopPropagation(); const r = e.target.closest("[data-pk]"); if (r) pick(+r.dataset.pk); });
    inp.addEventListener("input", () => { q = inp.value.trim(); act = 0; draw(); });
    inp.addEventListener("keydown", e => { if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) { e.preventDefault(); act = (act + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length; draw(); } else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); pick(act); } });
    draw(); document.body.appendChild(m); nbPopAt(m, rect); inp.focus();
  }
  function nbEmojiPick(rect, onPick) {
    closeMenu(); let q = "";
    const m = menuEl = document.createElement("div"); menuItems = []; m.className = "menu tg-pick nb-emo";
    m.innerHTML = `<label class="tg-pick-q">${ic("search", 13)}<input placeholder="Search emoji" autocomplete="off" spellcheck="false" aria-label="Search emoji"></label><div class="nb-emo-g"></div>`;
    const inp = m.querySelector("input"), grid = m.querySelector(".nb-emo-g");
    const draw = () => { const k = q.toLowerCase(), hits = NB_EMOJI.filter(([, n]) => !k || n.includes(k)); grid.innerHTML = hits.map(([e, n]) => `<button class="nb-emo-b" data-em="${e}" title="${esc(n.split(" ")[0])}">${e}</button>`).join("") || `<div class="tg-pick-e">No emoji found</div>`; };
    const pick = em => { closeMenu(); onPick(em); };
    m.addEventListener("click", e => { e.stopPropagation(); const b = e.target.closest("[data-em]"); if (b) pick(b.dataset.em); });
    inp.addEventListener("input", () => { q = inp.value.trim(); draw(); });
    inp.addEventListener("keydown", e => { if (e.key !== "Enter") return; e.preventDefault(); e.stopPropagation(); const b = grid.querySelector("[data-em]"); if (b) pick(b.dataset.em); });
    draw(); document.body.appendChild(m); nbPopAt(m, rect); inp.focus();
  }
  function nbPagePick(ed, line, kind) {
    const me = ed.dataset.nb, cv = kind.startsWith("canvas");
    const items = cv ? D.canvases.map(b => ({ label: b.name || "Untitled canvas", icon: "layout-dashboard", val: b.id })) : D.notes.filter(n => n.id !== me).map(n => ({ label: n.title || "Untitled", icon: "file-text", val: n.id }));
    nbListPick(nbCaretRect(), items, cv ? "Find a canvas" : "Find a note", x => { const w = nbAtom(ed, line, kind, { id: x.val }); nbCaret(nbAfterW(w), "start"); nbLater(ed); });
  }

  /* the "/" menu itself */
  let nbSl = null;
  const nbSlOn = () => !!nbSl && menuEl === nbSl.m;
  function nbSlashOpen(ed, node, off) {
    closeMenu();
    const m = document.createElement("div"); m.className = "menu nb-slash"; m.innerHTML = `<div class="nb-sl-l"></div>`;
    menuEl = m; menuItems = []; nbSl = { ed, node, off, q: "", act: 0, miss: 0, hits: [], m, list: m.firstChild };
    m.addEventListener("mousedown", e => e.preventDefault()); // the caret stays in the page
    m.addEventListener("click", e => { e.stopPropagation(); const r = e.target.closest("[data-sl]"); if (r) nbSlashPick(+r.dataset.sl); });
    m.addEventListener("mousemove", e => { const r = e.target.closest("[data-sl]"); if (!r || !nbSl || +r.dataset.sl === nbSl.act) return; nbSl.act = +r.dataset.sl; nbSlashMark(false); });
    document.body.appendChild(m); nbSlashDraw(); nbPopAt(m, nbCaretRect());
  }
  function nbSlashDraw() {
    const s = nbSl; s.hits = nbFilter(s.q); s.act = Math.min(s.act, Math.max(0, s.hits.length - 1));
    let g = null, h = "";
    s.hits.forEach((it, n) => { if (!s.q && it.g !== g) { g = it.g; h += `<div class="mh label-mono">${esc(g)}</div>`; } h += `<div class="mi" data-sl="${n}">${ic(it.icon, 15)}<span>${esc(it.label)}</span>${it.hint ? `<span class="nb-sl-k">${esc(it.hint)}</span>` : ""}</div>`; });
    s.list.innerHTML = h || `<div class="tg-pick-e">No matching blocks</div>`; nbSlashMark(true);
  }
  function nbSlashMark(scroll) { const s = nbSl; s.list.querySelectorAll(".mi").forEach(x => x.classList.toggle("on", +x.dataset.sl === s.act)); const on = scroll && s.list.querySelector(".mi.on"); if (on) on.scrollIntoView({ block: "nearest" }); }
  function nbSlashClose() { if (nbSlOn()) closeMenu(); nbSl = null; }
  function nbSlashSync() { // the query is what follows the "/"; moving away from it, or nothing matching for a while, closes the menu
    if (!nbSlOn()) { nbSl = null; return; }
    const s = nbSl, sel = getSelection();
    if (!sel.isCollapsed || sel.anchorNode !== s.node || sel.anchorOffset <= s.off || s.node.data[s.off] !== "/") return nbSlashClose();
    const q = s.node.data.slice(s.off + 1, sel.anchorOffset);
    if (/^\s/.test(q) || q.length > 40) return nbSlashClose();
    if (q === s.q) return;
    s.q = q; s.act = 0; nbSlashDraw();
    if (s.hits.length) s.miss = 0; else if (++s.miss > 3) nbSlashClose();
  }
  function nbSlashPick(n) {
    const s = nbSl, it = s && s.hits[n]; if (!it) return;
    nbSlashClose();
    const sel = getSelection(), end = sel.anchorNode === s.node ? Math.max(sel.anchorOffset, s.off + 1) : s.off + 1 + s.q.length;
    if (s.node.data[s.off] === "/") s.node.deleteData(s.off, Math.min(end, s.node.length) - s.off);
    const line = nbLineOf(s.ed, s.node);
    const r = document.createRange(); r.setStart(s.node, Math.min(s.off, s.node.length)); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
    if (line && !line.textContent && !line.querySelector("br")) line.appendChild(document.createElement("br"));
    nbRun(s.ed, line, it); nbPh(s.ed); nbLater(s.ed);
  }
  function nbRun(ed, line, it) {
    if (it.turn) return nbTurn(ed, line, it.turn);
    if (it.run === "hr") { const hr = nbPut(ed, line, document.createElement("hr")); return nbCaret(hr.nextElementSibling, "start"); }
    if (it.run === "emoji") { const r = getSelection().getRangeAt(0).cloneRange();
      return nbEmojiPick(nbCaretRect(), em => { ed.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand("insertText", false, em); nbLater(ed); }); }
    if (it.run) return nbPagePick(ed, line, it.run);
    const w = nbAtom(ed, line, it.atom, it.atom === "code" ? { lang: it.lang || "Plain text" } : it.atom === "comment" ? { at: new Date().toISOString(), by: D.me } : null);
    nbFocusAtom(w, it);
  }
  const NB_MD = { "#": "h1", "##": "h2", "###": "h3", "-": "ul", "*": "ul", "+": "ul", "1.": "ol", "[]": "todo", "[ ]": "todo", ">": "quote" };
  const nbPosAt = (el, n) => { const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t; while ((t = tw.nextNode())) { if (n <= t.data.length) return [t, n]; n -= t.data.length; } return null; };
  function nbShortcut(ed, data) { // Markdown at the start of a paragraph: "# " heading, "- " list, "1. " numbered, "[] " to-do, "> " quote, "---", "```"
    const s = getSelection(), n = s.anchorNode; if (!s.isCollapsed || !n || n.nodeType !== 3) return;
    const line = nbLineOf(ed, n); if (!line) return;
    const r = document.createRange(); r.setStart(line, 0); r.setEnd(n, s.anchorOffset); const typed = r.toString(), from = typed.length - data.length;
    if (line.tagName === "LI" && typed === "```" && learnEd(ed)) { r.deleteContents(); return nbFocusAtom(nbAtom(ed, line, "code", { lang: "Plain text" })); }
    if (line.tagName !== "P" || line.parentNode !== ed) return;
    const m = typed.match(/^(#{1,3}|[-*+]|1\.|\[ ?\]|>)[  ]/);
    if (m && m[0].length > from) { const p = nbPosAt(line, m[0].length); if (!p) return; const cut = document.createRange(); cut.setStart(line, 0); cut.setEnd(p[0], p[1]); cut.deleteContents(); nbTurn(ed, line, NB_MD[m[1]]); return; }
    if (typed === "---") { r.deleteContents(); const hr = nbPut(ed, line, document.createElement("hr")); nbCaret(hr.nextElementSibling, "start"); }
    else if (typed === "```") { r.deleteContents(); nbFocusAtom(nbAtom(ed, line, "code", { lang: "Plain text" })); }
  }

  /* the format bar for selected text: bold, italic, strikethrough, text colour, highlight, size */
  let nbBarEl = null, nbPress = false, nbRaf = 0;
  const NB_TC = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
  const NB_SIZES = [["sm", "Small"], ["", "Normal"], ["lg", "Large"], ["xl", "Huge"]];
  function nbBar() {
    if (nbBarEl) return nbBarEl;
    const b = nbBarEl = document.createElement("div"); b.className = "nb-bar";
    b.innerHTML = `<button data-nbf="bold" title="Bold  ${MOD}+B">${ic("bold", 15)}</button><button data-nbf="italic" title="Italic  ${MOD}+I">${ic("italic", 15)}</button><button data-nbf="strikeThrough" title="Strikethrough">${ic("strikethrough", 15)}</button><span class="nb-bar-s"></span>`
      + `<button data-nbf="c" title="Text colour">${ic("baseline", 15)}${ic("chevron-down", 11)}</button><button data-nbf="h" title="Highlight">${ic("highlighter", 15)}${ic("chevron-down", 11)}</button><span class="nb-bar-s"></span><button data-nbf="s" title="Text size">${ic("a-large-small", 15)}${ic("chevron-down", 11)}</button><div class="nb-bar-p"></div>`;
    b.addEventListener("mousedown", e => {
      e.preventDefault(); e.stopPropagation(); // the selection stays; the page's own mousedown never sees a click on the bar
      const x = e.target.closest("[data-nbf],[data-nbv]"); if (!x) return;
      if (x.dataset.nbv !== undefined) { const [k, v] = x.dataset.nbv.split(":"); nbMark(k, v || null); nbBarPop(null); return; }
      const f = x.dataset.nbf;
      if (/^(bold|italic|strikeThrough)$/.test(f)) { document.execCommand(f); const ed = nbEdOf(getSelection().anchorNode); if (ed) nbLater(ed); nbBarSync(); return; }
      nbBarPop(b.dataset.pop === f ? null : f);
    });
    document.body.appendChild(b); return b;
  }
  const nbMarkAt = k => { const n = getSelection().anchorNode, el = n && (n.nodeType === 3 ? n.parentNode : n), m = el && el.closest && el.closest(`[data-${k}]`); return m && nbEdOf(m) ? m.getAttribute("data-" + k) : ""; };
  function nbBarPop(k) {
    if (!nbBarEl) return; const b = nbBarEl, p = b.querySelector(".nb-bar-p"); b.dataset.pop = k || ""; p.innerHTML = "";
    b.querySelectorAll("[data-nbf]").forEach(x => x.classList.toggle("open", x.dataset.nbf === k));
    if (!k) return;
    const cur = nbMarkAt(k);
    p.innerHTML = k === "s" ? NB_SIZES.map(([v, l]) => `<button class="nb-bar-o${cur === v ? " on" : ""}" data-nbv="s:${v}"><span class="nb-sz-${v || "n"}">${l}</span></button>`).join("")
      : `<div class="nb-bar-l label-mono">${k === "c" ? "Text colour" : "Highlight"}</div><div class="nb-sw">${["", ...NB_TC].map(c => `<button class="nb-sw-b${cur === c ? " on" : ""}" data-nbv="${k}:${c}" title="${c ? c[0].toUpperCase() + c.slice(1) : k === "c" ? "Default" : "None"}"><span data-${k}="${c}">A</span></button>`).join("")}</div>`;
    const btn = b.querySelector(`[data-nbf="${k}"]`); p.style.left = btn.offsetLeft + "px";
  }
  function nbBarSync() {
    const s = getSelection(), ed = s.rangeCount && !s.isCollapsed ? nbEdOf(s.anchorNode) : null;
    if (!ed || nbPress || ed !== nbEdOf(s.focusNode) || !s.toString().trim()) return nbBarHide();
    const b = nbBar(), r = s.getRangeAt(0).getBoundingClientRect();
    b.classList.add("on");
    ["bold", "italic", "strikeThrough"].forEach(c => b.querySelector(`[data-nbf="${c}"]`).classList.toggle("on", document.queryCommandState(c)));
    const bw = b.offsetWidth, bh = b.offsetHeight;
    b.style.left = Math.max(8, Math.min(r.left + r.width / 2 - bw / 2, innerWidth - bw - 8)) + "px";
    b.style.top = (r.top - bh - 8 < 8 ? r.bottom + 8 : r.top - bh - 8) + "px";
  }
  function nbBarHide() { if (nbBarEl && nbBarEl.classList.contains("on")) { nbBarEl.classList.remove("on"); nbBarPop(null); } }
  function nbSplitOut(a, p) { // take node p out of mark a: a splits into the part before and the part after
    const r1 = document.createRange(); r1.setStart(a, 0); r1.setEndBefore(p);
    const r2 = document.createRange(); r2.setStartAfter(p); r2.setEnd(a, a.childNodes.length);
    const f1 = r1.extractContents(), f2 = r2.extractContents();
    if (f1.textContent) { const c = a.cloneNode(false); c.appendChild(f1); a.before(c); }
    if (f2.textContent) { const c = a.cloneNode(false); c.appendChild(f2); a.after(c); }
    a.replaceWith(...a.childNodes);
  }
  function nbMark(k, v) { // text colour (c), highlight (h) or size (s) on the selected text; v null takes it off
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0), ed = nbEdOf(sel.anchorNode); if (!ed) return;
    let top = r.commonAncestorContainer; if (top.nodeType === 3) top = top.parentNode;
    const tw = document.createTreeWalker(top, NodeFilter.SHOW_TEXT), parts = []; let t;
    while ((t = tw.nextNode())) if (r.intersectsNode(t) && t.data.length && ed.contains(t) && !t.parentNode.closest(".nb-w")) parts.push([t, t === r.startContainer ? r.startOffset : 0, t === r.endContainer ? r.endOffset : t.data.length]);
    const out = [];
    parts.forEach(([t, a, b]) => { if (a >= b) return; if (b < t.data.length) t.splitText(b); if (a > 0) t = t.splitText(a); out.push(t); });
    if (!out.length) return;
    out.forEach(t => {
      let a; while ((a = t.parentNode.closest(`[data-${k}]`)) && ed.contains(a) && a !== ed) nbSplitOut(a, t);
      if (v) { const sp = document.createElement("span"); sp.setAttribute("data-" + k, v); t.before(sp); sp.appendChild(t); }
    });
    ed.querySelectorAll("span[data-c],span[data-h],span[data-s]").forEach(x => { // neighbours with the same marks become one
      if (!x.isConnected) return; if (!x.textContent) { x.remove(); return; }
      const key = y => [...y.attributes].map(a => a.name + "=" + a.value).sort().join("&");
      let n = x.nextSibling; while (n && n.nodeType === 1 && n.tagName === "SPAN" && key(n) === key(x)) { x.append(...n.childNodes); n.remove(); n = x.nextSibling; }
    });
    const nr = document.createRange(); nr.setStart(out[0], 0); nr.setEnd(out[out.length - 1], out[out.length - 1].data.length); sel.removeAllRanges(); sel.addRange(nr);
    nbLater(ed); nbBarSync();
  }

  /* wiring */
  let nbWSel = null; // the block picked by a click (outlined): Delete or Backspace removes it
  function nbWDrop() { if (!nbWSel) return; nbWSel.classList.remove("is-sel"); const ed = nbWSel.closest(".nb"); if (ed) ed.classList.remove("has-wsel"); nbWSel = null; }
  function nbWPick(w) {
    nbWDrop(); const ed = w.closest(".nb"); if (!ed) return;
    nbWSel = w; w.classList.add("is-sel"); ed.classList.add("has-wsel"); // the caret hides while a block is picked
    if (document.activeElement !== ed) ed.focus({ preventScroll: true });
    const r = document.createRange(); r.setStartAfter(w); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
  }
  const nbWNear = (w, back) => { let x = w; while ((x = back ? x.previousElementSibling : x.nextElementSibling) && (x.classList.contains("nb-w") || x.tagName === "HR")); return x; };
  function nbWDel(w, back) { // the block goes; the caret moves to the line before (Backspace) or after (Delete); the toast can bring it back
    const ed = w.closest(".nb"); nbWDrop(); if (!ed) return;
    nbSave(ed); const snap = JSON.stringify(Object.assign({ notes: D.notes, decks: D.decks }, ed.classList.contains("fcn-ed") && S.fcNew ? { fcNew: { qh: S.fcNew.qh, ah: S.fcNew.ah } } : {}));
    const li = w.parentNode.tagName === "LI" ? w.parentNode : null;
    if (li) {
      w.remove();
      if (li.textContent.trim() || li.querySelector(".nb-w,ul,ol")) nbCaretLi(li, true);
      else { const pv = li.previousElementSibling, nx = li.nextElementSibling, to = back ? pv || nx : nx || pv;
        if (to) { li.remove(); nbCaretLi(to, to === pv); } else { li.replaceChildren(document.createElement("br")); nbCaret(li, "start"); } }
    } else {
      const prev = nbWNear(w, true), next = nbWNear(w, false), box = w.parentNode, to = back ? prev || next : next || prev;
      w.remove();
      if (to) nbCaret(to, to === prev ? "end" : "start"); else { const p = nbP(); box.appendChild(p); nbCaret(p, "start"); }
    }
    if (learnEd(ed)) fcMark(ed); nbPh(ed); nbSave(ed); undoToast("Block deleted", snap);
  }
  function nbWKey(e, ed, w) { // keys while a block is picked
    const k = e.key, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (k === "Backspace" || k === "Delete") { stop(); return nbWDel(w, k === "Backspace"); }
    const li = w.parentNode.tagName === "LI" ? w.parentNode : null;
    if (k === "Enter") { stop(); nbWDrop(); const p = li ? nbLi() : nbP(); (li || w).after(p); nbCaret(p, "start"); nbPh(ed); nbLater(ed); return; }
    if (li && (k === "ArrowUp" || k === "ArrowLeft")) { stop(); nbWDrop(); return nbCaretLi(li, true); } // the point's own line (typing there gives the picture a label)
    if (li && (k === "ArrowDown" || k === "ArrowRight" || k === "Escape")) { stop(); nbWDrop(); let n = li.nextElementSibling; if (!n) { n = nbLi(); li.after(n); nbLater(ed); } return nbCaretLi(n, false); }
    if (k === "ArrowUp" || k === "ArrowLeft") { stop(); const x = nbWNear(w, true); nbWDrop(); if (x) nbCaret(x, "end"); else { const p = nbP(); w.before(p); nbCaret(p, "start"); } return; }
    if (k === "ArrowDown" || k === "ArrowRight" || k === "Escape") { stop(); const x = nbWNear(w, false); nbWDrop(); if (x) nbCaret(x, "start"); else { const p = nbP(); w.after(p); nbCaret(p, "start"); nbLater(ed); } return; }
    if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return stop(); // typing does not replace the block
    if (!/^(Shift|Control|Meta|Alt|CapsLock)$/.test(k)) nbWDrop();
  }
  document.addEventListener("focusin", e => { if (nbWSel && e.target !== nbWSel.closest(".nb")) nbWDrop(); });
  let nbSelDel = false; // the next input replaces a selection
  document.addEventListener("beforeinput", e => { nbSelDel = e.target.classList && e.target.classList.contains("nb") && !getSelection().isCollapsed; }, true);
  function nbTidyLists(ed) {
    const s = getSelection(); if (!s.rangeCount) return;
    const line = nbLineOf(ed, s.anchorNode), full = el => !!el.textContent.trim() || !!el.querySelector(".nb-w,img,hr");
    let top = line; while (top && top.parentNode !== ed && !(top.parentNode.classList && top.parentNode.classList.contains("nb-callout"))) top = top.parentNode;
    if (!top) return;
    [top.previousElementSibling, top, top.nextElementSibling].filter(b => b && /^(UL|OL)$/.test(b.tagName)).forEach(list => {
      [...list.querySelectorAll("li")].reverse().forEach(li => { if (!full(li) && !li.contains(line)) li.remove(); });
      [...list.querySelectorAll("ul,ol")].reverse().forEach(x => { if (!x.querySelector("li")) x.remove(); });
      if (!list.querySelector("li")) list.remove();
    });
    if (line && line.isConnected && line.tagName === "LI" && !full(line)) {
      line.querySelectorAll("ul,ol").forEach(x => x.remove());
      if (top.isConnected && /^(UL|OL)$/.test(top.tagName) && !full(top)) nbTurn(ed, line, "p");
    }
    if (!ed.firstElementChild) { const p = nbP(); ed.appendChild(p); nbCaret(p, "start"); }
  }
  document.addEventListener("input", e => {
    const t = e.target, ed = t.closest && t.closest(".nb"); if (!ed) return;
    const w = t.closest(".nb-w");
    if (w) {
      if (t.classList.contains("nb-code-in")) nbCodeSync(w);
      else if (t.classList.contains("nb-math-in")) { w.dataset.tex = t.value; nbMathView(w); }
      else if (t.classList.contains("nb-cap")) w.dataset.cap = t.innerText.trim();
      else if (t.classList.contains("nb-cm-t")) w.dataset.text = t.innerText.trim();
      else return; // a link field: nothing to keep until Embed
      return nbLater(ed);
    }
    if (t !== ed) return;
    nbFix(ed);
    const data = e.inputType === "insertText" ? e.data || "" : ""; // typed text, also when it arrives in one piece (IME, autocorrect)
    if (data.includes("/")) { const s = getSelection(), n = s.anchorNode, o = s.anchorOffset, at = o - (data.length - data.lastIndexOf("/"));
      if (s.isCollapsed && n && n.nodeType === 3 && n.data[at] === "/" && (at < 1 || /\s/.test(n.data[at - 1]))) { nbSlashOpen(ed, n, at); nbSlashSync(); } }
    else if (nbSlOn()) nbSlashSync();
    else if (/[  `-]/.test(data)) nbShortcut(ed, data);
    if (e.inputType === "insertParagraph") { const l = nbLineOf(ed, getSelection().anchorNode); if (l && l.tagName === "LI") l.removeAttribute("data-done");
      // in a learn note, Enter after "front ===" starts the list that is its back
      const pv = l && l.previousElementSibling;
      if (l && l.tagName === "P" && nbBlank(l) && pv && /^(P|H2|H3|H4)$/.test(pv.tagName) && learnEd(ed) && /(^|[^=!<>])===\s*$/.test(pv.textContent)) nbTurn(ed, l, "ul"); }
    if (nbSelDel) { nbSelDel = false; nbTidyLists(ed); }
    if (learnEd(ed)) { const ln = e.inputType === "insertText" ? nbLineOf(ed, getSelection().anchorNode) : null; fcArrows(ed, ln); if (ln && data.endsWith("=")) fcAutoList(ed, ln); fcMark(ed); }
    nbPh(ed); nbLater(ed);
  });
  document.addEventListener("keydown", e => {
    const t = e.target; if (!t.classList) return;
    if (nbWSel) { if (!nbWSel.isConnected) nbWSel = null; else if (t.classList.contains("nb") && t.contains(nbWSel)) return nbWKey(e, t, nbWSel); }
    if (nbSlOn() && t === nbSl.ed) { // the "/" menu is open: arrows move, Enter or Tab picks, Esc closes
      const n = nbSl.hits.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); if (n) { nbSl.act = (nbSl.act + (e.key === "ArrowDown" ? 1 : -1) + n) % n; nbSlashMark(true); } }
      else if (e.key === "Enter" || e.key === "Tab") { if (!n) return nbSlashClose(); e.preventDefault(); e.stopPropagation(); nbSlashPick(nbSl.act); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); nbSlashClose(); }
      return;
    }
    if (t.classList.contains("nb-code-in")) { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); document.execCommand("insertText", false, "  "); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); const nx = nbAfterW(t.closest(".nb-w")); if (nx) nbCaret(nx, "start"); } return; }
    if (t.classList.contains("nb-math-in")) { if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); nbMathEdit(t.closest(".nb-w"), false); } return; }
    if (t.classList.contains("nb-url")) { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); nbSetUrl(t.closest(".nb-w")); } return; }
    if (e.key === "Escape" && nbBarEl && nbBarEl.classList.contains("on") && t.classList.contains("nb")) { e.preventDefault(); e.stopPropagation(); getSelection().collapseToEnd(); nbBarHide(); return; }
    if (!t.classList.contains("nb") || e.isComposing) return;
    const ed = t, s = getSelection(); if (!s.rangeCount) return;
    const line = nbLineOf(ed, s.anchorNode); if (!line) return;
    const edge = start => { const r = document.createRange(); r.selectNodeContents(line); if (start) r.setEnd(s.anchorNode, s.anchorOffset); else r.setStart(s.focusNode, s.focusOffset); return !r.toString(); };
    const inCallout = line.parentNode.classList && line.parentNode.classList.contains("nb-callout");
    if (e.key === "Enter" && !e.shiftKey && s.isCollapsed) {
      if (/^(H2|H3|H4|BLOCKQUOTE)$/.test(line.tagName) && edge(false)) { e.preventDefault(); const p = nbP(); line.after(p); nbCaret(p, "start"); nbPh(ed); nbLater(ed); return; }
      const w0 = line.tagName === "LI" && [...line.children].find(x => x.classList.contains("nb-w"));
      if (w0) { const r = document.createRange(); r.setStart(s.anchorNode, s.anchorOffset); r.setEndBefore(w0);
        if (!r.toString().trim()) { e.preventDefault(); const n = nbLi(); line.after(n); nbCaret(n, "start"); nbPh(ed); nbLater(ed); return; } }
      if (inCallout && line === line.parentNode.lastElementChild && nbBlank(line) && line.parentNode.children.length > 1) { e.preventDefault(); line.parentNode.after(line); nbCaret(line, "start"); nbPh(ed); nbLater(ed); return; }
    }
    if (e.key === "Backspace" && s.isCollapsed && edge(true)) { // at the start of a line: back to plain text first
      if (/^(H2|H3|H4|BLOCKQUOTE)$/.test(line.tagName) || (line.tagName === "LI" && !line.parentNode.parentNode.closest("li"))) { e.preventDefault(); nbTurn(ed, line, "p", "start"); nbPh(ed); nbLater(ed); return; }
      if (inCallout && line === line.parentNode.firstElementChild) { e.preventDefault(); const c = line.parentNode; c.before(...c.children); c.remove(); nbCaret(line, "start"); nbLater(ed); return; }
      const prev = line.parentNode === ed && line.previousElementSibling; // a block of its own above: a divider goes, a media block is picked first
      if (prev && (prev.tagName === "HR" || prev.classList.contains("nb-w"))) { e.preventDefault();
        if (prev.tagName === "HR") prev.remove(); else { if (nbBlank(line) && line.nextElementSibling) line.remove(); nbWPick(prev); }
        nbPh(ed); nbLater(ed); return; }
      const lastW = prev && /^(UL|OL)$/.test(prev.tagName) && nbLastPointW(prev);
      if (lastW) { e.preventDefault(); if (nbBlank(line) && line.nextElementSibling) line.remove(); nbWPick(lastW); nbPh(ed); nbLater(ed); return; }
    }
    if (e.key === "Delete" && s.isCollapsed && edge(false)) {
      const nx = line.parentNode === ed && line.nextElementSibling;
      if (nx && nx.classList.contains("nb-w")) { e.preventDefault(); nbWPick(nx); return; }
    }
    if (e.key === "Tab" && line.tagName === "LI") { e.preventDefault(); document.execCommand(e.shiftKey ? "outdent" : "indent"); ed.querySelectorAll(".nb-tasks ul:not(.nb-tasks)").forEach(u => u.classList.add("nb-tasks")); nbLater(ed); }
  }, true);
  document.addEventListener("click", e => {
    const t = e.target; if (!t.closest) return;
    // the app's own click handler comes later and would close a picker opened here at once
    if (t.classList.contains("nb-callout") && e.offsetX < 42 && e.offsetY < 40) { const ed = t.closest(".nb"); if (ed) { e.stopImmediatePropagation(); nbEmojiPick(t.getBoundingClientRect(), em => { t.dataset.icon = em; nbLater(ed); }); } return; }
    const b = t.closest("[data-nbw]"); if (!b) return; const w = b.closest(".nb-w"), ed = b.closest(".nb"); if (!w || !ed) return;
    e.stopImmediatePropagation();
    const a = b.dataset.nbw, d = w.dataset;
    if (a === "del") { const nx = w.nextElementSibling; w.remove(); if (!ed.firstElementChild) ed.appendChild(nbP()); nbLater(ed); nbCaret(nx && nx.isConnected ? nx : ed.lastElementChild, "start"); }
    else if (a === "upload") nbUpload(w);
    else if (a === "seturl") nbSetUrl(w);
    else if (a === "open") { if (d.w === "file") { (d.blob ? nbBlobUrl(d.blob) : Promise.resolve(nbUrl(d.src))).then(u => { if (u) window.open(u, "_blank", "noopener"); }); } else go((/^canvas/.test(d.w) ? "work/canvas/" : "work/notes/") + d.id); }
    else if (a === "dl") nbBlobUrl(d.blob).then(u => { if (!u) return; const x = document.createElement("a"); x.href = u; x.download = d.name || "file"; x.click(); });
    else if (a === "copy") { const ta = w.querySelector(".nb-code-in"); navigator.clipboard.writeText(ta ? ta.value : d.code || "").then(() => toast("Code copied"), () => {}); }
    else if (a === "lang") nbListPick(b.getBoundingClientRect(), NB_LANGS.map(l => ({ label: l, kw: NB_LANG_KW[l], icon: "code-xml", check: l === (d.lang || "Plain text") })), "Find a language", x => { d.lang = x.label; b.innerHTML = esc(x.label) + ic("chevron-down", 12); nbCodeSync(w); nbLater(ed); w.querySelector(".nb-code-in").focus(); });
    else if (a === "math") nbMathEdit(w, true);
    else if (a === "math-done") nbMathEdit(w, false);
  });
  document.addEventListener("mousedown", e => {
    const t = e.target; if (!t.closest) return;
    if (t.closest(".nb-bar")) return;
    const wd = t.closest(".nb .nb-w"), fld = wd && t.closest('textarea,input,select,[contenteditable="true"]');
    if (nbWSel && wd !== nbWSel) nbWDrop();
    if (wd && e.button === 0 && !(fld && wd.contains(fld))) { if (!t.closest("video,audio")) e.preventDefault(); nbWPick(wd); return; }
    if (t.tagName === "LI" && t.parentNode.classList.contains("nb-tasks") && e.offsetX < 24 && t.closest(".nb")) { e.preventDefault(); t.toggleAttribute("data-done"); nbLater(t.closest(".nb")); return; }
    if (t.classList.contains("nb-callout") && e.offsetX < 42 && e.offsetY < 40) e.preventDefault(); // the icon: picked on click
    nbPress = e.button === 0 && !!t.closest(".nb"); if (!nbPress) nbBarHide();
  });
  document.addEventListener("mouseup", () => { if (!nbPress) return; nbPress = false; cancelAnimationFrame(nbRaf); nbRaf = requestAnimationFrame(nbBarSync); });
  document.addEventListener("selectionchange", () => {
    if (nbSlOn()) nbSlashSync();
    const a = document.activeElement; if (a && a.classList && a.classList.contains("nb")) nbPh(a);
    cancelAnimationFrame(nbRaf); nbRaf = requestAnimationFrame(nbBarSync);
  });
  document.addEventListener("focusout", e => { const t = e.target; if (!t.classList) return;
    if (t.classList.contains("nb")) { nbPh(t); if (nbDirty === t) nbSave(t); }
    if (t.classList.contains("nb-math-in")) { const w = t.closest(".nb-w"); if (w && !(e.relatedTarget && w.contains(e.relatedTarget))) { w.classList.remove("is-edit"); nbMathView(w); } } });
  addEventListener("scroll", () => { if (nbBarEl && nbBarEl.classList.contains("on")) { cancelAnimationFrame(nbRaf); nbRaf = requestAnimationFrame(nbBarSync); } }, true);
  document.addEventListener("paste", e => { // plain text in, files become blocks
    const ed = e.target.closest && e.target.closest(".nb"); if (!ed || e.target.closest("textarea,input")) return;
    const cd = e.clipboardData; if (!cd) return; e.preventDefault();
    const inAtom = e.target.closest(".nb-w"), files = [...cd.files];
    if (files.length && !inAtom) { let at = nbLineOf(ed, getSelection().anchorNode); files.forEach(f => { const w = nbAtom(ed, at, "file", {}); at = w; nbSetFile(w, f); }); return; }
    const text = (cd.getData("text/plain") || "").replace(/\r\n?/g, "\n"); if (!text) return;
    if (inAtom) { document.execCommand("insertText", false, text); return; }
    text.split("\n").forEach((l, i) => { if (i) document.execCommand("insertParagraph"); if (l) document.execCommand("insertText", false, l); });
    nbLater(ed);
  });
  document.addEventListener("dragover", e => { const ed = e.target.closest && e.target.closest(".nb"); if (ed && e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
  document.addEventListener("drop", e => {
    const ed = e.target.closest && e.target.closest(".nb"); if (!ed || !e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault();
    let at = nbLineOf(ed, e.target.nodeType === 1 && e.target !== ed ? e.target : getSelection().anchorNode);
    [...e.dataTransfer.files].forEach(f => { const w = nbAtom(ed, at, "file", {}); at = w; nbSetFile(w, f); });
  });
  // canvas boards: the board in the route, else the first one; item helpers search every board
  const curBoard = () => { const p = S.route.split("/"); return (p[1] === "canvas" && D.canvases.find(b => b.id === p[2])) || D.canvases[0]; };
  const boardOf = id => D.canvases.find(b => b.items.some(c => c.id === id));
  const cvFind = id => { const b = boardOf(id); return b && b.items.find(c => c.id === id); };
  // arrows between cards: board.links [{ id, from, to, label?, dash?, head?: "both" | "none" }], drawn from where the cards are on screen
  const cvBox = el => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
  const CV_SIDE = { t: [0, -1], r: [1, 0], b: [0, 1], l: [-1, 0] };
  function cvSides(a, b) { // the sides of a and b that face each other
    const gx = Math.max(a.x - b.x - b.w, b.x - a.x - a.w), gy = Math.max(a.y - b.y - b.h, b.y - a.y - a.h);
    if (gx >= gy) return a.x + a.w / 2 <= b.x + b.w / 2 ? ["r", "l"] : ["l", "r"];
    return a.y + a.h / 2 <= b.y + b.h / 2 ? ["b", "t"] : ["t", "b"];
  }
  const cvAt = (o, sd, f) => sd === "l" ? [o.x, o.y + o.h * f] : sd === "r" ? [o.x + o.w, o.y + o.h * f] : sd === "t" ? [o.x + o.w * f, o.y] : [o.x + o.w * f, o.y + o.h]; // f: how far along the side
  function cvCurve(s, ds, e, de) { // a soft curve that leaves and enters straight out of the sides
    const k = Math.max(20, Math.min(120, Math.hypot(e[0] - s[0], e[1] - s[1]) / 2));
    return { s, e, ds, de, c1: [s[0] + ds[0] * k, s[1] + ds[1] * k], c2: [e[0] + de[0] * k, e[1] + de[1] * k] };
  }
  const cvRoute = (a, b, f = [.5, .5]) => { const sd = cvSides(a, b); return cvCurve(cvAt(a, sd[0], f[0]), CV_SIDE[sd[0]], cvAt(b, sd[1], f[1]), CV_SIDE[sd[1]]); };
  const cvHead = (p, d) => { const L = 10, W = 5, x = p[0] - d[0] * L, y = p[1] - d[1] * L; return `M${p} L${x - d[1] * W},${y + d[0] * W} L${x + d[1] * W},${y - d[0] * W}Z`; }; // tip at p, pointing along d
  function cvPaint(host, links, opt) { // host holds the cards as .cv-item[data-cv]; opt { sel, edit } only on the canvas page
    opt = opt || {};
    let svg = host.querySelector(":scope > svg.cv-links");
    if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "cv-links"); svg.setAttribute("aria-hidden", "true"); host.prepend(svg); }
    const box = {}; host.querySelectorAll(":scope > .cv-item[data-cv]").forEach(el => box[el.dataset.cv] = cvBox(el));
    // arrows that meet the same side of a card spread out along it, in the order of the cards at their other end
    const ok = (links || []).filter(l => box[l.from] && box[l.to]), slots = {}, frac = new Map();
    ok.forEach(l => { const sd = cvSides(box[l.from], box[l.to]); frac.set(l, [.5, .5]);
      [[l.from + "|" + sd[0], 0, box[l.to]], [l.to + "|" + sd[1], 1, box[l.from]]].forEach(([key, end, o]) => (slots[key] = slots[key] || []).push({ l, end, o })); });
    Object.keys(slots).forEach(key => {
      const list = slots[key], sd = key.slice(key.lastIndexOf("|") + 1), v = sd === "l" || sd === "r"; if (list.length < 2) return;
      list.sort((p, q) => v ? p.o.y + p.o.h / 2 - q.o.y - q.o.h / 2 : p.o.x + p.o.w / 2 - q.o.x - q.o.w / 2);
      list.forEach((p, i) => { frac.get(p.l)[p.end] = (i + 1) / (list.length + 1); });
    });
    const mids = {}; let g = "";
    ok.forEach(l => {
      const a = box[l.from], b = box[l.to];
      const r = cvRoute(a, b, frac.get(l)), hd = l.head || "end", cut = 6; // the line stops short of a head so the tip stays sharp
      const s = hd === "both" ? [r.s[0] + r.ds[0] * cut, r.s[1] + r.ds[1] * cut] : r.s, e = hd !== "none" ? [r.e[0] + r.de[0] * cut, r.e[1] + r.de[1] * cut] : r.e, d = `M${s} C${r.c1} ${r.c2} ${e}`;
      mids[l.id] = [(r.s[0] + 3 * r.c1[0] + 3 * r.c2[0] + r.e[0]) / 8, (r.s[1] + 3 * r.c1[1] + 3 * r.c2[1] + r.e[1]) / 8];
      g += `<g class="cv-ln${l.id === opt.sel ? " on" : ""}${l.dash ? " dash" : ""}" data-ln="${esc(l.id)}"><path class="cv-hit" d="${d}"/><path class="cv-path" d="${d}"/>${hd !== "none" ? `<path class="cv-head" d="${cvHead(r.e, [-r.de[0], -r.de[1]])}"/>` : ""}${hd === "both" ? `<path class="cv-head" d="${cvHead(r.s, [-r.ds[0], -r.ds[1]])}"/>` : ""}</g>`;
    });
    svg.innerHTML = g;
    // labels sit on the middle of their arrow; kept by id, so one being typed in is left alone
    const want = (links || []).filter(l => mids[l.id] && (l.label || l.id === opt.edit));
    host.querySelectorAll(":scope > .cv-lbl").forEach(el => { if (!want.some(l => l.id === el.dataset.lbl)) el.remove(); });
    want.forEach(l => {
      let el = [...host.querySelectorAll(":scope > .cv-lbl")].find(x => x.dataset.lbl === l.id);
      if (!el) { el = document.createElement("div"); el.className = "cv-lbl"; el.dataset.lbl = l.id; svg.after(el); }
      if (el !== document.activeElement && el.textContent !== (l.label || "")) el.textContent = l.label || "";
      el.classList.toggle("on", l.id === opt.sel);
      el.style.left = mids[l.id][0] + "px"; el.style.top = mids[l.id][1] + "px";
    });
    return mids;
  }
  // drawing on a canvas: board.ink [{ id, k: "p" pen | "m" highlighter, c: colour, p: [x, y, width, x, y, width, …] }]
  // board.bg: dots (no value), blank, grid (squared, like a maths exercise book) or lines
  const INK_C = { ink: "var(--text-primary)", red: "#e03131", blue: "#1c7ed6", green: "#2f9e44", orange: "#f08c00", purple: "#9c36b5" };
  const INK_M = { yellow: "#fcc419", green: "#8ce99a", blue: "#74c0fc", pink: "#f783ac", orange: "#ffa94d" };
  const CV_BGS = [["dots", "Dotted", "grip"], ["blank", "Blank", "square"], ["grid", "Squared", "grid-3x3"], ["lines", "Lined", "rows-3"]];
  const inkF = v => Math.round(v * 10) / 10;
  function inkRuns(p) { // a pen stroke as runs of nearly even width; their round ends overlap, so the line never shows a gap, even in sharp turns
    const n = p.length / 3, out = []; let a = 0;
    for (let i = 1; i <= n; i++) {
      if (i < n && Math.abs(p[i * 3 + 2] - p[a * 3 + 2]) <= .3 && i - a < 32) continue;
      const b = Math.min(i, n - 1); if (b === a && out.length) break;
      const seg = p.slice(a * 3, b * 3 + 3); let w = 0; for (let j = 2; j < seg.length; j += 3) w += seg[j];
      out.push([inkLine(seg), w / (seg.length / 3)]); a = b;
    }
    return out;
  }
  function inkLine(p) { // an even, smoothed line (the highlighter, and each run of the pen)
    const n = p.length / 3, X = i => p[i * 3].toFixed(1), Y = i => p[i * 3 + 1].toFixed(1); if (!n) return "";
    let d = `M${X(0)},${Y(0)}`; for (let i = 1; i < n - 1; i++) d += `Q${X(i)},${Y(i)} ${((p[i * 3] + p[i * 3 + 3]) / 2).toFixed(1)},${((p[i * 3 + 1] + p[i * 3 + 4]) / 2).toFixed(1)}`;
    return d + `L${X(n - 1)},${Y(n - 1)}`;
  }
  const inkCol = s => s.k === "m" ? INK_M[s.c] || INK_M.yellow : INK_C[s.c] || INK_C.ink;
  function inkPath(s) {
    if (!s || !s.p || !s.p.length) return "";
    if (s.sh) { // a clean shape (sh): straight lines from corner to corner, closed (cl) unless it is a line
      const p = s.p, pts = []; for (let i = 0; i < p.length; i += 3) pts.push(p[i].toFixed(1) + "," + p[i + 1].toFixed(1));
      return `<path class="ink-sh${s.k === "m" ? " ink-m" : ""}" d="M${pts.join("L")}${s.cl ? "Z" : ""}" style="stroke:${inkCol(s)};stroke-width:${+p[2] || 3}px"/>`;
    }
    if (s.k === "m") return `<path class="ink-m" d="${inkLine(s.p)}" style="stroke:${inkCol(s)};stroke-width:${+s.p[2] || 16}px"/>`;
    return `<g class="ink-p" style="stroke:${inkCol(s)}">${inkRuns(s.p).map(([d, w]) => `<path d="${d}" style="stroke-width:${w.toFixed(2)}px"/>`).join("")}</g>`;
  }
  const inkSeg = (q, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((q[0] - ax) * dx + (q[1] - ay) * dy) / l)) : 0; return Math.hypot(q[0] - ax - t * dx, q[1] - ay - t * dy); };
  function inkResample(P, n) { // n points evenly spaced along a line
    let len = 0; for (let i = 1; i < P.length; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    const step = len / (n - 1); if (!step) return P.slice();
    const out = [P[0].slice()]; let acc = 0;
    for (let i = 1; i < P.length; i++) {
      let a = P[i - 1]; const b = P[i]; let d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (d > 0 && acc + d >= step) { const t = (step - acc) / d, q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; out.push(q); a = q; d = Math.hypot(b[0] - a[0], b[1] - a[1]); acc = 0; }
      acc += d;
    }
    while (out.length < n) out.push(P[P.length - 1].slice());
    return out.slice(0, n);
  }
  function inkRect(V) { // four corners close to right angles become a true rectangle; a nearly level one is made level
    const ang = i => { const a = V[(i + 3) % 4], v = V[i], b = V[(i + 1) % 4], x1 = a[0] - v[0], y1 = a[1] - v[1], x2 = b[0] - v[0], y2 = b[1] - v[1]; return Math.abs(Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2)); };
    if ([0, 1, 2, 3].some(i => Math.abs(ang(i) - Math.PI / 2) > .27)) return V;
    let sx = 0, sy = 0; for (let i = 0; i < 4; i++) { const a = V[i], b = V[(i + 1) % 4], t = Math.atan2(b[1] - a[1], b[0] - a[0]) * 4; sx += Math.cos(t); sy += Math.sin(t); }
    let th = Math.atan2(sy, sx) / 4; if (Math.abs(th) < .07) th = 0;
    const c = Math.cos(th), s = Math.sin(th), U = V.map(([x, y]) => x * c + y * s), W = V.map(([x, y]) => -x * s + y * c);
    const lo = arr => { const t = arr.slice().sort((p, q) => p - q); return (t[0] + t[1]) / 2; }, hi = arr => { const t = arr.slice().sort((p, q) => p - q); return (t[2] + t[3]) / 2; };
    const P = (u, w) => [u * c - w * s, u * s + w * c], u0 = lo(U), u1 = hi(U), w0 = lo(W), w1 = hi(W);
    return [P(u0, w0), P(u1, w0), P(u1, w1), P(u0, w1)];
  }
  function inkShape(p) { // the clean shape a stroke comes close to (line, triangle, rectangle or other four-sided shape, circle, ellipse): { pts, cl }, or null
    const P = []; for (let i = 0; i < p.length; i += 3) P.push([p[i], p[i + 1]]);
    if (P.length < 3) return null;
    const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), segD = (q, a, b) => inkSeg(q, a[0], a[1], b[0], b[1]);
    let len = 0; for (let i = 1; i < P.length; i++) len += D(P[i - 1], P[i]);
    const xs = P.map(v => v[0]), ys = P.map(v => v[1]), diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (diag < 12) return null;
    const s = P[0], e = P[P.length - 1], se = D(s, e);
    // a line: hardly longer than the way from start to end, and nowhere far from it
    if (se > diag * .9 && len < se * 1.15 && Math.max(...P.map(q => segD(q, s, e))) < Math.max(5, se * .06)) return { pts: [s, e], cl: false };
    if (se > diag * .35) return null; // open and bent: it stays as drawn
    const R = inkResample(P, 96), N = R.length;
    // the ellipse that fits best (from the spread of the points), scaled so it runs through the drawing
    const mx = R.reduce((a, v) => a + v[0], 0) / N, my = R.reduce((a, v) => a + v[1], 0) / N;
    let sxx = 0, syy = 0, sxy = 0; R.forEach(([x, y]) => { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }); sxx /= N; syy /= N; sxy /= N;
    const th = Math.atan2(2 * sxy, sxx - syy) / 2, tr = (sxx + syy) / 2, df = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy ** 2), ct = Math.cos(th), sn = Math.sin(th);
    let a = Math.sqrt(2 * (tr + df)), b = Math.sqrt(2 * Math.max(tr - df, 1e-6));
    const loc = ([x, y]) => [(x - mx) * ct + (y - my) * sn, -(x - mx) * sn + (y - my) * ct];
    const kk = R.reduce((t, q) => { const [u, v] = loc(q); return t + Math.hypot(u / a, v / b); }, 0) / N; a *= kk; b *= kk;
    if (b / a > .85) a = b = (a + b) / 2; // nearly round: a circle
    const ellErr = R.reduce((t, q) => { const [u, v] = loc(q), rho = Math.hypot(u, v), r = Math.hypot(u / a, v / b); return t + (r ? rho * Math.abs(1 - 1 / r) : 0); }, 0) / N;
    // the corners: split at the point farthest from the start and simplify both halves, then drop corners that are nearly straight or too close
    const rdp = (pts, eps) => { if (pts.length < 3) return pts.slice(); let im = 0, dm = 0; for (let i = 1; i < pts.length - 1; i++) { const d = segD(pts[i], pts[0], pts[pts.length - 1]); if (d > dm) { dm = d; im = i; } } if (dm <= eps) return [pts[0], pts[pts.length - 1]]; return rdp(pts.slice(0, im + 1), eps).slice(0, -1).concat(rdp(pts.slice(im), eps)); };
    let far = 0; R.forEach((q, i) => { if (D(q, R[0]) > D(R[far], R[0])) far = i; });
    const V = rdp(R.slice(0, far + 1), diag * .06).slice(0, -1).concat(rdp(R.slice(far).concat([R[0]]), diag * .06).slice(0, -1));
    for (let again = true; again && V.length > 2;) {
      again = false;
      for (let i = 0; i < V.length; i++) {
        const a0 = V[(i + V.length - 1) % V.length], v = V[i], b0 = V[(i + 1) % V.length], x1 = v[0] - a0[0], y1 = v[1] - a0[1], x2 = b0[0] - v[0], y2 = b0[1] - v[1];
        if (Math.abs(Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2)) < .45 || D(v, b0) < diag * .12) { V.splice(i, 1); again = true; break; }
      }
    }
    const k = V.length, polyErr = k >= 3 ? R.reduce((t, q) => t + Math.min(...V.map((v, i) => segD(q, v, V[(i + 1) % k]))), 0) / N : Infinity;
    const okE = ellErr < diag * .05, okP = polyErr < diag * .05;
    if ((k === 3 || k === 4) && okP && polyErr <= ellErr) return { pts: k === 4 ? inkRect(V) : V, cl: true };
    if (okE) {
      const n = Math.max(32, Math.min(160, Math.round(Math.PI * (a + b) / 4))), pts = [];
      for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI, u = a * Math.cos(t), v = b * Math.sin(t); pts.push([mx + u * ct - v * sn, my + u * sn + v * ct]); }
      return { pts, cl: true };
    }
    return k >= 3 && k <= 6 && okP ? { pts: V, cl: true } : null;
  }
  const inkSvg = ink => (ink || []).length ? `<svg class="cv-ink" aria-hidden="true">${ink.map(inkPath).join("")}</svg>` : "";
  function inkBox(ink) { // the area a drawing covers, or null
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    (ink || []).forEach(s => { const p = s.p || [], m = s.k === "m" ? (+p[2] || 16) / 2 : 0; for (let i = 0; i < p.length; i += 3) { const h = m || p[i + 2] / 2; x0 = Math.min(x0, p[i] - h); y0 = Math.min(y0, p[i + 1] - h); x1 = Math.max(x1, p[i] + h); y1 = Math.max(y1, p[i + 1] + h); } });
    return x0 < Infinity ? [x0, y0, x1, y1] : null;
  }
  function viewCanvasOverview() {
    const tags = b => (b.tags || []).length ? tagDots(b.tags) : `${ic("tag", 13)}Add tags`;
    const rows = D.canvases.map(b => `<div class="coll-row cft" data-a="go:work/canvas/${b.id}" data-drag="canvas:${b.id}" draggable="true">
        <span class="coll-name">${ic("layout-dashboard", 16, "var(--text-secondary)")}<span>${esc(b.name)}</span>${b.starred ? ic("star", 12, "var(--hl)") : ""}</span>
        <span>${folderChip("canvas", b)}</span>
        <span><span class="chip tg-chip${(b.tags || []).length ? "" : " is-empty"}" data-a="canvas-tags:${b.id}">${tags(b)}</span></span>
        <span style="color:var(--text-secondary)">${b.updated === "now" ? "just now" : (b.updated || "–") + (b.updated ? " ago" : "")}</span>
        <button class="ib sm" data-a="canvas-menu:${b.id}" title="More">${ic("ellipsis", 14)}</button></div>`).join("");
    return header("Canvas", { lead: ic("shapes", 16, "var(--text-secondary)"), actions: `<button class="ib" data-a="palette" title="Search  ${MOD}+S">${ic("search")}</button>` }) +
      `<div class="scroll"><div class="coll">
        <div class="coll-head"><span class="coll-icon">${ic("shapes", 24)}</span><h1>Canvas</h1><span class="spacer"></span>
          <button class="btn primary" data-a="canvas-add">New canvas</button></div>
        ${D.canvases.length ? `<div class="coll-table"><div class="coll-row cft head"><span>Canvas name</span><span>Folder</span><span>Tags</span><span>Last activity</span><span></span></div>${rows}</div>`
          : emptyState("shapes", "No canvases yet", "A canvas is a free-form board for cards, stickies and arrows.", `<button class="btn primary" data-a="canvas-add">New canvas</button>`)}
      </div></div>`;
  }
  function viewCanvas(id) {
    if (!id) return viewCanvasOverview();
    const board = D.canvases.find(b => b.id === id);
    if (!board) return header("Canvas") + emptyState("shapes", "Canvas not found", "It may have been deleted.", `<button class="btn" data-a="go:work/canvas">All canvases</button>`);
    const items = board.items.map(c => `<div class="cv-item${c.kind === "sticky" ? " sticky" : ""}" data-cv="${c.id}" style="left:${c.x}px;top:${c.y}px;width:${c.w}px${c.kind === "sticky" ? `;background:${stkCol(c)[0]};border-color:${stkCol(c)[1]}` : ""}">${["t", "r", "b", "l"].map(p => `<span class="cv-port" data-port="${p}" title="Drag to draw an arrow"></span>`).join("")}
        <div class="cv-grip" title="Drag to move">${ic("grip-horizontal", 14)}<span class="spacer"></span><button class="ib sm" data-a="cv-del:${c.id}" title="Remove">${ic("x", 12)}</button></div>
        <div class="cv-text editable" contenteditable="true" data-edit="canvas:${c.id}" data-ph="Type something…">${esc(c.text)}</div></div>`).join("");
    const hint = cvDrawOn ? "Draw with a pen, the mouse or a finger · two fingers scroll · Esc when done" : "Double-click to add a card · drag a dot on its edge to draw an arrow", bg = CV_BGS.find(x => x[0] === (board.bg || "dots")) || CV_BGS[0];
    return header(`<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:work/canvas">Canvas</span> <span class="crumb-sep">›</span> ${esc(board.name)}`, { lead: ic("shapes", 16, "var(--text-secondary)"), mid: `<span class="mono ph-hint" title="${hint}">${hint}</span>`,
      actions: `${folderChip("canvas", board)}<button class="ib" data-a="cv-set" title="Canvas settings">${ic("settings")}</button><button class="btn sm${cvDrawOn ? " on" : ""}" data-a="cv-draw" title="Draw or write with a pen, the mouse or a finger">${ic("pen-line", 13)}<span class="bl">Draw</span></button><button class="btn sm" data-a="cv-add:sticky" title="Add a sticky">${ic("sticky-note", 13)}<span class="bl">Sticky</span></button><button class="btn sm primary" data-a="cv-add:card" title="Add a card">${ic("square-plus", 13)}<span class="bl">Card</span></button>` }) +
      `<div class="cv-stage"><div class="scroll canvas-wrap"><div class="canvas${bg[0] !== "dots" ? " bg-" + bg[0] : ""}${cvDrawOn ? " drawing" + (cvPen.tool === "eraser" ? " erasing" : "") : ""}" id="canvas">${items}<svg class="cv-ink" aria-hidden="true">${(board.ink || []).map(inkPath).join("")}</svg>${cvDrawOn ? `<div class="cv-draw-layer"></div>` : ""}</div></div>${cvDrawOn ? cvToolsHtml() : ""}</div>`;
  }
  function viewWork(parts) {
    switch (parts[1]) {
      case "notes": return viewNotes(parts[2]);
      case "canvas": return viewCanvas(parts[2]);
      case "stickies": return viewStickies(parts[2]);
      default: return viewNotes();
    }
  }
  /* ---------- Learn: flashcards, practice, AI tutor ----------
     Flashcards is one list of every deck; its folder is just a property to filter by. A deck gets its cards two ways:
     made right in the deck, or from learn notes (a note's Page settings › Learn note). A learn note keeps its cards in
     deck.cards with note: id; they are read from the note again whenever it changes and go when Learn note is switched off */
  const FC_SEP = /(^|[^=!<>])(={2,3})(?!=)/; // "==" or "===", not part of "====", "!==", "<==" …
  // a line's own text (a list item without the list inside it); text in inline code is masked so "a == b" there is no card
  function fcText(el) {
    let t = "", m = "";
    const walk = n => { for (const c of n.childNodes) {
      if (c.nodeType === 3) { t += c.data; m += c.parentNode.closest("code") ? "\u0001".repeat(c.data.length) : c.data; }
      else if (c.nodeType === 1 && !/^(UL|OL)$/.test(c.tagName) && !c.classList.contains("nb-w")) walk(c);
    } };
    walk(el); return { t, m };
  }
  function fcSplit(el) { // "front == back" → { q, a, list }; the back may be empty: the next block is the answer
    const { t, m } = fcText(el), x = FC_SEP.exec(m); if (!x) return null;
    const at = x.index + x[1].length, q = t.slice(0, at).trim();
    return q ? { q, a: t.slice(at + x[2].length).trim(), list: x[2].length === 3 } : null;
  }
  // the cards of a page, in order: { q, a, list, qEl, aEl } — aEl is the block that answers "front ==" / "front ===" (or null)
  function fcScan(root) {
    const out = []; let pend = null;
    const isText = b => /^(P|H2|H3|H4|BLOCKQUOTE)$/.test(b.tagName);
    const blank = b => isText(b) && !b.textContent.trim();
    const items = list => { // the cards in a list: "front == back" items, and "front ===" / "front ==" with a list one step in
      for (const li of list.children) {
        if (li.tagName !== "LI") continue;
        const s = fcSplit(li), sub = [...li.children].find(c => /^(UL|OL)$/.test(c.tagName));
        if (s && s.a) out.push(Object.assign(s, { qEl: li, aEl: null }));
        else if (s && sub) { out.push(Object.assign(s, { qEl: li, aEl: sub })); continue; }
        [...li.children].filter(c => /^(UL|OL)$/.test(c.tagName)).forEach(items);
      }
    };
    const blocks = el => { for (const b of el.children) {
      if (b.classList.contains("nb-callout")) { blocks(b); continue; }
      if (blank(b) || (b.classList.contains("nb-w") && b.dataset.w === "comment")) continue;
      if (b.tagName === "HR") { pend = null; continue; }
      const s = isText(b) ? fcSplit(b) : null;
      if (pend && !s) { out.push(Object.assign(pend.s, { qEl: pend.el, aEl: b })); pend = null; continue; } // this block is the answer
      pend = null;
      if (s) { if (s.a) out.push(Object.assign(s, { qEl: b, aEl: null })); else pend = { s, el: b }; }
      else if (/^(UL|OL)$/.test(b.tagName)) items(b);
    } };
    blocks(root); return out;
  }
  const FC_OBJ = { image: "Image", video: "Video", audio: "Audio", file: "File", bookmark: "Link", embed: "Embed", code: "Code", math: "Formula", "note-link": "Note", "note-embed": "Note", "canvas-link": "Canvas", "canvas-embed": "Canvas" };
  const fcObjLabel = d => String((d.w === "code" ? d.code : d.w === "math" ? d.tex : d.cap || d.name || d.title || (/^(bookmark|embed)$/.test(d.w) && d.src ? nbHost(d.src) : "")) || FC_OBJ[d.w] || "Attachment").trim();
  const fcLiText = li => { // a point's text; a picture in it by its caption or kind: "Bus stop (Image)"
    const own = [...li.childNodes].filter(x => !/^(UL|OL)$/.test(x.nodeName) && !(x.nodeType === 1 && x.dataset.w === "comment")), objs = own.filter(x => x.nodeType === 1 && x.classList.contains("nb-w")).map(x => fcObjLabel(x.dataset));
    const t = own.filter(x => !(x.nodeType === 1 && x.classList.contains("nb-w"))).map(x => x.textContent).join("").trim();
    return t && objs.length ? t + " (" + objs.join(", ") + ")" : t || objs.join(", ");
  };
  function fcCard(s) { // a scanned card as it is kept: q, a (plain text for practice and search), html for a back that is more than text
    if (!s.aEl) {
      if (!s.list) return { q: s.q, a: s.a };
      const its = s.a.split(/[,;]/).map(x => x.trim()).filter(Boolean);
      return { q: s.q, a: its.join(" · "), html: `<ul>${its.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` };
    }
    const b = s.aEl;
    if (b.classList.contains("nb-w")) { const d = b.dataset;
      return { q: s.q, a: fcObjLabel(d), html: b.outerHTML, obj: d.w }; }
    if (/^(UL|OL)$/.test(b.tagName)) { const w = b.querySelector('.nb-w:not([data-w="comment"])'); return Object.assign({ q: s.q, a: [...b.querySelectorAll("li")].map(fcLiText).filter(Boolean).join(" · "), html: b.outerHTML }, w ? { obj: w.dataset.w } : {}); }
    return Object.assign({ q: s.q, a: b.textContent.trim() }, b.children.length ? { html: b.outerHTML } : {});
  }
  const fcParsed = new Map(); // a page's html → its cards, so a page is only read again when it changed
  function fcParse(html) {
    let cs = fcParsed.get(html); if (cs) return cs;
    const t = document.createElement("template"); t.innerHTML = html;
    cs = fcScan(t.content).map(fcCard);
    if (fcParsed.size > 60) fcParsed.clear();
    fcParsed.set(html, cs); return cs;
  }
  const fcDeckOf = n => n && n.learn ? D.decks.find(k => k.id === n.learn) || null : null; // null too while the deck is in the trash
  // before each drawing and after a learn note is saved: the cards in the decks follow their notes; a deck made from a note
  // moves with the note into another folder (and takes its new name, unless it was renamed)
  function learnSync() {
    let changed = false;
    const feeds = new Map(D.notes.filter(n => n.learn).map(n => [n.id, n.learn]));
    D.decks.forEach(k => { const keep = k.cards.filter(c => !c.note || feeds.get(c.note) === k.id); if (keep.length < k.cards.length) { k.cards = keep; changed = true; } });
    D.notes.forEach(n => {
      const k = fcDeckOf(n); if (!k) return;
      const old = k.cards.filter(c => c.note === n.id), was = new Map(old.map(c => [c.q, c])); // a card keeps whether it is known and when it comes again
      const next = fcParse(nbHtmlOf(n)).map(c => { const o = was.get(c.q); return Object.assign({}, c, { note: n.id }, o && o.known !== undefined ? { known: o.known } : {}, o && o.rv ? { rv: o.rv } : {}); });
      if (JSON.stringify(old) !== JSON.stringify(next)) {
        const at = k.cards.findIndex(c => c.note === n.id), rest = k.cards.filter(c => c.note !== n.id);
        rest.splice(at < 0 ? rest.length : k.cards.slice(0, at).filter(c => c.note !== n.id).length, 0, ...next);
        k.cards = rest; changed = true;
      }
      if (k.from === n.id) {
        const f = n.folder || null, ti = (n.title || "").trim();
        if ((k.fromFolder || null) !== f) { k.folder = f; k.fromFolder = f; changed = true; }
        if (ti && k.fromTitle !== ti) { if (k.name === k.fromTitle) k.name = ti; k.fromTitle = ti; changed = true; }
      }
    });
    if (changed) save();
  }
  // in the note: "Learn note · Deck · 4 cards" under the title, and the card lines marked while writing
  const learnMeta = n => {
    if (!n.learn || !modHere("learn")) return "";
    const k = fcDeckOf(n); if (!k) return " · Learn note · its deck is in the trash";
    const c = k.cards.filter(x => x.note === n.id).length;
    return ` · Learn note · <a href="#" data-a="go:wiki/flashcards/${k.id}">${esc(k.name)}</a> · ${c} ${c === 1 ? "card" : "cards"}`;
  };
  const learnEd = ed => { const n = ed && D.notes.find(x => x.id === ed.dataset.nb); return n && n.learn && modHere("learn") ? n : null; };
  // each card is one grey box: a card on one line ("card"), or its front ("q"), blank lines ("gap") and the block that
  // answers it ("a", drawn indented); a list point holds its answer list inside it ("li")
  function fcMark(ed) {
    ed.querySelectorAll("[data-fc]").forEach(x => x.removeAttribute("data-fc"));
    if (!learnEd(ed)) return;
    fcScan(ed).forEach(s => {
      if (s.qEl.tagName === "LI") { s.qEl.dataset.fc = "li"; return; }
      if (!s.aEl) { s.qEl.dataset.fc = "card"; return; }
      s.qEl.dataset.fc = "q"; s.aEl.dataset.fc = "a";
      if (s.aEl.parentNode === s.qEl.parentNode) for (let b = s.qEl.nextElementSibling; b && b !== s.aEl; b = b.nextElementSibling) b.dataset.fc = "gap";
    });
  }
  // the arrows: in a learn note "==" is drawn as → and "===" as ⇉ (span.fc-sep); the page keeps its "=" signs, nbSave unwraps them
  const fcOwnNodes = el => { const out = [], walk = n => { for (const x of n.childNodes) { if (x.nodeType === 3) out.push(x); else if (x.nodeType === 1 && !/^(UL|OL)$/.test(x.tagName) && !x.classList.contains("nb-w")) walk(x); } }; walk(el); return out; };
  function fcOffOf(el, node, off) { // a point in the page as an offset in the line's own text
    const ns = fcOwnNodes(el); let acc = 0;
    if (node.nodeType === 3) { for (const n of ns) { if (n === node) return acc + off; acc += n.data.length; } return null; }
    const r = document.createRange(); r.setStart(node, off); r.collapse(true);
    for (const n of ns) { if (r.comparePoint(n, 0) > 0) return acc; acc += n.data.length; }
    return acc;
  }
  function fcPoint(el, i) { // an offset in the line's own text as a point; at an arrow's edge the point is outside it
    const ns = fcOwnNodes(el);
    for (let k = 0; k < ns.length; k++) {
      const n = ns[k], sp = n.parentNode.closest(".fc-sep"), last = k === ns.length - 1;
      if (i < n.data.length || (i === n.data.length && (!sp || last))) return sp && i === n.data.length ? { after: sp } : sp && i === 0 ? { before: sp } : { node: n, off: i };
      i -= n.data.length;
    }
    const z = ns[ns.length - 1]; return z ? { node: z, off: z.data.length } : { node: el, off: 0 };
  }
  const fcCaretAt = p => { const r = document.createRange(); if (p.after) r.setStartAfter(p.after); else if (p.before) r.setStartBefore(p.before); else r.setStart(p.node, p.off); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  function fcAutoList(ed, line) {
    if (!line || !/^(P|H2|H3|H4|LI)$/.test(line.tagName)) return;
    const sp = fcSplit(line), sel = getSelection(); if (!sp || !sp.list || sp.a || !sel.isCollapsed) return;
    const at = fcOffOf(line, sel.anchorNode, sel.anchorOffset); if (at == null || at < fcText(line).t.replace(/s+$/, "").length) return;
    const has = line.tagName === "LI" ? [...line.children].find(x => /^(UL|OL)$/.test(x.tagName)) : line.nextElementSibling && /^(UL|OL)$/.test(line.nextElementSibling.tagName) && line.nextElementSibling;
    if (has && has.firstElementChild) { const li = has.firstElementChild; return fcCaretAt(fcPoint(li, fcText(li).t.length)); } // its list is there already
    const ul = document.createElement("ul"), li = ul.appendChild(document.createElement("li")); li.appendChild(document.createElement("br"));
    if (line.tagName === "LI") { if (line.parentNode.classList.contains("nb-tasks")) ul.className = "nb-tasks"; line.appendChild(ul); } else line.after(ul);
    nbCaret(li, "start");
  }
  function fcArrows(ed, only) {
    const on = !!learnEd(ed), s = getSelection(), at = s.rangeCount && s.isCollapsed ? nbLineOf(ed, s.anchorNode) : null;
    (only ? [only] : [...ed.querySelectorAll("p,h2,h3,h4,blockquote,li")].filter(el => !el.closest(".nb-w"))).forEach(el => {
      const spans = [...el.querySelectorAll("span.fc-sep")].filter(x => x.closest("li,p,h2,h3,h4,blockquote") === el);
      const { t, m } = fcText(el), x = on ? FC_SEP.exec(m) : null, i = x ? x.index + x[1].length : -1;
      const want = x && t.slice(0, i).trim() ? { i, n: x[2].length } : null;
      if (!spans.length && !want) return;
      const sp0 = spans[0];
      if (want && spans.length === 1 && sp0.firstChild && sp0.textContent === "=".repeat(want.n) && sp0.classList.contains("fc-list") === (want.n === 3) && fcOffOf(el, sp0.firstChild, 0) === want.i) return; // right already
      const cur = at === el ? fcOffOf(el, s.anchorNode, s.anchorOffset) : null;
      spans.forEach(sp => sp.replaceWith(document.createTextNode(sp.textContent))); el.normalize();
      if (want) {
        const a = fcPoint(el, want.i), b = fcPoint(el, want.i + want.n), r = document.createRange(); r.setStart(a.node, a.off); r.setEnd(b.node, b.off);
        const sp = document.createElement("span"); sp.className = "fc-sep" + (want.n === 3 ? " fc-list" : ""); sp.textContent = "=".repeat(want.n);
        r.deleteContents(); r.insertNode(sp);
      }
      if (cur != null) fcCaretAt(fcPoint(el, cur));
    });
  }
  function learnLive(ed) { // after a learn note is saved: decks, the line under the title and the marks, without drawing the page again
    const n = learnEd(ed); if (!n) return;
    learnSync(); fcMark(ed);
    const m = document.querySelector(`[data-learn-meta="${n.id}"]`); if (m) m.innerHTML = learnMeta(n);
  }
  // Page settings › Learn note: on asks where the cards go (a new deck named after the page, in its folder, or one there is)
  function learnPick(el, n) {
    const title = (n.title || "").trim() || "Untitled deck", decks = D.decks.filter(k => !S.space || k.space === S.space);
    openMenu(el, [{ head: "Save the cards in" },
      { icon: "plus", label: "New deck  ·  " + title, run: () => learnOn(n, null) },
      ...(decks.length ? ["-", { head: "An existing deck" }, ...decks.map(k => ({ icon: "gallery-vertical-end", label: k.name + (k.folder ? "  ·  " + folderName(k.folder) : ""), check: n.learn === k.id, run: () => learnOn(n, k) }))] : [])]);
  }
  function learnLink(n, k) {
    if (!k) {
      const title = (n.title || "").trim();
      k = { id: uid("d"), name: title || "Untitled deck", last: "now", folder: n.folder || null, cards: [], sessions: [], sr: { on: false, every: 2, next: addIso(TODAY_ISO, 2) }, from: n.id, fromFolder: n.folder || null, fromTitle: title };
      if (n.space) k.space = n.space;
      D.decks.unshift(k);
    }
    n.learn = k.id; return k;
  }
  function learnOn(n, k) {
    k = learnLink(n, k); render();
    const c = k.cards.filter(x => x.note === n.id).length;
    toast(`Learn note on · ${c} ${c === 1 ? "card" : "cards"} in ${k.name}`);
  }
  function learnOff(n) { const k = fcDeckOf(n); delete n.learn; render(); toast("Learn note off" + (k ? " · its cards left " + k.name : "")); }
  function noteSettings(el, n) {
    const k = fcDeckOf(n), learn = modHere("learn");
    openMenu(el, [{ head: "Page settings" },
      ...(learn ? [{ icon: "graduation-cap", label: "Learn note", toggle: !!n.learn, run: () => n.learn ? learnOff(n) : learnPick(el, n) },
        ...(n.learn ? [{ icon: "arrow-left-right", label: "Deck  ·  " + (k ? k.name : "in the trash") + "…", run: () => learnPick(el, n) },
          ...(k ? [{ icon: "arrow-up-right", label: "Open the deck", run: () => go("wiki/flashcards/" + k.id) }] : [])] : []), "-"] : []),
      { icon: "star", color: n.starred ? "var(--hl)" : "", label: n.starred ? "Unstar" : "Star", run: () => A.star("note|" + n.id) }, "-",
      { icon: "trash-2", color: "var(--danger)", label: "Move to trash", run: () => A["note-del"](n.id) }]);
  }

  const deckNotes = k => D.notes.filter(n => n.learn === k.id);
  function fcTabs(sr) { // the top of Flashcards: every deck, or spaced repetition with all its decks together
    const due = srDue().length;
    return `<div class="seg fc-tabs" role="tablist" aria-label="Flashcards"><button class="${sr ? "" : "on"}" data-a="go:wiki/flashcards" role="tab" aria-selected="${!sr}">${ic("gallery-vertical-end", 14)}Decks</button><button class="${sr ? "on" : ""}" data-a="go:wiki/flashcards/${SR_ID}" role="tab" aria-selected="${sr}">${ic("repeat", 14)}Spaced repetition${due ? `<span class="fc-tab-n">${due}</span>` : ""}</button></div>`;
  }
  const fcHead = actions => `<div class="coll-head"><span class="coll-icon">${ic("gallery-vertical-end", 24)}</span><h1>Flashcards</h1><span class="spacer"></span>${actions}</div>`;
  const srSoon = iso => { const n = isoDiff(TODAY_ISO, iso); return n <= 1 ? "tomorrow" : n < 7 ? "on " + DAYS_LONG[new Date(iso + "T00:00").getDay()] : "on " + fmtShort(iso); };
  function srWhen(iso) { const n = isoDiff(TODAY_ISO, iso); return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? DAYS_LONG[new Date(iso + "T00:00").getDay()] : `In ${n}d · ${fmtShort(iso)}`; }
  function viewSr() { // spaced repetition: what is due today from every deck in it, learned in one round
    const decks = srDecks().sort((a, b) => a.name.localeCompare(b.name)), top = header("Flashcards", { lead: ic("gallery-vertical-end", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="coll">${fcHead("")}${fcTabs(true)}`;
    if (!decks.length) return top + emptyState("repeat", "No decks in spaced repetition yet", "Add a deck here or from its menu. Its cards then come here when they are due, all such decks mixed in one round.", D.decks.length ? `<button class="btn" data-a="sr-add">${ic("plus", 14)}Add a deck</button>` : `<button class="btn" data-a="go:wiki/flashcards">Go to decks</button>`) + `</div></div>`;
    const cards = decks.flatMap(k => k.cards), due = cards.filter(stDue), fresh = due.filter(c => !c.rv).length, from = decks.filter(k => k.cards.some(stDue)).length;
    const next = cards.map(c => c.rv && c.rv.due).filter(d => d && d > TODAY_ISO).sort()[0];
    const hero = `<div class="sr-hero"><div class="sr-hero-t"><div class="sr-hero-n"><span class="sr-big">${due.length}</span><span>${due.length === 1 ? "card" : "cards"} due today</span></div>
        <p>${due.length ? [due.length - fresh ? (due.length - fresh) + " to review" : "", fresh ? fresh + " new" : "", `from ${from} ${from === 1 ? "deck" : "decks"}`].filter(Boolean).join(" · ") : next ? "All done for today. The next cards come " + srSoon(next) + "." : "All done for today."}</p></div>
        <button class="btn primary sr-learn" data-a="sr-learn"${due.length ? "" : " disabled"}>${ic("play", 14)}Learn</button></div>`;
    const rows = decks.map(k => { const n = k.cards.filter(stDue).length, nx = k.cards.map(c => c.rv && c.rv.due).filter(d => d && d > TODAY_ISO).sort()[0];
      return `<div class="coll-row c-srd" data-a="go:wiki/flashcards/${k.id}"><span class="coll-name">${ic("gallery-vertical-end", 16, "var(--text-secondary)")}<span>${esc(k.name)}</span></span>
        <span class="mono${n ? "" : " sr-zero"}">${n}</span><span class="mono">${k.cards.length}</span><span class="sr-when">${nx ? srWhen(nx) : k.cards.length ? "—" : "No cards yet"}</span>
        <span class="dk-spaced"><button class="ib sm sr-x" data-a="sr-remove:${k.id}" title="Remove from spaced repetition" aria-label="Remove ${esc(k.name)} from spaced repetition">${ic("x", 14)}</button></span></div>`; }).join("");
    const days = [...Array(7)].map((_, i) => { const iso = addIso(TODAY_ISO, i + 1); return { iso, n: cards.filter(c => c.rv && c.rv.due === iso).length }; }); // the next seven days
    const week = `<div class="sr-week"><div class="sr-days">${days.map((d, i) => `<div class="sr-day${d.n ? "" : " is-zero"}" title="${d.n} ${d.n === 1 ? "card comes" : "cards come"} again ${i ? "on " + DAYS_LONG[fromIso(d.iso).getDay()] : "tomorrow"}"><span>${i ? DAYS_LONG[fromIso(d.iso).getDay()].slice(0, 3) : "Tomorrow"}</span><b>${d.n}</b></div>`).join("")}</div></div>`;
    const sev = deckEv(SR_ID), m = srMethod();
    const set = `<div class="sr-set"><div class="sr-set-row">${ic("calendar-clock", 16)}<div class="sr-set-t"><b>In your calendar</b><span>${sev ? esc(planText(sev)) : "Not scheduled"}</span></div><button class="btn sm" data-a="deck-plan:${SR_ID}">${sev ? "Change" : "Schedule"}</button></div>
      <div class="sr-set-row">${ic("layers", 16)}<div class="sr-set-t"><b>How you rate a card</b><span>${m === "sr" ? "Forgot, Hard, Good or Easy. The better you knew a card, the longer it waits before it comes back." : "Right or wrong. Right: the card comes back later each time (after 1, 3, 7, 14, 30, then 90 days). Wrong: it starts again."}</span></div>
        <div class="seg"><button class="${m === "sr" ? "" : "on"}" data-a="sr-method:phase6">Right or wrong</button><button class="${m === "sr" ? "on" : ""}" data-a="sr-method:sr">4 levels</button></div></div></div>`;
    return top + hero + week + `<div class="coll-table sr-decks"><div class="coll-row c-srd head"><span>Decks in spaced repetition</span><span>Due</span><span>Cards</span><span>Next</span><span class="dk-spaced">${D.decks.some(k => !k.spaced) ? `<button class="ib sm" data-a="sr-add" title="Add a deck to spaced repetition">${ic("plus", 14)}</button>` : ""}</span></div>${rows}</div>${set}</div></div>`;
  }
  /* ---------- decks by folder ----------
     Decks sit in their folders: a folder shows its subfolders (those with decks somewhere inside) and then its own decks, the top
     level the folders and then the decks without one. A folder, or all of it, is learned in one round with every deck below it. */
  const FC_ALL = "all"; // a round over every deck
  const fcHasFolder = k => !!(k.folder && folder(k.folder));
  const fcDecksIn = fid => { const ids = fid ? new Set(subtreeIds(fid)) : null; return D.decks.filter(k => !ids || ids.has(k.folder)); }; // fid null: every deck
  const fcGroup = id => id === SR_ID || id === FC_ALL || /^f:/.test(id || ""); // a round over several decks, not one
  function fcScope(id) { // such a round: its name, its decks, where it comes from and where it is learned
    if (id === SR_ID) return { id, name: "Spaced repetition", decks: srDecks(), home: "wiki/flashcards/" + SR_ID, route: "wiki/flashcards/" + SR_ID + "/study", back: "spaced repetition" };
    if (id === FC_ALL) return { id, name: "All decks", decks: fcDecksIn(null), home: "wiki/flashcards", route: "wiki/flashcards/" + FC_ALL + "/study", back: "all decks" };
    const fid = String(id).slice(2), f = folder(fid); if (!f) return null;
    return { id, name: f.name, decks: fcDecksIn(fid), home: "wiki/flashcards/folder/" + fid, route: "wiki/flashcards/folder/" + fid + "/study", back: "the folder" };
  }
  const fcCards = decks => decks.reduce((n, k) => n + k.cards.length, 0);
  // besides the text: decks by tag (any of the ones picked) and by their time in the calendar; kept per browser
  const FC_PLAN = [["", "Any schedule", "calendar"], ["any", "Scheduled", "calendar-check"], ["repeat", "Repeating", "repeat"], ["once", "Once", "calendar-clock"], ["none", "Not scheduled", "calendar-x"]];
  function fcFilter() {
    const f = S.fcF = S.fcF || store.get("fcF", {}) || {};
    f.tags = (Array.isArray(f.tags) ? f.tags : []).filter(n => tagFind(n)); if (!FC_PLAN.some(([k]) => k === f.plan)) f.plan = "";
    return f;
  }
  const fcFSet = () => { store.set("fcF", { tags: S.fcF.tags, plan: S.fcF.plan }); render(); };
  const fcPlanOk = (k, p) => { if (!p) return true; const ev = deckEv(k.id); return p === "none" ? !ev : p === "any" ? !!ev : p === "repeat" ? !!(ev && ev.rrule) : !!(ev && !ev.rrule); };
  const fcCrumbLink = (route, label) => `<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:${route}">${label}</span>`;
  function viewDecks(fid) {
    const f = fid ? folder(fid) : null; if (fid && !f) fid = null;
    if (S.fcQAt !== (fid || "")) { S.fcQ = ""; S.fcQAt = fid || ""; } // the filter belongs to the folder it was typed in
    const q = (S.fcQ || "").trim().toLowerCase(), hit = s => s.toLowerCase().includes(q);
    const F = fcFilter(), props = !!(F.tags.length || F.plan), filtering = !!q || props; // tags and a schedule belong to decks, so with them only decks show
    const deckOk = k => (!q || hit(k.name)) && (!F.tags.length || (k.tags || []).some(n => F.tags.includes(n))) && fcPlanOk(k, F.plan);
    const here = fcDecksIn(fid), cards = fcCards(here), scope = fid ? "f:" + fid : FC_ALL, path = f ? fpath(fid) : [];
    // the list: subfolders (those with decks somewhere inside) and then the folder's own decks; on top the decks without a folder come last.
    // While filtering: every folder and deck anywhere in here that matches, each with where it sits
    const subs = props ? [] : (q ? descendants(fid) : kids(fid)).map(g => ({ g, decks: fcDecksIn(g.id) })).filter(x => x.decks.length && (!q || hit(x.g.name)));
    const own = (filtering ? here.filter(deckOk) : D.decks.filter(k => fid ? k.folder === fid : !fcHasFolder(k))).sort((a, b) => a.name.localeCompare(b.name));
    const where = fidOf => { if (!filtering) return ""; const p = fidOf && folder(fidOf) ? fpath(fidOf).slice(path.length) : []; return p.length ? p.map(x => esc(x.name)).join(" / ") : ""; }; // below the folder in view
    const mark = s => { if (!q) return esc(s); const i = s.toLowerCase().indexOf(q); return i < 0 ? esc(s) : esc(s.slice(0, i)) + `<mark class="fc-hit">${esc(s.slice(i, i + q.length))}</mark>` + esc(s.slice(i + q.length)); };
    const plan = FC_PLAN.find(([k]) => k === F.plan), nT = F.tags.length;
    const filt = `${filtering ? `<button class="btn sm ghost" data-a="fc-f-clear">Clear</button>` : ""}
      <button class="tlv-ly ibx-fsel${nT ? " on" : ""}" data-a="fc-f-tag" aria-haspopup="menu">${nT === 1 ? `<span class="tg-ld"><span class="dot" style="background:${tagColor(F.tags[0])}"></span></span>` : ic("tag", 12)}<span>${nT === 1 ? esc(F.tags[0]) : nT ? nT + " tags" : "Tags"}</span>${ic("chevron-down", 12)}</button>
      <button class="tlv-ly ibx-fsel${F.plan ? " on" : ""}" data-a="fc-f-plan" aria-haspopup="menu">${ic(plan[2], 12)}<span>${F.plan ? plan[1] : "Schedule"}</span>${ic("chevron-down", 12)}</button>
      <label class="fc-search">${ic("search", 14)}<input id="fc-q" placeholder="Filter${fid ? " in " + esc(f.name) : " folders and decks"}" value="${esc(S.fcQ || "")}" autocomplete="off">${S.fcQ ? `<button class="ib sm" data-a="fc-q-clear" title="Clear the filter">${ic("x", 13)}</button>` : ""}</label>`;
    const hero = here.length ? `<div class="sr-hero fc-hero"><div class="sr-hero-t"><div class="sr-hero-n"><span class="sr-big">${cards}</span><span>${cards === 1 ? "card" : "cards"}</span></div>
        <p>${fid ? "In " + esc(f.name) + (subs.length ? " and its subfolders" : "") : "In all decks"} · ${here.length} ${here.length === 1 ? "deck" : "decks"}</p></div>
        <button class="btn primary sr-learn" data-a="fc-learn:${scope}"${cards ? "" : " disabled"} title="Every card from ${fid ? "every deck in here" : "every deck"}, mixed">${ic("play", 14)}Learn</button></div>` : "";
    const crumb = `<div class="fc-crumb">${[fid ? `<span class="fc-cr" data-a="go:wiki/flashcards">All decks</span>` : `<b>All decks</b>`, ...path.map((p, i) => i < path.length - 1 ? `<span class="fc-cr" data-a="go:wiki/flashcards/folder/${p.id}">${esc(p.name)}</span>` : `<b>${esc(p.name)}</b>`)].join(`<span class="fc-sep">/</span>`)}<span class="spacer"></span>${filt}</div>`;
    const learnBtn = (a, n) => `<button class="btn sm dk-learn" data-a="${a}"${n ? "" : " disabled"} title="${n ? "All cards, mixed" : "No cards yet"}">${ic("play", 13)}Learn</button>`;
    const folderRows = subs.map(({ g, decks }) => { const n = fcCards(decks), w = where(g.parent);
      return `<div class="coll-row c-deck dk-folder" data-a="go:wiki/flashcards/folder/${g.id}" data-drop="${g.id}" title="Open ${esc(g.name)}">
        <span class="coll-name">${folderIcon(g, 16)}<span>${mark(g.name)}</span><em class="dk-sub">${w ? w + " · " : ""}${decks.length} ${decks.length === 1 ? "deck" : "decks"}</em></span>
        <span class="mono">${n}</span><span></span>${learnBtn("fc-learn:f:" + g.id, n)}<span class="dk-go">${ic("chevron-right", 14)}</span></div>`; }).join("");
    const deckRows = own.map(k => `<div class="coll-row c-deck" data-a="go:wiki/flashcards/${k.id}" data-drag="deck:${k.id}" draggable="true">
        <span class="coll-name">${ic("gallery-vertical-end", 16, "var(--text-secondary)")}<span>${mark(k.name)}</span>${k.starred ? ic("star", 12, "var(--hl)") : ""}${where(k.folder) ? `<em class="dk-sub">${where(k.folder)}</em>` : ""}</span>
        <span class="mono">${k.cards.length}</span>
        <span>${planChip(k)}</span>
        ${learnBtn(`st-start:${k.id}|practice`, k.cards.length)}
        <button class="ib sm" data-a="imenu:deck|${k.id}" title="More">${ic("ellipsis", 14)}</button></div>`).join("");
    const head = header(fid ? [fcCrumbLink("wiki/flashcards", "Flashcards"), ...path.slice(0, -1).map(p => fcCrumbLink("wiki/flashcards/folder/" + p.id, esc(p.name))), esc(f.name)].join(` <span class="crumb-sep">›</span> `) : "Flashcards",
      { lead: fid ? `<button class="ib ph-up" data-a="go:wiki/flashcards${f.parent && folder(f.parent) ? "/folder/" + f.parent : ""}" title="Up one folder">${ic("arrow-left", 16)}</button>` : ic("gallery-vertical-end", 16, "var(--text-secondary)") });
    return head + `<div class="scroll"><div class="coll">
        ${fcHead(`<button class="btn primary" data-a="deck-new">${ic("plus", 14)}New deck</button>`)}
        ${fcTabs(false)}
        ${hero}
        ${D.decks.length ? crumb : ""}
        ${folderRows || deckRows ? `<div class="coll-table"><div class="coll-row c-deck head"><span>${filtering ? `${subs.length + own.length} ${subs.length + own.length === 1 ? "match" : "matches"}${q ? ` for “${esc(S.fcQ.trim())}”` : ""}` : fid ? "In " + esc(f.name) : "Folders and decks"}</span><span>Cards</span><span>Schedule</span><span></span><span></span></div>${folderRows}${deckRows}</div>`
          : filtering ? emptyState("search", q ? `Nothing matches “${esc(S.fcQ.trim())}”` : "No deck matches", props ? `No deck ${fid ? "in " + esc(f.name) + " " : ""}fits ${q ? "the text and " : ""}the filters.` : `No folder or deck ${fid ? "in " + esc(f.name) + " " : ""}has that in its name.`, `<button class="btn" data-a="fc-f-clear">Clear the filter</button>`)
          : fid ? emptyState("folder-open", "No decks in this folder", "Make a deck here, or drag one onto this folder in the sidebar.", `<button class="btn" data-a="go:wiki/flashcards">All decks</button><button class="btn primary" data-a="deck-new">New deck</button>`)
          : emptyState("gallery-vertical-end", "No decks yet", "Make a deck here and add cards to it, or switch on Learn note in a note's page settings.", `<button class="btn primary" data-a="deck-new">New deck</button>`)}
      </div></div>`;
  }
  // one deck: its cards; cards made here are written and changed right in the list, cards from a note open the note
  const FC_HOW = `<div class="dk-how"><div class="an-title">${ic("lightbulb", 14)}Two ways to add cards</div>
    <ol><li><b>Right here:</b> New cards opens a page to write one card after the other: a front, a back, Enter.</li>
      <li><b>From a note:</b> in the note, open ${ic("settings-2", 13)} Page settings and switch on <b>Learn note</b>, then pick this deck. Every line <code>front == back</code> becomes a card. <code>front ===</code> takes the list below it as the back; <code>front ==</code> at the end of a line takes the next block — text, a list, an image, a file or code.</li></ol></div>`;
  const fcBack = c => c.obj ? `${ic({ image: "image", code: "code", file: "paperclip", math: "sigma", video: "video", audio: "music" }[c.obj] || "box", 13)}<span>${esc(FC_OBJ[c.obj] || "Attachment")}${c.a && c.a !== FC_OBJ[c.obj] ? " · " + esc(c.a.split("\n")[0]) : ""}</span>` : `<span>${esc(c.a.split("\n")[0])}${c.a.includes("\n") ? " …" : ""}</span>`;
  function viewDeck(k) {
    const notes = deckNotes(k), own = k.cards.filter(c => !c.note).length, up = fcHasFolder(k) ? "wiki/flashcards/folder/" + k.folder : "wiki/flashcards"; // back to its folder among the decks
    const crumb = [fcCrumbLink("wiki/flashcards", "Flashcards"), ...(fcHasFolder(k) ? fpath(k.folder).map(p => fcCrumbLink("wiki/flashcards/folder/" + p.id, esc(p.name))) : []), esc(k.name)].join(` <span class="crumb-sep">›</span> `);
    const form = c => `<div class="dk-form" data-dk-form="${k.id}|${c ? c.id : ""}">
        <label class="dk-f"><span class="label-mono">Front</span><textarea class="dk-f-in dk-f-q" rows="1" placeholder="The question">${c ? esc(c.q) : ""}</textarea></label>
        <label class="dk-f"><span class="label-mono">Back</span><textarea class="dk-f-in dk-f-a" rows="1" placeholder="The answer">${c ? esc(c.a) : ""}</textarea></label>
        <div class="dk-form-acts">${c ? `<button class="btn danger-btn" data-a="dk-del:${k.id}|${c.id}">${ic("trash-2", 14)}Delete</button>` : ""}<span class="spacer"></span><button class="btn" data-a="dk-x">Cancel</button><button class="btn primary" data-a="dk-save">${c ? "Save" : "Add card"}</button></div></div>`;
    const noteName = id => esc(((D.notes.find(n => n.id === id) || {}).title) || "Untitled");
    const rows = k.cards.map((c, i) => !c.note && c.id && S.dkEdit === c.id ? form(c) : `<div class="coll-row c-card" data-a="${c.note ? "go:work/notes/" + c.note : "dk-edit:" + k.id + "|" + i}" title="${c.note ? "Open the note to change this card" : "Edit card"}">
        <span class="dk-q">${c.qobj ? ic(FC_IC[c.qobj] || "box", 13) + " " : ""}${esc(c.q)}</span><span class="dk-a">${fcBack(c)}</span>
        <span class="dk-src">${c.note ? `${ic("file-text", 13)}<span>${noteName(c.note)}</span>` : `${ic("pencil", 13)}<span>Made here</span>`}</span>
        <span class="dk-st${c.known ? " is-known" : ""}">${c.known ? "Known" : "To learn"}</span></div>`).join("");
    const from = [notes.length ? "from " + notes.map(n => `<a href="#" data-a="go:work/notes/${n.id}">${esc(n.title || "Untitled")}</a>`).join(", ") : "", own ? `${own} made here` : ""].filter(Boolean).join(" · ");
    return header(crumb, { lead: `<button class="ib ph-up" data-a="go:${up}" title="${fcHasFolder(k) ? "Back to " + esc(folderName(k.folder)) : "Back to all decks"}">${ic("arrow-left", 16)}</button>`, actions: `${folderChip("deck", k)}<button class="ib" data-a="star:deck|${k.id}" title="${k.starred ? "Unstar" : "Star"}">${ic("star", 16, k.starred ? "var(--hl)" : "")}</button><button class="ib" data-a="imenu:deck|${k.id}" title="More">${ic("ellipsis")}</button>` }) +
      `<div class="scroll"><div class="coll">
        <div class="coll-head"><span class="coll-icon">${ic("gallery-vertical-end", 24)}</span><h1 class="editable" contenteditable="true" data-edit="deck-name:${k.id}" data-ph="Deck name">${esc(k.name)}</h1><span class="spacer"></span>
          ${planChip(k)}
          ${deckStudyBtns(k)}</div>
        <p class="coll-desc">${k.cards.length} ${k.cards.length === 1 ? "card" : "cards"}${from ? " · " + from : ""}</p>
        <div class="dk-cards-h"><span class="an-title">Cards</span><span class="spacer"></span><button class="btn sm" data-a="fcn-open:${k.id}">${ic("plus", 13)}New cards</button></div>
        ${k.cards.length ? `<div class="coll-table"><div class="coll-row c-card head"><span>Front</span><span>Back</span><span>From</span><span></span></div>${rows}</div>` : FC_HOW}
      </div></div>`;
  }
  function dkFocus() { setTimeout(() => { const t = document.querySelector("[data-dk-form] .dk-f-q"); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }); }
  // the back of a card while studying: text, or what the note had there (a list, an image, code …)
  const fcFrontHtml = c => c.qhtml ? `<span class="fc-text fc-rich">${nbStatic(c.qhtml)}</span>` : `<span class="fc-text">${esc(c.q)}</span>`;
  const fcBackHtml = c => c.html ? `<span class="fc-text fc-rich">${nbStatic(c.html)}</span>` : `<span class="fc-text">${esc(c.a)}</span>`;
  let fcBin = null, fcBinFor = null; // the bin shown on the card under the pointer, and that card's blocks
  function fcCardEls(el) { // the blocks of the card el belongs to: its front, blank lines and its answer, or one line
    if (el.dataset.fc === "card" || el.dataset.fc === "li") return [el];
    let q = el; while (q && q.dataset.fc !== "q") q = q.previousElementSibling; if (!q) return [el];
    const out = [q]; for (let b = q.nextElementSibling; b && (b.dataset.fc === "gap" || b.dataset.fc === "a"); b = b.nextElementSibling) { out.push(b); if (b.dataset.fc === "a") break; }
    return out;
  }
  const fcBinHide = () => { if (fcBin) fcBin.hidden = true; fcBinFor = null; };
  document.addEventListener("mouseover", e => {
    const t = e.target; if (!t.closest || t.closest(".fc-bin")) return;
    const el = t.closest(".doc .nb [data-fc]"); if (!el) return fcBinHide();
    const els = fcCardEls(el), r = els[0].getBoundingClientRect();
    if (!fcBin) { fcBin = document.createElement("button"); fcBin.className = "ib sm fc-bin"; fcBin.title = "Delete card"; fcBin.dataset.a = "fc-bin"; fcBin.innerHTML = ic("trash-2", 13); document.body.appendChild(fcBin); }
    fcBinFor = els; fcBin.style.top = (r.top + 5) + "px"; fcBin.style.left = (r.right - 29) + "px"; fcBin.hidden = false;
  });
  document.addEventListener("scroll", fcBinHide, true);
  function fcDelete(els) { // the card leaves the page; the toast can bring it back
    const ed = els[0].closest(".nb[data-nb]"); if (!ed) return;
    nbSave(ed); const snap = JSON.stringify({ notes: D.notes, decks: D.decks });
    els.forEach(x => { const list = x.tagName === "LI" ? x.parentNode : null; x.remove(); if (list && !list.querySelector("li")) list.remove(); });
    if (!ed.firstElementChild) ed.appendChild(nbP());
    fcMark(ed); nbPh(ed); nbSave(ed); undoToast("Card deleted", snap);
  }
  function fcAfterRender() { fcBinHide(); fcnLoad(); stAfter(); root.querySelectorAll(".fc-rich img[data-b]").forEach(im => nbBlobUrl(im.dataset.b).then(u => { if (u) im.src = u; })); }
  // New cards: front and back side by side, each a small page like a note ("/" for an image, code, a formula …);
  // Enter goes to the back, Enter there adds the card and the front is ready for the next one (in a list, Enter makes the next point)
  const fcnState = k => { if (!S.fcNew || S.fcNew.deck !== k.id) S.fcNew = { deck: k.id, qh: "", ah: "", added: [], edit: null, keep: null, from: null }; return S.fcNew; };
  const fcnHtml = t => String(t || "").split("\n").map(l => l.trim() ? `<p>${esc(l)}</p>` : "").join(""); // plain text as lines
  const fcnSideHtml = (c, side) => side === "q" ? c.qhtml || fcnHtml(c.q) : c.html || fcnHtml(c.a);
  const FC_IC = { image: "image", code: "code", file: "paperclip", math: "sigma", video: "video", audio: "music", bookmark: "link", embed: "globe", "note-link": "file-text", "note-embed": "file-text", "canvas-link": "layout-dashboard", "canvas-embed": "layout-dashboard" };
  // a block counts once it holds something: an upload box nobody filled is left out
  const fcnFilled = d => /^(image|video|audio|file|bookmark|embed)$/.test(d.w) ? !!(d.blob || d.src) : d.w === "code" ? !!(d.code || "").trim() : d.w === "math" ? !!(d.tex || "").trim() : /^(note|canvas)-/.test(d.w) ? !!d.id : d.w !== "comment";
  function fcnSide(html) { // one side as a card keeps it: its text (a block by its label), its html when it is more than plain lines, its first block's kind
    const box = document.createElement("div"); box.innerHTML = html;
    box.querySelectorAll(".nb-w").forEach(w => { if (!fcnFilled(w.dataset)) w.remove(); });
    const blank = x => x && x.tagName === "P" && !x.textContent.trim(); // empty lines at either end go
    while (blank(box.lastElementChild)) box.lastElementChild.remove(); while (blank(box.firstElementChild)) box.firstElementChild.remove();
    const w = box.querySelector(".nb-w");
    const plain = !box.querySelector(".nb-w,ul,ol,h2,h3,h4,blockquote,hr,.nb-callout,b,i,s,u,em,strong,code,mark,span,a") && [...box.children].every(x => x.tagName === "P");
    const lab = box.cloneNode(true);
    lab.querySelectorAll(".nb-w").forEach(x => { const l = fcObjLabel(x.dataset); if (x.parentNode.tagName === "LI") x.replaceWith(" (" + l + ")"); else { const p = document.createElement("p"); p.textContent = l; x.replaceWith(p); } });
    lab.querySelectorAll("br").forEach(b => b.replaceWith("\n"));
    return { text: nbPlain(lab).trim(), html: plain ? "" : box.innerHTML, obj: w ? w.dataset.w : "" };
  }
  function viewNewCards(k) {
    const F = fcnState(k); let ed = F.edit && k.cards.find(x => x.id === F.edit); if (F.edit && !ed) { fcnStopEdit(); ed = null; }
    const added = F.added.map(id => k.cards.find(x => x.id === id)).filter(Boolean).reverse();
    const side = (t, o) => `${o ? ic(FC_IC[o] || "box", 13) : ""}<span>${esc(t)}</span>`;
    const row = (x, i) => `<div class="fcn-row${F.edit === x.id ? " is-ed" : ""}${i === 0 && F.fresh === x.id ? " is-new" : ""}" data-a="fcn-edit:${x.id}" title="Change this card">
        <span class="fcn-q">${side(x.q, x.qobj)}</span><span class="fcn-a">${side(x.a, x.obj)}</span><button class="ib sm" data-a="fcn-del:${x.id}" title="Delete card">${ic("trash-2", 13)}</button></div>`;
    const n = k.cards.length;
    return `<div class="fcn" data-fcn="${k.id}">
      <div class="fcn-top"><button class="btn ghost" data-a="fcn-done" title="Back to the deck">${ic("arrow-left", 14)}${esc(k.name)}</button><span class="spacer"></span>
        <span class="fcn-count"><b>${n}</b> ${n === 1 ? "card" : "cards"} in the deck${added.length ? ` · <b>${added.length}</b> new` : ""}</span>
        <button class="btn primary" data-a="fcn-done">Done</button></div>
      <div class="scroll"><div class="fcn-body doc">
        <h1 class="fcn-title">${ed ? "Change card" : "New cards"}</h1>
        <div class="fcn-pair">
          <div class="fcn-f"><span class="label-mono">Front</span><div class="nb fcn-ed fcn-q-in" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true" aria-label="Front"></div><span class="fcn-dup" hidden>${ic("copy", 12)}This deck has a card with this front already</span></div>
          <div class="fcn-f"><span class="label-mono">Back</span><div class="nb fcn-ed fcn-a-in" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true" aria-label="Back"></div></div>
        </div>
        <div class="fcn-acts"><span class="spacer"></span>${ed ? `<button class="btn danger-btn" data-a="fcn-del:${ed.id}">${ic("trash-2", 14)}Delete</button><button class="btn" data-a="fcn-cancel">Cancel</button>` : ""}<button class="btn primary" data-a="fcn-add">${ed ? "Save card" : `${ic("plus", 14)}Add card`}</button></div>
        ${added.length ? `<div class="fcn-list"><div class="an-title">Added now</div>${added.map(row).join("")}</div>` : ""}
      </div></div></div>`;
  }
  const fcnDeck = () => { const box = document.querySelector("[data-fcn]"); return box && D.decks.find(k => k.id === box.dataset.fcn); };
  function fcnFocus(back) { // at once, so the next key already lands in the side it is meant for
    const ed = document.querySelector(back ? ".fcn-a-in" : ".fcn-q-in"); if (!ed) return;
    if (!ed.lastElementChild || ed.lastElementChild.classList.contains("nb-w")) ed.appendChild(nbP());
    ed.focus({ preventScroll: true }); nbCaret(ed.lastElementChild, "end"); nbPh(ed);
  }
  function fcnDup() { // a front the deck has already is pointed out
    const k = fcnDeck(), d = document.querySelector(".fcn-dup"), q = document.querySelector(".fcn-q-in"); if (!k || !d || !q || !S.fcNew) return;
    const v = q.innerText.trim().toLowerCase(); d.hidden = !v || !k.cards.some(x => x.id !== S.fcNew.edit && x.q.trim().toLowerCase() === v);
  }
  const fcnEdHtml = ed => { const c = nbClone(ed); return c.textContent.trim() || c.querySelector(".nb-w,hr") ? c.innerHTML : ""; };
  function fcnSync() { // what is written stays when the page is drawn again
    const F = S.fcNew, q = document.querySelector(".fcn-q-in"), a = document.querySelector(".fcn-a-in"); if (!F) return;
    if (q) F.qh = fcnEdHtml(q); if (a) F.ah = fcnEdHtml(a); fcnDup();
  }
  const fcnTake = () => { nbFlush(); fcnSync(); }; // before the fields change under the editors: nothing waiting is written over them later
  function fcnLoad() { // after drawing: both sides back in their editors
    const q = root.querySelector(".fcn-q-in"), a = root.querySelector(".fcn-a-in"); if (!q || !a || !S.fcNew) return;
    nbLoad(q, S.fcNew.qh || ""); nbLoad(a, S.fcNew.ah || ""); nbPh(q); nbPh(a); fcnDup();
    if (!document.activeElement || document.activeElement === document.body) fcnFocus(!!S.fcNew.qh && !S.fcNew.ah);
  }
  function fcnStopEdit() { const F = S.fcNew; F.edit = null; F.from = null; Object.assign(F, F.keep || { qh: "", ah: "" }); F.keep = null; }
  function fcnEditCard(k, c) { // a card with blocks is changed on this page, which goes back to the deck after
    const F = fcnState(k); if (F.edit) fcnStopEdit();
    F.keep = { qh: F.qh, ah: F.ah }; F.edit = c.id; F.from = "deck"; F.added = []; F.fresh = null; F.qh = fcnSideHtml(c, "q"); F.ah = fcnSideHtml(c, "a");
    S.dkEdit = null; go("wiki/flashcards/" + k.id + "/new");
  }
  function fcnAdd(leaving) { // adds the card (or saves the one being changed); true when something was kept
    const k = fcnDeck(), F = S.fcNew; if (!k || !F) return false;
    fcnTake();
    const Q = fcnSide(F.qh), B = fcnSide(F.ah), hasQ = !!(Q.text || Q.obj), hasA = !!(B.text || B.obj);
    if (!hasQ || !hasA) { if (leaving || (!hasQ && !hasA)) return false; toast(hasQ ? "Add the back of the card" : "Add the front of the card"); fcnFocus(hasQ); return false; }
    const put = x => {
      x.q = Q.text || FC_OBJ[Q.obj] || "Card"; x.a = B.text || FC_OBJ[B.obj] || "";
      if (Q.html) x.qhtml = Q.html; else delete x.qhtml; if (B.html) x.html = B.html; else delete x.html;
      if (B.obj) x.obj = B.obj; else delete x.obj; if (Q.obj) x.qobj = Q.obj; else delete x.qobj;
    };
    if (F.edit) {
      const x = k.cards.find(y => y.id === F.edit); if (x) put(x);
      const back = F.from === "deck"; fcnStopEdit();
      if (back) { if (!leaving) { go("wiki/flashcards/" + k.id); toast("Card saved"); } return true; }
    } else { const x = { id: uid("c") }; put(x); k.cards.push(x); F.added.push(x.id); F.fresh = x.id; F.qh = F.ah = ""; }
    if (!leaving) { render(); fcnFocus(); }
    return true;
  }
  // "front == back" or "front<Tab>back" in a line
  const fcnSplit = l => { let q, a; const t = l.indexOf("\t"); if (t > 0) { q = l.slice(0, t); a = l.slice(t + 1); } else { const x = FC_SEP.exec(l); if (!x) return null; const at = x.index + x[1].length; q = l.slice(0, at); a = l.slice(at + x[2].length); } q = q.trim(); a = a.trim(); return q && a ? { q, a } : null; };
  document.addEventListener("paste", e => { // lines pasted into the front: one card each (before the page's own paste, which would put them in as text)
    const t = e.target, qEd = t.closest && t.closest(".fcn-q-in"), cd = e.clipboardData; if (!qEd || t.closest(".nb-w") || !S.fcNew || S.fcNew.edit || !cd || cd.files.length) return;
    const lines = (cd.getData("text/plain") || "").replace(/\r\n?/g, "\n").split("\n").map(l => l.trim()).filter(Boolean);
    const pairs = lines.map(fcnSplit).filter(Boolean), k = fcnDeck(); if (!k) return;
    if (lines.length === 1 && pairs.length === 1) { // one card: its two sides in the fields, to look at before Enter
      if (qEd.textContent.trim() || qEd.querySelector(".nb-w")) return;
      e.preventDefault(); e.stopImmediatePropagation();
      nbLoad(qEd, fcnHtml(pairs[0].q)); nbLoad(document.querySelector(".fcn-a-in"), fcnHtml(pairs[0].a)); fcnSync(); fcnFocus(true); return;
    }
    if (pairs.length < 2) return; // text without "==" goes in as text
    e.preventDefault(); e.stopImmediatePropagation(); fcnTake();
    const snap = JSON.stringify({ decks: D.decks });
    pairs.forEach(p => { const x = { id: uid("c"), q: p.q, a: p.a }; k.cards.push(x); S.fcNew.added.push(x.id); });
    S.fcNew.fresh = null; render(); fcnFocus();
    const skip = lines.length - pairs.length; undoToast(`${pairs.length} cards added${skip ? ` · ${skip} ${skip === 1 ? "line" : "lines"} without == or a tab left out` : ""}`, snap);
  }, true);
  document.addEventListener("input", e => { if (e.target.closest && e.target.closest(".fcn-ed")) fcnSync(); });
  document.addEventListener("keydown", e => { // keys on the page, before the editor's own: Enter to the back, Enter there adds, Esc leaves (or stops changing a card)
    const box = document.querySelector("[data-fcn]"); if (!box || e.isComposing || e.defaultPrevented || !S.fcNew) return; // a menu that took the key (the "/" menu on Enter) keeps it
    if (nbWSel || nbSlOn() || document.querySelector(".menu") || (nbBarEl && nbBarEl.classList.contains("on") && e.key === "Escape")) return; // a picked block, the "/" menu, the format bar: theirs
    const t = e.target, ed = t.closest && t.closest(".fcn-ed"), inAtom = !!ed && t !== ed; // a field in a block (code, a formula, a caption) keeps its keys
    if (e.key === "Escape") {
      if (inAtom || (t !== document.body && !box.contains(t))) return;
      e.preventDefault(); e.stopImmediatePropagation(); if (ed) ed.blur(); A[S.fcNew.edit ? "fcn-cancel" : "fcn-done"](); return;
    }
    if (e.key !== "Enter" || !ed || e.shiftKey || e.altKey) return;
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); fcnAdd(); return; }
    if (inAtom) return;
    const l = nbLineOf(ed, getSelection().anchorNode); if (l && l.closest("li,.nb-callout")) return; // in a list, Enter makes the next point
    e.preventDefault(); e.stopImmediatePropagation();
    if (ed.classList.contains("fcn-a-in")) fcnAdd();
    else if (ed.textContent.trim() || ed.querySelector(".nb-w")) fcnFocus(true);
  }, true);
  /* ---------- learning a deck ----------
     A round takes the cards shuffled (cards you got wrong last time a little nearer the front). You may type an answer, Enter turns
     the card. A wrong card comes again after about 8 others, until it is right once; the first answer is the one that counts.
     "Learn" takes the cards that are due and moves each in its plan (Phase 6, or spaced repetition like Anki); "Practice" takes
     them all and leaves the plan as it is. With "Type out" on the app checks the answer itself, and a wrong one is typed out before
     the next card; with it off you rate yourself. */
  const P6 = [1, 3, 7, 14, 30, 90]; // Phase 6: days until a card comes again once it was right 1, 2 … 6 times in a row
  const stKey = c => c.id || (c.note || "") + "\u0001" + c.q; // cards from a note have no id: their note and front tell them apart
  const stDue = c => !c.rv || !c.rv.due || c.rv.due <= TODAY_ISO;
  const srMethod = () => (D.srPrefs && D.srPrefs.method) || "phase6"; // how cards come again, the same for all of spaced repetition
  const stMethod = () => S.study.mode === "learn" ? srMethod() : "phase6"; // practice, and every normal deck, is only right or wrong
  const deckEv = id => D.events.find(e => e.deck === id); // when a deck (SR_ID: spaced repetition) is in the calendar
  const stPrefs = () => D.studyPrefs || (D.studyPrefs = { typeOut: false });
  const stCard = (k, key) => k.cards.find(c => stKey(c) === key);
  const SR_ID = "sr"; // wiki/flashcards/sr: every deck that is in spaced repetition, learned together
  const ST_SEP = "\u0002"; // a key in a round is the deck's id, this sign, then the card's key
  const stRef = key => { const i = key ? key.indexOf(ST_SEP) : -1, k = i < 0 ? null : find("deck", key.slice(0, i)); return { k, c: k ? stCard(k, key.slice(i + 1)) : null }; };
  const srDecks = () => D.decks.filter(k => k.spaced);
  const srDue = () => srDecks().flatMap(k => k.cards.filter(stDue));
  // what a grade does to a card's plan. Phase 6: 1 wrong, 2 right. Spaced repetition: 1 forgot, 2 hard, 3 good, 4 easy
  function srPlan(c, grade, method) {
    const r = Object.assign({ box: 0, ivl: 0, ease: 2.5, reps: 0, lapses: 0 }, c.rv);
    if (method === "phase6") { if (grade > 1) { r.box = Math.min(6, r.box + 1); r.ivl = P6[r.box - 1]; } else { r.box = 0; r.ivl = 1; } }
    else if (grade === 1) { r.lapses++; r.ease = Math.max(1.3, r.ease - .2); r.ivl = 1; } // again today in the round, then tomorrow
    else {
      if (!r.reps || !r.ivl) r.ivl = grade === 2 ? 1 : grade === 3 ? 2 : 4; // a new card
      else { const h = Math.max(r.ivl + 1, Math.round(r.ivl * 1.2)), g = Math.max(h + 1, Math.round(r.ivl * r.ease)); r.ivl = grade === 2 ? h : grade === 3 ? g : Math.max(g + 1, Math.round(r.ivl * r.ease * 1.3)); }
      if (grade === 2) r.ease = Math.max(1.3, r.ease - .15); if (grade === 4) r.ease += .15;
      r.reps++;
    }
    r.due = addIso(TODAY_ISO, r.ivl); return r;
  }
  const fmtIvl = n => n < 30 ? n + "d" : n < 365 ? Math.round(n / 30) + "mo" : (n / 365).toFixed(n < 730 ? 1 : 0).replace(/\.0$/, "") + "y";

  // answers side by side: the same words green on both sides, a word with a small slip ("mout" for "mouth") dashed; filler words stay plain
  const ST_STOP = new Set(("der die das den dem des ein eine einer eines einem einen und oder aber als wie so zu zum zur im in an am auf aus bei mit nach von vor für über unter um durch "
    + "ist sind war waren wird werden hat haben es er sie wir ihr ich du man sich nicht auch noch nur dass da was "
    + "the a an and or but of to in on at by for with from as is are was were be been it its this that these those not so do does did has have had will can than then there they").split(" "));
  const stNorm = s => String(s || "").toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); // case and punctuation do not count
  const stWords = s => stNorm(s).split(" ").filter(Boolean);
  function stLev(a, b) { // how many letters to change to turn a into b
    if (a === b) return 0; if (!a.length || !b.length) return a.length || b.length;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
    return prev[b.length];
  }
  // a small slip: one letter in a word, two in a long one; numbers and very short words must match
  const stNear = (a, b) => a === b || (!/\d/.test(a + b) && Math.min(a.length, b.length) >= 3 && stLev(a, b) <= (Math.max(a.length, b.length) >= 8 ? 2 : 1));
  function stMatch(typed, sol) { // the words both share: Map word → "ok" (the same) or "near" (a small slip), for each side
    const tw = [...new Set(stWords(typed))].filter(w => !ST_STOP.has(w)), sw = [...new Set(stWords(sol))].filter(w => !ST_STOP.has(w)), t = new Map(), s = new Map();
    tw.forEach(a => { if (sw.includes(a)) { t.set(a, "ok"); s.set(a, "ok"); } });
    tw.forEach(a => { if (t.has(a)) return; const b = sw.find(x => !s.has(x) && stNear(a, x)); if (b) { t.set(a, "near"); s.set(b, "near"); } });
    return { t, s, sw };
  }
  // right: the same answer, every word that matters of the solution (a small slip allowed), or the whole answer with a small slip
  function stRight(typed, sol) {
    const a = stNorm(typed), b = stNorm(sol); if (!a) return false; if (a === b) return true;
    const m = stMatch(typed, sol); if (m.sw.length && m.sw.every(w => m.s.has(w))) return true;
    return Math.max(a.length, b.length) >= 4 && stLev(a, b) <= Math.floor(Math.max(a.length, b.length) * .15);
  }
  const stTypeable = c => !c.obj && !!stNorm(c.a); // a picture, a formula, a file is not typed: those cards are rated by hand
  const stCopyState = (v, sol) => { const a = stNorm(v), b = stNorm(sol); return !a ? "" : a === b ? "is-ok" : b.startsWith(a) ? "" : "is-bad"; };
  const stMarked = (text, m) => String(text || "").replace(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu, x => { const k = m && m.get(x.toLowerCase()); return k ? `<mark class="st-${k}">${esc(x)}</mark>` : esc(x); });
  function stMarkNodes(root, m) { // the same marking inside a back with a list, pictures, code …
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), ns = []; while (w.nextNode()) ns.push(w.currentNode);
    ns.forEach(n => { const p = n.parentNode; if (p && p.closest && p.closest("pre,code")) return; const h = stMarked(n.data, m); if (h === esc(n.data)) return; const s = document.createElement("span"); s.innerHTML = h; n.replaceWith(...s.childNodes); });
  }
  // cards in a card: a point "front == back" on a back is a small card of its own, closed until it is turned (only the big card is rated)
  function stMinis(root, open) {
    let i = 0;
    root.querySelectorAll("li").forEach(li => {
      const own = [...li.childNodes].filter(n => !/^(UL|OL)$/.test(n.nodeName)), sub = [...li.children].find(c => /^(UL|OL)$/.test(c.tagName));
      const text = own.map(n => n.textContent).join(""), x = FC_SEP.exec(text); if (!x) return;
      const at = x.index + x[1].length, q = text.slice(0, at).trim(), a = text.slice(at + x[2].length).trim(); if (!q || (!a && !sub)) return;
      const n = i++, m = document.createElement("span"); m.className = "st-mini" + (open.includes(n) ? " open" : ""); m.dataset.a = "st-mini:" + n; m.title = "Turn  Space";
      m.innerHTML = `<span class="st-mini-q">${esc(q)}</span><span class="st-mini-a">${esc(a)}</span>`;
      if (!a && sub) m.querySelector(".st-mini-a").appendChild(sub);
      own.forEach(nd => nd.remove()); li.prepend(m); li.classList.add("has-mini");
    });
  }

  function stBegin(scope, mode) { // scope: a deck, or a round over several (SR_ID, FC_ALL, "f:" + a folder); mode: "learn" (the cards that are due) or "practice" (all of them)
    const g = typeof scope === "string" ? fcScope(scope) : null, decks = g ? g.decks : typeof scope === "string" ? [] : [scope];
    const pool = decks.flatMap(k => (mode === "learn" ? k.cards.filter(stDue) : k.cards).map(c => ({ key: k.id + ST_SEP + stKey(c), r: c.known === false ? Math.random() * .5 : Math.random() })));
    const keys = [...new Set(pool.sort((a, b) => a.r - b.r).map(x => x.key))];
    S.study = { deck: typeof scope === "string" ? scope : scope.id, mode, cur: keys[0] || null, queue: keys.slice(1), total: keys.length, done: 0, good: 0, first: {}, per: {}, phase: "ask", typed: "", copy: "", open: [], left: false, started: Date.now() };
  }
  function stNext(grade) { // the card is answered: a wrong one goes back about 8 cards on, a right one is done for this round
    const st = S.study, key = st.cur, { k, c } = stRef(key);
    if (c && !(key in st.first)) {
      const p = st.per[k.id] || (st.per[k.id] = { good: 0, total: 0 }); st.first[key] = grade; p.total++;
      if (grade > 1) { st.good++; p.good++; } c.known = grade > 1; if (st.mode === "learn") c.rv = srPlan(c, grade, srMethod());
    }
    if (c && grade === 1) st.queue.splice(Math.min(8, st.queue.length), 0, key); else st.done++;
    if (k) k.last = "now";
    Object.assign(st, { cur: st.queue.shift() || null, phase: "ask", typed: "", copy: "", open: [], left: false });
    if (!st.cur) stFinish();
    render();
  }
  function stFinish() { // the round is logged for each deck in it
    const st = S.study, ids = Object.keys(st.per), all = ids.reduce((n, id) => n + st.per[id].total, 0) || 1, min = Math.max(1, Math.round((Date.now() - st.started) / 1000)) / 60;
    const g = fcGroup(st.deck) ? fcScope(st.deck) : null, one = g ? null : find("deck", st.deck);
    if (st.total && (g || one)) logLearning("study", (g || one).name, st.good, st.total);
    ids.forEach(id => { const k = find("deck", id), p = st.per[id]; if (!k) return;
      k.sessions.push({ date: TODAY_ISO, good: p.good, total: p.total });
      D.timeLog.push({ id: uid("tm"), date: TODAY_ISO, min: min * p.total / all, deck: k.id }); // the time of the round, shared by the cards of each deck
    });
  }
  function deckStudyBtns(k) { // a normal deck is learned whole; a deck in spaced repetition also has its due cards
    if (!k.spaced) return `<button class="btn primary" data-a="st-start:${k.id}|practice"${k.cards.length ? "" : " disabled"} title="All cards, mixed">${ic("play", 14)}Learn</button>`;
    const due = k.cards.filter(stDue).length, nx = k.cards.map(c => c.rv && c.rv.due).filter(Boolean).sort()[0];
    return `<button class="btn" data-a="st-start:${k.id}|practice"${k.cards.length ? "" : " disabled"} title="All cards, mixed; when they come again stays as it is">${ic("shuffle", 14)}Practice</button>`
      + `<button class="btn primary" data-a="st-start:${k.id}|learn"${due ? "" : " disabled"} title="${due ? "The cards that are due" : nx ? "Nothing is due until " + fmtShort(nx) : "No cards yet"}">${ic("play", 14)}Learn${due ? `<span class="st-due">${due}</span>` : ""}</button>`;
  }
  function viewStudy(scope) {
    const st = S.study, P = stPrefs(), learn = st.mode === "learn", g = typeof scope === "string" ? fcScope(scope) : null, isSr = scope === SR_ID;
    if (typeof scope === "string" && !g) return header("Flashcards", { lead: ic("gallery-vertical-end", 16, "var(--text-secondary)") }) + emptyState("folder-x", "Folder not found", "It may have been moved to the trash.", `<button class="btn" data-a="go:wiki/flashcards">All decks</button>`);
    const plain = g ? !isSr : !scope.spaced; // plain: learned whole (a normal deck, a folder, every deck)
    while (st.cur && !stRef(st.cur).c) { st.done++; st.cur = st.queue.shift() || null; if (!st.cur) stFinish(); } // a card that went (its note changed)
    const home = g ? g.home : "wiki/flashcards/" + scope.id, homeName = esc(g ? g.name : scope.name);
    const crumb = `<span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:wiki/flashcards">Flashcards</span> <span class="crumb-sep">›</span> <span style="color:var(--text-secondary);font-weight:500;cursor:pointer" data-a="go:${home}">${homeName}</span> <span class="crumb-sep">›</span> ${learn || plain ? "Learn" : "Practice"}`;
    const lead = `<button class="ib ph-up" data-a="go:${home}" title="Back to ${g ? g.back : "the deck"}">${ic("arrow-left", 16)}</button>`;
    const left = st.total - st.done, bar = `<div class="study-bar"><span style="width:${st.total ? st.done / st.total * 100 : 100}%"></span></div>`;
    if (!st.cur) {
      const next = (g ? g.decks : [scope]).flatMap(k => k.cards).map(c => c.rv && c.rv.due).filter(d => d && d > TODAY_ISO).sort()[0];
      const what = st.total ? `You knew ${st.good} of ${st.total} ${st.total === 1 ? "card" : "cards"} at the first try.` : "No cards were due.";
      return header(crumb, { lead }) + bar + `<div class="empty">${ic("trophy", 44)}<h3>${learn ? "Done for now" : "Round finished"}</h3><p>${what}</p>
        ${plain ? "" : `<p class="sr-next">${ic("repeat", 14)}${learn ? next ? "The next cards come again " + fmtShort(next) : "" : "Practice leaves the plan as it is"}</p>`}
        <div class="acts">${isSr ? `<button class="btn primary" data-a="go:${home}">Back to spaced repetition</button>`
          : g ? `<button class="btn" data-a="go:${home}">Back to ${g.back}</button><button class="btn primary" data-a="fc-learn:${scope}">${ic("rotate-ccw", 14)}Learn again</button>`
          : `<button class="btn" data-a="go:${home}">Back to the deck</button><button class="btn primary" data-a="st-start:${scope.id}|practice">${ic("rotate-ccw", 14)}${plain ? "Learn again" : "Practice all"}</button>`}</div></div>`;
    }
    const { k, c: card } = stRef(st.cur), method = stMethod(), sol = card.a || "", typeable = stTypeable(card), typed = st.typed.trim(), shown = st.phase === "shown";
    const auto = P.typeOut && typeable, right = !!typed && typeable && stRight(typed, sol), m = typed ? stMatch(typed, sol) : null, plan = learn && !(st.cur in st.first);
    const solHtml = () => {
      if (!card.html) return `<div class="st-text">${m ? stMarked(sol, m.s) : esc(sol)}</div>`;
      const t = document.createElement("template"); t.innerHTML = nbStatic(card.html); stMinis(t.content, st.open); if (m) stMarkNodes(t.content, m.s);
      const d = document.createElement("div"); d.appendChild(t.content); return `<div class="fc-rich st-rich">${d.innerHTML}</div>`;
    };
    const copy = req => `<textarea class="st-in st-copy${req ? " is-req" : ""} ${stCopyState(st.copy, sol)}" rows="1" spellcheck="false" placeholder="${req ? "Type the answer out to go on" : "Type it out to remember it (optional)"}">${esc(st.copy)}</textarea>`;
    const rateBtns = () => method === "sr"
      ? [[1, "Forgot"], [2, "Hard"], [3, "Good"], [4, "Easy"]].map(([n, l]) => `<button class="btn st-rate${n === 3 ? " primary" : ""}" data-a="st-rate:${n}"${plan ? ` title="${n === 1 ? "Again soon" : "Comes again in " + fmtIvl(srPlan(card, n, "sr").ivl)}"` : ""}>${l}</button>`).join("")
      : `<button class="btn st-rate" data-a="st-rate:1"${plan ? ' title="Again soon"' : ""}>${ic("x", 14)}Wrong</button><button class="btn primary st-rate" data-a="st-rate:2"${plan ? ` title="Comes again in ${fmtIvl(srPlan(card, 2, "phase6").ivl)}"` : ""}>${ic("check", 14)}Right</button>`;
    let tail = "", acts = "";
    if (shown) {
      if (auto && right) { tail = `<div class="st-verdict ok">${ic("circle-check", 16)}Correct!</div>`; acts = `<button class="btn primary" data-a="st-go">Next card</button>`; }
      else if (auto) { tail = `<div class="st-verdict bad">${ic("circle-x", 16)}${typed ? "Not quite" : "No answer"}</div>${copy(true)}`; acts = `<button class="btn primary" data-a="st-go"${stCopyState(st.copy, sol) === "is-ok" ? "" : " disabled"}>Next card</button>`; }
      else { if (typeable && !right) tail = copy(false); else if (P.typeOut) tail = `<div class="st-verdict">${ic("hand", 16)}This answer isn’t text: rate it yourself</div>`; acts = rateBtns(); }
    }
    const back = !shown ? "" : `<div class="st-back">${typed
      ? `<div class="st-cmp"><div class="st-col"><span class="label-mono">Your answer</span><div class="st-text">${stMarked(st.typed, m.t)}</div></div><div class="st-col"><span class="label-mono">Solution</span>${solHtml()}</div></div>`
      : `<div class="st-col"><span class="label-mono">Solution</span>${solHtml()}</div>`}${tail}</div>`;
    const ask = shown ? "" : `<div class="st-ans"><textarea class="st-in st-ans-in" rows="1" placeholder="Your answer (optional)">${esc(st.typed)}</textarea><button class="btn" data-a="st-flip">Turn</button></div>`;
    return header(crumb, { lead }) + bar + `<div class="scroll"><div class="study st" data-st="${st.deck}">
      <div class="st-top"><button class="st-tg" data-a="st-type" role="switch" aria-checked="${!!P.typeOut}" title="On: the app checks your answer, and a wrong one is typed out before the next card. Off: you rate yourself">${ic("keyboard", 14)}Type out<span class="switch sm${P.typeOut ? " on" : ""}"></span></button>
        <span class="spacer"></span><span class="st-left"><b>${left}</b> ${left === 1 ? "card" : "cards"} left</span></div>
      <div class="st-card${shown ? " is-shown" : ""}"><div class="st-q"${shown ? "" : ` data-a="st-flip" title="Turn  Enter"`}><span class="label-mono">${g ? esc(k.name) + " · " : ""}Question</span>${fcFrontHtml(card)}</div>${ask}${back}</div>
      ${acts ? `<div class="st-acts">${acts}</div>` : ""}</div></div>`;
  }
  const stTake = () => { const st = S.study, a = document.querySelector(".st-ans-in"), c = document.querySelector(".st-copy"); if (a) st.typed = a.value; if (c) st.copy = c.value; };
  function stAfter() { // after drawing: the answer field before turning, the field to type out after
    if (!document.querySelector("[data-st]")) return; const a = document.activeElement; if (a && a !== document.body && a.isConnected) return;
    const f = document.querySelector(".st-ans-in") || document.querySelector(".st-copy.is-req") || (!S.study.left && document.querySelector(".st-copy"));
    if (f) { f.focus({ preventScroll: true }); f.setSelectionRange(f.value.length, f.value.length); }
  }
  document.addEventListener("input", e => { // what is typed stays when the page is drawn again; typing out shows at once red (a mistake) or green (all right)
    const t = e.target, st = S.study; if (!t.classList || !st || !st.cur) return;
    if (t.classList.contains("st-ans-in")) { st.typed = t.value; return; }
    if (!t.classList.contains("st-copy")) return;
    st.copy = t.value; const { c } = stRef(st.cur); if (!c) return;
    const s = stCopyState(t.value, c.a); t.classList.toggle("is-ok", s === "is-ok"); t.classList.toggle("is-bad", s === "is-bad");
    const b = document.querySelector('[data-a="st-go"]'); if (b && t.classList.contains("is-req")) b.disabled = s !== "is-ok";
  });
  document.addEventListener("keydown", e => { // Enter turns the card and goes on, the arrow keys rate (← wrong, → right), Space turns the small cards on a back
    const st = S.study; if (!st || !st.cur || !document.querySelector("[data-st]") || e.isComposing || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || menuEl || layer) return;
    const t = e.target, { k, c } = stRef(st.cur); if (!c) return;
    const cls = t.classList || { contains: () => false }, inAns = cls.contains("st-ans-in"), inCopy = cls.contains("st-copy"), field = /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable;
    if (field && !inAns && !inCopy) return; // another field (the search)
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (st.phase === "ask") { if ((e.key === "Enter" && !e.shiftKey) || (e.key === " " && !field)) { stop(); A["st-flip"](); } return; }
    const auto = stPrefs().typeOut && stTypeable(c);
    if (inCopy) {
      if (e.key === "Enter" && !e.shiftKey) { stop(); if (cls.contains("is-req")) A["st-go"](); else { st.left = true; t.blur(); } }
      else if (e.key === "Escape" && !cls.contains("is-req")) { stop(); st.left = true; t.blur(); }
      return;
    }
    if (field) return;
    if (e.key === " ") { stop(); const m = document.querySelector(".st-mini:not(.open)"); if (m) A["st-mini"](m.dataset.a.split(":")[1], m); return; }
    if (auto) { if (e.key === "Enter" || e.key === "ArrowRight") { stop(); A["st-go"](); } return; }
    const g = (stMethod() === "sr" ? { ArrowLeft: 1, ArrowDown: 2, ArrowRight: 3, ArrowUp: 4 } : { ArrowLeft: 1, ArrowRight: 2 })[e.key]; if (g) { stop(); A["st-rate"](String(g)); }
  }, true);
  function viewFlashcards(deckId, sub, sub2) {
    if (!deckId) return viewDecks(null);
    if (deckId === "folder" || deckId === FC_ALL) { // a folder among the decks, or every deck; ".../study" learns all of it
      const fid = deckId === "folder" ? sub : null, study = deckId === "folder" ? sub2 === "study" : sub === "study", id = fid ? "f:" + fid : FC_ALL;
      if (!study) return viewDecks(fid);
      if (S.study.deck !== id || !Array.isArray(S.study.queue)) stBegin(id, "practice");
      return viewStudy(id);
    }
    if (deckId === SR_ID) { if (sub !== "study") return viewSr(); if (S.study.deck !== SR_ID || !Array.isArray(S.study.queue)) stBegin(SR_ID, "learn"); return viewStudy(SR_ID); }
    const deck = D.decks.find(x => x.id === deckId);
    if (!deck) return header("Flashcards", { lead: ic("gallery-vertical-end", 16, "var(--text-secondary)") }) + emptyState("gallery-vertical-end", "Deck not found", "It may have been moved to the trash.", `<button class="btn" data-a="go:wiki/flashcards">All decks</button>`);
    if (sub === "new") return viewNewCards(deck);
    if (sub !== "study" || !deck.cards.length) return viewDeck(deck);
    if (S.study.deck !== deck.id || !Array.isArray(S.study.queue)) stBegin(deck, deck.spaced && deck.cards.some(stDue) ? "learn" : "practice"); // opened from a folder or the sidebar
    return viewStudy(deck);
  }
  /* ---------- a deck in the calendar ----------
     A deck, or all of spaced repetition, gets time in the calendar like an event: a day, a time, whether it repeats. That only says
     when you learn, not how. Spaced repetition's time is there from the start, at the length its cards ask for. */
  const ST_SEC = 15; // about how long one card takes: answer, turn, rate
  const deckEvShown = e => !e.deck || (e.deck === SR_ID ? D.decks.some(k => k.spaced) : !!find("deck", e.deck)); // a trashed deck's time goes with it
  function deckEvSync() { // a deck's time keeps the deck's name, folder and space
    D.events.forEach(e => { if (!e.deck) return; if (e.deck === SR_ID) { e.title = "Spaced repetition"; return; }
      const k = find("deck", e.deck); if (!k) return; e.title = k.name; if (k.folder) e.folder = k.folder; else delete e.folder; e.space = k.space; });
  }
  const repShort = (r, date) => { const iv = r.interval || 1, days = (r.days && r.days.length ? r.days : [fromIso(date).getDay()]).slice().sort();
    if (r.freq === "weekly" && iv === 1) return days.join() === "1,2,3,4,5" ? "Weekdays" : days.map(n => DAYS_LONG[n].slice(0, 3)).join(", ");
    return iv === 1 ? { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" }[r.freq] : `Every ${iv} ${{ daily: "days", weekly: "weeks", monthly: "months", yearly: "years" }[r.freq]}`; };
  const planDay = ev => DAYS_LONG[fromIso(ev.date).getDay()].slice(0, 3) + " " + fmtShort(ev.date);
  const planShort = ev => (ev.rrule ? repShort(ev.rrule, ev.date) : planDay(ev)) + (ev.allDay ? "" : " · " + fmtT(ev.start)); // "Daily · 18:00", "Fri 12 Dec · 17:00"
  const planText = ev => (ev.rrule ? repText(ev.rrule, ev.date) : planDay(ev)) + " · " + (ev.allDay ? "all day" : fmtT(ev.start) + "–" + fmtT(ev.end));
  const planNext = ev => ev.rrule ? occurs(ev, TODAY_ISO, addIso(TODAY_ISO, 400))[0] || null : ev.date;
  function planChip(k) {
    const ev = deckEv(k.id), over = ev && !ev.rrule && ev.date < TODAY_ISO;
    return `<button class="chip${!ev || over ? " is-empty" : ""}" data-a="deck-plan:${k.id}" title="${ev ? "When you learn this deck: " + planText(ev) : "Put this deck in your calendar"}">${ic("calendar-clock", 12)}${ev ? esc(planShort(ev)) : "Schedule"}</button>`;
  }
  function srSuggest() { // what spaced repetition asks for: about how many cards a day, how long that takes, how often (few cards: three days a week)
    const cards = srDecks().flatMap(k => k.cards), now = cards.filter(stDue).length;
    const week = [...Array(7)].reduce((s, _, i) => s + cards.filter(c => c.rv && c.rv.due === addIso(TODAY_ISO, i + 1)).length, 0);
    const n = Math.max(1, now, Math.ceil(week / 7)), min = Math.min(60, Math.max(10, Math.ceil(n * ST_SEC / 60 / 5) * 5));
    const few = n < 5;
    return { n, min, few, rrule: few ? { freq: "weekly", interval: 1, days: [1, 3, 5] } : { freq: "daily", interval: 1 } };
  }
  function planDraft(id) { // a deck: the next full hour for half an hour; spaced repetition: at 18:00, as often and as long as suggested
    const k = id === SR_ID ? null : find("deck", id), g = id === SR_ID ? srSuggest() : null;
    const s = g ? 1080 : Math.min(1380, Math.ceil((nowMin() + 1) / 60) * 60), date = g && nowMin() >= s ? addIso(TODAY_ISO, 1) : TODAY_ISO;
    return Object.assign(newEvent({ date, start: s, end: Math.min(1440, s + (g ? g.min : 30)), folder: k && k.folder }), { deck: id, title: k ? k.name : "Spaced repetition" }, g ? { rrule: g.rrule } : {});
  }
  function openPlan(id) { if (id !== SR_ID && !find("deck", id)) return; const ev = deckEv(id); openEditor(null, ev ? JSON.parse(JSON.stringify(ev)) : planDraft(id)); }
  function srHelpHtml() { // in the editor of spaced repetition's time: the suggestion, one click away
    const g = srSuggest();
    return `<div class="ce-help">${ic("lightbulb", 15)}<div class="ce-help-t"><b>About ${g.n} ${g.n === 1 ? "card" : "cards"} a day · about ${g.min} min</b><span>${g.few ? "With this few cards, three days a week is enough." : "Spaced repetition works best a little every day."}</span></div><button class="btn sm" data-a="pl-suggest">${g.few ? "Mon, Wed, Fri" : "Daily"}, ${g.min} min</button></div>`;
  }
  // practice: multiple choice built from every deck; wrong options are answers from other cards
  function practiceQuestions() {
    const all = D.decks.flatMap(k => k.cards.filter(x => !x.obj).map(x => Object.assign({ deck: k.name }, x)));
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
    const facts = deck.cards.filter(x => !x.obj); // a back that is an image or a file is not recalled in words
    const picker = D.decks.map(k => `<button class="${k.id === deck.id ? "on" : ""}" data-a="dump-deck:${k.id}">${esc(k.name)}</button>`).join("");
    let result = "";
    if (b.result) {
      const hits = facts.filter(x => recalled(b.result, x.a)).length;
      result = `<div class="card dump-result"><div class="an-title">You recalled ${hits} of ${facts.length}</div>
        ${facts.map(x => { const ok = recalled(b.result, x.a); return `<div class="lg-row">${ic(ok ? "circle-check" : "circle-dashed", 15, ok ? "var(--success)" : "var(--text-tertiary)")}<span class="lg-t">${esc(x.q)}</span><span style="color:${ok ? "var(--text-primary)" : "var(--text-tertiary)"}">${esc(x.a)}</span></div>`; }).join("")}
        <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" data-a="dump-reset">${ic("rotate-ccw", 14)}Try again</button><button class="btn" data-a="study:${deck.id}">${ic("gallery-vertical-end", 14)}Study this deck</button></div></div>`;
    }
    return header(crumb, { lead: ic("brain", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="study">
      <div class="seg dump-decks">${picker}</div>
      <div class="pr-q"><span class="label-mono">${esc(deck.name)} · ${facts.length} facts</span><h2>Write down everything you remember about ${esc(deck.name)}.</h2></div>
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
    // spaced repetition: its cards by phase, the time until they come again (Phase 6's steps; a card rated in 4 levels sits by its interval)
    const srCards = srDecks().flatMap(k => k.cards), srDueN = srCards.filter(stDue).length;
    const ph = [{ n: "New", s: "not learned yet" }, ...P6.map((d, i) => ({ n: "Phase " + (i + 1), s: d === 1 ? "1 day" : d < 7 ? d + " days" : d < 30 ? d / 7 + (d === 7 ? " week" : " weeks") : d < 90 ? "1 month" : "3 months" }))].map(p => Object.assign(p, { v: 0 }));
    srCards.forEach(c => { const iv = c.rv && c.rv.ivl; ph[!c.rv || !iv ? 0 : 1 + Math.min(5, P6.findIndex(d => iv <= d) < 0 ? 5 : P6.findIndex(d => iv <= d))].v++; });
    const phMax = Math.max(1, ...ph.map(p => p.v));
    const phases = srCards.length ? `<div class="srp" role="img" aria-label="Cards per phase: ${ph.map(p => p.n + " " + p.v).join(", ")}">${ph.map(p => `<div class="srp-col" title="${p.v} ${p.v === 1 ? "card" : "cards"} · ${p.n} (${p.s})"><div class="srp-plot"><span class="srp-v${p.v ? "" : " is-zero"}">${p.v}</span>${p.v ? `<span class="srp-bar" style="height:calc((100% - 22px) * ${(p.v / phMax).toFixed(3)})"></span>` : ""}</div><span class="srp-n">${p.n}</span><span class="srp-s">${p.s}</span></div>`).join("")}</div>
        <div class="srp-foot">${srCards.length} ${srCards.length === 1 ? "card" : "cards"} in spaced repetition · ${srDueN} due today · ${ph[6].v} in the last phase</div>`
      : `<div class="none">No deck is in spaced repetition yet. Switch it on for a deck under Flashcards to see its cards by phase.</div>`;
    // activity: cards studied per day over the last 26 weeks, a square a day, stronger the more it was (none: empty).
    // Newest week on the right; on a narrow page the oldest weeks drop out whole, each column carries its month name
    const HM_WEEKS = 26;
    const perDay = {}; D.decks.forEach(k => k.sessions.forEach(s => { perDay[s.date] = (perDay[s.date] || 0) + (s.total || 0); }));
    const minDay = {}; D.timeLog.forEach(e => { if (e.deck) minDay[e.date] = (minDay[e.date] || 0) + e.min; });
    const w0 = addD(weekStartOf(fromIso(TODAY_ISO)), -(HM_WEEKS - 1) * 7), wks = [...Array(HM_WEEKS)].map((_, w) => addD(w0, w * 7));
    const span = wks.flatMap(w => [...Array(7)].map((_, i) => iso(addD(w, i)))).filter(d => d <= TODAY_ISO), hmMax = Math.max(1, ...span.map(d => perDay[d] || 0));
    const hmTotal = span.reduce((s, d) => s + (perDay[d] || 0), 0), hmDays = span.filter(d => perDay[d]).length;
    const hmCell = d => { const n = perDay[d] || 0, lv = n ? Math.min(4, Math.ceil(n / hmMax * 4)) : 0, mn = Math.round(minDay[d] || 0), dd = fromIso(d);
      return `<i class="hm-c l${lv}${d === TODAY_ISO ? " now" : ""}" title="${n ? n + (n === 1 ? " card" : " cards") + (mn ? " · " + mn + " min" : "") : "Nothing studied"} · ${DAYS_LONG[dd.getDay()].slice(0, 3)} ${fmtShort(d)}${d === TODAY_ISO ? " (today)" : ""}"></i>`; };
    const moAt = wks.map((w, i) => i && w.getMonth() !== wks[i - 1].getMonth() ? i : -1).filter(i => i > 0); // a month's name over its first week; the first column's too when there is room
    if (!moAt.length || moAt[0] >= 3) moAt.unshift(0);
    const hmCols = wks.map((w, k) => `<div class="hm-col"><span class="hm-m">${moAt.includes(k) ? MONTHS[w.getMonth()] : ""}</span>${[...Array(7)].map((_, i) => { const d = iso(addD(w, i)); return d > TODAY_ISO ? `<i class="hm-c is-out"></i>` : hmCell(d); }).join("")}</div>`).reverse().join("");
    const hmDaysL = [...Array(7)].map((_, i) => { const wd = (CP().weekStart + i) % 7; return `<span>${[1, 3, 5].includes(wd) ? DAYS_LONG[wd].slice(0, 3) : ""}</span>`; }).join("");
    const activity = `<div class="card hm-card"><div class="an-title">Activity <span class="mono" style="color:var(--text-tertiary);font-weight:400">cards studied per day</span></div>
      <div class="hm" role="img" aria-label="${hmTotal} cards studied on ${hmDays} days in the last 6 months"><div class="hm-wd">${hmDaysL}</div><div class="hm-grid">${hmCols}</div></div>
      <div class="hm-foot"><span>${hmTotal} ${hmTotal === 1 ? "card" : "cards"} in the last 6 months · active on ${hmDays} ${hmDays === 1 ? "day" : "days"}</span><span class="spacer"></span><span class="hm-key">Less<i class="hm-c l0"></i><i class="hm-c l1"></i><i class="hm-c l2"></i><i class="hm-c l3"></i><i class="hm-c l4"></i>More</span></div></div>`;
    const log = D.learnLog.slice(0, 8).map(l => `<div class="lg-row">${ic(LOG_KIND[l.type][0], 14, "var(--text-secondary)")}<span class="lg-t">${LOG_KIND[l.type][1]} · ${esc(l.deck)}</span><span class="mono">${l.score}/${l.total}</span><span class="lg-when">${l.when === "now" ? "just now" : l.when + " ago"}</span></div>`).join("");
    return header("Track & progress", { lead: ic("trending-up", 16, "var(--text-secondary)") }) + `<div class="scroll"><div class="home">
      <div class="stats">${stat(known + "/" + cards.length, "Cards mastered", "check")}${stat(acc + "%", "Practice accuracy", "target")}${stat(week + " min", "Studied this week", "timer")}${stat(streak + (streak === 1 ? " day" : " days"), "Current streak", "flame")}</div>
      ${activity}
      <div class="an-grid">
        <div class="card"><div class="an-title">Mastery by deck</div><div class="an-bars">${mastery}</div>
          <div style="margin-top:14px;display:flex;gap:8px"><button class="btn sm" data-a="go:wiki/flashcards">${ic("gallery-vertical-end", 13)}Study</button><button class="btn sm" data-a="go:wiki/practice">${ic("dumbbell", 13)}Practice</button></div></div>
        <div class="card"><div class="an-title">Study time this week <span class="mono" style="color:var(--text-tertiary);font-weight:400">minutes</span></div><div class="wk">${days}</div></div>
      </div>
      <div class="card srp-card"><div class="an-title">Spaced repetition <span class="mono" style="color:var(--text-tertiary);font-weight:400">cards per phase</span></div>${phases}</div>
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
    if (parts[1] === "flashcards") return viewFlashcards(parts[2], parts[3], parts[4]);
    if (parts[1] === "practice") return parts[2] === "test" ? viewPractice() : parts[2] === "braindump" ? viewBrainDump() : viewPracticeHome();
    if (parts[1] === "tutor") return parts[2] === "chat" ? viewTutor() : parts[2] === "summary" ? viewSummary() : viewTutorHome();
    if (parts[1] === "progress") return viewProgress();
    return viewFlashcards();
  }
  /* ---------- AI chat: answers from the service set in .env (Groq, Mistral, …) through serve.js (/api/chat); the key stays on the server ----------
     a chat is { id, title, log: [{ me, text, prompt? } | { md, err?, stopped? }], at }: the answer streams into md */
  // the slash menu: a command asks at once (send), starts a prompt to finish (fill) or does something with the chat (run)
  const AI_CMDS = [
    { g: "Your workspace", k: "week", icon: "calendar-range", label: "Summarise this week", send: "Summarise my week: what got done, what is still open and what is coming up in the next 7 days." },
    { g: "Your workspace", k: "today", icon: "sun", label: "Plan my day", send: "Plan my day: what should I do today and in which order? What can wait?" },
    { g: "Your workspace", k: "overdue", icon: "alarm-clock", label: "What is overdue?", send: "What is overdue? List every overdue ToDo and goal with how late it is, the most urgent first." },
    { g: "Your workspace", k: "deadlines", icon: "calendar-clock", label: "Upcoming deadlines", send: "What is due in the next 14 days (ToDos, events and goals)? In date order." },
    { g: "Your workspace", k: "folders", icon: "folder-open", label: "What is open per folder?", send: "What is open per folder? Group the open ToDos and goals by folder." },
    { g: "Your workspace", k: "goals", icon: "goal", label: "How are my goals going?", send: "How are my goals going? For each goal: progress, target date and whether it is on track." },
    { g: "Your workspace", k: "release", icon: "megaphone", label: "Draft release notes", send: "Draft short release notes from the ToDos I finished recently." },
    { g: "Write and learn", k: "explain", icon: "lightbulb", label: "Explain simply", hint: "a topic or a term", fill: "Explain simply: " },
    { g: "Write and learn", k: "quiz", icon: "circle-help", label: "Quiz me", hint: "a topic or a note", fill: "Quiz me with 5 questions, one at a time, on: " },
    { g: "Write and learn", k: "flashcards", icon: "gallery-vertical-end", label: "Make flashcards", hint: "from a text", fill: "Turn this into flashcards, one question and answer per line: " },
    { g: "Write and learn", k: "summarise", icon: "list", label: "Summarise a text", hint: "paste the text", fill: "Summarise this in a few bullet points: " },
    { g: "Write and learn", k: "rewrite", icon: "pencil-line", label: "Rewrite more clearly", hint: "paste the text", fill: "Rewrite this more clearly: " },
    { g: "Write and learn", k: "translate", icon: "languages", label: "Translate", hint: "the language, then the text", fill: "Translate into " },
    { g: "Write and learn", k: "email", icon: "mail", label: "Write an email", hint: "what it is about", fill: "Write a short email about: " },
    { g: "Write and learn", k: "ideas", icon: "sparkles", label: "Brainstorm ideas", hint: "what for", fill: "Brainstorm 10 ideas for: " },
    { g: "Chat", k: "new", icon: "square-pen", label: "New chat", run: () => go("ai/home") },
    { g: "Chat", k: "rename", icon: "pencil", label: "Rename this chat", chat: true, run: c => aiRename(c.id) },
    { g: "Chat", k: "trash", icon: "trash-2", label: "Move this chat to the trash", chat: true, run: c => { trashItem("chat", c.id); go("ai/home"); } },
  ];
  const AI_CHIPS = ["week", "overdue", "release", "folders"]; // the quick actions on an empty chat
  const AI_ERR = {
    "no-key": "The AI is not connected yet. Paste your API key right after <code>AI_API_KEY=</code> in the file <code>.env</code> in the Chameleon folder, save it, then try again.",
    "bad-key": "The AI service did not accept the API key. Check <code>AI_API_KEY</code> in <code>.env</code> (nothing missing, no spaces), save, then try again.",
    "no-plan": "The AI service accepted the key, but the account has no budget for the API. Add credit there, or set <code>AI_PROVIDER=groq</code> in <code>.env</code> for the free plan.",
    "bad-model": "The model in <code>AI_MODEL</code> in <code>.env</code> does not exist at this service. Check its name, save, then try again.",
    "bad-provider": "<code>AI_PROVIDER</code> in <code>.env</code> names a service Chameleon does not know. Use groq, mistral, deepinfra or cerebras.",
    "too-long": "This chat has grown too long for the free plan. Start a new chat, or ask in fewer words.",
    "rate-limit": "The free plan's limit is used up for the moment.",
    "offline": "The AI service cannot be reached. Check the internet connection, then try again.",
    "no-server": "The AI server is not running. Start Chameleon with <code>node app/serve.js</code>, then try again.",
    "upstream": "The AI service ran into a problem. Try again in a moment.",
  };
  const aiWait = n => n < 90 ? n + " seconds" : n < 5400 ? Math.round(n / 60) + " minutes" : Math.round(n / 3600) + " hours";
  const aiErrText = m => (AI_ERR[m.err] || AI_ERR.upstream) + (m.err === "rate-limit" ? m.wait ? " Try again in about " + aiWait(m.wait) + "." : " Wait a minute, then try again." : "");
  const aiCurrent = () => { const [p, id] = S.route.split("/"); return p === "ai" ? D.chats.find(c => c.id === id) || null : null; };
  const aiTitle = t => { t = t.replace(/\s+/g, " ").trim(); return t.length > 44 ? t.slice(0, 42).replace(/\s+\S*$/, "") + "…" : t; };

  // a small Markdown reader for the answers: everything is escaped first, then only these marks turn into HTML
  const mdInline = s => String(s).split(/(`[^`\n]+`)/).map((p, k) => k % 2 ? `<code>${esc(p.slice(1, -1))}</code>` : esc(p)
    .replace(/\*\*(?=\S)(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1<i>$2</i>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')).join("");
  function mdHtml(src) {
    const lines = String(src || "").replace(/\r/g, "").split("\n"), out = [], item = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/;
    let i = 0, para = [];
    const flush = () => { if (para.length) out.push(`<p>${para.map(mdInline).join("<br>")}</p>`); para = []; };
    while (i < lines.length) {
      const l = lines[i], nx = lines[i + 1] || "";
      if (/^\s*(```|~~~)/.test(l)) { // code: up to the closing fence (while it streams, to the end)
        flush(); const code = []; i++;
        while (i < lines.length && !/^\s*(```|~~~)/.test(lines[i])) code.push(lines[i++]);
        i++; out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); continue;
      }
      if (!l.trim()) { flush(); i++; continue; }
      const h = l.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (h) { flush(); const n = Math.min(6, h[1].length + 2); out.push(`<h${n}>${mdInline(h[2])}</h${n}>`); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push("<hr>"); i++; continue; }
      if (/^\s*>/.test(l)) {
        flush(); const q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
        out.push(`<blockquote>${mdHtml(q.join("\n"))}</blockquote>`); continue;
      }
      if (l.includes("|") && nx.includes("|") && nx.includes("-") && !nx.replace(/[\s|:-]/g, "")) { // a table: a header row, then |---|---|
        flush(); const cells = s => s.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim()), head = cells(l), rows = [];
        i += 2; while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
        out.push(`<div class="md-table"><table><thead><tr>${head.map(c => `<th>${mdInline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${mdInline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
        continue;
      }
      if (item.test(l)) { // a list: indented items nest, indented lines continue the item above
        flush(); const its = [];
        while (i < lines.length) {
          const L = lines[i], m = L.match(item);
          if (m) { its.push({ ind: m[1].replace(/\t/g, "    ").length, ord: /\d/.test(m[2]), start: parseInt(m[2], 10), text: m[3] }); i++; continue; }
          if (L.trim() && /^\s{2,}\S/.test(L) && its.length) { its[its.length - 1].text += "\n" + L.trim(); i++; continue; }
          if (!L.trim() && item.test(lines[i + 1] || "")) { i++; continue; }
          break;
        }
        out.push(mdList(its)); continue;
      }
      para.push(l.trim()); i++;
    }
    flush(); return out.join("");
  }
  function mdList(its) {
    let h = ""; const st = [];
    its.forEach(it => {
      while (st.length > 1 && it.ind < st[st.length - 1].ind) h += `</li></${st.pop().tag}>`;
      const top = st[st.length - 1];
      if (!top || it.ind > top.ind) { const tag = it.ord ? "ol" : "ul"; st.push({ ind: it.ind, tag }); h += `<${tag}${it.ord && it.start > 1 ? ` start="${it.start}"` : ""}>`; }
      else h += "</li>";
      h += `<li>${it.text.split("\n").map(mdInline).join("<br>")}`;
    });
    while (st.length) h += `</li></${st.pop().tag}>`;
    return h;
  }

  // what the AI gets to read: a plain-text snapshot of the open space (on Start: of everything), small enough for a small model
  function aiContext() {
    const L = [];
    try {
      const here = x => !S.space || x.space === S.space, cut = (s, n) => (s = String(s || "").trim()).length > n ? s.slice(0, n - 1) + "…" : s;
      const fname = id => { const f = id && folder(id); return f ? fpath(f.id).map(p => p.name).join(" / ") : ""; };
      const inF = x => fname(x.folder) ? " · folder: " + fname(x.folder) : "";
      const rel = d => { const n = Math.round((Date.parse(d) - Date.parse(TODAY_ISO)) / 864e5); return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n < 0 ? -n + " days ago" : "in " + n + " days"; };
      const day = d => new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }); // "Sun 13 Dec 2026": nothing left to work out
      const when = d => day(d) + " (" + rel(d) + ")";
      const time = e => e.allDay || e.start == null ? "" : " " + fmtT(e.start) + (e.end != null ? "–" + fmtT(e.end) : "");
      const now = new Date(), sp = S.space && spaceById(S.space);
      L.push(`Workspace snapshot${sp ? " of the space “" + sp.name + "”" : ""}. Today is ${day(TODAY_ISO)}; the time is ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}.`);
      const fs = D.folders.filter(here);
      if (fs.length) { L.push("", "## Folders"); fs.forEach(f => { const p = f.project && projTime(f); L.push("- " + fname(f.id) + (p ? " · target date: " + when(iso(p.date)) : "")); }); }
      const td = D.todos.filter(here), open = td.filter(t => !t.done), done = td.filter(t => t.done);
      const prio = t => { const p = t.prio && D.priorities.find(x => x.id === t.prio); return p ? " · priority: " + p.name : ""; };
      const tline = t => { const d = dueIso(t); return "- " + cut(t.text, 160) + (d ? " · due: " + when(d) + (d < TODAY_ISO ? " · OVERDUE" : "") : " · no due date") + prio(t) + inF(t); };
      open.sort((a, b) => (dueIso(a) || "9999").localeCompare(dueIso(b) || "9999"));
      L.push("", `## Open ToDos (${open.length})`); open.slice(0, 150).forEach(t => L.push(tline(t)));
      if (done.length) { L.push("", `## Done ToDos (${done.length}${done.length > 40 ? ", the last 40" : ""})`); done.slice(-40).forEach(t => L.push("- " + cut(t.text, 120) + inF(t))); }
      const evs = D.events.filter(e => here(e) && !e.todo), lo = addIso(TODAY_ISO, -14), hi = addIso(TODAY_ISO, 120);
      const one = evs.filter(e => !e.rrule && (e.endDate || e.date) >= lo && e.date <= hi).sort((a, b) => (a.date + (a.start || 0)).localeCompare(b.date + (b.start || 0)));
      const rep = evs.filter(e => e.rrule);
      if (one.length || rep.length) {
        L.push("", "## Events (from 14 days ago to 4 months ahead)");
        one.forEach(e => L.push("- " + cut(e.title || "(No title)", 120) + " · " + when(e.date) + (e.endDate && e.endDate !== e.date ? " until " + day(e.endDate) : "") + time(e) + (e.loc ? " · at " + e.loc : "") + inF(e)));
        rep.forEach(e => { const n = evAhead(e); L.push("- " + cut(e.title || "(No title)", 120) + " · repeats " + (e.rrule.freq || "") + time(e) + (n ? " · next: " + when(n) : "") + inF(e)); });
      }
      const gs = D.horizons.filter(here), CONF = { on: "on track", risk: "at risk", off: "off track", idea: "just an idea" };
      if (gs.length) {
        L.push("", "## Goals");
        gs.forEach(g => { const p = goalPct(g), st = g.steps || []; L.push("- " + cut(g.title, 140) + (goalDone(g) ? " · REACHED" : " · open") + (g.target ? " · target: " + when(g.target) : "") + (p != null ? ` · progress: ${p}% (${st.filter(s => s.done).length} of ${st.length} milestones)` : "") + (CONF[g.conf] ? " · " + CONF[g.conf] : "") + inF(g)); });
      }
      const ks = D.decks.filter(here);
      if (ks.length) { L.push("", "## Flashcard decks"); ks.forEach(k => { const ev = deckEv(k.id), n = ev ? evAhead(ev) : null; L.push("- " + cut(k.name, 100) + " · " + (k.cards || []).length + " cards" + (n ? " · next learning time: " + when(n) : "") + inF(k)); }); }
      const st = D.stickies.filter(here);
      if (st.length) { L.push("", "## Stickies"); st.slice(0, 40).forEach(s => L.push("- " + cut(s.text, 200))); }
      const ns = D.notes.filter(here);
      if (ns.length) {
        L.push("", "## Notes"); let room = 16000;
        ns.forEach(n => { const body = cut(n.body, Math.max(200, Math.min(1500, room))); room -= body.length; L.push("", `### ${n.title || "Untitled"}${inF(n)}`, body || "(empty)"); });
      }
    } catch (e) { console.warn("AI context", e); }
    return L.join("\n").slice(0, 40000);
  }

  function aiMsgHtml(m, i, chat) {
    if (m.me) return `<div class="bubble me">${esc(m.text)}</div>`;
    const last = !!chat && i === chat.log.length - 1, live = last && S.ai.busy === chat.id;
    const err = m.err ? `<div class="ai-err">${ic("circle-alert", 15)}<span>${aiErrText(m)}</span>${last ? `<button class="btn sm" data-a="ai-retry">${ic("rotate-ccw", 13)}Try again</button>` : ""}</div>` : "";
    const acts = live ? "" : m.md ? `<div class="ai-acts"><button class="ib sm" data-a="ai-copy:${i}" title="Copy">${ic("copy", 14)}</button>${m.stopped ? `<span class="ai-stopped">Stopped</span>` : ""}</div>`
      : m.stopped ? `<div class="ai-acts"><span class="ai-stopped">Stopped</span></div>` : "";
    return `<div class="bubble ai${live ? " is-live" : ""}">${m.md != null ? mdHtml(m.md) : m.text || ""}${live && !m.md ? `<span class="ai-dots" aria-label="Writing"><i></i><i></i><i></i></span>` : ""}${err}${acts}</div>`;
  }
  function viewAI(parts) {
    const chat = parts[1] && parts[1] !== "home" && parts[1] !== "new" ? D.chats.find(c => c.id === parts[1]) || null : null, log = chat ? chat.log : [];
    aiStatus();
    const chips = AI_CHIPS.map(k => AI_CMDS.find(c => c.k === k)).map(c => `<button class="chip" data-a="ai-cmd:${c.k}">${esc(c.label)}</button>`).join("");
    const setup = S.ai.ready === false ? `<div class="ai-setup">${ic("key-round", 16)}<div><b>Connect the AI</b><span>Paste your API key right after <code>AI_API_KEY=</code> in <code>.env</code> in the Chameleon folder and save. No restart needed.</span></div></div>` : "";
    const inner = log.length ? log.map((m, i) => aiMsgHtml(m, i, chat)).join("")
      : `<div class="empty ai-empty">${ic("sparkles", 40)}<h3>Ask about your workspace</h3><p>AI reads your work items, projects and notes. Answers stay inside ${esc(D.workspace.name)}.</p><div class="suggest">${chips}</div><div class="ai-hint">Type <span class="kbd">/</span> for more commands</div>${setup}</div>`;
    const busy = !!chat && S.ai.busy === chat.id;
    const title = chat ? `<span class="ai-title editable" contenteditable="true" data-edit="chat-title:${chat.id}" data-ph="Untitled chat" spellcheck="false">${esc(chat.title)}</span>` : "New chat";
    return header(title, { lead: ic("sparkles", 16, "var(--text-secondary)"), actions: chat ? `${folderChip("chat", chat)}<button class="ib" data-a="go:ai/home" title="New chat">${ic("square-pen")}</button><button class="ib" data-a="imenu:chat|${chat.id}" title="More">${ic("ellipsis")}</button>` : "" }) +
      `<div class="chat"><div class="log" id="chatlog"><div class="inner">${inner}</div></div>
      <div class="composer"><div class="box"><textarea id="prompt" rows="1" placeholder="Ask anything…" aria-label="Message to the AI">${esc(S.ai.draft)}</textarea>
        <button class="ib round ai-send${busy ? " is-stop" : ""}" data-a="${busy ? "ai-stop" : "send"}" title="${busy ? "Stop the answer" : "Send  ⏎"}">${busy ? `<span class="ai-stopsq"></span>` : ic("arrow-up")}</button></div>
        <div class="ai-foot">${S.ai.ready && S.ai.model ? esc(S.ai.model) + (S.ai.provider ? " via " + esc(S.ai.provider) : "") + " · " : ""}AI can make mistakes. Check important answers.</div></div></div>`;
  }
  // the sidebar of the AI area: the chats, last used first, by day
  function aiChatList() {
    if (!D.chats.length) return `<div class="nav sub empty-sub" style="padding-left:8px"><span class="lbl">No chats yet</span></div>`;
    const t0 = new Date().setHours(0, 0, 0, 0), day = 864e5, when = c => { const a = c.at || 0; return a >= t0 ? "Today" : a >= t0 - day ? "Yesterday" : a >= t0 - 7 * day ? "Previous 7 days" : "Older"; };
    let g = "";
    return D.chats.slice().sort((a, b) => (b.at || 0) - (a.at || 0)).map(c => {
      const w = when(c), head = w !== g ? `<div class="sb-when">${g = w}</div>` : "";
      return head + `<button class="nav ai-chat${S.route === "ai/" + c.id ? " active" : ""}" data-a="go:ai/${c.id}" title="${esc(c.title || "Untitled chat")}">${ic(S.ai.busy === c.id ? "loader-circle" : "message-square", 16)}<span class="lbl">${esc(c.title || "Untitled chat")}</span><span class="more" data-a="imenu:chat|${c.id}" title="More">${ic("ellipsis", 14)}</span></button>`;
    }).join("");
  }
  // is a key in .env? asked again at most every few seconds, so a key pasted in shows up without a reload
  let aiAsked = 0;
  function aiStatus() {
    if (Date.now() - aiAsked < 4000) return; aiAsked = Date.now();
    fetch("/api/ai/status", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null).then(j => {
      const ready = !!(j && j.ready); S.ai.model = j && j.model || ""; S.ai.provider = j && j.provider || "";
      if (ready !== S.ai.ready) { S.ai.ready = ready; if (S.route.startsWith("ai/")) aiRender(); }
    });
  }
  const aiGrow = p => { p.style.height = "auto"; p.style.height = Math.min(p.scrollHeight, 220) + "px"; };
  function aiAfterRender() { const p = document.getElementById("prompt"); if (p && p.value) aiGrow(p); }
  // draw again without losing the message being typed: focus, caret and an open slash menu stay
  function aiRender() {
    const p = document.getElementById("prompt"), had = !!p && document.activeElement === p, a = p ? p.selectionStart : 0, b = p ? p.selectionEnd : 0;
    render();
    const q = document.getElementById("prompt");
    if (q && had) { q.focus(); q.setSelectionRange(Math.min(a, q.value.length), Math.min(b, q.value.length)); aiSlashSync(q); } else S.ai.slash = null;
  }
  function aiRename(id) { if (S.route !== "ai/" + id) go("ai/" + id); focusEdit(`[data-edit="chat-title:${id}"]`); }
  // send a message: a new chat when none is open; text is what the chat shows, prompt (from a command) what the AI is asked
  function aiSend(text, prompt) {
    text = String(text || "").trim(); if (!text) return;
    if (S.ai.busy) return toast("Wait for the answer or stop it first");
    aiSlashClose();
    let chat = aiCurrent();
    if (!chat) { chat = { id: uid("c"), title: aiTitle(text), log: [], at: Date.now() }; D.chats.unshift(chat); }
    else if (!chat.log.length && (!chat.title || chat.title === "New chat")) chat.title = aiTitle(text);
    chat.log.push(prompt ? { me: true, text, prompt } : { me: true, text });
    S.ai.draft = "";
    aiAsk(chat);
  }
  function aiAsk(chat) {
    const m = { md: "" };
    chat.log.push(m); chat.at = Date.now(); S.ai.busy = chat.id;
    if (S.route !== "ai/" + chat.id) go("ai/" + chat.id); else aiRender();
    aiStream(chat, m);
  }
  async function aiStream(chat, m) {
    const ctl = S.ai.ctl = new AbortController(), hist = [];
    chat.log.forEach(x => { // the conversation so far; failed and empty answers are left out, turns in a row by the same side are joined
      if (x === m || (!x.me && (x.err || !x.md && x.md != null))) return;
      const role = x.me ? "user" : "assistant", content = String(x.me ? x.prompt || x.text : x.md != null ? x.md : String(x.text || "").replace(/<[^>]+>/g, " ")).trim();
      if (!content) return;
      const prev = hist[hist.length - 1];
      if (prev && prev.role === role) prev.content += "\n\n" + content; else hist.push({ role, content });
    });
    let raf = 0;
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: hist, context: aiContext() }), signal: ctl.signal });
      if (!r.ok) { const j = await r.json().catch(() => null), e = new Error("ai"); e.code = j && AI_ERR[j.error] ? j.error : r.status === 404 && !j ? "no-server" : "upstream"; e.wait = j && j.wait; throw e; }
      if (S.ai.ready !== true) S.ai.ready = true;
      const rd = r.body.getReader(), dec = new TextDecoder();
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        m.md += dec.decode(value, { stream: true });
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; aiPaint(chat, m); });
      }
      m.md += dec.decode();
      if (!m.md.trim()) m.err = "upstream";
    } catch (e) {
      if (e.name === "AbortError") m.stopped = true;
      else { m.err = e.code || (e instanceof TypeError ? "no-server" : "upstream"); if (e.wait) m.wait = e.wait; if (m.err === "no-key") S.ai.ready = false; }
    }
    if (raf) cancelAnimationFrame(raf);
    if (S.ai.ctl === ctl) { S.ai.busy = null; S.ai.ctl = null; }
    chat.at = Date.now(); save();
    if (S.route.startsWith("ai/")) aiRender();
  }
  // while the answer streams only its bubble is drawn again; the log follows it unless you scrolled up
  function aiPaint(chat, m) {
    if (S.route !== "ai/" + chat.id) return;
    const b = document.querySelector("#chatlog .bubble.ai.is-live"), log = document.getElementById("chatlog"); if (!b || !log) return;
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    b.innerHTML = mdHtml(m.md);
    if (stick) log.scrollTop = log.scrollHeight;
  }
  function aiRun(c, p) {
    if (!c) return;
    aiSlashClose();
    p = p || document.getElementById("prompt");
    if (c.send) { S.ai.draft = ""; return aiSend(c.label, c.send); }
    if (c.run) { const ch = aiCurrent(); S.ai.draft = ""; if (p) { p.value = ""; aiGrow(p); } if (c.chat && !ch) return; return c.run(ch); }
    S.ai.draft = c.fill; // the start of a prompt to finish
    if (p) { p.value = c.fill; aiGrow(p); p.focus(); p.setSelectionRange(p.value.length, p.value.length); }
  }
  // the slash menu: "/" at the start of a message lists the commands, the letters after it narrow them down
  const aiSlashList = q => { const s = q.toLowerCase(), chat = aiCurrent(); return AI_CMDS.filter(c => (!c.chat || chat) && (!s || c.k.startsWith(s) || c.label.toLowerCase().split(/[^a-z]+/).some(w => w.startsWith(s)))); };
  function aiSlashSync(p) {
    const m = /^\/(\S*)$/.exec(p.value), list = m ? aiSlashList(m[1]) : [];
    if (!list.length) return aiSlashClose();
    const was = S.ai.slash && S.ai.slash.list[S.ai.slash.i], i = Math.max(0, list.indexOf(was));
    S.ai.slash = { list, i };
    let el = document.querySelector(".ai-slash");
    if (!el) { el = document.createElement("div"); el.className = "ai-slash"; el.setAttribute("role", "listbox"); el.setAttribute("aria-label", "Commands"); p.closest(".composer").prepend(el); }
    let g = "", h = "";
    list.forEach((c, n) => {
      if (c.g !== g) h += `<div class="ai-slash-g label-mono">${esc(g = c.g)}</div>`;
      h += `<div class="ai-slash-i${n === i ? " on" : ""}" role="option" aria-selected="${n === i}" data-slash="${n}">${ic(c.icon, 16)}<span class="t">${esc(c.label)}</span>${c.hint ? `<span class="h">${esc(c.hint)}</span>` : ""}<span class="k">/${c.k}</span></div>`;
    });
    el.innerHTML = h;
    const on = el.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest" });
  }
  function aiSlashMark(n) {
    if (!S.ai.slash) return; S.ai.slash.i = n;
    document.querySelectorAll(".ai-slash-i").forEach(el => { const on = +el.dataset.slash === n; el.classList.toggle("on", on); el.setAttribute("aria-selected", on); if (on) el.scrollIntoView({ block: "nearest" }); });
  }
  const aiSlashMove = d => { const s = S.ai.slash; if (s) aiSlashMark((s.i + d + s.list.length) % s.list.length); };
  function aiSlashClose() { S.ai.slash = null; const el = document.querySelector(".ai-slash"); if (el) el.remove(); }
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
  const TL_LAYERS = [["todo", "ToDos"], ["event", "Events"], ["goal", "Goals"], ["review", "Learning"], ["time", "Time"]];
  // where each layer comes from (tooltip of its chip)
  const TL_SOURCE = { todo: "ToDos with a due date, from ToDos and the calendar", event: "One-off calendar events in a folder (repeating ones and ToDo time blocks are left out)", goal: "Goals with a target date", review: "Flashcard decks in a folder: past study sessions and the times planned for learning (spaced repetition too, in each folder with decks in it)", time: "Time logged on the time sheet and while studying flashcards" };
  const TL_MIN = 1.5, TL_MAX = 1440; // zoom limits in pixels per day
  S.tlPx = Math.min(TL_MAX, Math.max(TL_MIN, +store.get("tlPx", TL_PX[store.get("tlScale", "quarter")] || TL_PX.quarter) || TL_PX.quarter));
  // what the ruler shows at a scale: hours from 240px a day, days from 18px, weeks from 6px, otherwise only months
  S.ibxPx = Math.min(TL_MAX, Math.max(TL_MIN, +store.get("ibxPx", 38) || 38)); // the inbox timeline zooms on its own
  const tlMode = px => px >= 240 ? "day" : px >= 18 ? "month" : px >= 6 ? "quarter" : "year";
  const tlNowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
  S.tlEmpty = store.get("tlEmpty", false); // show folders with nothing dated, too
  S.tlOpen = new Set(store.get("tlOpen", [])); // folders whose subfolders show under them on a timeline
  S.tlLayers = Object.assign(Object.fromEntries(TL_LAYERS.map(([k]) => [k, true])), store.get("tlLayers", {}));
  let tlClusters = []; // markers that share a spot, by index, for the click menu
  // greys and the one accent: on track is the accent, at risk stands out in the strongest grey
  const GOAL_C = { on: "var(--hl)", risk: "var(--text-primary)", off: "var(--text-primary)", idea: "var(--text-tertiary)" };
  // recurring events are left out: a weekly meeting would fill the whole lane; so are a ToDo's time blocks (the ToDo shows)
  function tlLane(fid) {
    const own = x => (x.folder || null) === fid, f = folder(fid), L = S.tlLayers, pts = [], spans = [], tags = [], plans = [];
    const evs = D.events.filter(e => own(e) && !e.rrule && !e.todo && !e.deck), multi = e => e.endDate && e.endDate !== e.date;
    if (L.todo) D.todos.filter(t => own(t) && t.due).forEach(t => pts.push({ k: "todo", x: t, d: dueIso(t) }));
    if (L.event) { evs.filter(e => !multi(e)).forEach(e => pts.push({ k: "event", x: e, d: e.date })); evs.filter(multi).forEach(e => spans.push({ k: "event", x: e, a: e.date, b: e.endDate })); }
    if (L.goal) D.horizons.filter(g => own(g) && g.target).forEach(g => tags.push({ k: "goal", x: g, d: g.target }));
    if (L.review) { // learning: past sessions, and the times planned for it (a one-off time is a label, a repeating one a strip with a mark per time)
      const plan = (ev, x) => { if (ev && ev.rrule) plans.push({ k: "plan", ev, x }); else if (ev) tags.push({ k: "review", x, d: ev.date, ev }); };
      D.decks.filter(own).forEach(k => { k.sessions.forEach(s => pts.push({ k: "session", x: k, s, d: s.date })); plan(deckEv(k.id), k); });
      if (D.decks.some(k => own(k) && k.spaced)) plan(deckEv(SR_ID), { id: SR_ID, name: "Spaced repetition" }); // spaced repetition shows in each folder with decks in it
    }
    const heat = L.time ? heatOf(fid) : {}, log = L.time ? D.timeLog.filter(e => logFolder(e) === fid) : [];
    return { fid, f, pts, spans, tags, plans, heat, log, n: pts.length + spans.length + tags.length + plans.length + Object.keys(heat).length };
  }
  // a goal's target as text: the day, plus the time when it has one
  const goalWhen = g => fmtShort(g.target) + (g.targetTime ? ", " + fmtT(inputToMin(g.targetTime)) : "");
  const tlLabel = it => it.k === "review" || it.k === "plan" ? "Learn · " + it.x.name : it.k === "goal" ? it.x.title : it.k === "event" ? it.x.title || "(No title)" : it.x.name;
  // tooltips: plain lines, shown by the hover handler below
  function tlTip(it) {
    const f = d => fmtShort(d) + (d.slice(0, 4) !== TODAY_ISO.slice(0, 4) ? " " + d.slice(0, 4) : "");
    if (it.k === "todo") return `ToDo · ${it.x.text}\nDue ${it.x.due}${it.x.done ? " · done" : it.d < TODAY_ISO ? " · overdue" : ""}`;
    if (it.k === "event") return `Event · ${it.x.title || "(No title)"}\n${it.a && it.a !== it.b ? f(it.a) + " – " + f(it.b) : f(it.a || it.d) + (it.x.allDay ? " · all day" : " · " + fmtT(it.x.start) + " – " + fmtT(it.x.end))}`;
    if (it.k === "session") return `Studied · ${it.x.name}\n${f(it.d)} · ${it.s.good} of ${it.s.total} known`;
    if (it.k === "plan") { const nx = (it.occ || []).find(d => d >= TODAY_ISO); return `Learn · ${it.x.name}\n${planText(it.ev)}${nx ? "\nNext " + f(nx) : ""}`; }
    if (it.k === "review") return `Learn · ${it.x.name}\n${it.ev.rrule ? planText(it.ev) + " · next " + f(it.d) : f(it.d) + " · " + (it.ev.allDay ? "all day" : fmtT(it.ev.start) + " – " + fmtT(it.ev.end))}`;
    if (it.k === "goal") return `Goal · ${it.x.title}\nTarget ${f(it.d)}${it.x.targetTime ? ", " + fmtT(inputToMin(it.x.targetTime)) : ""} · ${{ on: "On track", risk: "At risk", idea: "Idea" }[it.x.conf] || ""}`;
  }
  const tlAct = it => it.k === "todo" ? `tl-todo:${it.x.id}` : it.k === "event" ? `open:event|${it.x.id}` : it.k === "goal" ? `open:goal|${it.x.id}` : `deck-plan:${it.x.id}`;
  // fids in tree order (null = no folder); keep(f) keeps a lane without anything dated; opts.base indents below that folder;
  // opts.lanes draws ready-made lanes instead (a lane's side replaces the folder column), opts.from/to/px fix the range and scale
  function tlChart(fids, keep, opts = {}) {
    // a subfolder's lane sits under its folder's and shows only once that one is opened (the same at every level);
    // a folder with nothing dated stays while a subfolder of it has something. The range counts the closed ones too, so it stays put
    let lanes = opts.lanes, all = lanes;
    if (!lanes) {
      const ids = new Set(fids), raw = fids.map(tlLane), on = new Set();
      raw.forEach(l => { if (l.n || keep(l.f)) (l.f ? fpath(l.fid) : [{ id: null }]).forEach(p => ids.has(p.id) && on.add(p.id)); });
      all = raw.filter(l => on.has(l.fid));
      const up = l => l.f ? fpath(l.fid).slice(0, -1).filter(p => ids.has(p.id)) : [];
      all.forEach(l => { l.kids = l.f ? all.filter(k => k.f && (k.f.parent || null) === l.fid).length : 0; });
      lanes = all.filter(l => up(l).every(p => S.tlOpen.has(p.id)));
    }
    if (!lanes.length) return "";
    const px = opts.px || S.tlPx, mode = tlMode(px);
    // the range: whole months from a little before today (or the first date) to well after it (or the last date)
    const ds = all.flatMap(l => [...l.pts.map(p => p.d), ...l.spans.flatMap(s => [s.a, s.b]), ...l.tags.map(t => t.d), ...Object.keys(l.heat)]).sort();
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
      // a repeating learning time: its times in view, each a mark at its hour as wide as it lasts
      const plans = (l.plans || []).map(p => { const occ = occurs(p.ev, s0, iso(addD(t1, -1))); if (!occ.length) return null;
        const m0 = p.ev.allDay ? 0 : p.ev.start, tw = Math.max(2, px * (p.ev.allDay ? 1440 : Math.max(0, p.ev.end - p.ev.start)) / 1440), x0 = X(occ[0]) + px * m0 / 1440;
        const x1 = Math.max(X(occ[occ.length - 1]) + px * m0 / 1440 + tw, x0 + est(tlLabel(p) + planShort(p.ev)) + 20);
        return Object.assign(p, { occ, m0, tw, a: occ[0], b: occ[occ.length - 1], x0, x1, ext: x1 }); }).filter(Boolean);
      const items = [...plans, ...l.spans.map(s => { const x0 = X(s.a) + (s.m0 != null ? px * s.m0 / 1440 : 0), x1 = X(s.b) + (s.m1 != null ? px * s.m1 / 1440 : px); return Object.assign(s, { x0, x1, ext: x1 }); }),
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
        if (it.k === "plan") {
          const marks = it.occ.map(d => `<i${d < TODAY_ISO ? ' class="past"' : ""} style="left:${(X(d) + px * it.m0 / 1440 - it.x0).toFixed(1)}px;width:${it.tw.toFixed(1)}px"></i>`).join("");
          return `<button class="tlv-bar b-plan" style="left:${it.x0}px;top:${top}px;width:${it.x1 - it.x0}px;--c:${evColor(it.ev)}" data-a="${tlAct(it)}" data-tip="${tip}"><span class="tlv-marks">${marks}</span><span class="tlv-bl">${ic(it.x.id === SR_ID ? "repeat" : "gallery-vertical-end", 12)}<span>${lbl}</span><em>${esc(planShort(it.ev))}</em></span></button>`;
        }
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
      const d = Math.min(Math.max(depth, 0), 4), kidsOpen = !!l.kids && S.tlOpen.has(l.fid);
      const side = l.side != null ? l.side : `<div class="tlv-side${d ? " is-sub" : ""}${kidsOpen ? " is-open" : ""}" style="padding-left:${16 + d * 14}px;--d:${d}"${g ? ` data-drop="${g.id}"` : ""}>
          <div class="tlv-fn"${g ? ` data-a="openfolder:${g.id}" title="${esc(fpath(g.id).map(p => p.name).join(" / "))}"` : ""}>${g ? folderIcon(g, 15) : ic("folder-x", 15, "var(--text-tertiary)")}<span>${g ? esc(g.name) : "No folder"}</span></div>
          <div class="tlv-meta">${meta}</div>
          ${g && g.project ? `<div class="tlv-prog"><span class="bar"><span style="width:${projProgress(g)}%"></span></span><span class="mono">${projProgress(g)}%${g.project.target ? " · " + esc(g.project.target) : ""}</span></div>` : ""}
          ${l.kids ? `<button class="tlv-kids" data-a="tl-kids:${l.fid}" aria-expanded="${kidsOpen}" title="${kidsOpen ? "Hide" : "Show"} the timelines of its subfolders">${ic(kidsOpen ? "chevron-down" : "chevron-right", 13)}${l.kids} ${l.kids === 1 ? "subfolder" : "subfolders"}</button>` : ""}
          <button class="ib sm tlv-add" data-a="tl-add:${l.fid || ""}" title="Add to this timeline">${ic("plus", 14)}</button></div>`;
      const ghost = l.n ? "" : `<button class="tlv-ghost" style="left:${Math.min(nowX + 14, W - 300)}px" data-a="tl-add:${l.fid || ""}">${ic("plus", 13)}Add a ToDo, event, goal or deck</button>`;
      return `<div class="tlv-lane" style="min-height:${H}px">${side}<div class="tlv-cv" style="width:${W}px">${groups.map(mk).join("")}${items.map(item).join("")}${tb.map(tBar).join("")}${ghost}</div></div>`;
    };
    return `<div class="tlv"${opts.fixed ? ' data-fixed="1"' : ""} data-days="${N}" data-now="${nowX}" data-t0="${X(TODAY_ISO)}" data-px="${px}"${mode === "day" ? ` data-s0="${s0}" data-n="${N}"` : ""}>${ruler}
      <div class="tlv-body"><div class="tlv-grid${mode === "day" ? " days" : ""}" style="width:${W}px;--px:${px}px">${grid}<i class="tlv-now" style="left:${nowX}px"></i></div>${lanes.map(lane).join("")}</div></div>`;
  }
  // toolbar: layers (also the legend), empty folders (to add to them), scale and today
  function tlLayerChips() {
    const g = { todo: `<i class="tlv-pt p-todo"></i>`, event: `<i class="tlv-pt p-ev" style="--c:var(--text-secondary)"></i>`, goal: ic("flag", 12, "var(--hl)"), review: ic("repeat", 12, "var(--text-secondary)"), time: `<i class="tlv-key k-time"></i>` };
    return `<div class="tlv-layers" role="group" aria-label="Show on the timeline">${TL_LAYERS.map(([k, l]) => `<button class="tlv-ly${S.tlLayers[k] ? " on" : ""}" data-a="tl-layer:${k}" aria-pressed="${S.tlLayers[k]}" title="${esc(TL_SOURCE[k])}">${g[k]}${l}</button>`).join("")}</div>`;
  }
  function tlToolbar(all) {
    return `<div class="tlv-tools">${tlLayerChips()}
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
    const decks = D.decks.filter(k => !(own(k) && deckEv(k.id))), goals = D.horizons.filter(g => !g.target && (own(g) || !g.folder)), todos = D.todos.filter(t => own(t) && !t.done && !t.due).slice(0, 4);
    openMenu(el, [{ head: "New in " + name }, ...tlNewItems(fid),
      ...(decks.length || goals.length || todos.length ? ["-", { head: "Put on this timeline" }] : []),
      ...decks.map(k => ({ icon: "calendar-clock", label: `Schedule deck: ${k.name}${own(k) ? "" : "  ·  moves here"}`, run: () => { k.folder = fid; if (fid) revealFolder(fid); render(); openPlan(k.id); } })),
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
  const POMO_MIN = 25, TM_IDLE = 10 * 6e4, TM_SHORT = 1; // a Pomodoro block; how long away counts as idle; under a second is a double click, not a session
  const tmElapsed = () => Date.now() - D.timer.start;
  const tmPomo = () => Math.max(1, Math.min(600, +D.timer.pomoMin || POMO_MIN)); // the countdown's length in minutes (25 unless chosen)
  const tmClock = () => fmtClock(D.timer.pomo ? Math.max(0, tmPomo() * 6e4 - tmElapsed()) : tmElapsed());
  // "Read chapter 3 #bio" → the note and its tags
  // #tags in what you type show as marked: a layer under the see-through input draws the text, tags in a pill
  const tagMarks = text => String(text || "").split(/(#[\p{L}\p{N}_-]+)/u).map((p, i) => i % 2 ? `<span class="tg">${esc(p)}</span>` : esc(p)).join("") + '<span class="tg-pad"></span>';
  const tagField = (input, text, cls) => `<span class="tg-field${cls ? " " + cls : ""}"><span class="tg-mir" aria-hidden="true">${tagMarks(text)}</span>${input}</span>`;
  const tagSync = inp => { const m = inp.previousElementSibling; if (!m || !m.classList.contains("tg-mir")) return; if (m.dataset.v !== inp.value) { m.innerHTML = tagMarks(inp.value); m.dataset.v = inp.value; } m.scrollLeft = inp.scrollLeft; };
  const tmSplit = text => ({ tags: [...new Set((text.match(/#[\p{L}\p{N}_-]+/gu) || []).map(t => t.slice(1)))], note: text.replace(/#[\p{L}\p{N}_-]+/gu, "").replace(/\s+/g, " ").trim() });
  const tmText = e => [e.note || "", ...(e.tags || []).map(t => "#" + t)].join(" ").trim();
  const tmAllTags = () => [...new Set(D.timeLog.flatMap(e => e.tags || []))].sort();
  function tmStart() { const T = D.timer; T.running = true; T.start = Date.now(); delete T.away; render(); }
  // the title an entry gets from its ToDo or deck (a note, when there is one, comes before it)
  const tmOwnTitle = e => (e.todo && (todo(e.todo) || {}).text) || (e.deck && (D.decks.find(k => k.id === e.deck) || {}).name) || "";
  const tmDay = () => iso(new Date(D.timer.start)); // the day the running timer counts for
  // the main session of a chain: a continued session hangs under the one it continues, always the first of the chain (one level deep)
  const tmRoot = id => { const e = D.timeLog.find(x => x.id === id); if (!e) return null; const p = e.parent && D.timeLog.find(x => x.id === e.parent); return p ? p.id : e.id; };
  function tmStop() {
    const T = D.timer; if (!T.running) return;
    const at = new Date(T.start), secs = Math.round(tmElapsed() / 1000), { note, tags } = tmSplit(T.note), t = todo(T.todo);
    const reset = () => { Object.assign(T, { running: false, start: 0, note: "", folder: null, todo: null, deck: null, entry: null }); delete T.away; };
    if (secs < TM_SHORT) { reset(); render(); return toast("Under a second · nothing saved"); }
    const add = (T.pomo ? Math.min(tmPomo() * 60, secs) : secs) / 60; // to the second
    // always a session of its own, from when the timer started (a continued one takes over the details, the old one stays as it was,
    // and the new one is saved as a sub-session of the main session)
    const snap = JSON.stringify({ timeLog: D.timeLog }); // a session started by mistake can be undone from the toast
    const e = { id: uid("tm"), date: iso(at), start: at.getHours() * 60 + at.getMinutes(), min: Math.round(add * 60) / 60, folder: T.folder || (t && t.folder) || null };
    const main = T.entry && tmRoot(T.entry); if (main) e.parent = main;
    D.timeLog.push(e);
    const own = (t && t.text) || (T.deck && (D.decks.find(k => k.id === T.deck) || {}).name) || ""; // a title that only repeats the ToDo or deck is not kept as a note
    if (note && note !== own) e.note = note; else delete e.note;
    tagsSet(e, [...new Set(tags.map(tagEnsure).filter(Boolean))]);
    if (t) e.todo = t.id; else delete e.todo;
    if (T.deck) e.deck = T.deck; else delete e.deck;
    reset();
    render(); undoToast(`${tmDur(e.min)} tracked · ${tmWhat(e)}`, snap);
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
  // a session's title; since: the main session from another day this one continues (a small note with its day)
  const tmSince = m => m ? `<span class="tw-since" title="Continues a session from ${fmtShort(m.date)}">${ic("history", 11)}${fmtShort(m.date)}</span>` : "";
  const tmLiveStart = () => { const d = new Date(D.timer.start); return d.getHours() * 60 + d.getMinutes(); };
  function tmEntryRow(e, noT, since) {
    const f = folder(logFolder(e)), tags = (e.tags || []).map(t => "#" + esc(t)).join(" "), on = D.timer.running && D.timer.entry === e.id;
    return `<div class="tw-row${on ? " is-on" : ""}" data-a="tm-open:${e.id}">${noT ? "" : `<span class="tw-t">${e.start != null ? fmtT(e.start) : ""}</span>`}<span class="tw-w"><span class="tw-tt">${esc(tmWhat(e))}</span>${tmSince(since)}</span>
      <span class="tw-m">${f ? folderIcon(f, 12) + `<span>${esc(f.name)}</span>` : ""}${tags ? `<span class="tw-tags">${tags}</span>` : ""}</span>
      <span class="tw-tools"><button class="ib sm tw-play${on ? " on" : ""}" data-a="tm-cont:${e.id}" title="${on ? "Stop" : "Continue tracking"}" aria-label="${on ? "Stop" : "Continue tracking"}">${ic(on ? "square" : "play", 12)}</button><button class="ib sm" data-a="tm-menu:${e.id}" title="More">${ic("ellipsis", 13)}</button></span>
      <span class="tw-dur">${tmDur(e.min)}</span></div>`;
  }
  // a main session with its continuations on one day: a header with the title, how many sessions and their total,
  // then each session as a slim line (from – to, its own note only when it differs, its time); the running one last
  function tmGroupRow(m, segs, live, since, noT) {
    const f = folder(logFolder(m)), tags = (m.tags || []).map(t => "#" + esc(t)).join(" "), on = D.timer.running && !!D.timer.entry && tmRoot(D.timer.entry) === m.id;
    const starts = segs.map(e => e.start).filter(s => s != null).concat(live ? [tmLiveStart()] : []), n = segs.length + (live ? 1 : 0);
    return `<div class="tw-row tw-gh${on ? " is-run" : ""}" data-a="tm-open:${m.id}">${noT ? "" : `<span class="tw-t">${starts.length ? fmtT(Math.min(...starts)) : ""}</span>`}<span class="tw-w"><span class="tw-tt">${esc(tmWhat(m))}</span><span class="tw-n" title="${n} sessions">${n}</span>${tmSince(since)}</span>
      <span class="tw-m">${f ? folderIcon(f, 12) + `<span>${esc(f.name)}</span>` : ""}${tags ? `<span class="tw-tags">${tags}</span>` : ""}</span>
      <span class="tw-tools"><button class="ib sm tw-play${on ? " on" : ""}" data-a="${on ? "timer" : "tm-cont:" + m.id}" title="${on ? "Stop" : "Continue tracking"}" aria-label="${on ? "Stop" : "Continue tracking"}">${ic(on ? "square" : "play", 12)}</button><button class="ib sm" data-a="tm-menu:${m.id}" title="More">${ic("ellipsis", 13)}</button></span>
      <span class="tw-dur">${tmDur(tmSum(segs))}</span></div>`;
  }
  function tmSegRow(e, title, noT) {
    const own = tmWhat(e) !== title ? `<span class="tw-sn">${esc(tmWhat(e))}</span>` : "", span = e.start != null ? fmtT(e.start) + " – " + fmtT(Math.round(e.start + e.min) % 1440) : "No time";
    return `<div class="tw-row tw-seg" data-a="tm-open:${e.id}">${noT ? "" : '<span class="tw-t"></span>'}<span class="tw-w"><span class="tw-span">${span}</span>${own}</span><span class="tw-m"></span>
      <span class="tw-tools"><button class="ib sm" data-a="tm-menu:${e.id}" title="More">${ic("ellipsis", 13)}</button></span><span class="tw-dur">${tmDur(e.min)}</span></div>`;
  }
  const tmLiveSeg = noT => `<div class="tw-row tw-seg is-on is-live">${noT ? "" : '<span class="tw-t"></span>'}<span class="tw-w"><span class="tw-span">${fmtT(tmLiveStart())} – now</span></span><span class="tw-m"></span><span class="tw-tools"></span><span class="tw-dur" data-tm-up>${fmtClock(tmElapsed())}</span></div>`;
  // the running timer as a session line on its day, when it is not growing a session of that day
  function tmLiveRow(noT, since) {
    const T = D.timer, t = todo(T.todo), src = T.entry && D.timeLog.find(x => x.id === T.entry), f = folder(T.folder || (t && t.folder)), { note, tags } = tmSplit(T.note);
    const what = note || (t && t.text) || (T.deck && (D.decks.find(k => k.id === T.deck) || {}).name) || (src ? tmWhat(src) : "") || "Tracked time";
    return `<div class="tw-row is-on is-live">${noT ? "" : `<span class="tw-t">${fmtT(tmLiveStart())}</span>`}<span class="tw-w"><span class="tw-tt">${esc(what)}</span>${tmSince(since)}</span>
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
    const liveMain = D.timer.running && D.timer.entry ? tmRoot(D.timer.entry) : null;
    const groups = dates.map((d, i) => [d, i]).reverse().filter(([d, i]) => per[i] || d === ghost).map(([d, i]) => { const es = list.filter(e => e.date === d).sort((a, b) => (b.start ?? -1) - (a.start ?? -1));
      // a chain per main session (the main session when it is of this day, its continuations of this day, the running one);
      // one session alone is a plain line, more are a group; chains newest first
      const chains = new Map(), chain = m => chains.get(m.id) || (chains.set(m.id, { m, ref: m.date !== d, subs: [], live: false }), chains.get(m.id));
      es.forEach(e => { const m = e.parent && D.timeLog.find(x => x.id === e.parent); if (m) chain(m).subs.push(e); else chain(e); });
      const lm = d === ghost && liveMain && D.timeLog.find(x => x.id === liveMain); if (lm) chain(lm).live = true;
      const lt = tmLiveStart();
      const key = c => c.ref ? Math.min(...c.subs.map(e => e.start ?? 0), c.live ? lt : 1440) : c.m.start ?? -1;
      const rows = [...chains.values()].sort((a, b) => key(b) - key(a)).map(c => {
        const segs = (c.ref ? [] : [c.m]).concat(c.subs.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))), since = c.ref ? c.m : null;
        if (segs.length + (c.live ? 1 : 0) < 2) return segs.length ? tmEntryRow(segs[0], noT, since) : tmLiveRow(noT, since);
        return `<div class="tw-grp">${tmGroupRow(c.m, segs, c.live, since, noT)}${segs.map(e => tmSegRow(e, tmWhat(c.m), noT)).join("")}${c.live ? tmLiveSeg(noT) : ""}</div>`;
      }).join("");
      const liveIn = !!lm;
      return `<section class="tw-day" id="tw-${d}"><div class="tw-dh">${label(d, i)}<span class="spacer"></span><button class="ib sm tw-add" data-a="tm-add:${d}" title="Add time on ${fmtShort(d)}">${ic("plus", 13)}</button><span class="tw-dur">${tmDur(per[i])}</span></div>${d === ghost && !liveIn ? tmLiveRow(noT) : ""}${rows}</section>`; }).join("");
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
    const bar = `<div class="ibx-card tm-bar${T.running ? " on" : ""}">${tagField(`<input id="tm-q" class="tm-q" placeholder="${T.running && T.entry && !T.note ? esc(tmWhat(D.timeLog.find(x => x.id === T.entry) || {})) : "What are you working on? Add #tags"}" value="${esc(T.note)}" autocomplete="off" aria-label="What are you working on?">`, T.note, "tm-qf")}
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
      const tile = x => { const n = x.cards.filter(cardLive).length, f = x.folder && folder(x.folder);
        return `<button class="bd-tile" data-a="go:plan/boards/${x.id}" data-bmenu="${x.id}" data-drag="board:${x.id}" draggable="true"><span class="bd-tile-h">${ic("square-kanban", 16, "var(--text-secondary)")}<b>${esc(x.name || "Untitled board")}</b></span>
          <span class="bd-tile-cols">${x.cols.map(c => `<span>${esc(c.name)}<i>${x.cards.filter(k => k.col === c.id && cardLive(k)).length}</i></span>`).join("")}</span>
          <span class="ibx-s bd-tile-s">${n} ${n === 1 ? "card" : "cards"}${f ? `<span class="bd-tile-f">${folderIcon(f, 12)}${esc(f.name)}</span>` : ""}</span></button>`; };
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
      actions: `${boardFolderBtn(b)}<button class="btn sm" data-a="bcol-add:${b.id}">${ic("plus", 13)}Column</button><button class="ib" data-a="board-menu:${b.id}" title="More">${ic("ellipsis")}</button>` }) +
      `<div class="scroll bd-scroll"><div class="bd">${b.cols.map(col).join("")}<button class="bd-newcol" data-a="bcol-add:${b.id}">${ic("plus", 14)}Add column</button></div></div>`;
  }
  // the folder a board sits in; what is made on the board starts there (what is added from elsewhere keeps its own)
  const boardFolder = b => b && b.folder && folder(b.folder) ? b.folder : null;
  const boardFolderBtn = b => { const f = folder(boardFolder(b));
    return `<button class="btn sm bd-fold${f ? "" : " is-none"}" data-a="board-folder:${b.id}" title="Folder · what you make on this board starts in it">${f ? folderIcon(f, 13) + `<span>${esc(f.name)}</span>` : ic("folder", 13) + "<span>No folder</span>"}${ic("chevron-down", 12)}</button>`; };
  const boardFolderPick = (el, b) => folderPicker(el, b.folder || null, fid => moveItem("board", b.id, fid));
  // "+" on a column: something new right on the board, a text card, or what already exists in this space
  function boardAddMenu(el, b, cid) {
    const bf = boardFolder(b), at = { b: b.id, c: cid }, mk = t => () => openCreate({ t, board: at, folder: bf, fromBoard: bf });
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
      { icon: "folder-input", label: "Move to folder…", run: () => boardFolderPick(el, b) },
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
    return t => (!F.prio.length || F.prio.includes(t.prio || 0)) && inFolder(t) && dueOk(t) && (!q || (t.text + " " + (t.tags || []).map(n => "#" + n).join(" ")).toLowerCase().includes(q));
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
    const row = t => { const pr = prio(t.prio); return `<div class="todo${t.done ? " done" : ""}${selRow(t.id)}" data-a="todo-edit:${t.id}" data-drag="todo:${t.id}" draggable="true"><button class="todo-ck" data-a="todo:${t.id}" role="checkbox" aria-checked="${!!t.done}" title="${t.done ? "Mark as open" : "Mark as done"}">${t.done ? ic("check", 12) : ""}</button><span class="todo-t" data-tt="${t.id}">${esc(t.text)}</span>${(t.tags || []).length ? `<span class="todo-tags">${tagDots(t.tags)}</span>` : ""}${pr.id ? `<span class="todo-pr" title="${pr.name}">${ic(pr.icon, 13, pr.color)}</span>` : ""}${t.due ? `<span class="mono" style="color:${!t.done && dayDiff(t.due) < 0 ? "var(--danger)" : "var(--text-tertiary)"}">${t.due}</span>` : ""}<button class="ib sm todo-x" data-a="imenu:todo|${t.id}" title="More">${ic("ellipsis", 13)}</button></div>`; };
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
  const fxArrive = key => { const el = document.querySelector(`.fx [data-fsel="${key}"]`); if (el) el.classList.add("is-arrived"); };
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
    else if (page === "tags") body = tagSettings();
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
  D.studyPrefs = D.studyPrefs || { typeOut: false }; // learning: with "Type out" on the app checks answers itself
  D.srPrefs = D.srPrefs || { method: "phase6" }; // spaced repetition: how you rate a card, right or wrong (Phase 6) or in 4 levels (like Anki)
  const tmIn = (from, to) => D.timeLog.filter(e => e.date >= from && e.date <= to);
  const tmSum = list => list.reduce((s, e) => s + e.min, 0);
  const logFolder = e => "folder" in e ? e.folder || null : e.todo ? (todo(e.todo) || {}).folder || null : e.deck ? (D.decks.find(k => k.id === e.deck) || {}).folder || null : null;
  // a finished session: well known (80%+) doubles the gap to the next review, otherwise it is due again tomorrow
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
  const evIcon = ev => ev.deck ? (ev.deck === SR_ID ? "repeat" : "gallery-vertical-end") : ev.todo ? ((todo(ev.todo) || {}).done ? "circle-check" : "circle") : ev.type === "focus" ? "headphones" : "";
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
  const eventsFor = (from, to) => { const out = D.events.filter(deckEvShown); for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) out.push(...holidays(y)); return out; };

  // start days of an event's occurrences that overlap [from, to] (ISO, inclusive)
  // the nth weekday wd of the month m0 (its first day); nth 5 is the last one
  const nthDay = (m0, wd, nth) => { const y = m0.getFullYear(), m = m0.getMonth(), first = (wd - m0.getDay() + 7) % 7 + 1, len = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, nth >= 5 ? first + 7 * Math.floor((len - first) / 7) : first + 7 * (nth - 1)); };
  const NTH = ["first", "second", "third", "fourth", "last"];
  const andList = a => a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a[0] || "";
  const wkOrder = days => days.slice().sort((a, b) => (a - CP().weekStart + 7) % 7 - (b - CP().weekStart + 7) % 7); // in the order of the week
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
    } else if (r.days && r.days.length) { // monthly / yearly on weekdays, in the same week of the month as the first day (the 2nd Thursday …; a 5th is the last)
      const nth = Math.ceil(start.getDate() / 7), step = r.freq === "yearly" ? 12 * iv : iv;
      outer: for (let k = 0; ; k += step) {
        const m0 = new Date(start.getFullYear(), start.getMonth() + k, 1); if (m0 > lim) break;
        for (const d of r.days.map(wd => nthDay(m0, wd, nth)).sort((a, b) => a - b)) { if (d < start) continue; if (d > lim || !push(d)) break outer; }
      }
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
    const d = fromIso(date), iv = r.interval || 1, wd = r.days && r.days.length, days = wkOrder(wd ? r.days : [d.getDay()]), names = andList(days.map(k => DAYS_LONG[k]));
    const nth = NTH[Math.min(5, Math.ceil(d.getDate() / 7)) - 1];
    let s = iv === 1 ? { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Annually" }[r.freq] : `Every ${iv} ${{ daily: "days", weekly: "weeks", monthly: "months", yearly: "years" }[r.freq]}`;
    if (r.freq === "weekly") s = days.length === 7 ? (iv === 1 ? "Daily" : s + " on every day") : s + (days.slice().sort().join() === "1,2,3,4,5" ? " on weekdays" : " on " + names);
    if (r.freq === "monthly") s += wd ? ` on the ${nth} ${names}` : " on day " + d.getDate();
    if (r.freq === "yearly") s += wd ? ` on the ${nth} ${names} of ${MONTHS_LONG[d.getMonth()]}` : ` on ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}`;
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
      ${ev.deck ? row(ev.deck === SR_ID ? "repeat" : "gallery-vertical-end", `<div>${ev.deck === SR_ID ? "Time for spaced repetition" : "Time to learn this deck"}</div><div class="cp-foot cp-left"><button class="btn sm primary" data-a="plan-learn:${ev.deck}">${ic("play", 13)}Learn now</button></div>`) : ""}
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
    if (r.freq !== "weekly") return r.days && r.days.length ? "custom" : r.freq;
    const days = (r.days && r.days.length ? r.days : [fromIso(date).getDay()]).slice().sort();
    return days.join() === "1,2,3,4,5" ? "weekdays" : days.length === 1 && days[0] === fromIso(date).getDay() ? "weekly" : "custom";
  }
  function setRep(v) {
    const d = S.cal.ed.d, dow = fromIso(d.date).getDay();
    S.cal.custom = v === "custom";
    d.rrule = { none: undefined, daily: { freq: "daily", interval: 1 }, weekly: { freq: "weekly", interval: 1, days: [dow] }, weekdays: { freq: "weekly", interval: 1, days: [1, 2, 3, 4, 5] }, monthly: { freq: "monthly", interval: 1 }, yearly: { freq: "yearly", interval: 1 }, custom: repCustom(d.rrule, dow) }[v];
  }
  function repCustom(r, dow) { // a repeat as the custom one sees it: weekdays, then weekly, monthly or yearly
    const b = r ? JSON.parse(JSON.stringify(r)) : { freq: "weekly", interval: 1 };
    if (b.freq === "daily" && (b.interval || 1) === 1) Object.assign(b, { freq: "weekly", days: [0, 1, 2, 3, 4, 5, 6] });
    if (b.freq !== "daily" && !(b.days && b.days.length)) b.days = [dow];
    return b;
  }
  function editorHtml() {
    const d = S.cal.ed.d, isNew = !D.events.some(e => e.id === d.id), c = calOf(d.cal) || {}, day = fromIso(d.date), r = d.rrule;
    const repVal = S.cal.custom && r ? "custom" : repKey(r, d.date);
    const repOpts = [["none", "Does not repeat"], ["daily", "Daily"], ["weekly", "Weekly on " + DAYS_LONG[day.getDay()]], ["weekdays", "Every weekday (Monday to Friday)"], ["monthly", "Monthly on day " + day.getDate()], ["yearly", `Annually on ${day.getDate()} ${MONTHS_LONG[day.getMonth()]}`], ["custom", "Custom…"]];
    const ends = !r ? "never" : r.until ? "on" : r.count ? "after" : "never";
    // custom: the weekdays first, then whether that is every week, month or year (a month or year: that week of it, e.g. the 2nd Thursday)
    const iv = r ? r.interval || 1 : 1, onDays = !r ? [] : r.freq === "daily" ? [0, 1, 2, 3, 4, 5, 6] : r.days && r.days.length ? r.days : [day.getDay()];
    const custom = repVal === "custom" ? `<div class="ce-custom">
        <div class="ce-cr"><span class="ce-cl">On</span><div class="ce-wds" role="group" aria-label="Weekdays">${[0, 1, 2, 3, 4, 5, 6].map(i => (CP().weekStart + i) % 7).map(k => `<button class="${onDays.includes(k) ? "on" : ""}" data-a="ce-wd:${k}" title="${DAYS_LONG[k]}" aria-pressed="${onDays.includes(k)}">${DAYS_LONG[k].slice(0, 2)}</button>`).join("")}</div></div>
        <div class="ce-cr"><span class="ce-cl">Every</span><input class="input ce-num" id="ce-iv" type="number" min="1" value="${iv}" aria-label="How many"><div class="seg">${[["weekly", "week"], ["monthly", "month"], ["yearly", "year"]].map(([f, l]) => `<button class="${r.freq === f ? "on" : ""}" data-a="ce-rf:${f}">${l}${iv > 1 ? "s" : ""}</button>`).join("")}</div></div>
        <div class="ce-rhint">${ic("repeat", 13)}<span>${esc(repText(r, d.date))}</span></div>
        <div class="ce-cr ce-ends"><span class="ce-cl">Ends</span><div class="seg">${[["never", "Never"], ["on", "On"], ["after", "After"]].map(([k, l]) => `<button class="${ends === k ? "on" : ""}" data-a="ce-ends:${k}">${l}</button>`).join("")}</div>
        ${ends === "on" ? `<input class="input ce-date" id="ce-until" type="date" value="${r.until}">` : ends === "after" ? `<input class="input ce-num" id="ce-count" type="number" min="1" value="${r.count}"><span>occurrences</span>` : ""}</div></div>` : "";
    const clash = overlaps(d), busyGuest = name => overlaps(d, o => o.ev.org === name || (o.ev.guests || []).some(g => g.name === name)).length > 0;
    const guests = d.guests.map(g => `<span class="chip ce-guest"${busyGuest(g.name) ? ' title="Busy at this time"' : ""}>${av(g.name, 16)}${esc(g.name)}${busyGuest(g.name) ? '<i class="ce-busy"></i>' : ""}<span class="ce-x" data-a="ce-guest-x:${esc(g.name)}" title="Remove">${ic("x", 11)}</span></span>`).join("");
    const rems = (d.reminders || []).map((m, i) => `<div class="ce-rem"><select class="input ce-sel" data-rem="${i}">${REM_OPTS.concat(REM_OPTS.includes(m) ? [] : [m]).map(v => `<option value="${v}"${v === m ? " selected" : ""}>${remText(v)}</option>`).join("")}</select><button class="ib sm" data-a="ce-rem-x:${i}" title="Remove notification">${ic("x", 13)}</button></div>`).join("");
    const field = (icon, body) => `<div class="ce-f">${ic(icon, 16, "var(--text-tertiary)")}<div class="ce-fb">${body}</div></div>`;
    const seg = (act, cur, opts) => `<div class="seg">${opts.map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-a="${act}:${k}">${l}</button>`).join("")}</div>`;
    return `<div class="dialog cal-ed" role="dialog" aria-modal="true">
      <div class="dh"><span class="pill-crumb">${d.deck ? ic("gallery-vertical-end", 13) + "Flashcards" : ic("calendar", 13) + "Calendar"}</span><span class="crumb-sep">›</span><span style="font:var(--type-ui);font-weight:600">${d.deck ? (isNew ? "Schedule" : "Edit schedule") : d.type === "task" ? "New task" : isNew ? "New event" : "Edit event"}</span><span style="flex:1"></span><button class="ib" data-a="close" title="Close  Esc">${ic("x")}</button></div>
      <div class="db">
        <input class="big" id="ce-title" placeholder="${d.type === "task" ? "Add a ToDo" : "Add title"}" value="${esc(d.title || "")}" autocomplete="off"${d.deck ? " readonly" : ""}>${d.deck === SR_ID ? srHelpHtml() : ""}
        ${d.deck ? "" : `<div class="ce-types">${seg("ce-type", d.type || "event", CQ_TYPES)}</div>`}
        ${field("clock", `<div class="ce-when"><input class="input ce-date" id="ce-date" type="date" value="${d.date}">${d.allDay ? "" : `<input class="input ce-time" id="ce-start" type="time" step="900" value="${minToInput(d.start)}"><span>–</span>${d.endDate ? `<input class="input ce-date" id="ce-enddate" type="date" value="${d.endDate}">` : ""}<input class="input ce-time" id="ce-end" type="time" step="900" value="${minToInput(d.end)}">`}${d.allDay ? `<span>–</span><input class="input ce-date" id="ce-enddate" type="date" value="${d.endDate || d.date}">` : ""}</div>
          <div class="ce-when"><label class="ce-check"><button class="switch${d.allDay ? " on" : ""}" data-a="ce-allday" role="switch" aria-checked="${!!d.allDay}"></button>All day</label>${d.allDay ? "" : `<label class="ce-check"><button class="switch${d.endDate ? " on" : ""}" data-a="ce-multi" role="switch" aria-checked="${!!d.endDate}"></button>Ends another day</label>`}<span class="mono ce-tz">GMT${tzLabel()}</span></div>
          ${clash.length ? `<div class="ce-hint">${ic("circle-alert", 13)}Overlaps with ${clash.map(o => `${evTitle(o.ev)} (${fmtT(o.ev.start)})`).join(", ")}</div>` : ""}
          <select class="input ce-sel" id="ce-rep">${repOpts.map(([k, l]) => `<option value="${k}"${repVal === k ? " selected" : ""}>${l}</option>`).join("")}</select>${custom}`)}
        ${d.deck ? "" : field("users", `<div class="ce-guests">${guests}<input class="input ce-gin" id="ce-guest" placeholder="Add guests — name or email, then Enter" autocomplete="off"></div>`)}
        ${d.deck ? "" : field("video", d.meet ? `<span class="chip">${ic("video", 13)}<span class="mono">${esc(d.meet)}</span><span class="ce-x" data-a="ce-meet-x" title="Remove">${ic("x", 11)}</span></span>` : `<button class="btn sm" data-a="ce-meet">${ic("video", 13)}Add Chameleon Meet video conferencing</button>`)}
        ${d.deck ? "" : field("map-pin", `<input class="input ce-wide" id="ce-loc" placeholder="Add location" value="${esc(d.loc || "")}" autocomplete="off">`)}
        ${field("bell", `${rems}<button class="btn sm ghost" data-a="ce-rem-add">${ic("plus", 13)}Add notification</button>`)}
        ${field("calendar", `<div class="ce-row"><button class="chip" data-a="ce-cal"><i class="cal-dot" style="--c:${calCol(c)}"></i>${esc(c.name || "Calendar")}${ic("chevron-down", 12)}</button>
          <div class="ce-colors"><button class="fd-color${!d.color ? " on" : ""}" data-a="ce-color:none" title="Calendar colour" style="background:${calCol(c)}"></button><span class="ce-csep"></span>${Object.keys(CAL_COLORS).map(k => `<button class="fd-color${d.color === k ? " on" : ""}" data-a="ce-color:${k}" title="${CAL_COLOR_NAMES[k]}" style="background:${CAL_COLORS[k]}"></button>`).join("")}</div></div>`)}
        ${d.deck ? "" : field("folder", folderField(d.folder, "ce-folder"))}
        ${d.deck ? "" : field("tag", tagChip("ce-tags", d.tags || []))}
        ${d.deck ? "" : field("briefcase", `<div class="ce-row">${seg("ce-busy", d.busy || "busy", [["busy", "Busy"], ["free", "Free"]])}<select class="input ce-sel" id="ce-vis">${[["default", "Default visibility"], ["public", "Public"], ["private", "Private"]].map(([k, l]) => `<option value="${k}"${(d.vis || "default") === k ? " selected" : ""}>${l}</option>`).join("")}</select></div>`)}
        ${field("align-left", `<textarea id="ce-desc" class="ce-desc" placeholder="Add description">${esc(d.desc || "")}</textarea>`)}
      </div>
      <div class="df">${isNew ? "" : `<button class="btn danger-btn" data-a="ce-del">${ic("trash-2", 14)}${d.deck ? "Remove from calendar" : "Delete"}</button>`}<span style="flex:1"></span><button class="btn" data-a="close">Cancel</button><button class="btn primary" data-a="ce-save">Save</button></div></div>`;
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
  function redrawEd(kept) { // kept: the draft was just changed in code, so the fields must not overwrite it
    if (!kept) syncEd(); if (!layer || !layer.querySelector(".cal-ed")) return;
    const st = layer.querySelector(".db").scrollTop; layer.innerHTML = editorHtml(); layer.firstElementChild.style.animation = "none"; layer.querySelector(".db").scrollTop = st;
  }
  function addGuest(name) {
    const d = S.cal.ed.d; name = name.trim(); if (!name || name === D.me || d.guests.some(g => g.name.toLowerCase() === name.toLowerCase())) return;
    d.guests.push({ name }); if (!D.people[name]) D.people[name] = "var(--gray-6)"; redrawEd(); const i = layer.querySelector("#ce-guest"); i && i.focus();
  }
  function saveEd() {
    syncEd(); const { d, occ } = S.cal.ed;
    if (!d.deck) { S.cal.folder = d.folder || null; store.set("calFolder", S.cal.folder); } // a deck's time leaves the calendar's folder as it is
    if (d.deck === SR_ID && D.srPrefs) delete D.srPrefs.noPlan;
    let taskSnap = null;
    if (d.type === "task") {
      if (d.allDay) { closeLayer(); openTodoDialog({ due: fmtDay(fromIso(d.date)), folder: d.folder || null, name: d.title || "" }); return; }
      // a task at a time: the ToDo plus its time block, which keeps it out of the all-day row
      taskSnap = calSnap(); d.title = (d.title || "").trim() || "Untitled ToDo";
      const t = { id: uid("t"), text: d.title, due: fmtDay(fromIso(d.date)), prio: 0, folder: d.folder || null };
      if (!d.endDate && d.end > d.start) t.dur = d.end - d.start;
      if ((d.tags || []).length) t.tags = d.tags.slice();
      D.todos.unshift(t); delete d.type; delete d.folder; delete d.tags; d.todo = t.id; // the folder and tags sit on the ToDo only
      if (t.folder) revealFolder(t.folder);
    }
    if (d.allDay) { delete d.start; delete d.end; if (d.endDate === d.date) delete d.endDate; }
    else { if (d.endDate === d.date) delete d.endDate; if (!d.endDate && d.end <= d.start) d.end = Math.min(1440, d.start + CP().duration); }
    d.title = (d.title || "").trim(); ["loc", "desc", "folder"].forEach(k => { if (!(d[k] || "").trim()) delete d[k]; });
    if (d.folder) revealFolder(d.folder);
    if (d.vis === "default") delete d.vis; if (d.type === "event") delete d.type; if (d.busy === "busy") delete d.busy;
    const rr = d.rrule; if (rr) { // all seven days every week is daily
      if (rr.freq === "weekly" && (rr.interval || 1) === 1 && rr.days && rr.days.length === 7 && !rr.count && !rr.until) { rr.freq = "daily"; delete rr.days; }
      if (rr.freq === "daily") delete rr.days; else if (rr.days) rr.days.sort(); }
    const orig = D.events.find(e => e.id === d.id);
    if (!orig) { const snap = taskSnap || calSnap(); D.events.push(d); return finishEd(d.deck ? "Scheduled" : taskSnap ? "ToDo planned" : "Event saved", snap); }
    if (orig.rrule && occ) return askScope("Edit recurring event", scope => applyEdit(orig, occ.split("@")[1], d, scope));
    const snap = taskSnap || calSnap(); Object.keys(orig).forEach(k => delete orig[k]); Object.assign(orig, d); finishEd(d.deck ? "Schedule saved" : taskSnap ? "ToDo planned" : "Event saved", snap);
  }
  function finishEd(text, snap) { S.cal.ed = null; closeLayer(); render(); undoToast(text, snap); }
  // apply a changed occurrence `d` of the series `ev` to this occurrence, this and the following ones, or the whole series
  function applyEdit(ev, occDate, d, scope) {
    const snap = calSnap();
    if (scope === "all" || (scope === "following" && occDate === ev.date)) {
      const shift = isoDiff(occDate, d.date), span = d.endDate ? isoDiff(d.date, d.endDate) : 0, start = addIso(ev.date, shift);
      if (shift && d.rrule && d.rrule.freq !== "daily" && d.rrule.days && d.rrule.days.length === 1) d.rrule.days = [fromIso(d.date).getDay()];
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
      if (r) L.push("RRULE:" + [`FREQ=${r.freq.toUpperCase()}`, r.interval > 1 ? "INTERVAL=" + r.interval : "", r.days && r.days.length ? "BYDAY=" + r.days.map(k => (r.freq === "weekly" ? "" : Math.ceil(fromIso(ev.date).getDate() / 7) >= 5 ? "-1" : Math.ceil(fromIso(ev.date).getDate() / 7)) + ICS_DAYS[k]).join(",") : "", r.freq === "yearly" && r.days && r.days.length ? "BYMONTH=" + (fromIso(ev.date).getMonth() + 1) : "", r.count ? "COUNT=" + r.count : "", r.until ? `UNTIL=${icsD(r.until)}T235959` : ""].filter(Boolean).join(";"));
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
        if (["daily", "weekly", "monthly", "yearly"].includes(fr)) cur.rrule = { freq: fr, interval: +p.INTERVAL || 1, days: fr !== "daily" && p.BYDAY ? p.BYDAY.split(",").map(x => ICS_DAYS.indexOf(x.slice(-2))).filter(x => x >= 0) : undefined, count: +p.COUNT || undefined, until: p.UNTIL ? (dt(p.UNTIL) || {}).date : undefined };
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
  // a folder box's search: the lists follow each letter, the field keeps its caret; Esc, the ✕ or a click anywhere outside the field closes it
  document.addEventListener("input", e => {
    const k = e.target.dataset && e.target.dataset.fxq; if (k == null) return;
    const pos = e.target.selectionStart; S.fxQ[k] = e.target.value; render();
    const q = document.querySelector(`[data-fxq="${k}"]`); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
  });
  document.addEventListener("pointerdown", e => {
    if (!S.fxQOpen.size) return;
    [...S.fxQOpen].forEach(k => { const f = document.querySelector(`[data-fxq="${k}"]`), q = f && f.closest(".fx-q"); if (!q || !q.contains(e.target)) A["fx-q"](k); });
  }, true);
  document.addEventListener("keydown", e => { const k = e.target.dataset && e.target.dataset.fxq; if (k == null || e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); A["fx-q"](k); }, true);
  document.addEventListener("input", e => { // filtering the decks: the list follows each letter, the field keeps its caret
    if (e.target.id !== "fc-q") return;
    const pos = e.target.selectionStart; S.fcQ = e.target.value; render();
    const q = document.getElementById("fc-q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
  });
  document.addEventListener("keydown", e => { if (e.target.id === "fc-q" && e.key === "Escape" && S.fcQ) { e.preventDefault(); e.stopPropagation(); A["fc-q-clear"](); } });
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
    else if (ed && (id === "ce-end" || id === "ce-enddate" || id === "ce-iv")) redrawEd();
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
    "cal-create": (v, el) => openMenu(el, [{ icon: "calendar-plus", label: "Event", kbd: [MOD, "C"], run: () => openCreate({ t: "event", date: S.cal.date, folder: S.cal.folder || null }) }, { icon: "headphones", label: "Focus time", run: () => openNew("focus") }, { icon: "circle", label: "Task (ToDo)", run: () => openNew("task") }]),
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
    "cal-undo": (v, el) => { if (!calUndo) return; nbFlush(); const u = JSON.parse(calUndo); if (u.fcNew) { if (S.fcNew) Object.assign(S.fcNew, u.fcNew); delete u.fcNew; } Object.assign(D, u); calUndo = null; el.closest(".toast").remove(); closeCalPop(true); render(); toast("Undone"); },
    "cal-scope": () => { const v = layer.querySelector("input[name=scope]:checked").value, cb = S.cal.scopeCb; S.cal.scopeCb = null; closeLayer(); if (cb) cb(v); },
    "cq-type": (v) => { S.cal.ghost.type = v; redrawQuick(); },
    "cq-folder": (v, el) => folderPicker(el, S.cal.ghost.folder || null, fid => { S.cal.ghost.folder = fid; redrawQuick(); }),
    "cq-cal": (v, el) => openMenu(el, D.calendars.filter(c => !c.readonly).map(c => ({ lead: `<span style="width:15px;display:grid;place-items:center"><i class="cal-dot" style="--c:${calCol(c)}"></i></span>`, label: c.name, check: S.cal.ghost.cal === c.id, run: () => { S.cal.ghost.cal = c.id; redrawQuick(); } }))),
    "cq-save": () => saveQuick(),
    "cq-more": () => { const g = S.cal.ghost, title = calPop.querySelector("#cq-title").value.trim(); openEditor(null, newEvent(g, title)); },
    "ce-save": () => saveEd(),
    "ce-del": () => { const { d, occ } = S.cal.ed;
      if (d.deck && !occ) { const snap = calSnap(); D.events = D.events.filter(e => e.id !== d.id && e.of !== d.id); if (d.deck === SR_ID) D.srPrefs = Object.assign(D.srPrefs || {}, { noPlan: true }); S.cal.ed = null; closeLayer(); render(); return undoToast("Removed from the calendar", snap); } // a deck's time goes as a whole
      delOcc(occ || d.id + "@" + d.date); },
    "ce-type": (v) => { syncEd(); const d = S.cal.ed.d; d.type = v; if (v === "focus" && !d.title) d.title = "Focus time"; redrawEd(); },
    "ce-allday": () => { syncEd(); const d = S.cal.ed.d; d.allDay = !d.allDay; delete d.endDate; if (!d.allDay && d.start == null) { d.start = 540; d.end = 540 + CP().duration; } redrawEd(); },
    "ce-multi": () => { syncEd(); const d = S.cal.ed.d; if (d.endDate) delete d.endDate; else d.endDate = addIso(d.date, 1); redrawEd(); },
    "ce-wd": (v) => { syncEd(); const d = S.cal.ed.d, r = d.rrule, k = +v; if (!r) return; // a weekday on or off; one always stays on
      if (r.freq === "daily") Object.assign(r, { freq: "weekly", interval: 1, days: [0, 1, 2, 3, 4, 5, 6] });
      const days = r.days && r.days.length ? r.days : [fromIso(d.date).getDay()];
      r.days = days.includes(k) ? (days.length > 1 ? days.filter(x => x !== k) : days) : days.concat(k).sort(); S.cal.custom = true; redrawEd(); },
    "ce-rf": (v) => { syncEd(); const d = S.cal.ed.d, r = d.rrule; if (!r || !["weekly", "monthly", "yearly"].includes(v)) return; // every week, month or year
      if (r.freq === "daily") { r.days = [0, 1, 2, 3, 4, 5, 6]; r.interval = 1; } if (!(r.days && r.days.length)) r.days = [fromIso(d.date).getDay()];
      r.freq = v; S.cal.custom = true; redrawEd(); },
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
    "ce-tags": (v, el) => { syncEd(); tagPicker(el, S.cal.ed.d.tags || [], tags => { tagsSet(S.cal.ed.d, tags); redrawEd(); }); },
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
    nbFlush(); // the note being written is saved before the page is drawn again
    spaceSync(); syncDone(); learnSync(); deckEvSync();
    document.documentElement.setAttribute("data-theme", S.theme);
    if (!D.boards) { initBoards(); spaceSync(); }
    const rm = routeMod(S.route); if (rm && S.space && !modOn(S.space, rm)) S.route = "pin/inbox";
    // Start is a page of its own over the full width: no rail, no sidebar; settings and every page in a space have both
    const parts = S.route.split("/"), focus = parts[0] === "wiki" && parts[1] === "flashcards" && parts[3] === "new" && D.decks.some(k => k.id === parts[2]), start = !S.space && parts[0] !== "settings", prod = parts[0] === "settings" ? "settings" : start ? "start" : areaNow();
    const view = { start: viewStart, pin: viewPinned, folder: p => viewFolder(p[1]), plan: viewPlan, work: viewWork, wiki: viewWiki, files: viewFiles, ai: viewAI, settings: viewSettings }[parts[0]] || viewWork;
    const scrollEl = root.querySelector(".content .scroll"), keep = scrollEl ? scrollEl.scrollTop : 0, keepL = scrollEl ? scrollEl.scrollLeft : 0, sameRoute = root.dataset.route === S.route;
    const oldSb = root.querySelector(".sidebar"), sbKeep = oldSb && oldSb.dataset.prod === prod ? oldSb.scrollTop : 0;
    const folds = {}; root.querySelectorAll("[data-fold]").forEach(el => folds[el.dataset.fold] = el.classList.contains("open") || el.classList.contains("closed"));
    root.innerHTML = scoped(() => `<div class="app${start || focus ? " no-rail" : ""}${focus ? " is-focus" : ""}${S.asst.open ? " with-asst" : ""}">${focus ? "" : topbar(start)}${start || focus ? "" : rail(prod)}<div class="frame">${start || focus ? "" : `<aside class="sidebar${S.collapsed ? " collapsed" + (sbPeek ? " peek is-held" : "") : ""}" data-prod="${prod}">${prod === "settings" ? sidebarSettings() : sidebarArea(prod)}</aside>${S.collapsed ? "" : `<div class="sb-resize" title="Drag to resize · double-click for the default width" aria-hidden="true"></div>`}`}<main class="content">${view(parts)}</main>${panelHtml()}</div>${S.asst.open ? assistant() : ""}</div>`);
    root.dataset.route = S.route;
    root.querySelectorAll("[data-fold]").forEach(el => {
      const cls = el.classList.contains("tree") ? "open" : "closed", now = el.classList.contains(cls), was = folds[el.dataset.fold];
      if (was === undefined || was === now) return;
      el.classList.add("no-anim"); el.classList.toggle(cls, was); void el.offsetHeight; // start from the old state…
      el.classList.remove("no-anim"); el.classList.toggle(cls, now); // …and animate to the new one
    });
    if (sbKeep) root.querySelector(".sidebar").scrollTop = sbKeep;
    if (sameRoute) { const s = root.querySelector(".content .scroll"); if (s) { s.scrollTop = keep; s.scrollLeft = keepL; } }
    calAfterRender(); tlAfterRender(); ibxAfterRender(); nbAfterRender(); cvAfterRender(); fcAfterRender(); aiAfterRender();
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
    if (pg && !D.nav.pinned.includes(pg.k)) { S.curProd = pg.area; S.lastRoute[pg.area] = route.replace(/^(wiki\/flashcards\/[^/]+)\/new$/, "$1"); } // a pinned page keeps the area you are in; New cards opens only from its button, so coming back to Learn shows the deck
    if (pg && pg.kids && route !== pg.r) S.openFolders.add("x-" + pg.k); // a sub-page shows inside its page
    if (S.space && p !== "settings") S.spaceAt[S.space] = route;
    if (p === "folder") { revealFolder(route.split("/")[1]); if (route !== S.route) S.ftab = "list"; }
    // leaving Notes / Canvas collapses their sidebar branch (caret or a click on the row reopens it)
    let closed = false;
    PAGES.filter(x => x.kids).forEach(x => { const id = "x-" + x.k; if (S.openFolders.has(id) && !(route + "/").startsWith(x.r + "/")) { S.openFolders.delete(id); closed = true; } });
    if (closed) store.set("openFolders", [...S.openFolders]);
    if (route === "pin/calendar" && S.route !== route) S.cal.scroll = true;
    if (route !== S.route) { // Files: back and forward, and coming back out of a folder selects it
      if (fxRoute(route) && !S.fnav) { S.fback = fxRoute(S.route) ? S.fback.concat(S.route).slice(-50) : S.route ? [S.route] : []; S.ffwd = []; } // from another page: back leads there, nothing ahead
      if (route !== S.route) { S.fxQ = {}; S.fxQOpen.clear(); }
      S.fsel = fxRoute(S.route) && fxRoute(route) && S.route.startsWith("folder/") ? "folder:" + S.route.split("/")[1] : null;
      S.frename = null;
    }
    if (route !== S.route) S.panel = null;
    S.route = route; closeMenu(); closeCalPop(true); render();
    if (route.startsWith("ai/")) setTimeout(() => { const p = document.getElementById("prompt"); if (p) { p.focus(); p.setSelectionRange(p.value.length, p.value.length); } });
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
    menuEl.innerHTML = items.map((it, n) => it === "-" ? '<div class="msep"></div>' : it.head ? `<div class="mh label-mono">${esc(it.head)}</div>` : `<div class="mi" data-mi="${n}">${it.lead || (it.icon ? ic(it.icon, 15, it.color) : "")}<span>${esc(it.label)}</span>${it.toggle != null ? `<span class="switch sm${it.toggle ? " on" : ""}" role="switch" aria-checked="${!!it.toggle}"></span>` : it.check ? `<span class="ck">${ic("check", 14)}</span>` : it.kbd ? `<span style="margin-left:auto;display:flex;gap:3px">${kbd(it.kbd)}</span>` : ""}</div>`).join("");
    document.body.appendChild(menuEl);
    const r = anchor.getBoundingClientRect(), mw = menuEl.offsetWidth, mh = menuEl.offsetHeight;
    menuEl.style.left = Math.max(8, Math.min(r.left, innerWidth - mw - 8)) + "px";
    menuEl.style.top = (r.bottom + 4 + mh > innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + "px";
  }
  // tags for one element: find or create (Enter), tick on and off; the list stays open until a click outside or Esc
  function tagPicker(anchor, cur, onChange) {
    closeMenu();
    let sel = (cur || []).slice(), q = "", act = 0; // act: the line Enter picks (the first match; arrows move it)
    const m = menuEl = document.createElement("div"); menuItems = [];
    m.className = "menu tg-pick";
    m.innerHTML = `<label class="tg-pick-q">${ic("search", 13)}<input placeholder="Find or create a tag" autocomplete="off" spellcheck="false" aria-label="Find or create a tag"></label><div class="tg-pick-l"></div><div class="msep"></div><div class="mi" data-tg-manage="1">${ic("settings-2", 15)}<span>Manage tags…</span></div>`;
    const inp = m.querySelector("input"), list = m.querySelector(".tg-pick-l");
    const draw = () => {
      const k = tagKey(q).toLowerCase(), hits = D.tags.filter(t => !k || t.name.toLowerCase().includes(k)), exact = k && D.tags.some(t => t.name.toLowerCase() === k);
      list.innerHTML = hits.map(t => `<div class="mi" data-tg="${esc(t.name)}"><span class="tg-ld"><span class="dot" style="background:${t.color}"></span></span><span>${esc(t.name)}</span>${sel.includes(t.name) ? `<span class="ck">${ic("check", 14)}</span>` : ""}</div>`).join("")
        + (k && !exact ? `<div class="mi" data-tg-new="1">${ic("plus", 15)}<span>Create “${esc(tagKey(q))}”</span></div>` : "")
        + (!D.tags.length && !k ? `<div class="tg-pick-e">No tags yet. Type a name to make one.</div>` : "");
      mark();
    };
    const opts = () => [...list.querySelectorAll(".mi")];
    const mark = () => { const o = opts(); act = Math.max(0, Math.min(act, o.length - 1)); o.forEach((x, i) => x.classList.toggle("on", i === act)); if (o[act]) o[act].scrollIntoView({ block: "nearest" }); };
    const clear = () => { q = ""; inp.value = ""; act = 0; };
    const toggle = n => { sel = sel.includes(n) ? sel.filter(x => x !== n) : sel.concat(n); onChange(sel.slice()); draw(); inp.focus(); };
    const pick = () => { const k = tagKey(q); if (!k) return; const n = tagEnsure(k); clear(); sel.includes(n) ? (draw(), inp.focus()) : toggle(n); };
    m.addEventListener("click", e => { e.stopPropagation(); const r = e.target.closest("[data-tg],[data-tg-new],[data-tg-manage]"); if (!r) return;
      if (r.dataset.tgManage) { closeMenu(); closeLayer(); go("settings/tags"); return; }
      if (r.dataset.tgNew) pick(); else toggle(r.dataset.tg); });
    inp.addEventListener("input", () => { q = inp.value; act = 0; draw(); });
    inp.addEventListener("keydown", e => {
      const o = opts();
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && o.length) { e.preventDefault(); act = (act + (e.key === "ArrowDown" ? 1 : -1) + o.length) % o.length; mark(); }
      if (e.key !== "Enter") return; e.preventDefault(); e.stopPropagation();
      const x = o[act]; if (!x) return pick(); if (x.dataset.tgNew) return pick(); clear(); toggle(x.dataset.tg);
    });
    draw(); document.body.appendChild(m);
    const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - mw - 8)) + "px";
    m.style.top = (r.bottom + 4 + mh > innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + "px";
    inp.focus();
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
    const onBoard = S.route.match(/^plan\/boards\/([^/]+)/), bd = onBoard && board(onBoard[1]), bdf = !("board" in preset) && boardFolder(bd);
    const fid = "folder" in preset ? preset.folder || null : bdf || ctxFolder(), hour = Math.min(1380, Math.ceil((nowMin() + 1) / 60) * 60);
    S.draft = Object.assign({ t: ctxType(), name: "", tags: [], space: S.space || lastSpaceId(), due: null, dur: null, prio: 0, more: false, date: TODAY_ISO, start: minToInput(hour), evdur: CP().duration, body: "", color: "amber", conf: "idea", target: "", cards: "" }, preset, { folder: fid });
    if (fid && folder(fid)) S.draft.space = folder(fid).space || S.draft.space;
    if (bdf && fid === bdf) S.draft.fromBoard = bdf;
    const need = TYPE_MOD[S.draft.t]; // a type whose module is off here: on Start the first space that has it, else a ToDo
    if (!("board" in preset) && bd && bd.cols.length) S.draft.board = { b: bd.id, c: bd.cols[0].id }; // "New" on a board page puts it on that board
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
    if (d.t === "todo") return `<div class="nd-chips">${bchip}${chip("d-due", "calendar", d.due || "Due date", d.due)}${chip("d-dur", "timer", d.dur ? fmtDur(d.dur) : "Duration", d.dur)}${chip("d-prio", pr.icon, pr.id ? pr.name : "Priority", pr.id, pr.color)}${tagChip("d-tags", d.tags)}</div>`;
    if (d.t === "event") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<div class="nd-chips"><input class="input nd-in" id="nd-date" type="date" value="${d.date}" aria-label="Day"><input class="input nd-in" id="nd-start" type="time" step="300" value="${d.start}" aria-label="Start time">${chip("nd-evdur", "timer", fmtDur(d.evdur), true)}</div><p class="nd-note">Leave the time empty for an all-day event.</p>`;
    if (d.t === "note") { const lk = d.learn && d.learnDeck && D.decks.find(k => k.id === d.learnDeck), chips = bchip + (modOn(d.space, "learn") ? `<span class="chip nd-tg" data-a="nd-learn" role="switch" aria-checked="${!!d.learn}" title="Make the note a learn note: its == and === lines become flashcards">${ic("graduation-cap", 13)}Learn note<span class="switch sm${d.learn ? " on" : ""}"></span></span>` + (d.learn ? chip("nd-learn-deck", "gallery-vertical-end", lk ? esc(lk.name) : "New deck", true) : "") : "");
      return `${chips ? `<div class="nd-chips">${chips}</div>` : ""}<textarea id="nd-body" class="fd-desc nd-text" rows="4" placeholder="Write something… (optional)">${esc(d.body)}</textarea>`; }
    if (d.t === "goal") { const st = goalSt(d); return `<div class="nd-chips">${bchip}${chip("nd-conf", st[2], st[1], d.conf !== "idea", GOAL_C[d.conf])}<label class="nd-lbl nd-sep" for="nd-target">${ic("target", 13)}Target</label><input class="input nd-in" id="nd-target" type="date" value="${d.target}" title="Target date (optional)">${tagChip("d-tags", d.tags)}</div>`; }
    if (d.t === "sticky") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<textarea id="nd-body" class="fd-desc nd-text nd-sticky" rows="4" placeholder="Write a sticky…" style="--c:${stkCol(d)[0]};--b:${stkCol(d)[1]}">${esc(d.body)}</textarea>
      <div class="nd-chips nd-stcs" role="radiogroup" aria-label="Colour">${Object.keys(STICKY_COLORS).map(k => `<button class="nd-stc${(d.color || "amber") === k ? " on" : ""}" data-a="nd-set:color|${k}" title="${k[0].toUpperCase() + k.slice(1)}" role="radio" aria-checked="${(d.color || "amber") === k}" style="--b:${STICKY_COLORS[k][1]}"></button>`).join("")}</div>`;
    if (d.t === "deck") return `${bchip ? `<div class="nd-chips">${bchip}</div>` : ""}<p class="nd-note">The deck opens right after: add cards there, or let a learn note fill it.</p>`;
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
      <div class="db">${file || d.t === "sticky" ? "" : `<input class="big" id="dtitle" placeholder="${NEW_PH[d.t]}" autocomplete="off" value="${esc(d.name)}">`}${createBody()}${["todo", "goal", "folder"].includes(d.t) ? "" : `<div class="nd-chips">${tagChip("d-tags", d.tags)}</div>`}</div>
      <div class="df">${d.t === "event" ? `<button class="btn sm" data-a="nd-evmore">More options…</button>` : ""}${d.t === "todo" ? `<span class="nd-more"><button class="switch${d.more ? " on" : ""}" data-a="d-more" role="switch" aria-checked="${!!d.more}"></button>Create more</span>` : ""}<span style="flex:1"></span>
        <button class="btn primary" data-a="create">${file ? "Choose files…" : "Create " + what}</button></div></div>`;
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
    const put = x => { if (!fid && sp) x.space = sp; if (fid) revealFolder(fid); if ((d.tags || []).length) x.tags = d.tags.slice(); return x; };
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
      const id = uid("n"), n = put({ id, title: name, body: (d.body || "").trim(), updated: "now", folder: fid }); D.notes.unshift(n);
      if (d.learn && modOn(sp, "learn")) learnLink(n, d.learnDeck && D.decks.find(k => k.id === d.learnDeck) || null);
      onBoard("note", id); done(); if (at) { render(); return toast("Note created"); } S.openFolders.add("x-notes"); return go("work/notes/" + id);
    } else if (d.t === "canvas") {
      const id = uid("b"); D.canvases.push(put({ id, name: name || "Untitled canvas", items: [], updated: "now", folder: fid }));
      done(); S.openFolders.add("x-canvas"); return go("work/canvas/" + id);
    } else if (d.t === "goal") {
      const g = put({ id: uid("g"), title: name, conf: d.conf || "idea", steps: [], folder: fid });
      if (d.target) g.target = d.target;
      D.horizons.push(g); onBoard("goal", g.id); toast(at ? "Goal created on " + boardLabel(at).replace("New board ", "") : "Goal created");
    } else if (d.t === "deck") {
      const k = put({ id: uid("d"), name, last: "now", folder: fid, cards: [], sessions: [], sr: { on: false, every: 2, next: addIso(TODAY_ISO, 2) } }); D.decks.unshift(k); onBoard("deck", k.id); toast("Deck created");
      if (!at) { done(); return go("wiki/flashcards/" + k.id); }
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
  // the same "…" / right-click menu for every element; lead: entries of a page's own that take the place of "Open"
  function itemMenu(el, t, id, lead) {
    const x = find(t, id); if (!x) return;
    const T = TYPES[t];
    openMenu(el, [
      ...(lead || (t === "todo" ? todoMenuItems(el, x) : [{ icon: T.icon(x), label: "Open", run: () => openItem(t, id) }])),
      ...(t === "chat" ? [{ icon: "pencil", label: "Rename", run: () => aiRename(id) }] : []),
      { icon: "folder-input", label: "Move to folder…", run: () => folderPicker(el, x.folder || null, fid => moveItem(t, id, fid)) },
      ...(D.spaces.length > 1 ? [{ icon: "layers", label: "Move to space…", run: () => spacePicker(el, x.space, sp => moveToSpace(t, id, sp)) }] : []),
      { icon: "tag", label: "Tags" + ((x.tags || []).length ? "  ·  " + x.tags.join(", ") : "") + "…", run: () => tagPicker(el, x.tags || [], tags => { tagsSet(x, tags); if ("updated" in x) x.updated = "now"; render(); }) },
      { icon: "star", color: x.starred ? "var(--hl)" : "", label: x.starred ? "Unstar" : "Star", run: () => { x.starred = !x.starred; render(); } },
      ...(t === "todo" ? [{ icon: x.done ? "circle" : "circle-check", label: x.done ? "Mark as open" : "Mark as done", run: () => { x.done = !x.done; render(); } }] : []),
      ...(t === "deck" ? [{ icon: "calendar-clock", label: deckEv(x.id) ? "Schedule  ·  " + planShort(deckEv(x.id)) + "…" : "Schedule…", run: () => openPlan(x.id) },
        { icon: "repeat", label: x.spaced ? "Remove from spaced repetition" : "Add to spaced repetition", run: () => A["deck-spaced"](x.id) }] : []),
      "-",
      { icon: "trash-2", color: "var(--danger)", label: "Move to trash", run: () => { const here = S.route === T.route(x) && (T.fam === "content" || t === "board"); trashItem(t, id); here ? go(t === "board" ? "plan/boards" : t === "note" ? "work/notes" : t === "sticky" ? "work/stickies" : t === "canvas" ? "work/canvas" : t === "chat" ? "ai/new" : t === "file" ? "files/trash" : S.lastRoute[S.curProd] || "pin/inbox") : render(); } },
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
          ${prop("Tags", "dg-set:tags", ic("tag", 14, "var(--text-secondary)"), (g.tags || []).length ? tagDots(g.tags) : "Add tags", (g.tags || []).length)}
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
          ${prop("Tags", "dp-set:tags", ic("tag", 14, "var(--text-secondary)"), (x.tags || []).length ? tagDots(x.tags) : "Add tags", (x.tags || []).length)}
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
    if (t === "deck") return go("wiki/flashcards/" + id);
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
      <div class="db">${tagField(`<input class="big" id="tm-note" placeholder="What did you work on? Add #tags" value="${esc(d.note)}" autocomplete="off">`, d.note, "tm-nf")}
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
    tagsSet(e, [...new Set(tags.map(tagEnsure).filter(Boolean))]);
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
  // the folder a page stands for: a folder page's own, a board's folder on its page
  const ctxFolder = () => { const r = S.route, p = r.split("/"); return p[0] === "folder" ? p[1] || null : p[0] === "plan" && p[1] === "boards" && p[2] ? boardFolder(board(p[2])) : null; };
  // make an element: everything goes through "New", except tracked time (its own dialog) and chats
  function createItem(t, fid = null, name = "") {
    if (t === "time") return openTimeDialog(fid);
    if (t === "project") return openCreate({ t: "folder", folder: fid, target: addIso(TODAY_ISO, 30) });
    if (t === "chat") { const id = uid("c"); D.chats.unshift({ id, title: "New chat", log: [], folder: fid, at: Date.now() }); return go("ai/" + id); }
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
    add("Actions", "plus", "New…", () => openCreate(), [MOD, "C"]);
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
    [["pin/inbox", "inbox", "Inbox"], ["pin/calendar", "calendar", "Calendar"], ["pin/todos", "list-checks", "ToDos"], ["work/notes", "notebook-pen", "Notes"], ["files/all", "files", "Files"], ["ai/home", "sparkles", "AI"], ["work/stickies", "sticky-note", "Stickies"], ["files/recent", "clock", "Recent files"], ["work/canvas", "shapes", "Canvas"], ["plan/timelines", "chart-gantt", "Timeline"], ["plan/boards", "square-kanban", "Boards"], ["plan/time", "timer", "Time tracking"], ["start", "house", "Start"], ["wiki/flashcards", "gallery-vertical-end", "Flashcards"], ["wiki/practice", "dumbbell", "Practice"], ["wiki/practice/test", "clipboard-check", "Practice test"], ["wiki/practice/braindump", "brain", "Brain dump"], ["wiki/tutor", "graduation-cap", "AI Tutor"], ["wiki/tutor/chat", "messages-square", "Tutor conversation"], ["wiki/tutor/summary", "scroll-text", "Tutor summary"], ["wiki/progress", "trending-up", "Track & progress"], ["files/starred", "star", "Starred"], ["files/trash", "trash-2", "Trash"], ["files/kb", "library-big", "Knowledge base"], ["ai/new", "bot", "AI"], ["settings/general", "settings", "Settings"], ["settings/sidebar", "sliders-horizontal", "Customize sidebar"]]
      .filter(([r]) => !routeMod(r) || modHere(routeMod(r))).forEach(([r, i, l]) => add("Go to", i, l, () => go(r)));
    D.spaces.forEach(sp => add("Go to", "settings-2", "Settings: " + sp.name, () => go("settings/space/" + sp.id)));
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
    const rows = [["Search / command menu", [MOD, "S"]], ["New (ToDo, event, note, goal…)", [MOD, "C"]], ["Type in “New”", ["Alt", "1", "–", "8"]], ["Toggle sidebar", ["["]], ["Start", ["0"]], ["Open a space", ["1", "–", "9"]], ["Settings", [","]], ["Close dialog or menu", ["Esc"]], ["Create from dialog", [MOD, "⏎"]], ["Element actions", ["Right-click"]], ["Move into a folder", ["Drag"]],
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
  function ask(text) { aiSend(text); }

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
    // a box on a folder page: open it for all it holds, or back to the first seven (a selection further down goes)
    "fx-more": (v) => { const m = S.fxMore = S.fxMore || new Set(), btn = document.querySelector(`[data-a="fx-more:${v}"]`); if (!btn) return;
      if (btn.getAttribute("aria-expanded") !== "true") { m.add(v); return render(); }
      m.delete(v); const rows = [...btn.closest(".fx-col, .fx-box").querySelectorAll("[data-fsel]")]; if (rows.findIndex(x => x.classList.contains("sel")) >= FX_MAX) { S.fsel = null; S.frename = null; }
      const y = btn.getBoundingClientRect().top; render(); // closing: the button stays under the pointer
      const nb = document.querySelector(`[data-a="fx-more:${v}"]`), sc = nb && nb.closest(".scroll"); if (sc) sc.scrollTop += nb.getBoundingClientRect().top - y; },
    // a box's search: open it (the field takes the focus), or close it and show everything again
    "fx-q": (v) => {
      if (!S.fxQOpen.has(v)) { S.fxQOpen.add(v); S.fxQNew = v; render(); S.fxQNew = null; const i = document.querySelector(`[data-fxq="${v}"]`); if (i) i.focus(); return; }
      const f = document.querySelector(`[data-fxq="${v}"]`), q = f && f.closest(".fx-q"); if (q && q.classList.contains("is-closing")) return;
      let gone = false; const close = () => { if (gone) return; gone = true; S.fxQOpen.delete(v); delete S.fxQ[v]; render(); };
      if (!q || matchMedia("(prefers-reduced-motion: reduce)").matches) return close();
      if (f === document.activeElement) f.blur();
      q.classList.add("is-closing"); q.addEventListener("animationend", e => { if (e.target === q) close(); }); setTimeout(close, 320);
    },
    "fx-ord": (v, el) => {
      const opts = v === "deck" ? [["name", "a-large-small", "Name"], ["next", "calendar-clock", "Next learning time first"]]
        : [["name", "a-large-small", "Name"], ["next", "calendar-clock", "Upcoming first"], ["late", "history", "Overdue first"]];
      openMenu(el, [{ head: { todo: "Sort open ToDos", goal: "Sort open goals", folder: "Sort folders by target", deck: "Sort decks" }[v] || "Sort" },
        ...opts.map(([k, icon, label]) => ({ icon, label, check: (S.fxOrd[v] || "name") === k, run: () => { S.fxOrd[v] = k; store.set("fxOrd", S.fxOrd); render(); } }))]);
    },
    "fx-new": (v) => { const [t, fid] = v.split("|"); createItem(t, fid || null); },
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
    "board-folder": (v, el) => { const b = board(v); if (b) boardFolderPick(el, b); },
    "bcard-add": (v, el) => { const [bid, cid] = v.split("|"), b = board(bid); if (b) boardAddMenu(el, b, cid); },
    "bk-edit": (v) => { S.bEdit = v.split("|")[1]; render(); bkFocus(); },
    "bk-menu": (v, el) => { const [bid, kid] = v.split("|"); boardCardMenu(el, bid, kid); },
    "tm-open": (v) => openTimeDialog(null, v),
    "tm-menu": (v, el) => openMenu(el, [{ icon: "play", label: "Continue", run: () => tmContinue(v) }, { icon: "pencil", label: "Edit", run: () => openTimeDialog(null, v) },
      { icon: "copy-plus", label: "Duplicate", run: () => { const e = D.timeLog.find(x => x.id === v); if (e) { D.timeLog.push(Object.assign(JSON.parse(JSON.stringify(e)), { id: uid("tm") })); render(); } } },
      ...((e => e && e.parent && D.timeLog.some(x => x.id === e.parent) ? [{ icon: "unlink", label: "Detach from main session", run: () => { delete e.parent; render(); toast("Now a session of its own"); } }] : [])(D.timeLog.find(x => x.id === v))), "-", { icon: "trash-2", color: "var(--danger)", label: "Delete…", run: () => deleteTime(v) }]),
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
    "tl-kids": (v) => { if (S.tlOpen.has(v)) S.tlOpen.delete(v); else S.tlOpen.add(v); store.set("tlOpen", [...S.tlOpen]); render(); },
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
    "tl-show": (v) => { if (!folder(v)) return; if (S.route !== "folder/" + v) go("folder/" + v); const el = document.querySelector(".fx-tl"); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); },
    "deck-plan": (v) => openPlan(v), // a deck, or spaced repetition, in the calendar
    "sr-remove": (v) => { const k = find("deck", v); if (!k) return; const n = k.cards.length; // asks first; the cards keep what was learned
      confirmDelete(`Remove ${k.name} from spaced repetition?`, `Its ${n} ${n === 1 ? "card stops" : "cards stop"} coming up here. What you have learned so far is kept, so you can add the deck again later.`,
        () => { const snap = JSON.stringify({ decks: D.decks }); k.spaced = false; render(); undoToast(k.name + " is out of spaced repetition", snap); }, "Remove"); },
    "plan-learn": (v) => { closeCalPop(true); if (v === SR_ID) return A["sr-learn"](); A.study(v); }, // from its time in the calendar
    "pl-suggest": () => { syncEd(); const d = S.cal.ed && S.cal.ed.d; if (!d) return; const g = srSuggest(); d.rrule = g.rrule; S.cal.custom = false; if (d.allDay) { d.allDay = false; d.start = 1080; } d.end = Math.min(1440, d.start + g.min); redrawEd(true); },
    "sr-method": (v) => { D.srPrefs = Object.assign(D.srPrefs || {}, { method: v === "sr" ? "sr" : "phase6" }); render(); },
    "deck-spaced": (v) => { const k = find("deck", v); if (!k) return; const snap = JSON.stringify({ decks: D.decks }); k.spaced = !k.spaced; // a deck in spaced repetition: its cards come on that page
      const auto = k.spaced && !deckEv(SR_ID) && !(D.srPrefs && D.srPrefs.noPlan); if (auto) D.events.push(planDraft(SR_ID)); // spaced repetition is in the calendar from the start
      render();
      if (auto) toast(k.name + " is in spaced repetition, which is in your calendar: " + planShort(deckEv(SR_ID)));
      else if (k.spaced) toast(k.name + " is in spaced repetition");
      else undoToast(k.name + " is out of spaced repetition", snap); },
    // a deck into spaced repetition, picked from those not in it yet
    "sr-add": (v, el) => { const out = D.decks.filter(k => !k.spaced).sort((a, b) => a.name.localeCompare(b.name));
      if (!out.length) return toast("Every deck is in spaced repetition");
      openMenu(el, [{ head: "Add to spaced repetition" }, ...out.map(k => ({ icon: "gallery-vertical-end", label: k.name + (fcHasFolder(k) ? "  ·  " + folderName(k.folder) : ""), run: () => A["deck-spaced"](k.id) }))]); },
    // pick a folder for a deck; its time in the calendar then shows on that folder's timeline
    "deck-folder": (v, el) => { const k = D.decks.find(x => x.id === v); if (!k) return;
      folderPicker(el || document.querySelector(".content .ph"), k.folder || null, fid => { k.folder = fid; if (fid) revealFolder(fid); render(); toast(fid ? `${k.name} is now in ${folderName(fid)}` : `${k.name} removed from its folder`); }); },
    qc: (v, el) => quickCreate(el, v || ctxFolder()),
    qcfam: (v, el) => { const [fam, fid] = v.split("|"); quickCreate(el, fid, [fam]); },
    close: () => closeLayer(),
    create: () => submitCreate(),
    "todo-edit": (v) => openPanel("todo", v),
    "dp-close": () => closePanel(),
    "dp-set": (v, el) => { const x = S.panel && todo(S.panel.id); if (!x) return;
      if (v === "prio") todoPrioMenu(el, x); else if (v === "due") todoDueMenu(el, x); else if (v === "dur") todoDurMenu(el, x);
      else if (v === "tags") tagPicker(el, x.tags || [], tags => { tagsSet(x, tags); render(); });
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
      else if (v === "tags") tagPicker(el, g.tags || [], tags => { tagsSet(g, tags); render(); });
      else if (v === "space") spacePicker(el, g.space, sp => moveToSpace("goal", g.id, sp)); },
    "dg-trash": () => { const g = S.panel && find("goal", S.panel.id); if (!g) return; S.panel = null; trashItem("goal", g.id); render(); },
    "gs-done": (v) => { const [gid, sid] = v.split("|"), g = find("goal", gid), s = g && (g.steps || []).find(x => x.id === sid); if (s) { s.done = !s.done; render(); } },
    "gs-del": (v) => { const [gid, sid] = v.split("|"), g = find("goal", gid); if (g) { g.steps = (g.steps || []).filter(x => x.id !== sid); render(); } },
    "todo-done": (v) => { const t = todo(v); if (!t) return; t.done = !t.done; closeLayer(); render(); toast(t.done ? "ToDo done" : "ToDo reopened"); },
    toast: (v) => toast(v),
    upload: () => pickFiles(ctxFolder()),
    study: (v) => { const k = find("deck", v); if (!k) return; if (!k.cards.length) { toast("This deck has no cards yet"); return go("wiki/flashcards/" + v); } A["st-start"](v + "|" + (k.spaced && k.cards.some(stDue) ? "learn" : "practice")); },
    "st-start": (v) => { const [id, mode] = v.split("|"), k = find("deck", id); if (!k || !k.cards.length) return; const m = mode === "learn" && !(k.spaced && k.cards.some(stDue)) ? "practice" : mode; if (m !== mode && k.spaced) toast("No cards are due: practicing all of them"); stBegin(k, m); go("wiki/flashcards/" + k.id + "/study"); },
    "deck-new": () => { const m = /^wiki\/flashcards\/folder\/([^/]+)/.exec(S.route); openCreate({ t: "deck", folder: m && folder(m[1]) ? m[1] : null }); }, // in the folder open among the decks
    "fc-learn": (v) => { const g = fcScope(v); if (!g) return; if (!fcCards(g.decks)) return toast("There are no cards in here yet"); stBegin(v, "practice"); go(g.route); }, // a folder with all below it, or every deck
    "fc-q-clear": () => { S.fcQ = ""; render(); const i = document.getElementById("fc-q"); i && i.focus(); },
    "fc-f-clear": () => { S.fcQ = ""; Object.assign(fcFilter(), { tags: [], plan: "" }); fcFSet(); },
    "fc-f-tag": (v, el) => { const F = fcFilter(), used = [...new Set(D.decks.flatMap(k => k.tags || []))].filter(n => tagFind(n)).sort((a, b) => a.localeCompare(b)); // any of the ticked tags
      if (!used.length) return toast("No deck has a tag yet: add tags in a deck's menu");
      openMenu(el, [{ icon: "tag", label: "Any tag", check: !F.tags.length, run: () => { F.tags = []; fcFSet(); } }, "-",
        ...used.map(n => ({ lead: `<span class="tg-ld"><span class="dot" style="background:${tagColor(n)}"></span></span>`, label: n, check: F.tags.includes(n), run: () => { F.tags = F.tags.includes(n) ? F.tags.filter(x => x !== n) : [...F.tags, n]; fcFSet(); } }))]); },
    "fc-f-plan": (v, el) => { const F = fcFilter(), item = ([k, l, i]) => ({ icon: i, label: l, check: F.plan === k, run: () => { F.plan = k; fcFSet(); } }); openMenu(el, [item(FC_PLAN[0]), "-", ...FC_PLAN.slice(1).map(item)]); },
    "dk-edit": (v) => { const [id, i] = v.split("|"), k = find("deck", id), c = k && k.cards[+i]; if (!c || c.note) return; c.id = c.id || uid("c"); if (c.html || c.qhtml) return fcnEditCard(k, c); S.dkEdit = c.id; render(); dkFocus(); },
    "dk-x": () => { S.dkEdit = null; render(); },
    "fcn-open": (v) => { const k = find("deck", v); if (!k) return; const F = fcnState(k); if (F.edit) fcnStopEdit(); F.added = []; F.fresh = null; S.dkEdit = null; go("wiki/flashcards/" + k.id + "/new"); fcnFocus(!!F.qh && !F.ah); },
    "fcn-add": () => fcnAdd(),
    "fcn-edit": (v) => { const k = fcnDeck(), F = S.fcNew, x = k && k.cards.find(y => y.id === v); if (!x || !F) return; fcnTake(); if (!F.edit) F.keep = { qh: F.qh, ah: F.ah }; F.edit = x.id; F.qh = fcnSideHtml(x, "q"); F.ah = fcnSideHtml(x, "a"); F.fresh = null; render(); fcnFocus(); },
    "fcn-cancel": () => { const F = S.fcNew, k = fcnDeck(); if (!F) return; fcnTake(); const back = F.from === "deck"; fcnStopEdit(); if (back && k) return go("wiki/flashcards/" + k.id); render(); fcnFocus(); },
    "fcn-del": (v) => { const k = fcnDeck(), F = S.fcNew; if (!k || !F) return; fcnTake(); const snap = JSON.stringify({ decks: D.decks }); k.cards = k.cards.filter(x => x.id !== v); let back = false; if (F.edit === v) { back = F.from === "deck"; fcnStopEdit(); } F.fresh = null; if (back) go("wiki/flashcards/" + k.id); else { render(); fcnFocus(); } undoToast("Card deleted", snap); },
    "fcn-done": () => { const k = fcnDeck(), F = S.fcNew; if (!k || !F) return; const was = F.edit, kept = fcnAdd(true); if (F.edit) fcnStopEdit(); F.added = []; F.fresh = null; go("wiki/flashcards/" + k.id); if (kept) toast(was ? "Card saved" : "Card added"); },
    "dk-save": () => { const f = document.querySelector("[data-dk-form]"); if (!f) return;
      const [id, cid] = f.dataset.dkForm.split("|"), k = find("deck", id); if (!k) return;
      const qi = f.querySelector(".dk-f-q"), ai = f.querySelector(".dk-f-a"), q = qi.value.trim(), a = ai.value.trim();
      if (!q || !a) { toast(q ? "Add the back of the card" : "Add the front of the card"); (q ? ai : qi).focus(); return; }
      if (cid) { const c = k.cards.find(x => x.id === cid); if (c) { c.q = q; c.a = a; } S.dkEdit = null; render(); toast("Card saved"); return; }
      k.cards.push({ id: uid("c"), q, a }); render(); dkFocus(); toast("Card added"); }, // the form stays open for the next card
    "dk-del": (v) => { const [id, cid] = v.split("|"), k = find("deck", id); if (!k) return; k.cards = k.cards.filter(c => c.id !== cid); S.dkEdit = null; render(); toast("Card deleted"); },
    "fc-bin": () => { const els = fcBinFor; fcBinHide(); if (els && els[0].isConnected) fcDelete(els); },
    "note-set": (v, el) => { const n = D.notes.find(x => x.id === v); if (n) noteSettings(el, n); },
    "st-flip": () => { const st = S.study; if (!st.cur || st.phase !== "ask") return; stTake(); st.phase = "shown"; st.copy = ""; st.left = false; render(); },
    "st-go": () => { const st = S.study, { k, c } = stRef(st.cur); if (!c || st.phase !== "shown") return; stTake();
      const ok = !!st.typed.trim() && stRight(st.typed, c.a); if (!ok && stCopyState(st.copy, c.a) !== "is-ok") { const f = document.querySelector(".st-copy"); if (f) { f.focus(); f.classList.remove("is-shake"); void f.offsetWidth; f.classList.add("is-shake"); } return; }
      stNext(ok ? (stMethod() === "sr" ? 3 : 2) : 1); },
    "st-rate": (v) => { const st = S.study, { k } = stRef(st.cur), g = +v; if (!k || st.phase !== "shown" || !(g >= 1 && g <= (stMethod() === "sr" ? 4 : 2))) return; stNext(g); },
    "sr-learn": () => { if (!srDue().length) return toast("Nothing is due right now"); stBegin(SR_ID, "learn"); go("wiki/flashcards/" + SR_ID + "/study"); },
    "st-type": () => { const P = stPrefs(); stTake(); P.typeOut = !P.typeOut; S.study.left = false; render(); },
    "st-mini": (v, el) => { const st = S.study, i = +v; el.classList.toggle("open"); st.open = el.classList.contains("open") ? [...new Set([...st.open, i])] : st.open.filter(x => x !== i); },
    pick: (v) => { const p = S.practice; if (p.picked !== null) return; p.picked = +v; if (p.qs[p.i].options[p.picked] === p.qs[p.i].a) p.score++; render(); },
    "practice-next": () => { const p = S.practice; p.i++; p.picked = null; if (p.i >= p.qs.length) logLearning("practice", "Mixed decks", p.score, p.qs.length); render(); },
    "dump-deck": (v) => { S.dump = { deck: v, text: "", result: null }; render(); },
    "dump-check": () => { const t = document.getElementById("dump-text").value; if (!t.trim()) { toast("Write something first"); return; }
      const b = S.dump, deck = D.decks.find(k => k.id === b.deck) || D.decks[0]; b.text = t; b.result = t;
      const fc = deck.cards.filter(x => !x.obj); logLearning("braindump", deck.name, fc.filter(x => recalled(t, x.a)).length, fc.length); render(); },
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
      D.notes.unshift({ id, title: "Summary: " + s.title, body: s.points.map(x => "• " + x).join("\n"), updated: "now", folder: null }); toast("Saved to Notes"); },
    "tutor-send": () => tutorAsk(document.getElementById("tutor-prompt").value),
    "tutor-clear": () => { D.tutorLog.length = 0; render(); },
    "note-add": () => openCreate({ t: "note", folder: null }),
    "note-labels": (v, el) => { const n = D.notes.find(x => x.id === v); if (n) tagPicker(el, n.tags || [], tags => { tagsSet(n, tags); n.updated = "now"; render(); }); },
    "note-menu": (v, el) => itemMenu(el, "note", v),
    "note-new-menu": (v, el) => openMenu(el, [
      { icon: "file-text", label: "Blank note", run: () => A["note-add"]() },
      { icon: "layout-template", label: "Meeting notes template", run: () => { const n = { id: uid("n"), title: "", body: "", updated: "now", folder: null }; D.notes.unshift(n); S.openFolders.add("x-notes"); go("work/notes/" + n.id); n.title = "Meeting notes " + TODAY.getDate() + " " + MONTHS[TODAY.getMonth()]; n.body = "Attendees:\nAgenda:\nDecisions:\nNext steps:"; render(); } }]),
    "notes-filter": (v, el) => openMenu(el, [{ icon: "list", label: "All tags", check: !S.notesLabel, run: () => { S.notesLabel = null; render(); } }, "-"].concat(D.tags.map(t => t.name).map(l => ({ lead: `<span class="tg-ld"><span class="dot" style="background:${tagColor(l)}"></span></span>`, label: l, check: S.notesLabel === l, run: () => { S.notesLabel = l; render(); } })))),
    "notes-clear": () => { S.notesLabel = null; render(); },
    "notes-more": (v, el) => openMenu(el, [{ icon: "plus", label: "New note", run: () => A["note-add"]() }, { icon: "link", label: "Copy link to collection", run: () => toast("Link copied") }]),
    "note-del": (v) => { trashItem("note", v); go("work/notes"); },
    "cv-add": (kind) => { const wrap = document.querySelector(".canvas-wrap"), n = curBoard().items.length; addCanvasItem(kind, (wrap ? wrap.scrollLeft : 0) + 60 + n * 24 % 240, (wrap ? wrap.scrollTop : 0) + 60 + n * 24 % 240); },
    "cv-del": (v) => { const b = boardOf(v); b.items.splice(b.items.findIndex(c => c.id === v), 1); if (b.links) b.links = b.links.filter(l => l.from !== v && l.to !== v); render(); },
    cvln: v => { // the bar over a selected arrow
      const links = cvLinks(), l = links.find(x => x.id === cvSel); if (!l) return;
      if (v === "label") return cvEditLabel(l.id);
      if (v === "dash") { if (l.dash) delete l.dash; else l.dash = true; }
      if (v === "head") { const nx = { end: "both", both: "none", none: "end" }[l.head || "end"]; if (nx === "end") delete l.head; else l.head = nx; }
      if (v === "flip") { const f = l.from; l.from = l.to; l.to = f; }
      if (v === "del") { links.splice(links.indexOf(l), 1); cvSel = null; }
      curBoard().updated = "now"; save(); cvDraw();
    },
    openrow: (v) => { const [id, route] = v.split("|"); S.openFolders.add(id); store.set("openFolders", [...S.openFolders]); go(route); },
    "canvas-menu": (v, el) => openMenu(el, [
      { icon: "layout-dashboard", label: "Open", run: () => go("work/canvas/" + v) },
      { icon: "copy-plus", label: "Duplicate", run: () => { const b = D.canvases.find(x => x.id === v), s = Date.now().toString(36), ids = {};
        const items = b.items.map((c, n) => Object.assign({}, c, { id: ids[c.id] = "cv" + s + n })), links = (b.links || []).map((l, n) => Object.assign({}, l, { id: "ln" + s + n, from: ids[l.from], to: ids[l.to] }));
        D.canvases.splice(D.canvases.indexOf(b) + 1, 0, { id: "b" + s, name: b.name + " (copy)", updated: "now", folder: b.folder || null, items, links, ink: JSON.parse(JSON.stringify(b.ink || [])), bg: b.bg }); render(); toast("Canvas duplicated"); } },
      { icon: "folder-input", label: "Move to folder…", run: () => A.move("canvas|" + v, el) }, "-",
      { icon: "trash-2", color: "var(--danger)", label: "Move to trash", run: () => { trashItem("canvas", v); S.route === "work/canvas/" + v ? go("work/canvas") : render(); } }]),
    "canvas-add": () => openCreate({ t: "canvas", folder: null }),
    "cv-set": (v, el) => { // one menu on the canvas page: its background, then what "…" offers for any element
      const b = curBoard(); if (!b) return;
      itemMenu(el, "canvas", b.id, [{ head: "Background" }, ...CV_BGS.map(([k, label, icon]) => ({ icon, label, check: (b.bg || "dots") === k, run: () => { if (k === "dots") delete b.bg; else b.bg = k; b.updated = "now"; render(); } })), "-"]);
    },
    "cv-draw": () => { cvDrawOn = !cvDrawOn; cvSel = null; render(); },
    "ink-tool": v => { cvPen.tool = v; store.set("pen", cvPen); cvToolsSync(); },
    "ink-color": v => { cvPen[cvPen.tool === "marker" ? "marker" : "pen"] = v; store.set("pen", cvPen); cvToolsSync(); },
    "ink-size": v => { cvPen.size = +v; store.set("pen", cvPen); cvToolsSync(); },
    "ink-undo": () => inkUndoDo(),
    "canvas-tags": (v, el) => { const b = D.canvases.find(x => x.id === v); if (b) tagPicker(el, b.tags || [], tags => { tagsSet(b, tags); b.updated = "now"; render(); }); },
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
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (row && !calm) { todoTickOff(row, t); return; }
      // in a folder: the circle fills and the name is struck through, then the ToDo moves over to Done
      const fr = el && el.closest(".fx-brow, .fx-tile");
      if (fr && !t.done && !calm) { if (fr.classList.contains("is-checking")) return; fr.classList.add("is-checking"); if (el.classList.contains("todo-ck")) el.innerHTML = ic("check", 11);
        setTimeout(() => { if (t.done) return; t.done = true; render(); fxArrive("todo:" + t.id); }, 380); return; }
      t.done = !t.done; render(); todoArrive(t.id); if (fr) fxArrive("todo:" + t.id);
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
    send: () => { const p = document.getElementById("prompt"); if (p) aiSend(p.value); },
    "ai-cmd": (v) => aiRun(AI_CMDS.find(c => c.k === v)),
    "ai-stop": () => { if (S.ai.ctl) S.ai.ctl.abort(); },
    "ai-retry": () => { const chat = aiCurrent(); if (!chat || S.ai.busy) return; const l = chat.log[chat.log.length - 1]; if (l && !l.me) chat.log.pop(); if (chat.log.length && chat.log[chat.log.length - 1].me) aiAsk(chat); else render(); },
    "ai-copy": (v) => { const chat = aiCurrent(), m = chat && chat.log[+v]; if (m && m.md) navigator.clipboard.writeText(m.md).then(() => toast("Copied"), () => toast("Could not copy")); },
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
    "d-tags": (v, el) => tagPicker(el, S.draft.tags || [], tags => { S.draft.tags = tags; refreshDraftChips(); }),
    "tag-color": (v, el) => { const t = tagFind(v); if (!t) return; openMenu(el, TAG_COLORS.map((c, i) => ({ lead: `<span class="tg-ld"><span class="dot" style="background:${c}"></span></span>`, label: TAG_COLOR_NAMES[i], check: t.color === c, run: () => { t.color = c; render(); } }))); },
    "tag-del": v => { const n = tagUses(v), del = () => { tagDelete(v); render(); toast(`Tag “${v}” deleted`); };
      if (!n) return del(); confirmDelete(`Delete the tag “${v}”?`, `It comes off ${n} ${n === 1 ? "element" : "elements"}. The elements themselves stay.`, del, "Delete tag"); },
    "d-folder": (v, el) => folderPicker(el, S.draft.folder, fid => { S.draft.folder = fid; S.draft.folderPicked = true; if (fid && folder(fid)) S.draft.space = folder(fid).space; refreshDraftChips(); }),
    "d-more": (v, el) => { S.draft.more = !S.draft.more; el.classList.toggle("on", S.draft.more); },
    "nd-type": (v) => setCreateType(v),
    "nd-evmore": () => { // the full event editor (repeat, guests, reminders), with what was typed so far
      syncCreate(); const d = S.draft, st = d.start ? inputToMin(d.start) : null, all = st == null;
      const ev = newEvent({ type: "event", date: d.date || TODAY_ISO, start: all ? 0 : st, end: all ? 0 : Math.min(1440, st + (d.evdur || CP().duration)), allDay: all, folder: d.folder }, (d.name || "").trim());
      S.draft = null; closeLayer(); openEditor(null, ev);
    },
    "nd-space": (v, el) => openMenu(el, D.spaces.map(sp => ({ lead: spaceTile(sp, 16), label: sp.name, check: sp.id === S.draft.space, run: () => { syncCreate(); S.draft.space = sp.id; const f = folder(S.draft.folder); if (f && f.space !== sp.id) S.draft.folder = null; refreshDraftChips(); } }))),
    "nd-board": (v, el) => { syncCreate(); const d = S.draft; boardPicker(el, d.space, draftBoard(d), at => {
      const nf = at && at.b ? boardFolder(board(at.b)) : null;
      if (!d.folderPicked && (!d.folder || d.folder === d.fromBoard)) { d.folder = nf; d.fromBoard = nf; }
      d.board = at; refreshDraftChips(); }); },
    "nd-learn": () => { syncCreate(); S.draft.learn = !S.draft.learn; refreshDraftChips(); },
    "nd-learn-deck": (v, el) => { syncCreate(); const d = S.draft, title = (d.name || "").trim() || "Untitled deck", set = id => { d.learnDeck = id; refreshDraftChips(); };
      openMenu(el, [{ head: "Save the cards in" }, { icon: "plus", label: "New deck  ·  " + title, check: !d.learnDeck, run: () => set("") },
        ...(D.decks.some(k => k.space === d.space) ? ["-", { head: "An existing deck" }, ...D.decks.filter(k => k.space === d.space).map(k => ({ icon: "gallery-vertical-end", label: k.name + (k.folder ? "  ·  " + folderName(k.folder) : ""), check: d.learnDeck === k.id, run: () => set(k.id) }))] : [])]); },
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
    const sw = el.getAttribute("role") === "switch" ? swState(el) : null;
    A[name] && A[name](val, el);
    if (sw !== null) swGlide(el, a, sw);
  });
  // a switch is the button itself or a switch inside a button that says role="switch"
  const swKnob = el => el.classList.contains("switch") ? el : el.querySelector(".switch");
  const swState = el => { const k = swKnob(el); return k ? k.classList.contains("on") : null; };
  function swGlide(old, a, was) {
    const run = () => { const el = old.isConnected ? null : [...document.querySelectorAll('[role="switch"]')].find(x => x.dataset.a === a), k = el && swKnob(el);
      if (!k) return !!el; const now = k.classList.contains("on"); if (now === was) return true;
      k.classList.add("sw-hold"); k.classList.toggle("on", was); void k.offsetWidth; k.classList.remove("sw-hold"); k.classList.toggle("on", now); return true; };
    if (!old.isConnected && !run()) requestAnimationFrame(run); // drawn again later, as some dialogs are
  }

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
  document.addEventListener("pointermove", e => { if (!drag) return; drag.el.style.left = Math.max(0, e.clientX - drag.dx) + "px"; drag.el.style.top = Math.max(0, e.clientY - drag.dy) + "px"; cvDraw(); });
  document.addEventListener("pointerup", () => {
    if (!drag) return; const c = cvFind(drag.id);
    if (c) { c.x = drag.el.offsetLeft; c.y = drag.el.offsetTop; } drag.el.classList.remove("dragging"); drag = null;
  });

  // canvas arrows: drag from a dot on a card's edge onto another card; let go on empty space for a new card that is already connected.
  // A click on an arrow selects it (bar above it: label, dashed, heads, reverse, delete); a double-click edits its label.
  let cvSel = null, cvEd = null, lk = null;
  const cvLinks = () => { const b = curBoard(); return b ? (b.links = b.links || []) : []; };
  function cvDraw() {
    const cv = document.getElementById("canvas"); if (!cv) return;
    const links = cvLinks(); if (cvSel && !links.some(l => l.id === cvSel)) cvSel = null;
    const mids = cvPaint(cv, links, { sel: cvSel, edit: cvEd });
    let bar = cv.querySelector(":scope > .cv-lbar");
    if (!cvSel || !mids[cvSel]) { if (bar) bar.remove(); return; }
    const l = links.find(x => x.id === cvSel), hd = l.head || "end";
    if (!bar) { bar = document.createElement("div"); bar.className = "cv-lbar"; cv.append(bar); }
    bar.innerHTML = `<button class="ib sm" data-a="cvln:label" title="Label  Enter">${ic("type", 14)}</button><button class="ib sm${l.dash ? " on" : ""}" data-a="cvln:dash" title="Dashed line">${ic("ellipsis", 14)}</button>`
      + `<button class="ib sm" data-a="cvln:head" title="Arrowheads: ${hd === "end" ? "one end" : hd === "both" ? "both ends" : "none"}">${ic(hd === "both" ? "arrow-left-right" : hd === "none" ? "minus" : "move-right", 14)}</button>`
      + `<button class="ib sm" data-a="cvln:flip" title="Reverse direction">${ic("arrow-right-left", 14)}</button><span class="sep"></span><button class="ib sm" data-a="cvln:del" title="Delete arrow  Del">${ic("trash-2", 14)}</button>`;
    bar.style.left = mids[cvSel][0] + "px"; bar.style.top = mids[cvSel][1] + "px";
  }
  const cvRO = typeof ResizeObserver === "function" ? new ResizeObserver(() => requestAnimationFrame(cvDraw)) : null; // a card grows while you type
  function cvAfterRender() {
    if (cvRO) cvRO.disconnect();
    const cv = document.getElementById("canvas"); if (!cv) { cvSel = cvEd = null; cvDrawOn = false; inkCur = null; return; }
    cvDraw(); if (cvRO) cv.querySelectorAll(":scope > .cv-item").forEach(el => cvRO.observe(el));
  }
  function cvLink(from, to, quiet) {
    const links = cvLinks(); if (from === to) return;
    if (links.some(l => l.from === from && l.to === to || l.from === to && l.to === from)) { if (!quiet) toast("These cards are already connected"); return; }
    const l = { id: uid("ln"), from, to }; links.push(l); curBoard().updated = "now";
    if (!quiet) { cvSel = l.id; save(); cvDraw(); }
  }
  function cvEditLabel(id) {
    cvSel = cvEd = id; cvDraw();
    const el = [...document.querySelectorAll("#canvas > .cv-lbl")].find(x => x.dataset.lbl === id); if (!el) return;
    el.contentEditable = "true"; el.focus();
    const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  const cvPt = (cv, e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function cvLinkEnd(e) { // ends a drag from a dot: cleans up and says where it was let go
    const L = lk; lk = null; L.path.remove(); L.cv.classList.remove("linking"); if (L.over) L.over.classList.remove("lk-on"); return L;
  }
  document.addEventListener("pointerdown", e => {
    const port = e.target.closest && e.target.closest("#canvas > .cv-item > .cv-port"); if (!port) return;
    e.preventDefault(); e.stopPropagation();
    if (document.activeElement && document.activeElement.isContentEditable) document.activeElement.blur();
    const el = port.parentElement, cv = el.parentElement, b = cvBox(el), d = CV_SIDE[port.dataset.port] || CV_SIDE.r;
    cvSel = null; cvDraw();
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("class", "cv-tmp"); cv.querySelector(":scope > svg.cv-links").appendChild(path);
    lk = { from: el.dataset.cv, el, cv, d, s: [b.x + b.w / 2 + d[0] * b.w / 2, b.y + b.h / 2 + d[1] * b.h / 2], path, x0: e.clientX, y0: e.clientY, over: null };
    cv.classList.add("linking"); try { port.setPointerCapture(e.pointerId); } catch (_) {}
  }, true);
  document.addEventListener("pointermove", e => {
    if (!lk) return;
    const t = document.elementFromPoint(e.clientX, e.clientY), it = t && t.closest(".cv-item"), over = it && it.parentElement === lk.cv && it !== lk.el ? it : null;
    if (over !== lk.over) { if (lk.over) lk.over.classList.remove("lk-on"); if (over) over.classList.add("lk-on"); lk.over = over; }
    if (over) { const r = cvRoute(cvBox(lk.el), cvBox(over)); lk.path.setAttribute("d", `M${r.s} C${r.c1} ${r.c2} ${r.e}`); return; } // snaps to where the arrow will go
    const p = cvPt(lk.cv, e), k = Math.max(30, Math.min(120, Math.hypot(p[0] - lk.s[0], p[1] - lk.s[1]) / 2));
    lk.path.setAttribute("d", `M${lk.s} C${lk.s[0] + lk.d[0] * k},${lk.s[1] + lk.d[1] * k} ${p} ${p}`);
  });
  document.addEventListener("pointerup", e => {
    if (!lk) return; const L = cvLinkEnd();
    if (L.over) return cvLink(L.from, L.over.dataset.cv);
    const wr = L.cv.parentElement.getBoundingClientRect(), inside = e.clientX >= wr.left && e.clientX <= wr.right && e.clientY >= wr.top && e.clientY <= wr.bottom;
    if (!inside || Math.hypot(e.clientX - L.x0, e.clientY - L.y0) < 40) return;
    const p = cvPt(L.cv, e), w = 220, h = 62, x = L.d[0] < 0 ? p[0] - w : L.d[0] > 0 ? p[0] : p[0] - w / 2, y = L.d[1] < 0 ? p[1] - h : L.d[1] > 0 ? p[1] : p[1] - h / 2;
    const id = "cv" + Date.now().toString(36);
    curBoard().items.push({ id, kind: "card", text: "", x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), w, color: "amber" });
    cvLink(L.from, id, true); render(); setTimeout(() => { const t = document.querySelector(`[data-edit="canvas:${id}"]`); t && t.focus(); });
  });
  document.addEventListener("pointercancel", () => { if (lk) cvLinkEnd(); });
  document.addEventListener("pointerdown", e => { // select an arrow (or its label); anything else drops the selection
    const t = e.target; if (!t.closest || !document.getElementById("canvas")) return;
    const g = t.closest("#canvas .cv-ln, #canvas > .cv-lbl");
    if (g) { const id = g.dataset.ln || g.dataset.lbl; if (id !== cvSel) { cvSel = id; cvDraw(); } return; }
    if (cvSel && !t.closest(".cv-lbar")) { cvSel = null; cvDraw(); }
  });
  document.addEventListener("dblclick", e => { const g = e.target.closest && e.target.closest("#canvas .cv-ln, #canvas > .cv-lbl"); if (!g || g.isContentEditable) return; e.preventDefault(); cvEditLabel(g.dataset.ln || g.dataset.lbl); });
  document.addEventListener("focusout", e => {
    const el = e.target.closest && e.target.closest("#canvas > .cv-lbl"); if (!el || !el.isContentEditable) return;
    const l = cvLinks().find(x => x.id === el.dataset.lbl), text = el.innerText.replace(/\s+/g, " ").trim();
    el.removeAttribute("contenteditable"); cvEd = null;
    if (l && (l.label || "") !== text) { if (text) l.label = text; else delete l.label; curBoard().updated = "now"; save(); }
    cvDraw();
  });
  // drawing: in draw mode a layer over the canvas takes the pointer. A pen (Apple Pencil) or the mouse draws, and so does a finger
  // until a pen has been used; after that one finger scrolls, so a hand resting on the screen does not draw. Two fingers always scroll.
  let cvDrawOn = false, inkCur = null, inkPenSeen = false, inkLast = null;
  const inkUndo = [], inkTouch = new Map(), INK_PW = [1.6, 3, 6], INK_MW = [10, 16, 26];
  const cvPen = Object.assign({ tool: "pen", pen: "ink", marker: "yellow", size: 1 }, store.get("pen", {}));
  function cvToolsHtml() {
    const t = cvPen.tool, mk = t === "marker", cols = mk ? INK_M : INK_C, cur = mk ? cvPen.marker : cvPen.pen;
    const tool = (k, icon, label, key) => `<button class="ib${t === k ? " on" : ""}" data-a="ink-tool:${k}" title="${label}  ${key}">${ic(icon, 16)}</button>`;
    return `<div class="cv-tools" role="toolbar" aria-label="Drawing tools">${tool("pen", "pen-line", "Pen", "P")}${tool("marker", "highlighter", "Highlighter", "H")}${tool("eraser", "eraser", "Eraser", "E · or hold the pen's eraser button")}`
      + (t === "eraser" ? "" : `<span class="sep"></span>${Object.keys(cols).map(c => `<button class="ink-sw${c === cur ? " on" : ""}" data-a="ink-color:${c}" title="${c === "ink" ? "Black" : c[0].toUpperCase() + c.slice(1)}" style="--sw:${cols[c]}"></button>`).join("")}`
      + `<span class="sep"></span>${[0, 1, 2].map(i => `<button class="ink-sz${cvPen.size === i ? " on" : ""}" data-a="ink-size:${i}" title="${["Thin", "Medium", "Thick"][i]}"><span style="width:${[4, 7, 11][i]}px;height:${[4, 7, 11][i]}px"></span></button>`).join("")}`)
      + `<span class="sep"></span><button class="ib" data-a="ink-undo" title="Undo  ${MOD}+Z">${ic("undo-2", 16)}</button><button class="btn sm primary" data-a="cv-draw">Done</button></div>`;
  }
  function cvToolsSync() { const el = document.querySelector(".cv-tools"); if (el) el.outerHTML = cvToolsHtml(); const cv = document.getElementById("canvas"); if (cv) cv.classList.toggle("erasing", cvPen.tool === "eraser"); }
  function inkRepaint() { const svg = document.querySelector("#canvas > svg.cv-ink"), b = curBoard(); if (svg && b) svg.innerHTML = (b.ink || []).map(inkPath).join(""); }
  function inkHere(c) { // if the page was drawn again in the middle of a stroke, the stroke carries on on the new canvas
    if (c.cv.isConnected) return true;
    const cv = document.getElementById("canvas"), svg = cv && cv.querySelector(":scope > svg.cv-ink"); if (!svg) return false;
    c.cv = cv; if (c.g) svg.appendChild(c.g); return true;
  }
  function inkAdd(ev) {
    const c = inkCur; if (!inkHere(c)) return;
    const q = cvPt(c.cv, ev), p = c.st.p, n = p.length; c.at = q;
    if (n && Math.hypot(q[0] - p[n - 3], q[1] - p[n - 2]) < 1.5) return;
    let w = c.size;
    if (c.st.k === "p" && c.pen) { const pr = ev.pressure > 0 ? ev.pressure : c.pr || .5, t = c.size * (0.35 + pr * 1.3); c.pr = pr; w = c.w == null ? t : c.w * 0.65 + t * 0.35; c.w = w; } // pressure, smoothed
    p.push(inkF(q[0]), inkF(q[1]), inkF(w)); c.g.innerHTML = inkPath(c.st);
  }
  // hold the pen still for a moment (INK_HOLD ms) and what it drew becomes a clean shape; keep holding and move to turn and resize it
  const INK_HOLD = 600;
  function inkWait(c, q) {
    if (c.hold && Math.hypot(q[0] - c.hold[0], q[1] - c.hold[1]) <= 5) return; // still resting: the clock keeps running
    c.hold = q; clearTimeout(c.timer); c.timer = setTimeout(() => inkSnap(c), INK_HOLD);
  }
  function inkSnap(c) {
    if (inkCur !== c || c.adj || !inkHere(c)) return;
    const sh = inkShape(c.st.p); if (!sh) return;
    const p = c.st.p; let w = 0; for (let i = 2; i < p.length; i += 3) w += p[i];
    const pts = sh.pts, at = c.at || pts[pts.length - 1];
    const cx = sh.cl ? pts.reduce((t, v) => t + v[0], 0) / pts.length : pts[0][0], cy = sh.cl ? pts.reduce((t, v) => t + v[1], 0) / pts.length : pts[0][1]; // it turns around its middle, a line around its start
    c.adj = { base: pts, cx, cy, a0: Math.atan2(at[1] - cy, at[0] - cx), d0: Math.hypot(at[0] - cx, at[1] - cy), w: inkF(w / (p.length / 3)) };
    c.st.sh = 1; if (sh.cl) c.st.cl = 1;
    inkPose(c, at);
  }
  function inkPose(c, q) { // the shape follows the pen: turned by the pen's angle around the middle, grown or shrunk by its distance
    const A = c.adj, far = A.d0 > 12, rot = far ? Math.atan2(q[1] - A.cy, q[0] - A.cx) - A.a0 : 0, k = far ? Math.max(.1, Math.min(10, Math.hypot(q[0] - A.cx, q[1] - A.cy) / A.d0)) : 1;
    const cs = Math.cos(rot) * k, sn = Math.sin(rot) * k, out = [];
    A.base.forEach(([x, y]) => { const dx = x - A.cx, dy = y - A.cy; out.push(inkF(A.cx + dx * cs - dy * sn), inkF(A.cy + dx * sn + dy * cs), A.w); });
    c.st.p = out; c.g.innerHTML = inkPath(c.st);
  }
  function inkHits(s, q, r) { // does the eraser at q, r wide, touch stroke s
    const p = s.p || [], m = s.k === "m" ? (+p[2] || 16) / 2 : 0, n = p.length;
    for (let j = 0; j < n; j += 3) { const d = j ? inkSeg(q, p[j - 3], p[j - 2], p[j], p[j + 1]) : Math.hypot(q[0] - p[0], q[1] - p[1]); if (d <= r + (m || p[j + 2] / 2)) return true; }
    return !!s.cl && n > 3 && inkSeg(q, p[n - 3], p[n - 2], p[0], p[1]) <= r + (m || p[2] / 2);
  }
  function inkErase(q) { // the eraser takes away whole strokes it touches
    const c = inkCur; if (!inkHere(c)) return;
    const ink = c.b.ink || []; let hit = false;
    for (let i = ink.length - 1; i >= 0; i--) if (inkHits(ink[i], q, 7)) { c.gone.push([i, ink[i]]); ink.splice(i, 1); hit = true; }
    if (hit) inkRepaint();
  }
  function inkStop(keep) { // ends the stroke (or eraser pass) under way
    const c = inkCur; inkCur = null; if (!c) return; clearTimeout(c.timer);
    if (c.erase) { c.cv.classList.toggle("erasing", cvPen.tool === "eraser"); if (c.gone.length) { inkUndo.push({ b: c.b.id, del: c.gone }); c.b.updated = "now"; save(); } return; }
    c.g.remove();
    if (keep && c.st.p.length) {
      (c.b.ink = c.b.ink || []).push(c.st); inkUndo.push({ b: c.b.id, add: c.st.id }); c.b.updated = "now"; save();
      inkLast = c.st.sh ? null : { st: c.st, b: c.b, t: performance.now(), size: c.size, w: c.w, pr: c.pr };
    }
    inkRepaint();
  }
  function inkUndoDo() { // the last stroke or eraser pass on this canvas
    const b = curBoard(); let i = inkUndo.length - 1; while (i >= 0 && (!b || inkUndo[i].b !== b.id)) i--;
    if (i < 0) { toast("Nothing to undo"); return; }
    const u = inkUndo.splice(i, 1)[0]; b.ink = b.ink || [];
    if (u.add) b.ink = b.ink.filter(s => s.id !== u.add); else u.del.slice().reverse().forEach(([at, s]) => b.ink.splice(Math.min(at, b.ink.length), 0, s));
    b.updated = "now"; save(); inkRepaint();
  }
  document.addEventListener("pointerdown", e => {
    const lay = e.target.closest && e.target.closest("#canvas > .cv-draw-layer"); if (!lay) return;
    e.preventDefault();
    if (e.pointerType === "pen") inkPenSeen = true;
    if (e.pointerType === "touch") {
      inkTouch.set(e.pointerId, [e.clientX, e.clientY]);
      if (inkPenSeen || inkTouch.size > 1) { if (inkCur && inkCur.touch) inkStop(!!inkCur.erase); return; } // this touch scrolls; a stroke a finger had begun is dropped
    }
    if (e.button === 2) return; // a pen's barrel button that works as a right click does not draw
    if (inkCur) inkStop(true); // a stroke whose end never arrived is finished first
    const cv = lay.parentElement, b = curBoard(); if (!b) return;
    try { lay.setPointerCapture(e.pointerId); } catch (_) {}
    const base = { pid: e.pointerId, touch: e.pointerType === "touch", pen: e.pointerType === "pen", cv, b };
    // the eraser tool, or a pen's eraser: its erase button held down (as on the Surface Pen) or the pen turned round
    if (cvPen.tool === "eraser" || e.button === 5 || e.buttons & 32) { inkLast = null; inkCur = Object.assign(base, { erase: true, gone: [] }); cv.classList.add("erasing"); inkErase(cvPt(cv, e)); return; }
    const mk = cvPen.tool === "marker", g = document.createElementNS("http://www.w3.org/2000/svg", "g"), q = cvPt(cv, e), L = inkLast; inkLast = null;
    let more = { size: (mk ? INK_MW : INK_PW)[cvPen.size] || 3, w: null, st: { id: uid("ik"), k: mk ? "m" : "p", c: mk ? cvPen.marker : cvPen.pen, p: [] } };
    // a pen that touches down again right away, next to where the last stroke ended, lost contact for a moment (older pens do): the line carries on
    if (L && L.b === b && L.st.k === more.st.k && performance.now() - L.t < 100 && (b.ink || []).includes(L.st)) {
      const p = L.st.p, n = p.length;
      if (Math.hypot(q[0] - p[n - 3], q[1] - p[n - 2]) < 24) {
        b.ink.splice(b.ink.indexOf(L.st), 1); const u = inkUndo.map(x => x.add).lastIndexOf(L.st.id); if (u >= 0) inkUndo.splice(u, 1);
        more = { size: L.size, w: L.w, pr: L.pr, st: L.st }; inkRepaint();
      }
    }
    cv.querySelector(":scope > svg.cv-ink").appendChild(g);
    inkCur = Object.assign(base, { g }, more);
    inkAdd(e); inkWait(inkCur, inkCur.at);
  });
  document.addEventListener("contextmenu", e => { if (e.target.closest && e.target.closest("#canvas > .cv-draw-layer")) e.preventDefault(); }); // no browser menu from the pen's right-click button
  document.addEventListener("pointermove", e => {
    if (e.pointerType === "pen" && !inkCur && cvDrawOn) { const cv = document.getElementById("canvas"); if (cv) cv.classList.toggle("erasing", cvPen.tool === "eraser" || !!(e.buttons & 32)); } // the eraser cursor while it hovers
    if (e.pointerType === "touch" && inkTouch.has(e.pointerId)) {
      const last = inkTouch.get(e.pointerId); inkTouch.set(e.pointerId, [e.clientX, e.clientY]);
      if (inkPenSeen || inkTouch.size > 1) { const wr = document.querySelector(".canvas-wrap"); if (wr) { wr.scrollLeft -= (e.clientX - last[0]) / inkTouch.size; wr.scrollTop -= (e.clientY - last[1]) / inkTouch.size; } return; }
    }
    if (!inkCur || e.pointerId !== inkCur.pid) return;
    const evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    (evs.length ? evs : [e]).forEach(ev => {
      const c = inkCur; if (!c) return;
      if (c.erase) inkErase(cvPt(c.cv, ev)); else if (c.adj) { if (inkHere(c)) inkPose(c, cvPt(c.cv, ev)); } else inkAdd(ev);
    });
    if (inkCur && !inkCur.erase && !inkCur.adj && inkCur.at) inkWait(inkCur, inkCur.at);
  });
  const inkUp = e => { if (e.pointerType === "touch") inkTouch.delete(e.pointerId); if (inkCur && e.pointerId === inkCur.pid) inkStop(true); };
  document.addEventListener("pointerup", inkUp); document.addEventListener("pointercancel", inkUp);
  document.addEventListener("keydown", e => {
    if (!cvDrawOn || layer || menuEl || !document.getElementById("canvas") || /INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return;
    const k = e.key.toLowerCase(), tools = { p: "pen", h: "marker", e: "eraser" };
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && k === "z") { e.preventDefault(); e.stopImmediatePropagation(); inkUndoDo(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cvDrawOn = false; render(); }
    else if (!e.metaKey && !e.ctrlKey && !e.altKey && tools[k]) { e.preventDefault(); e.stopImmediatePropagation(); A["ink-tool"](tools[k]); }
  }, true);
  document.addEventListener("keydown", e => {
    if (e.target.classList && e.target.classList.contains("cv-lbl") && e.key === "Enter") { e.preventDefault(); e.target.blur(); return; }
    if (!cvSel || layer || menuEl || !document.getElementById("canvas") || /INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopImmediatePropagation(); A.cvln("del"); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cvSel = null; cvDraw(); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); cvEditLabel(cvSel); }
  }, true);

  // keep the assistant draft across re-renders
  document.addEventListener("input", e => { const ed = e.target.dataset && e.target.dataset.edit || ""; if (ed.startsWith("goal-title:")) document.querySelectorAll(`[data-gt="${ed.slice(11)}"]`).forEach(n => n.textContent = e.target.innerText.trim()); if (ed.startsWith("todo-text:")) document.querySelectorAll(`[data-tt="${ed.slice(10)}"]`).forEach(n => n.textContent = e.target.innerText.trim());
    if (e.target.id === "asst-prompt") S.asst.draft = e.target.value; if (e.target.id === "dump-text") S.dump.text = e.target.value;
    if (e.target.id === "prompt") { S.ai.draft = e.target.value; aiGrow(e.target); aiSlashSync(e.target); } });
  // the slash menu by mouse: a press picks (the field keeps the focus), hovering marks; leaving the field closes it
  document.addEventListener("pointerdown", e => { const it = e.target.closest && e.target.closest("[data-slash]"); if (!it || !S.ai.slash) return; e.preventDefault(); aiRun(S.ai.slash.list[+it.dataset.slash]); });
  document.addEventListener("pointerover", e => { const it = e.target.closest && e.target.closest("[data-slash]"); if (it && S.ai.slash && +it.dataset.slash !== S.ai.slash.i) aiSlashMark(+it.dataset.slash); });
  document.addEventListener("focusout", e => { if (e.target.id === "prompt") aiSlashClose(); });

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
    if (kind === "chat-title") { const ch = D.chats.find(x => x.id === id); if (ch) { if (text) ch.title = text; else el.textContent = ch.title; document.querySelectorAll(`.sidebar [data-a="go:ai/${id}"] .lbl`).forEach(x => x.textContent = ch.title); } }
    if (kind === "deck-name") { const k = find("deck", id); if (k) { if (text) k.name = text; else el.textContent = k.name; } }
    if (kind === "board-name") { const b = board(id); if (b) { if (text) b.name = text; else el.textContent = b.name; document.querySelectorAll(`.sidebar [data-a="go:plan/boards/${id}"] .lbl`).forEach(x => x.textContent = b.name); } }
    if (kind === "bcol-name") { const b = board(id), c = b && b.cols.find(x => x.id === n); if (c) { if (text) c.name = text; else el.textContent = c.name; } }
    save();
  });

  document.addEventListener("keydown", e => {
    const typing = /INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") { e.preventDefault(); if (!layer) openPalette(); else if (layer.querySelector(".palette")) closeLayer(); return; } // search; the browser's "save page" never shows
    // new: Ctrl+C (⌘C) like C, in the calendar an event on the day shown; selected text or a focused field still copies
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c" && !typing && !layer && !String(getSelection())) {
      e.preventDefault(); if (S.route === "pin/calendar") openCreate({ t: "event", date: S.cal.date, folder: S.cal.folder || null }); else openCreate(); return;
    }
    if (e.target.closest && e.target.closest("[data-dk-form]")) { // a card on a deck page: Enter goes to the back, Ctrl/Cmd+Enter saves, Esc cancels
      if (e.key === "Escape") { e.preventDefault(); A["dk-x"](); return; }
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); A["dk-save"](); return; }
      if (e.key === "Enter" && !e.shiftKey && e.target.classList.contains("dk-f-a")) { e.preventDefault(); A["dk-save"](); return; }
      if (e.key === "Enter" && !e.shiftKey && e.target.classList.contains("dk-f-q")) { e.preventDefault(); const t = e.target.closest("[data-dk-form]").querySelector(".dk-f-a"); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return; } // the caret at the end of the back
    }
    if (e.target.id === "prompt") { // the AI chat
      const sl = S.ai.slash;
      if (sl && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); aiSlashMove(e.key === "ArrowDown" ? 1 : -1); return; }
      if (sl && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) { e.preventDefault(); aiRun(sl.list[sl.i], e.target); return; }
      if (sl && e.key === "Escape") { e.preventDefault(); aiSlashClose(); return; }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); aiSend(e.target.value); return; }
    }
    if (e.key === "Escape" && /^folder-name:/.test((e.target.dataset && e.target.dataset.edit) || "")) { const f = folder(e.target.dataset.edit.split(":")[1]); if (f) e.target.textContent = f.name; e.target.blur(); return; }
    if (e.key === "Escape") { if (menuEl) closeMenu(); else if (layer) closeLayer(); else if (calPop) closeCalPop(); else if (typing) e.target.blur(); else if (S.panel) closePanel(); return; }
    if (e.altKey && layer && S.draft && layer.querySelector(".nd") && /^Digit[1-9]$/.test(e.code)) { e.preventDefault(); const T = newTypes(S.draft.space)[+e.code.slice(5) - 1]; if (T) setCreateType(T[0]); return; }
    if (e.key === "Enter" && e.target.dataset && /^todo-text:/.test(e.target.dataset.edit || "")) { e.preventDefault(); e.target.blur(); return; }
    if (e.target.id === "gs-new" && e.key === "Enter") { // a new milestone; the field stays ready for the next one
      e.preventDefault(); const g = find("goal", e.target.dataset.goal), text = e.target.value.trim();
      if (g && text) { (g.steps = g.steps || []).push({ id: uid("gs"), text, done: false }); render(); const n = document.getElementById("gs-new"); n && n.focus(); }
      return;
    }
    if (e.key === "Enter" && e.target.dataset && /^(goal-title|goal-step|board-name|bcol-name|folder-name|deck-name|chat-title):/.test(e.target.dataset.edit || "")) { e.preventDefault(); e.target.blur(); return; }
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
  // keep the marked #tags under the text: after typing, moving the caret or scrolling the field
  const isTagInput = t => t && t.matches && t.matches(".tg-field>input");
  ["input", "keyup", "click", "focusin"].forEach(k => document.addEventListener(k, e => { if (isTagInput(e.target)) tagSync(e.target); }));
  document.addEventListener("scroll", e => { if (isTagInput(e.target)) tagSync(e.target); }, true);
  document.addEventListener("selectionchange", () => { if (isTagInput(document.activeElement)) tagSync(document.activeElement); });
  document.addEventListener("input", e => {
    if (e.target.id !== "td-q") return;
    const pos = e.target.selectionStart; todoFilter().q = e.target.value; render();
    const q = document.getElementById("td-q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
  });
  document.addEventListener("keydown", e => { if ((e.target.id === "tg-h" || e.target.id === "tg-m") && e.key === "Enter") { e.preventDefault(); A["dur-save"](); } });
  // Settings › Tags: a name changes when the field is left (Enter leaves it); the last field adds one
  document.addEventListener("change", e => { const i = e.target; if (!i.matches || !i.matches(".tg-name[data-tag]")) return;
    const r = tagRename(i.dataset.tag, i.value); if (!r) { i.value = i.dataset.tag; return; } render(); toast(r[1] ? `Merged into “${r[0]}”` : `Renamed to “${r[0]}”`); });
  document.addEventListener("keydown", e => { const i = e.target; if (e.key !== "Enter" || !i.matches || !i.matches(".tg-name")) return; e.preventDefault();
    if (i.id !== "tag-new") return i.blur(); const k = tagKey(i.value); if (!k) return;
    const had = tagFind(k), n = tagEnsure(k); render(); toast(had ? `“${n}” is already a tag` : `Tag “${n}” added`); const f = document.getElementById("tag-new"); f && f.focus(); });
  document.addEventListener("keydown", e => { if (e.target.id === "tm-q" && e.key === "Enter") { e.preventDefault(); if (D.timer.running) e.target.blur(); else tmStart(); } });

  // a saved space that is gone means Start; a page that needs a space opens in its own (or the last one)
  if (S.route === "start" || (S.space && !spaceById(S.space))) S.space = null;
  if (!S.space && !/^(start|pin|settings)$/.test(S.route.split("/")[0])) S.space = routeSpace(S.route) || lastSpaceId();
  // every tag in use is on the list (time tracking and older saves named some without one)
  tagHolders().forEach(x => { if (x.tags) tagsSet(x, [...new Set(x.tags.map(tagEnsure).filter(Boolean))]); });
  render();
})();
