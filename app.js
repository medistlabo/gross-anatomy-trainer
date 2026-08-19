const app = document.querySelector("#app");
const navButtons = [...document.querySelectorAll("[data-view]")];

const SECTION_NAMES = { 1: "問1・穴埋め", 2: "問2・和文選択", 3: "問3・英文選択" };
const MODE_NAMES = { frequency: "頻度順", random: "ランダム", wrong: "間違えた問題", mock: "過去問型ランダム" };
const PAGE_SIZE = 50;

let questions = [];
let themes = [];
let questionById = new Map();
let activeView = location.hash.slice(1) || "overview";
let session = null;
let listPage = 0;

const store = {
  get wrongIds() { return JSON.parse(localStorage.getItem("anatomy-wrong-ids") || "[]"); },
  set wrongIds(value) { localStorage.setItem("anatomy-wrong-ids", JSON.stringify([...new Set(value)])); },
  get stats() { return JSON.parse(localStorage.getItem("anatomy-stats") || "{}"); },
  set stats(value) { localStorage.setItem("anatomy-stats", JSON.stringify(value)); },
  get settings() { return JSON.parse(localStorage.getItem("anatomy-settings") || '{"mode":"frequency","count":"20","section":"all"}'); },
  set settings(value) { localStorage.setItem("anatomy-settings", JSON.stringify(value)); },
};

function escapeHtml(value = "") {
  return String(value).replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}

function normalizeAnswer(value = "") {
  return value.normalize("NFKC").toLowerCase().replace(/[\s・,，、.。\-―ー_＿()（）]/g, "");
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function uniqueByTheme(items) {
  const seen = new Set();
  return items.filter((question) => {
    if (seen.has(question.theme_id)) return false;
    seen.add(question.theme_id);
    return true;
  });
}

function buildMock(candidates, count) {
  const uniqueCandidates = uniqueByTheme(shuffle(candidates));
  const actualCount = Math.min(count, uniqueCandidates.length);
  const target = { 1: Math.round(actualCount * .3), 2: Math.round(actualCount * .5) };
  target[3] = Math.max(0, actualCount - target[1] - target[2]);
  const picked = [1, 2, 3].flatMap((section) => uniqueCandidates.filter((question) => question.section === section).slice(0, target[section]));
  const pickedIds = new Set(picked.map((question) => question.id));
  const remaining = uniqueCandidates.filter((question) => !pickedIds.has(question.id));
  return shuffle([...picked, ...remaining.slice(0, actualCount - picked.length)]);
}

function setView(view) {
  activeView = ["overview", "practice", "questions", "frequency", "wrong"].includes(view) ? view : "overview";
  if (location.hash !== `#${activeView}`) history.replaceState(null, "", `#${activeView}`);
  navButtons.forEach((button) => button.toggleAttribute("aria-current", button.dataset.view === activeView));
  render();
  app.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function attemptsSummary() {
  return Object.values(store.stats).reduce((result, value) => ({ attempts: result.attempts + value.attempts, correct: result.correct + value.correct }), { attempts: 0, correct: 0 });
}

function stat(value, label) {
  return `<article class="stat"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></article>`;
}

function renderOverview() {
  const summary = attemptsSummary();
  const rate = summary.attempts ? `${Math.round(summary.correct / summary.attempts * 100)}%` : "—";
  const topRows = themes.slice(0, 10).map((theme) => `<tr><td class="cell-rank">${theme.rank}</td><td class="cell-rank"><strong>${theme.frequency}</strong></td><td class="cell-nowrap">${escapeHtml(theme.exam_ids.join("・"))}</td><td>${escapeHtml(theme.label)}</td></tr>`).join("");
  app.innerHTML = `
    <section class="stack">
      <div class="hero">
        <div class="hero-copy">
          <span class="eyebrow">Gross anatomy / 6 examinations</span>
          <h1>600問を、出題傾向から攻略する。</h1>
          <p class="lead">6回分の過去問を原文のまま収録。頻出テーマ、無作為出題、誤答復習、過去問型の配分から学習できます。</p>
          <div class="row"><button class="button primary" type="button" data-action="go-practice">演習を始める</button><button class="button" type="button" data-action="go-frequency">頻出テーマを見る</button></div>
        </div>
        <div class="callout"><strong>最頻出テーマ</strong>${escapeHtml(themes[0].label)}<br><span class="pill accent">6回中6回</span></div>
      </div>
      <div class="stats-grid">
        ${stat(questions.length, "収録問題")}
        ${stat(themes.filter((theme) => theme.frequency > 1).length, "複数回出題テーマ")}
        ${stat(store.wrongIds.length, "復習待ち")}
        ${stat(rate, `正答率（${summary.attempts}回答）`)}
      </div>
      <section class="stack-sm">
        <div class="row"><h2>頻出テーマ Top 10</h2><span class="row-end pill">問題文＋選択肢で集計</span></div>
        <div class="table-wrap"><table><thead><tr><th>順位</th><th>回数</th><th>登場回</th><th>代表設問</th></tr></thead><tbody>${topRows}</tbody></table></div>
      </section>
    </section>`;
}

function renderPracticeSetup() {
  let settings = store.settings;
  const countOptions = [5, 10, 20, 30, 50, 100, 200, 389];
  if (!countOptions.includes(Number(settings.count))) {
    settings = { ...settings, count: "389" };
    store.settings = settings;
  }
  const wrongCount = store.wrongIds.length;
  app.innerHTML = `
    <section class="stack">
      <div><span class="eyebrow">Practice</span><h1>演習設定</h1></div>
      <div class="panel-grid">
        <section class="panel"><div class="panel-header"><h2>出題条件</h2></div><div class="panel-body form-grid">
          <div class="field"><label for="mode">出題モード</label><select id="mode">
            <option value="frequency" ${settings.mode === "frequency" ? "selected" : ""}>頻度順</option>
            <option value="random" ${settings.mode === "random" ? "selected" : ""}>ランダム</option>
            <option value="wrong" ${settings.mode === "wrong" ? "selected" : ""} ${wrongCount ? "" : "disabled"}>間違えた問題（${wrongCount}問）</option>
            <option value="mock" ${settings.mode === "mock" ? "selected" : ""}>過去問型ランダム（30/50/20）</option>
          </select></div>
          <div class="field"><label for="count">演習数</label><select id="count">${countOptions.map((value) => `<option value="${value}" ${settings.count === String(value) ? "selected" : ""}>${value === 389 ? "全テーマ（最大389問）" : `${value}問`}</option>`).join("")}</select></div>
          <div class="field"><label for="section">大問</label><select id="section" ${settings.mode === "mock" ? "disabled" : ""}>
            <option value="all" ${settings.section === "all" ? "selected" : ""}>すべて</option>
            <option value="1" ${settings.section === "1" ? "selected" : ""}>問1・穴埋め</option>
            <option value="2" ${settings.section === "2" ? "selected" : ""}>問2・和文選択</option>
            <option value="3" ${settings.section === "3" ? "selected" : ""}>問3・英文選択</option>
          </select></div>
          <button class="button primary" type="button" data-action="start-session">演習を開始</button>
        </div></section>
        <section class="stack-sm">
          <h2>${escapeHtml(MODE_NAMES[settings.mode])}</h2>
          <p class="lead">${settings.mode === "frequency" ? "出題回数が多いテーマから順に演習します。" : settings.mode === "random" ? "指定した大問から重複なしで無作為に選びます。" : settings.mode === "wrong" ? "過去に誤答した問題だけを復習します。" : "過去問の構成比率（問1:30%、問2:50%、問3:20%）に近づけて出題します。"}</p>
          <div class="callout"><strong>重複なしで出題</strong>同じ・類似テーマ（同一theme_id）は、1回の演習に1問だけ出題します。指定数が該当範囲のテーマ数を超える場合は、出題可能な全テーマを出題します。</div>
          <div class="callout"><strong>採点について</strong>選択問題は正答記号で自動採点します。穴埋めは正答表記との一致で採点し、スラッシュや「or」で示された別名も受け付けます。</div>
        </section>
      </div>
    </section>`;
}

function startSession(overrideMode) {
  const mode = overrideMode || document.querySelector("#mode")?.value || store.settings.mode;
  const count = Number(document.querySelector("#count")?.value || store.settings.count);
  const section = document.querySelector("#section")?.value || store.settings.section;
  store.settings = { mode, count: String(count), section };
  let candidates = questions.filter((question) => section === "all" || String(question.section) === section);
  if (mode === "wrong") candidates = store.wrongIds.map((id) => questionById.get(id)).filter(Boolean);
  let selected;
  if (mode === "frequency") selected = uniqueByTheme([...candidates].sort((a, b) => a.frequency_rank - b.frequency_rank || a.id.localeCompare(b.id))).slice(0, count);
  else if (mode === "mock") selected = buildMock(questions, count);
  else selected = uniqueByTheme(shuffle(candidates)).slice(0, count);
  if (!selected.length) return;
  if (new Set(selected.map((question) => question.theme_id)).size !== selected.length) throw new Error("演習セッションに重複テーマが含まれています。");
  app.dataset.sessionThemeIds = selected.map((question) => question.theme_id).join(",");
  session = { mode, ids: selected.map((question) => question.id), index: 0, answers: {}, submitted: false, result: null, results: {} };
  activeView = "practice";
  render();
}

function renderPractice() {
  if (!session) return renderPracticeSetup();
  if (session.index >= session.ids.length) return renderPracticeResult();
  const question = questionById.get(session.ids[session.index]);
  const progress = Math.round((session.index / session.ids.length) * 100);
  const selected = session.answers[question.id] || [];
  const choiceHtml = question.type === "choice" ? `<div class="choice-list">${question.choices.map((choice) => `<label class="choice"><input type="checkbox" name="choice" value="${escapeHtml(choice.label)}" ${selected.includes(choice.label) ? "checked" : ""} ${session.submitted ? "disabled" : ""}><span><span class="choice-label">${escapeHtml(choice.label)}.</span> ${escapeHtml(choice.text || "図中ラベル")}</span></label>`).join("")}</div>` : `<div class="field"><label for="fill-answer">回答</label><input id="fill-answer" type="text" autocomplete="off" value="${escapeHtml(selected[0] || "")}" placeholder="語句を入力" ${session.submitted ? "disabled" : ""}></div>`;
  const resultHtml = session.submitted ? `<div class="callout ${session.result ? "success" : "danger"}" aria-live="polite"><strong>${session.result ? "正解" : "不正解"}</strong><div class="answer-reveal">正答: ${question.answer_labels.length ? `${escapeHtml(question.answer_labels.join(", "))} — ` : ""}${escapeHtml(question.answer_text)}${question.answer_note ? `<br>${escapeHtml(question.answer_note)}` : ""}</div></div>` : "";
  app.innerHTML = `
    <section class="stack">
      <div class="practice-head"><strong>${session.index + 1} / ${session.ids.length}</strong><span class="pill accent">${question.id}</span><span class="pill">${SECTION_NAMES[question.section]}</span><span class="pill">頻度 ${question.frequency}回</span><span class="pill">テーマ重複なし</span><span class="row-end pill">PDF ${question.exam_id}・p.${question.page}</span></div>
      <div class="progress-track" aria-label="演習進捗"><span style="width:${progress}%"></span></div>
      <article class="panel question-card stack">
        <p class="question-stem">${escapeHtml(question.stem)}</p>
        ${question.visual_path ? `<img class="question-image" src="${escapeHtml(question.visual_path)}" alt="${question.id}の図版">` : ""}
        ${question.answer_labels.length > 1 && !session.submitted ? `<p class="pill warning">複数選択（${question.answer_labels.length}個）</p>` : ""}
        ${choiceHtml}
      </article>
      ${resultHtml}
      <div class="row">
        ${session.submitted ? `<button class="button primary" type="button" data-action="next-question">${session.index + 1 === session.ids.length ? "結果を見る" : "次の問題"}</button>${session.result && store.wrongIds.includes(question.id) ? '<button class="button" type="button" data-action="master-question">克服として解除</button>' : ""}` : '<button class="button primary" type="button" data-action="submit-answer">回答する</button>'}
        <button class="button ghost row-end" type="button" data-action="quit-session">演習設定へ戻る</button>
      </div>
    </section>`;
}

function collectAnswer(question) {
  if (question.type === "fill") return [document.querySelector("#fill-answer")?.value || ""];
  return [...document.querySelectorAll('input[name="choice"]:checked')].map((input) => input.value);
}

function isCorrect(question, answer) {
  if (question.type === "fill") {
    const actual = normalizeAnswer(answer[0]);
    const accepted = question.answer_text.split(/(?:[\/／]|\s+or\s+)/i).map(normalizeAnswer).filter(Boolean);
    return Boolean(actual) && accepted.includes(actual);
  }
  return [...answer].sort().join(",") === [...question.answer_labels].sort().join(",");
}

function submitAnswer() {
  const question = questionById.get(session.ids[session.index]);
  const answer = collectAnswer(question);
  if (!answer.some((value) => value.trim())) return;
  const correct = isCorrect(question, answer);
  session.answers[question.id] = answer;
  session.submitted = true;
  session.result = correct;
  session.results[question.id] = correct;
  const stats = store.stats;
  const before = stats[question.id] || { attempts: 0, correct: 0 };
  stats[question.id] = { attempts: before.attempts + 1, correct: before.correct + Number(correct) };
  store.stats = stats;
  if (!correct) store.wrongIds = [...store.wrongIds, question.id];
  render();
}

function renderPracticeResult() {
  const correct = Object.values(session.results).filter(Boolean).length;
  const total = session.ids.length;
  app.innerHTML = `<section class="stack"><div><span class="eyebrow">Result</span><h1>演習結果</h1></div><div class="stats-grid">${stat(total, "出題数")}${stat(correct, "正解")}${stat(total - correct, "不正解")}${stat(`${Math.round(correct / total * 100)}%`, "正答率")}</div><div class="row"><button class="button primary" type="button" data-action="quit-session">新しい演習</button>${store.wrongIds.length ? '<button class="button" type="button" data-action="start-wrong">誤答を復習</button>' : ""}</div></section>`;
}

function questionFilters() {
  return {
    query: normalizeAnswer(document.querySelector("#question-search")?.value || ""),
    exam: document.querySelector("#exam-filter")?.value || "all",
    section: document.querySelector("#section-filter")?.value || "all",
    sort: document.querySelector("#sort-filter")?.value || "source",
  };
}

function getFilteredQuestions(filters) {
  return questions.filter((question) => {
    if (filters.exam !== "all" && question.exam_id !== filters.exam) return false;
    if (filters.section !== "all" && String(question.section) !== filters.section) return false;
    return !filters.query || normalizeAnswer(`${question.id}${question.stem}${question.answer_text}`).includes(filters.query);
  }).sort((a, b) => filters.sort === "frequency" ? a.frequency_rank - b.frequency_rank || a.id.localeCompare(b.id) : a.id.localeCompare(b.id));
}

function renderQuestions(filters = { query: "", exam: "all", section: "all", sort: "source" }) {
  const filtered = getFilteredQuestions(filters);
  const maxPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  listPage = Math.min(listPage, maxPage);
  const visible = filtered.slice(listPage * PAGE_SIZE, listPage * PAGE_SIZE + PAGE_SIZE);
  const rows = visible.map((question) => `<tr><td class="cell-nowrap"><strong>${question.id}</strong></td><td class="cell-nowrap">${SECTION_NAMES[question.section]}</td><td class="cell-rank">${question.frequency}</td><td class="question-cell">${escapeHtml(question.stem)}</td><td class="answer-cell">${escapeHtml(question.answer_text)}</td></tr>`).join("");
  app.innerHTML = `<section class="stack"><div><span class="eyebrow">Question bank</span><h1>問題一覧</h1></div><div class="toolbar"><input id="question-search" type="search" placeholder="問題文・正答・IDを検索" value="${escapeHtml(filters.query)}"><select id="exam-filter"><option value="all">全回</option>${["01","02","03","04","05","06"].map((value) => `<option value="${value}" ${filters.exam === value ? "selected" : ""}>${value}回</option>`).join("")}</select><select id="section-filter"><option value="all">全大問</option>${[1,2,3].map((value) => `<option value="${value}" ${filters.section === String(value) ? "selected" : ""}>問${value}</option>`).join("")}</select><select id="sort-filter"><option value="source" ${filters.sort === "source" ? "selected" : ""}>原資料順</option><option value="frequency" ${filters.sort === "frequency" ? "selected" : ""}>頻度順</option></select><span class="result-count">${filtered.length}問</span></div><div class="table-wrap"><table><thead><tr><th>ID</th><th>区分</th><th>頻度</th><th>問題文</th><th>正答</th></tr></thead><tbody>${rows}</tbody></table></div><div class="row pagination"><button class="button" type="button" data-action="page-prev" ${listPage === 0 ? "disabled" : ""}>前へ</button><span>${listPage + 1} / ${maxPage + 1}</span><button class="button" type="button" data-action="page-next" ${listPage === maxPage ? "disabled" : ""}>次へ</button></div></section>`;
}

function renderFrequency(query = "", repeatedOnly = true) {
  const normalized = normalizeAnswer(query);
  const filtered = themes.filter((theme) => (!repeatedOnly || theme.frequency > 1) && (!normalized || normalizeAnswer(`${theme.theme_id}${theme.label}`).includes(normalized)));
  const rows = filtered.map((theme) => `<tr><td class="cell-rank">${theme.rank}</td><td class="cell-rank"><strong>${theme.frequency}</strong></td><td class="cell-nowrap">${escapeHtml(theme.exam_ids.join("・"))}</td><td class="cell-nowrap">${SECTION_NAMES[theme.section]}</td><td class="question-cell">${escapeHtml(theme.label)}</td></tr>`).join("");
  app.innerHTML = `<section class="stack"><div><span class="eyebrow">Frequency</span><h1>頻度順</h1></div><div class="toolbar"><input id="frequency-search" type="search" placeholder="テーマを検索" value="${escapeHtml(query)}"><label class="row"><input id="repeated-only" type="checkbox" ${repeatedOnly ? "checked" : ""}>複数回出題のみ</label><span class="result-count">${filtered.length}テーマ</span></div><div class="table-wrap"><table><thead><tr><th>順位</th><th>回数</th><th>登場回</th><th>区分</th><th>代表設問テーマ</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderWrong() {
  const wrong = store.wrongIds.map((id) => questionById.get(id)).filter(Boolean);
  if (!wrong.length) {
    app.innerHTML = `<section class="stack"><div><span class="eyebrow">Review</span><h1>間違えた問題</h1></div><div class="empty-state">復習待ちはありません。演習で間違えた問題がここへ追加されます。</div></section>`;
    return;
  }
  const rows = wrong.map((question) => `<tr><td class="cell-nowrap"><strong>${question.id}</strong></td><td class="cell-nowrap">${SECTION_NAMES[question.section]}</td><td class="question-cell">${escapeHtml(question.stem)}</td><td><button class="button ghost" type="button" data-remove-wrong="${question.id}">解除</button></td></tr>`).join("");
  app.innerHTML = `<section class="stack"><div class="row"><div><span class="eyebrow">Review</span><h1>間違えた問題</h1></div><button class="button primary row-end" type="button" data-action="start-wrong">${wrong.length}問を復習</button></div><div class="table-wrap"><table><thead><tr><th>ID</th><th>区分</th><th>問題文</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function render() {
  navButtons.forEach((button) => button.toggleAttribute("aria-current", button.dataset.view === activeView));
  if (activeView === "overview") renderOverview();
  else if (activeView === "practice") renderPractice();
  else if (activeView === "questions") renderQuestions();
  else if (activeView === "frequency") renderFrequency();
  else renderWrong();
}

navButtons.forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
window.addEventListener("hashchange", () => setView(location.hash.slice(1)));

app.addEventListener("change", (event) => {
  if (["mode", "count", "section"].includes(event.target.id)) {
    const current = store.settings;
    store.settings = { mode: document.querySelector("#mode")?.value || current.mode, count: document.querySelector("#count")?.value || current.count, section: document.querySelector("#section")?.value || current.section };
    renderPracticeSetup();
  }
  if (["exam-filter", "section-filter", "sort-filter"].includes(event.target.id)) { listPage = 0; renderQuestions(questionFilters()); }
  if (event.target.id === "repeated-only") renderFrequency(document.querySelector("#frequency-search")?.value || "", event.target.checked);
});

app.addEventListener("input", (event) => {
  if (event.target.id === "question-search") { const filters = questionFilters(); listPage = 0; renderQuestions(filters); document.querySelector("#question-search")?.focus(); }
  if (event.target.id === "frequency-search") { const value = event.target.value; renderFrequency(value, document.querySelector("#repeated-only")?.checked ?? true); document.querySelector("#frequency-search")?.focus(); }
});

app.addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "go-practice") setView("practice");
  if (action === "go-frequency") setView("frequency");
  if (action === "start-session") startSession();
  if (action === "submit-answer") submitAnswer();
  if (action === "next-question") { session.index += 1; session.submitted = false; session.result = null; render(); }
  if (action === "master-question") { store.wrongIds = store.wrongIds.filter((id) => id !== session.ids[session.index]); render(); }
  if (action === "quit-session") { session = null; delete app.dataset.sessionThemeIds; renderPracticeSetup(); }
  if (action === "start-wrong") startSession("wrong");
  if (action === "page-prev") { listPage = Math.max(0, listPage - 1); renderQuestions(questionFilters()); }
  if (action === "page-next") { listPage += 1; renderQuestions(questionFilters()); }
  const removeId = event.target.closest("[data-remove-wrong]")?.dataset.removeWrong;
  if (removeId) { store.wrongIds = store.wrongIds.filter((id) => id !== removeId); renderWrong(); }
});

async function init() {
  try {
    const [questionResponse, themeResponse] = await Promise.all([fetch("./data/questions.json"), fetch("./data/themes.json")]);
    if (!questionResponse.ok || !themeResponse.ok) throw new Error("問題データを取得できませんでした。");
    questions = await questionResponse.json();
    themes = await themeResponse.json();
    questionById = new Map(questions.map((question) => [question.id, question]));
    setView(activeView);
  } catch (error) {
    app.innerHTML = `<div class="callout danger"><strong>読み込みエラー</strong>${escapeHtml(error.message)} ページを再読み込みしてください。</div>`;
  }
}

init();
