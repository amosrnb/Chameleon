// Sample folder: one folder holding every kind of element, added once next to whatever is already in the workspace.
// Remove the <script src="demo.js"> line in index.html to leave it out of new workspaces.
// The dates are written as if today were 13 Oct 2026; app.js moves them once so they sit around the real today.
window.DEMO = {
  id: "biology-exam", // remembered in the saved data, so a deleted sample doesn't come back
  items: {
    folders: [
      { id: "demo-bio", name: "Biology exam", parent: null, icon: "flask-conical", color: "green", desc: "Everything for the biology exam.", project: { target: "20 Nov" } },
    ],
    todos: [
      // overdue
      { id: "demo-t1", text: "Summarise chapter 3: cell division", due: "09 Oct", prio: 2, folder: "demo-bio" },
      // planned in the calendar: this one is over and not ticked off, the other one is still ahead
      { id: "demo-t2", text: "Draw the mitosis diagram", due: "12 Oct", dur: 90, prio: 3, folder: "demo-bio" },
      { id: "demo-t3", text: "Practise genetics problems", due: "16 Oct", dur: 90, prio: 2, folder: "demo-bio" },
      // today and upcoming
      { id: "demo-t4", text: "Go through the lab report feedback", due: "13 Oct", prio: 1, folder: "demo-bio" },
      { id: "demo-t5", text: "Make flashcards for chapter 4", due: "15 Oct", prio: 3, folder: "demo-bio" },
      { id: "demo-t6", text: "Write practice exam A", due: "28 Oct", prio: 2, folder: "demo-bio" },
      { id: "demo-t7", text: "Write practice exam B", due: "11 Nov", prio: 2, folder: "demo-bio" },
      // no date
      { id: "demo-t8", text: "Ask the tutor about meiosis", prio: 0, folder: "demo-bio" },
      // done
      { id: "demo-t9", text: "Read chapter 1", due: "28 Sep", prio: 3, folder: "demo-bio", done: true },
      { id: "demo-t10", text: "Read chapter 2", due: "05 Oct", prio: 3, folder: "demo-bio", done: true },
      { id: "demo-t11", text: "Summarise chapter 2", due: "08 Oct", prio: 3, folder: "demo-bio", done: true },
    ],
    events: [
      { id: "demo-e1", title: "Biology exam", cal: "cal-me", date: "2026-11-20", start: 540, end: 660, loc: "Hall B", reminders: [1440], guests: [], exdates: [], folder: "demo-bio" },
      { id: "demo-e2", title: "Office hours", cal: "cal-me", date: "2026-10-22", start: 840, end: 870, loc: "Room 214", reminders: [10], guests: [], exdates: [], folder: "demo-bio" },
      { id: "demo-e3", title: "Study retreat", cal: "cal-me", date: "2026-10-12", endDate: "2026-10-14", allDay: true, reminders: [], guests: [], exdates: [], folder: "demo-bio" },
      { id: "demo-e4", title: "Deep work: genetics", type: "focus", cal: "cal-me", date: "2026-10-14", start: 600, end: 720, reminders: [], guests: [], exdates: [], busy: "busy", folder: "demo-bio" },
      // repeats, so it shows in the calendar but not on the timeline
      { id: "demo-e5", title: "Study group", cal: "cal-me", date: "2026-10-01", start: 1020, end: 1080, reminders: [10], guests: [], exdates: [], rrule: { freq: "weekly", interval: 1, days: [4] }, folder: "demo-bio" },
      // time blocks of the two planned ToDos; the folder sits on the ToDo
      { id: "demo-e6", title: "Draw the mitosis diagram", todo: "demo-t2", cal: "cal-me", date: "2026-10-12", start: 960, end: 1050, reminders: [], guests: [], exdates: [] },
      { id: "demo-e7", title: "Practise genetics problems", todo: "demo-t3", cal: "cal-me", date: "2026-10-16", start: 840, end: 930, reminders: [], guests: [], exdates: [] },
    ],
    timelines: [
      { id: "demo-p1", name: "Read the textbook", start: "2026-09-21", end: "2026-10-09", folder: "demo-bio", done: true },
      { id: "demo-p2", name: "Active recall", start: "2026-10-12", end: "2026-11-06", folder: "demo-bio" },
      { id: "demo-p3", name: "Final revision", start: "2026-11-09", end: "2026-11-19", folder: "demo-bio" },
    ],
    horizons: [
      { id: "demo-g1", h: "now", title: "Pass the exam with a 1.5", conf: "on", folder: "demo-bio", target: "2026-11-20" },
      { id: "demo-g2", h: "next", title: "Know every genetics card", conf: "risk", folder: "demo-bio", target: "2026-11-06" },
      { id: "demo-g3", h: "later", title: "Read the extra chapter on ecology", conf: "idea", folder: "demo-bio" }, // no target date: not on the timeline yet
    ],
    decks: [
      { id: "demo-d1", name: "Cell biology", last: "2d", folder: "demo-bio", sr: { on: true, every: 4, next: "2026-10-15" },
        sessions: [{ date: "2026-10-03", good: 3, total: 5 }, { date: "2026-10-07", good: 4, total: 5 }, { date: "2026-10-11", good: 4, total: 5 }], cards: [
        { q: "Where does cellular respiration mainly take place?", a: "In the mitochondria", known: true },
        { q: "What do ribosomes make?", a: "Proteins", known: true },
        { q: "Which phase of mitosis lines the chromosomes up at the middle?", a: "Metaphase", known: true },
        { q: "What does the cell membrane consist of?", a: "A phospholipid bilayer", known: true },
        { q: "How many daughter cells does meiosis produce?", a: "Four" },
      ] },
      { id: "demo-d2", name: "Genetics", last: "5d", folder: "demo-bio", sr: { on: true, every: 2, next: "2026-10-10" },
        sessions: [{ date: "2026-09-30", good: 1, total: 4 }, { date: "2026-10-08", good: 2, total: 4 }], cards: [
        { q: "What is an allele?", a: "One version of a gene", known: true },
        { q: "What does homozygous mean?", a: "Two identical alleles for a gene", known: true },
        { q: "Which base pairs with adenine in DNA?", a: "Thymine" },
        { q: "What is a codon?", a: "Three bases that code for one amino acid" },
      ] },
    ],
    notes: [
      { id: "demo-n1", title: "Mitosis in short", body: "Prophase: chromosomes condense.\nMetaphase: they line up in the middle.\nAnaphase: the chromatids separate.\nTelophase: two nuclei form.", labels: [], updated: "2d", folder: "demo-bio" },
      { id: "demo-n2", title: "Questions for office hours", body: "How much of the lab work is in the exam?\nDo we need the full Krebs cycle?", labels: [], updated: "1d", folder: "demo-bio" },
    ],
    stickies: [
      { id: "demo-s1", text: "Exam: bring calculator and ID", color: "amber", updated: "1d", folder: "demo-bio" },
    ],
    canvases: [
      { id: "demo-b1", name: "Cell overview", updated: "3d", folder: "demo-bio", items: [
        { id: "demo-cv1", kind: "card", text: "Nucleus: holds the DNA", x: 60, y: 60, w: 220 },
        { id: "demo-cv2", kind: "card", text: "Mitochondria: make ATP", x: 340, y: 60, w: 220 },
        { id: "demo-cv3", kind: "sticky", text: "Add the chloroplast", x: 200, y: 220, w: 180, color: "green" },
      ] },
    ],
    pages: [
      { id: "demo-pg1", icon: "book-open", title: "Exam topics", folder: "demo-bio", body: ["The exam covers cell biology, cell division and genetics.", "Lab work counts for about a fifth of the points."] },
    ],
    // this week's time sheet (Mon–Sun), on the planned ToDos
    timeEntries: [
      { todo: "demo-t2", hours: [1.5, 0, 0, 0, 0, 0, 0] },
      { todo: "demo-t4", hours: [0, 1, 0, 0, 0, 0, 0] },
    ],
    // time before this week: most weekdays over the last four weeks
    timeLog: (() => {
      const out = [], mins = [60, 0, 90, 45, 30, 120, 0, 75, 60, 0];
      for (let i = 0; i < 28; i++) {
        const d = new Date(2026, 8, 14 + i), min = mins[i % mins.length];
        if (d.getDay() % 6 && min) out.push({ id: "demo-tm" + i, date: [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-"), min, folder: "demo-bio" });
      }
      return out;
    })(),
  },
};
