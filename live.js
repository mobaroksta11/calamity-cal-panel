/* Calamity Cal — live panel (static GitHub Pages build).
 *
 * Flow: the visitor's browser POSTs the job to a public ntfy topic; the
 * maker machine (the worker on Mobarok's VM) reads that stream, runs the
 * real chain (story -> scenes -> voice -> video) and publishes a status
 * JSON after every step. This page polls that status JSON, in order:
 *   1. status/<jobId>.json on this same Pages site (worker outbox synced
 *      into the repo by the parent agent's browser route)
 *   2. the same file through the GitHub API raw read, when CONFIG.repo
 *      is set below at upload time
 *   3. a Google Drive hosted status JSON (uc?export=download), when
 *      CONFIG.driveStatusFileId is set. NOTE: tested 2026-12-04 — Drive
 *      writes work without approval, but the anyone-with-the-link share
 *      is blocked behind an approval card, so today this channel returns
 *      the Google sign in page and simply never matches. It wakes up on
 *      its own if that share is ever approved. See ../STATUS-CHANNEL.md.
 */
const CONFIG = {
  ntfyBase: "https://ntfy.envs.net",
  ntfyTopic: "calpanel-jobs-7f3k9d2x8q",
  repo: "mobaroksta11/calamity-cal-panel",               // e.g. "mobarokhossain/calamity-cal-panel" — set at upload time
  driveStatusFileId: "",  // dormant until the Drive share is approved
  pollMs: 4000,
  pollTimeoutMs: 30 * 60 * 1000,
};

const $ = (s) => document.querySelector(s);

const STEP_KEYS = ["story", "scenes", "voice", "video"];
const STEP_LABELS = {
  en: ["Writing the story", "Planning the scenes", "Making the voice", "Making the video"],
  bn: ["গল্প লেখা হচ্ছে", "দৃশ্য সাজানো হচ্ছে", "গলা তৈরি হচ্ছে", "video বানানো হচ্ছে"],
};
const STATUS_WORD = {
  en: { running: "working…", done: "done ✓", blocked: "stopped here", failed: "failed", waiting: "waiting" },
  bn: { running: "চলছে…", done: "হয়ে গেছে ✓", blocked: "এখানে থেমেছে", failed: "হয়নি", waiting: "অপেক্ষায়" },
};
const ICON = { running: "◌", done: "✓", blocked: "!", failed: "✕", waiting: "·" };
const FINAL_STATES = ["done", "stopped_at_video", "failed"];

let choice = { language: "en", length: "short" };
let pollTimer = null;

/* ---------------- choices + chips ---------------- */
function wireSeg(id, key) {
  const seg = $(id);
  seg.querySelectorAll(".seg-btn").forEach((b) => {
    b.onclick = () => {
      seg.querySelectorAll(".seg-btn").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      choice[key] = b.dataset.value;
    };
  });
}
wireSeg("#seg-lang", "language");
wireSeg("#seg-length", "length");

document.querySelectorAll(".chip").forEach((chip) => {
  chip.onclick = () => {
    $("#prompt").value = chip.dataset.text;
    if (chip.dataset.lang && chip.dataset.lang !== choice.language) {
      choice.language = chip.dataset.lang;
      document.querySelectorAll("#seg-lang .seg-btn").forEach((x) =>
        x.classList.toggle("active", x.dataset.value === choice.language));
    }
    $("#prompt").focus();
  };
});

/* ---------------- job submit + status polling ---------------- */
function makeJobId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `job-${Date.now().toString(36)}-${rand}`;
}

function statusUrls(jobId) {
  const urls = [`status/${jobId}.json`];
  if (CONFIG.repo) {
    urls.push({
      url: `https://api.github.com/repos/${CONFIG.repo}/contents/status/${jobId}.json`,
      headers: { Accept: "application/vnd.github.raw" },
    });
  }
  if (CONFIG.driveStatusFileId) {
    urls.push(`https://drive.google.com/uc?export=download&id=${CONFIG.driveStatusFileId}`);
  }
  return urls;
}

async function fetchStatus(jobId) {
  for (const entry of statusUrls(jobId)) {
    const url = typeof entry === "string" ? entry : entry.url;
    const headers = typeof entry === "string" ? {} : entry.headers || {};
    try {
      const r = await fetch(url, { headers, cache: "no-store" });
      if (!r.ok) continue;
      const data = await r.json();
      if (data && data.id === jobId && Array.isArray(data.steps)) return data;
    } catch (e) { /* channel not up yet — try the next one */ }
  }
  return null;
}

function renderTracker(lang, status) {
  const labels = STEP_LABELS[lang], words = STATUS_WORD[lang];
  const tracker = $("#tracker");
  tracker.innerHTML = "";
  const byKey = {};
  if (status) for (const s of status.steps) byKey[s.key] = s;
  STEP_KEYS.forEach((key, i) => {
    const s = byKey[key];
    const st = s ? s.status : "waiting";
    const row = document.createElement("div");
    row.className = `track-row ${st}`;
    row.innerHTML = `<div class="track-icon">${ICON[st] || "·"}</div>
      <div class="track-name">${labels[i]}</div>
      <div class="track-status">${words[st] || st}</div>`;
    tracker.appendChild(row);
    if (s && s.detail) {
      const d = document.createElement("div");
      d.className = "muted";
      d.style.padding = "0 2px 6px 47px";
      d.textContent = s.detail;
      tracker.appendChild(d);
    }
  });
  const logLines = [];
  if (status) {
    if (status.note) logLines.push(status.note);
    for (const s of status.steps) if (s.detail) logLines.push(`${s.key}: ${s.detail}`);
  }
  $("#job-log").textContent = logLines.join("\n");
}

function showFinal(status, lang) {
  if (status.state === "done" && status.resultUrl) {
    /* Clean done view (Mobarok's order, 2026-12-04): when a job is
     * finished, the page shows ONLY the video — no step tracker, no
     * working log, no summary or internal notes, no extra links. */
    $("#tracker").hidden = true;
    const logbox = $("#job-log").closest("details");
    if (logbox) logbox.hidden = true;
    $("#job-summary").hidden = true;
    const box = $("#job-result");
    box.innerHTML = "";
    const v = document.createElement("video");
    v.controls = true;
    v.src = status.resultUrl;
    v.style.width = "100%";
    v.style.borderRadius = "12px";
    box.appendChild(v);
    const dl = document.createElement("a");
    dl.className = "btn primary";
    dl.href = status.resultUrl;
    dl.setAttribute("download", "");
    dl.textContent = lang === "bn" ? "⬇ Video টা নামাও · Download" : "⬇ Download the video";
    box.appendChild(dl);
    box.hidden = false;
    return;
  }
  if (status.summary) {
    const sm = $("#job-summary");
    sm.textContent = status.summary;
    sm.hidden = false;
  }
  const box = $("#job-result");
  box.innerHTML = "";
  if (status.resultUrl) {
    const a = document.createElement("a");
    a.className = "btn primary";
    a.href = status.resultUrl;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = lang === "bn" ? "🎬 Video টা দেখো · Watch the video" : "🎬 Watch the video";
    box.appendChild(a);
  }
  if (status.voiceUrl) {
    const wrap = document.createElement("div");
    wrap.innerHTML = `<div class="muted">🔊 গলাটা শুনে দেখো · Hear the voice</div>`;
    const au = document.createElement("audio");
    au.controls = true;
    au.src = status.voiceUrl;
    wrap.appendChild(au);
    box.appendChild(wrap);
  }
  box.hidden = box.children.length === 0;
}

$("#generate").onclick = async () => {
  const prompt = $("#prompt").value.trim();
  if (!prompt) {
    alert("আগে idea টা লেখো · Type your idea first.");
    $("#prompt").focus();
    return;
  }
  const btn = $("#generate");
  btn.disabled = true;
  btn.textContent = "⏳ পাঠানো হচ্ছে…";

  const job = {
    id: makeJobId(),
    prompt,
    language: choice.language,
    length: choice.length,
    created: new Date().toISOString(),
  };

  try {
    const r = await fetch(`${CONFIG.ntfyBase}/${CONFIG.ntfyTopic}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(job),
    });
    if (!r.ok) throw new Error(`ntfy answered ${r.status}`);
  } catch (e) {
    alert("পাঠানো যায়নি · Could not send the idea. আবার চেষ্টা করো।");
    btn.disabled = false;
    btn.textContent = "🎬 Video বানাও";
    return;
  }

  btn.textContent = "⏳ কাজ চলছে…";
  const box = $("#progress");
  box.hidden = false;
  $("#tracker").hidden = false;
  const logbox0 = $("#job-log").closest("details");
  if (logbox0) logbox0.hidden = false;
  $("#job-summary").hidden = true;
  $("#job-result").hidden = true;
  box.scrollIntoView({ behavior: "smooth" });

  const lang = choice.language;
  renderTracker(lang, null);
  $("#job-log").textContent =
    (lang === "bn"
      ? "Idea টা পাঠানো হয়েছে। Maker machine টা নিলেই এখানে ধাপে ধাপে দেখা যাবে।"
      : "Your idea was sent. As soon as the maker machine picks it up, the steps will appear here.");

  clearInterval(pollTimer);
  const started = Date.now();
  pollTimer = setInterval(async () => {
    const status = await fetchStatus(job.id);
    if (status) {
      renderTracker(lang, status);
      if (FINAL_STATES.includes(status.state)) {
        clearInterval(pollTimer);
        showFinal(status, lang);
        btn.disabled = false;
        btn.textContent = "🎬 Video বানাও";
      }
    } else if (Date.now() - started > CONFIG.pollTimeoutMs) {
      clearInterval(pollTimer);
      const sm = $("#job-summary");
      sm.textContent = lang === "bn"
        ? "অনেকক্ষণ কোনো খবর এল না। কাজটা পেছনে চলতেই থাকবে — পরে এই page টা আবার খুলে দেখো।"
        : "No news for a long while. The work keeps running in the background — open this page again later.";
      sm.hidden = false;
      btn.disabled = false;
      btn.textContent = "🎬 Video বানাও";
    }
  }, CONFIG.pollMs);
};
