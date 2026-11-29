/* ASCEND interactive app enhancements. No framework or build step required. */
(() => {
  const enhancementCss = document.querySelector(
    'link[href*="app-enhancements.css"]',
  );
  if (
    enhancementCss &&
    !enhancementCss.href.includes("v=goal-ai-stepper-1")
  )
    enhancementCss.href = "app-enhancements.css?v=goal-ai-stepper-1";
  const host = document.querySelector("#pageview"),
    nav = document.querySelector("#nav");
  if (!host || !nav) return;
  const sideProfile = document.querySelector(".side .profile");
  if (sideProfile) {
    sideProfile.tabIndex = 0;
    sideProfile.setAttribute("role", "button");
    sideProfile.setAttribute("aria-label", "Open profile settings");
  }
  const $ = (s, root = document) => root.querySelector(s),
    esc = (s) =>
      String(s ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
  const supabaseConfig = window.ASCEND_SUPABASE_CONFIG;
  const authClient =
    window.supabase?.createClient &&
    supabaseConfig?.url &&
    supabaseConfig?.publishableKey
      ? window.supabase.createClient(
          supabaseConfig.url,
          supabaseConfig.publishableKey,
        )
      : null;
  let authUser = null;
  let authInitialized = false;
  let authMessage = "";
  let authMessageType = "status";
  let stateOwnerId = null;
  let stateLoadPromise = null;
  let stateLoadUserId = null;
  let saveQueue = Promise.resolve();
  let questAssessmentSession = 0;
  let goalAssessmentSession = 0;
  let preferredQuestProvider = "gemini";
  const questAssessmentRequests = new Map();
  const questAICategories = [
    "very_easy",
    "easy",
    "medium",
    "tough",
    "very_tough",
  ];
  const MAX_QUEST_MINUTES = 43200;
  const questRewardBands = {
    daily: {
      very_easy: [5, 9],
      easy: [10, 20],
      medium: [21, 35],
      tough: [36, 50],
      very_tough: [51, 70],
    },
    side: {
      very_easy: [5, 14],
      easy: [15, 35],
      medium: [36, 70],
      tough: [71, 120],
      very_tough: [121, 180],
    },
  };
  const categoryLabel = (category) => {
    const normalized = String(category || "easy")
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    const labels = {
      very_easy: "Very easy",
      easy: "Easy",
      medium: "Medium",
      tough: "Difficult",
      very_tough: "Very difficult",
    };
    return labels[normalized] ||
      normalized.replace(/_/g, " ").replace(/\b\w/g, (letter) =>
        letter.toUpperCase()
      );
  };
  function readQuestDuration() {
    const parts = [
      $("#quest-days-input"),
      $("#quest-hours-input"),
      $("#quest-minutes-input"),
    ].map((input) => (input.value.trim() === "" ? 0 : Number(input.value)));
    const [days, hours, minutes] = parts;
    const valid =
      parts.every(Number.isInteger) &&
      days >= 0 &&
      days <= 30 &&
      hours >= 0 &&
      hours <= 23 &&
      minutes >= 0 &&
      minutes <= 59;
    const totalMinutes = valid
      ? days * 1440 + hours * 60 + minutes
      : 0;
    return {
      valid: valid && totalMinutes >= 5 && totalMinutes <= MAX_QUEST_MINUTES,
      minutes: totalMinutes,
    };
  }
  function formatQuestDuration(totalMinutes) {
    let remaining = Math.max(0, Math.round(Number(totalMinutes) || 0));
    const days = Math.floor(remaining / 1440);
    remaining %= 1440;
    const hours = Math.floor(remaining / 60);
    const minutes = remaining % 60;
    return [
      days ? `${days}d` : "",
      hours ? `${hours}h` : "",
      minutes ? `${minutes}m` : "",
    ]
      .filter(Boolean)
      .join(" ") || "0m";
  }
  const createEmptyState = () => ({
    xp: 0,
    level: 1,
    xpBalance: 0,
    streak: 0,
    bestStreak: 0,
    streakBonusPct: 0,
    questsDone: 0,
    goals: [],
    quests: [],
    xpHistory: {},
    activeDays: {},
    activity: [],
    journal: [],
    checkinsCount: 0,
    focusDone: false,
  });
  const nonnegativeNumber = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  };
  function normalizeState(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Supabase returned an invalid ASCEND state.");
    if (
      (value.goals !== undefined && !Array.isArray(value.goals)) ||
      (value.quests !== undefined && !Array.isArray(value.quests))
    )
      throw new Error("Supabase returned invalid goals or tasks.");
    const next = { ...createEmptyState(), ...value };
    next.xp = nonnegativeNumber(next.xp);
    next.level = getLevelFromXP(next.xp);
    next.xpBalance =
      value.xpBalance === undefined
        ? next.xp
        : nonnegativeNumber(next.xpBalance);
    next.streak = nonnegativeNumber(next.streak);
    next.bestStreak = Math.max(next.streak, nonnegativeNumber(next.bestStreak));
    next.streakBonusPct = Math.max(
      nonnegativeNumber(next.streakBonusPct),
      streakTier(next.bestStreak),
    );
    next.goals = Array.isArray(value.goals)
      ? value.goals.map((goal) => {
          if (!goal || typeof goal !== "object" || Array.isArray(goal))
            throw new Error("Supabase returned an invalid goal.");
          const pct = Math.min(100, nonnegativeNumber(goal.pct));
          return {
            ...goal,
            name: String(goal.name || "").trim(),
            cat: String(goal.cat || "Personal Growth"),
            type: goal.type === "side" ? "side" : "daily",
            pct,
            description: String(goal.description || "").trim().slice(0, 60),
            minutes: Math.min(
              MAX_QUEST_MINUTES,
              Math.round(nonnegativeNumber(goal.minutes)),
            ),
            xp: Math.round(nonnegativeNumber(goal.xp)),
            aiCategory: questAICategories.includes(goal.aiCategory)
              ? goal.aiCategory
              : "",
            aiReason:
              typeof goal.aiReason === "string"
                ? goal.aiReason.slice(0, 240)
                : "",
            aiProvider:
              goal.aiProvider === "gemini" || goal.aiProvider === "groq"
                ? goal.aiProvider
                : "",
            assessmentSource:
              goal.assessmentSource === "ai" &&
              questAICategories.includes(goal.aiCategory)
                ? "ai"
                : "local",
            rewarded: Boolean(goal.rewarded),
            icon: String(goal.icon || "✦"),
            color:
              typeof goal.color === "string" &&
              /^#[0-9a-f]{6}$/i.test(goal.color)
                ? goal.color
                : "#bd9aff",
          };
        })
      : [];
    next.quests = Array.isArray(value.quests)
      ? value.quests.map((quest) => {
          if (!quest || typeof quest !== "object" || Array.isArray(quest))
            throw new Error("Supabase returned an invalid task.");
          const questType = quest.questType === "daily" ? "daily" : "side";
          const completedOn =
            typeof quest.completedOn === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(quest.completedOn)
              ? quest.completedOn
              : "";
          const aiCategory = questAICategories.includes(quest.aiCategory)
            ? quest.aiCategory
            : "";
          return {
            ...quest,
            name: String(quest.name || "").trim(),
            meta: String(quest.meta || "Personal task"),
            questType,
            completedOn,
            xp: Math.round(nonnegativeNumber(quest.xp)),
            done:
              questType === "daily"
                ? completedOn === dayKey()
                : Boolean(quest.done),
            rewarded:
              questType === "daily"
                ? completedOn === dayKey()
                : Boolean(quest.rewarded || quest.done),
            aiCategory,
            aiReason:
              typeof quest.aiReason === "string"
                ? quest.aiReason.slice(0, 240)
                : "",
            assessmentSource:
              quest.assessmentSource === "ai" || aiCategory ? "ai" : "local",
            aiProvider:
              quest.aiProvider === "gemini" || quest.aiProvider === "groq"
                ? quest.aiProvider
                : "",
          };
        })
      : [];
    next.questsDone = next.quests.filter((quest) => quest.done).length;
    next.xpHistory =
      value.xpHistory && typeof value.xpHistory === "object"
        ? value.xpHistory
        : {};
    next.activeDays =
      value.activeDays && typeof value.activeDays === "object"
        ? value.activeDays
        : {};
    next.activity = Array.isArray(value.activity) ? value.activity : [];
    next.journal = Array.isArray(value.journal) ? value.journal : [];
    next.checkinsCount = nonnegativeNumber(next.checkinsCount);
    next.focusDone = Boolean(next.focusDone);
    return next;
  }
  async function writeCloudState(userId, snapshot) {
    const { error } = await authClient
      .from("ascend_user_state")
      .upsert(
        {
          user_id: userId,
          state: snapshot,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
    if (error) throw error;
  }
  async function loadCloudState(user) {
    const { data, error } = await authClient
      .from("ascend_user_state")
      .select("state")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;
    if (authUser?.id !== user.id) return;
    const loadedState = data ? normalizeState(data.state) : createEmptyState();
    if (!data) await writeCloudState(user.id, loadedState);
    if (authUser?.id !== user.id) return;
    state = loadedState;
    stateOwnerId = user.id;
    try {
      localStorage.removeItem("ascend-state");
    } catch (error) {
      console.error("Could not clear obsolete local ASCEND data.", error);
    }
    applyMissedDayPenalty();
  }
  const db = () => state;
  const persist = () => {
    let count = $("#quest-count");
    if (count)
      count.textContent = String(state.quests.filter((q) => !q.done).length);
    const userId = authUser?.id;
    if (!userId || stateOwnerId !== userId) return Promise.resolve(false);
    const snapshot = JSON.parse(JSON.stringify(state));
    const saving = saveQueue
      .then(() => writeCloudState(userId, snapshot))
      .then(() => true)
      .catch((error) => {
        console.error("Could not save ASCEND state to Supabase.", error);
        toast("Could not save your progress to Supabase. Check your connection and try again.");
        return false;
      });
    saveQueue = saving;
    return saveQueue;
  };
  let page = "Dashboard",
    timer = 25 * 60,
    timerId = null,
    focusLength = 25,
    reminderShown = false,
    reminderTimer = null,
    dashQuestFilter = 0;
  let settings = {};
  try {
    settings = JSON.parse(localStorage.getItem("ascend-settings") || "{}");
  } catch {}
  const feed = (message) => {
    state.activity = [
      { message, at: new Date().toISOString() },
      ...(state.activity || []),
    ].slice(0, 30);
    persist();
    localStorage.setItem("ascend-unread", "1");
    let dot = document.querySelector("#notify .dot");
    if (dot) dot.hidden = false;
    if (page === "Dashboard") paintActivity();
  };
  const badgeIcon = (g) => `<div class="goalicon">${esc(g.icon || "✦")}</div>`;
  const dateKey = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dayKey = () => dateKey(new Date());
  let dailyQuestRefreshTimer = null;
  function scheduleDailyQuestRefresh() {
    clearTimeout(dailyQuestRefreshTimer);
    if (!state.quests.some((quest) => quest.questType === "daily")) return;
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 100);
    dailyQuestRefreshTimer = setTimeout(
      () => draw(),
      Math.max(0, tomorrow.getTime() - Date.now()),
    );
  }
  let goalEditIndex = null;
  function trackXP(delta) {
    state.xpHistory = state.xpHistory || {};
    const k = dayKey();
    state.xpHistory[k] = Math.max(0, (state.xpHistory[k] || 0) + delta);
  }
  function smoothSvgPath(coords) {
    if (!coords.length) return "";
    if (coords.length === 1) return `M${coords[0][0]},${coords[0][1]}`;
    let d = `M${coords[0][0]},${coords[0][1]}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const p0 = coords[i - 1] || coords[i],
        p1 = coords[i],
        p2 = coords[i + 1],
        p3 = coords[i + 2] || p2;
      const cp1x = +(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1),
        cp1y = +(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1);
      const cp2x = +(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1),
        cp2y = +(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1);
      d += ` C${cp1x},${cp1y} ${cp2x},${cp2y} ${p2[0]},${p2[1]}`;
    }
    return d;
  }
  function chartMarkup() {
    let now = new Date(),
      days = Array.from(
        { length: 7 },
        (_, i) =>
          new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i),
      ),
      vals = days.map((d) => state.xpHistory?.[dateKey(d)] || 0),
      max = Math.max(100, ...vals),
      coords = vals.map((v, i) => [
        Math.round((i * 470) / 6),
        Math.round(110 - (v / max) * 84),
      ]),
      line = smoothSvgPath(coords),
      area = `${line} L470,126 L0,126 Z`,
      sum = vals.reduce((a, b) => a + b, 0);
    return `<div class="charttip">+${sum.toLocaleString()} <small>XP THIS WEEK</small></div><div class="chart-hover-tip" aria-live="polite"></div><svg viewBox="0 0 470 130" preserveAspectRatio="none" aria-label="XP earned during the past seven days"><defs><linearGradient id="chartfill-live" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#a87cff" stop-opacity=".38"/><stop offset=".75" stop-color="#65c9ff" stop-opacity=".1"/><stop offset="1" stop-color="#a477ff" stop-opacity="0"/></linearGradient><linearGradient id="chartstroke-live" x1="0" x2="1" y1="0" y2="0"><stop offset="0%" stop-color="#8b62f8"/><stop offset="60%" stop-color="#c398ff"/><stop offset="100%" stop-color="#6cd3ff"/></linearGradient></defs><path d="${area}" fill="url(#chartfill-live)"/><path d="M0 112H470M0 77H470M0 42H470" stroke="#292c42" stroke-dasharray="3 5"/><path class="chart-line-path" d="${line}" fill="none" stroke="url(#chartstroke-live)" stroke-width="2.6" vector-effect="non-scaling-stroke"/>${coords
      .map(([x, y], i) => {
        const lbl = new Intl.DateTimeFormat(undefined, { weekday: "short" })
          .format(days[i])
          .toUpperCase();
        return `<circle class="chart-node" cx="${x}" cy="${y}" r="3.6" data-day="${lbl}" data-xp="${vals[i]}" fill="#e3d5ff" stroke="#8658ef" stroke-width="2"><title>${lbl}: ${vals[i]} XP</title></circle>`;
      })
      .join(
        "",
      )}</svg><div class="chartlabels">${days.map((d) => `<span>${new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(d).toUpperCase()}</span>`).join("")}</div>`;
  }
  function bindChartHover(root = document) {
    root.querySelectorAll(".chartbox").forEach((box) => {
      const tip = box.querySelector(".chart-hover-tip");
      if (!tip) return;
      box.querySelectorAll(".chart-node").forEach((node) => {
        node.addEventListener("mouseenter", () => {
          tip.textContent = `${node.dataset.day} · ${Number(node.dataset.xp || 0).toLocaleString()} XP`;
          tip.classList.add("show");
        });
        node.addEventListener("mouseleave", () => tip.classList.remove("show"));
      });
    });
  }
  function paintActivity() {
    let box = $("#feed", host);
    if (!box) return;
    let items = (db().activity || []).slice(0, 5);
    box.innerHTML = items.length
      ? items
          .map(
            (x, i) =>
              `<div class="feeditem"><i class="feeddot" style="${i % 2 ? "background:#69d5ff;box-shadow:0 0 9px #69d5ff" : ""}"></i><p>${esc(x.message)}<small>${new Date(x.at).toLocaleString()}</small></p></div>`,
          )
          .join("")
      : '<div class="empty" style="padding:12px">Your activity will appear here as you complete quests and check in.</div>';
  }
  const dateShort = (d) =>
    new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(new Date(d + "T12:00:00"));
  state.xpBalance = Number.isFinite(+state.xpBalance)
    ? Math.max(0, +state.xpBalance)
    : Math.max(0, +state.xp || 0);
  state.bestStreak = Math.max(+state.bestStreak || 0, +state.streak || 0);
  state.streakBonusPct = Math.max(
    +state.streakBonusPct || 0,
    streakTier(state.bestStreak),
  );
  function streakTier(n) {
    return n >= 30 ? 20 : n >= 14 ? 15 : n >= 7 ? 10 : n >= 3 ? 5 : 0;
  }
  function dayBefore(key) {
    let d = new Date(key + "T12:00:00");
    d.setDate(d.getDate() - 1);
    return dateKey(d);
  }
  function applyMissedDayPenalty() {
    let today = dayKey(),
      yesterday = dayBefore(today),
      last = state.penaltyCheckedThrough || state.lastActionDate || today;
    if (last >= yesterday) {
      state.penaltyCheckedThrough = yesterday;
      return;
    }
    let cursor = yesterday,
      missed = [];
    while (cursor > last && missed.length < 3) {
      if (!(state.activeDays || {})[cursor]) missed.push(cursor);
      cursor = dayBefore(cursor);
    }
    for (let d of missed) {
      let loss = Math.min(20, state.xpBalance);
      state.xpBalance -= loss;
      feed("Missed day · −" + loss + " balance XP");
      state.streak = 0;
    }
    state.penaltyCheckedThrough = yesterday;
    persist();
  }
  function markActiveDay() {
    let today = dayKey(),
      prev = state.lastActionDate;
    if (prev !== today) {
      state.streak = prev === dayBefore(today) ? (+state.streak || 0) + 1 : 1;
      state.bestStreak = Math.max(+state.bestStreak || 0, state.streak);
      state.lastActionDate = today;
      state.activeDays = state.activeDays || {};
      state.activeDays[today] = true;
      state.streakBonusPct = Math.max(
        +state.streakBonusPct || 0,
        streakTier(state.bestStreak),
      );
    }
    persist();
  }
  function awardXP(n) {
    n = Math.round(+n || 0);
    state.xp = Math.max(0, (state.xp || 0) + n);
    state.xpBalance = Math.max(0, state.xpBalance + n);
    trackXP(n);
    markActiveDay();
    let next = getLevelFromXP(state.xp);
    if (next > (state.level || 1)) {
      state.level = next;
      if (settings.celebrations !== false)
        toast("✧ Level up! You reached level " + next + "!");
    }
    syncProfile();
    persist();
    if (page === "Dashboard" && $("#quests", host)) {
      render();
      host
        .querySelectorAll(".chartbox")
        .forEach((b) => (b.innerHTML = chartMarkup()));
      bindChartHover(host);
    }
  }
  function toggleQuest(quest) {
    if (!quest) return;
    if (quest.questType === "daily") {
      if (quest.completedOn === dayKey()) {
        toast("Daily quest already completed today");
        return;
      }
      quest.completedOn = dayKey();
      quest.done = true;
    } else {
      quest.done = !quest.done;
    }
    state.questsDone = state.quests.filter((item) => item.done).length;
    if (
      quest.done &&
      (quest.questType === "daily" || !quest.rewarded)
    ) {
      const earned = Math.round(
        quest.xp * (1 + (state.streakBonusPct || 0) / 100),
      );
      quest.rewarded = quest.questType !== "daily";
      quest.earnedXP = earned;
      awardXP(earned);
      feed(
        (quest.questType === "daily" ? "Daily quest cleared: " : "Quest cleared: ") +
          quest.name +
          " · +" +
          earned +
          " XP · " +
          categoryLabel(
            quest.aiCategory ||
              quest.effort ||
              classifyEffort(quest.name, quest.meta, quest.minutes),
          ) +
          (quest.aiProvider ? ` · ${categoryLabel(quest.aiProvider)}` : ""),
      );
      toast(`Quest cleared · +${earned} XP`);
    } else {
      toast(
        quest.done
          ? "Quest completed · its XP reward was already claimed"
          : "Quest reopened · XP already earned stays yours",
      );
    }
    persist();
  }
  function route(name, writeHash = true) {
    page = name;
    appRoot.dataset.page = name;
    nav
      .querySelectorAll("[data-page]")
      .forEach((b) => b.classList.toggle("active", b.dataset.page === name));
    $("#sidebar")?.classList.remove("open");
    if (writeHash) {
      let slug = name.toLowerCase().replaceAll(" ", "-");
      if (location.hash !== "#" + slug) history.pushState(null, "", "#" + slug);
    }
    draw();
    syncAppBackgroundPlayback();
    if (
      name === "Dashboard" &&
      authUser &&
      settings.dailyReminder &&
      state.checkinDate !== dayKey() &&
      !reminderShown
    ) {
      clearTimeout(reminderTimer);
      reminderTimer = setTimeout(() => {
        if (page === "Dashboard") {
          reminderShown = true;
          toast("System reminder · your daily check-in is ready");
        }
      }, 900);
    }
  }
  function dashboard() {
    return host.dataset.dashboard || host.innerHTML;
  }
  const homeMarkup = host.innerHTML;
  host.dataset.dashboard = homeMarkup;
  function enhanceDashboard() {
    let hero = $(".hero", host);
    hero?.querySelector(".hero-credit")?.remove();
    let goalButton = $("#add-goal", host),
      greeting = $(".greeting", host);
    if (goalButton && greeting && !$("#add-task", host)) {
      let actions = document.createElement("div"),
        taskButton = document.createElement("button");
      actions.className = "greeting-actions";
      taskButton.type = "button";
      taskButton.id = "add-task";
      taskButton.className = "secondary";
      taskButton.textContent = "＋ New quest";
      taskButton.onclick = () => questDialog();
      greeting.append(actions);
      actions.append(goalButton, taskButton);
    }
    let stats = $(".stats", host);
    if (stats && !$("#daily-tools", host)) {
      stats.insertAdjacentHTML(
        "beforebegin",
        `
        <div class="card xp-protection-card" id="xp-protection">
          <div class="xp-protection-inner">
            <div class="xp-protection-left">
              <span class="xp-shield-icon" aria-hidden="true">◈</span>
              <div>
                <strong>XP reserve · ${state.xpBalance.toLocaleString()} XP</strong>
                <small>Lifetime XP and level ${state.level} stay permanent · Best streak ${state.bestStreak} days · bonus unlocked ${state.streakBonusPct}%</small>
              </div>
            </div>
            <span class="pill protection-pill">Protect today · missed day: −20 balance XP (up to 3 missed days on return)</span>
          </div>
        </div>
        <div class="pro-grid daily-tools-grid" id="daily-tools">
          <div class="card daily-tool-card">
            <div class="goalicon tool-icon-purple">✦</div>
            <div class="tool-copy">
              <strong>Daily check-in</strong>
              <small>Check in once each day to earn +10 XP.</small>
            </div>
            <button class="primary" id="checkin-button">Check in · +10 XP</button>
          </div>
          <div class="card daily-tool-card" id="focus-card">
            <div class="goalicon tool-icon-cyan">◷</div>
            <div class="tool-copy">
              <strong>Focus session</strong>
              <small>A little uninterrupted time goes a long way.</small>
            </div>
            <div class="focus-controls">
              <select id="focus-length" aria-label="Focus session length">
                <option value="15">15 min</option>
                <option value="25" selected>25 min</option>
                <option value="50">50 min</option>
              </select>
              <button class="mini-action" id="focus-start">Start</button>
              <span id="focus-display" class="focus-readout">25:00</span>
            </div>
          </div>
        </div>
      `,
      );
    }
    bindDashboard();
    paintDashboardAchievements();
  }
  function paintDashboardAchievements() {
    const box = $("#dashboard-achievements", host);
    if (!box) return;
    const unlocked = [
      ["Unbreakable", "Reach a 7-day streak", state.bestStreak >= 7, "♨"],
      ["First Awakening", "Reach level 10", state.level >= 10, "✦"],
      ["Quest Starter", "Complete your first task", state.questsDone >= 1, "◈"],
      ["Goal Setter", "Create your first goal", state.goals.length > 0, "◎"],
    ].filter((item) => item[2]);
    box.innerHTML = unlocked.length
      ? unlocked
          .slice(0, 2)
          .map(
            ([name, description, , icon]) =>
              `<div class="achievement"><div class="achicon">${icon}</div><div><strong>${name}</strong><small>${description}</small></div><span class="tag">UNLOCKED</span></div>`,
          )
          .join("")
      : '<div class="empty">Complete a task or make progress toward a goal to unlock your first achievement.</div>';
  }
  function bindDashboard() {
    let c = $("#checkin-button", host);
    if (c) {
      let done = state.checkinDate === dayKey();
      c.disabled = done;
      c.textContent = done ? "Checked in ✓" : "Check in · +10 XP";
      c.classList.toggle("secondary", done);
      c.onclick = () => {
        if (state.checkinDate === dayKey()) return;
        state.checkinDate = dayKey();
        state.checkinsCount = (state.checkinsCount || 0) + 1;
        awardXP(10);
        feed("Daily check-in · +10 XP");
        route("Dashboard", false);
        toast("Check-in complete · +10 XP");
      };
    }
    let sel = $("#focus-length", host),
      btn = $("#focus-start", host),
      fcard = $("#focus-card", host);
    if (fcard) fcard.classList.toggle("focus-running", !!timerId);
    if (sel && btn) {
      sel.value = String(focusLength);
      sel.onchange = () => {
        focusLength = +sel.value;
        timer = focusLength * 60;
        updateTimer();
      };
      btn.textContent = timerId ? "Pause" : "Start";
      btn.onclick = () => {
        if (timerId) {
          clearInterval(timerId);
          timerId = null;
          btn.textContent = "Resume";
          fcard?.classList.remove("focus-running");
        } else {
          if (timer <= 0) {
            timer = focusLength * 60;
            updateTimer();
          }
          btn.textContent = "Pause";
          fcard?.classList.add("focus-running");
          timerId = setInterval(() => {
            timer--;
            updateTimer();
            if (timer <= 0) {
              clearInterval(timerId);
              timerId = null;
              btn.textContent = "Start";
              fcard?.classList.remove("focus-running");
              markActiveDay();
              toast("Focus session complete");
              feed("Focus session completed");
            }
          }, 1000);
        }
      };
      updateTimer();
    }
    let add = $("#goals-link", host);
    if (add) add.onclick = () => route("My Goals");
    let filter = $("#quest-filter", host);
    if (filter) {
      let n = 0;
      filter.onclick = () => {
        n = (n + 1) % 3;
        filter.textContent = ["TODAY⌄", "ACTIVE⌄", "COMPLETED⌄"][n];
        host
          .querySelectorAll(".quest")
          .forEach(
            (q) =>
              (q.style.display =
                n === 0
                  ? ""
                  : n === 1
                    ? q.classList.contains("done")
                      ? "none"
                      : ""
                    : q.classList.contains("done")
                      ? ""
                      : "none"),
          );
      };
    }
    let week = $$(".linkbtn", host).find((b) =>
      b.textContent.includes("THIS WEEK"),
    );
    if (week) week.onclick = () => route("Progress");
  }
  function updateTimer() {
    let x = $("#focus-display", host);
    if (x)
      x.textContent = `${String(Math.floor(timer / 60)).padStart(2, "0")}:${String(timer % 60).padStart(2, "0")}`;
    if (timer === 0) state.focusDone = true;
  }
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  function openGoalModal(index = null) {
    goalEditIndex = index;
    let form = $("#goal-form");
    form.reset();
    let h = $("#modal h2"),
      submit = $("#goal-form .primary");
    if (index === null) {
      h.textContent = "Create a new goal";
      submit.textContent = "Create goal";
    } else {
      let g = state.goals[index];
      if (!g) return;
      h.textContent = "Edit goal";
      submit.textContent = "Save changes";
      $("#goal-title").value = g.name;
      $("#goal-category").value = g.cat;
      $("#goal-type").value = g.type || "daily";
      $("#goal-target").value = g.target || "";
      $("#goal-description").value =
        g.description || `Complete the goal: ${g.name}`;
      const effort = Math.max(5, Math.round(Number(g.minutes) || 30));
      $("#goal-effort-days").value = Math.floor(effort / 1440);
      $("#goal-effort-hours").value = Math.floor((effort % 1440) / 60);
      $("#goal-effort-minutes").value = effort % 60;
    }
    setupGoalAssessment(index);
    $("#modal").classList.add("open");
    $("#goal-title").focus();
  }
  function goalsView() {
    return `<h1>My Goals</h1><p class="intro">Set a short- or long-term goal, get a Gemini or Groq difficulty and XP estimate, then earn its reward when you complete it.</p><div class="tools"><button class="primary" data-new-goal>＋ Create goal</button><input id="goal-search-pro" placeholder="Search goals"><select id="goal-order"><option value="latest">Recently added</option><option value="progress">Most progress</option><option value="name">Alphabetical</option></select><span class="pill">${state.goals.length} active</span></div><div id="goals-pro" class="pro-grid"></div>`;
  }
  function advanceGoal(goal) {
    if (goal.pct >= 100) return toast("This goal is already complete");
    goal.pct = Math.min(100, (Number(goal.pct) || 0) + 10);
    markActiveDay();
    const finished = goal.pct === 100;
    let earned = 0;
    if (finished && !goal.rewarded && Number(goal.xp) > 0) {
      earned = Math.round(
        Number(goal.xp) * (1 + (state.streakBonusPct || 0) / 100),
      );
      goal.rewarded = true;
      goal.earnedXP = earned;
      awardXP(earned);
    }
    feed(
      finished
        ? `Goal completed: ${goal.name}${earned ? ` · +${earned} XP` : ""}`
        : `Goal progress updated: ${goal.name} · ${goal.pct}%`,
    );
    toast(
      finished
        ? earned
          ? `Goal completed · +${earned} XP`
          : "Goal completed"
        : "Progress saved",
    );
  }
  function goalCardMarkup(goal, index, actionAttribute) {
    return `<div class="rowline goal-list-item"><div class="fill"><strong>${esc(goal.name)}</strong><small style="display:block;color:#858ba7;margin-top:4px">${esc(goal.cat)} · ${goal.target ? `Target ${dateShort(goal.target)}` : goal.type === "side" ? "Long-term goal" : "Short-term goal"} · ${goal.xp ? `${goal.xp} XP on completion` : "No XP reward assigned"}${goal.aiCategory ? ` · ${goal.assessmentSource === "ai" ? "AI" : "Local"} ${categoryLabel(goal.aiCategory)}` : ""}</small><div class="bar"><i style="width:${Math.min(goal.pct || 0, 100)}%"></i></div></div><span class="pill">${goal.pct || 0}%</span><button class="mini-action" ${actionAttribute}="${index}" ${goal.pct >= 100 ? "disabled" : ""}>+10% progress</button></div>`;
  }
  function paintGoals() {
    let box = $("#goals-pro");
    if (!box) return;
    let q = ($("#goal-search-pro")?.value || "").toLowerCase(),
      sort = $("#goal-order")?.value || "latest",
      gs = state.goals
        .map((g, i) => ({ ...g, i }))
        .filter((g) =>
          (g.name + " " + g.cat + " " + (g.type || "daily"))
            .toLowerCase()
            .includes(q),
        );
    if (sort === "progress") gs.sort((a, b) => b.pct - a.pct);
    if (sort === "name") gs.sort((a, b) => a.name.localeCompare(b.name));
    box.innerHTML = gs.length
      ? gs
          .map(
            (g) =>
              `<div class="card"><div class="cardhead">${badgeIcon(g)}<span class="pill">${g.type === "side" ? "Long-term goal" : "Short-term goal"}</span></div><h3 style="font:600 14px var(--display);margin:4px 0 5px">${esc(g.name)}</h3><p style="color:#888eaa;font-size:10px;margin:0 0 12px">${esc(g.cat)} · ${g.target ? `Target ${dateShort(g.target)}` : "Keep building your momentum"} · ${g.xp ? `${g.xp} XP on completion` : "No XP reward assigned"}${g.aiCategory ? ` · ${g.assessmentSource === "ai" ? "AI" : "Local"} ${categoryLabel(g.aiCategory)}` : ""}</p><div class="bar"><i style="width:${Math.min(g.pct, 100)}%"></i></div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px"><span style="font-size:10px;color:#c7b1ff">${g.pct}% complete</span><div class="actionrow"><button class="mini-action" data-goal-progress="${g.i}" ${g.pct >= 100 ? "disabled" : ""}>+10% progress</button><button class="mini-action" data-goal-edit="${g.i}">Edit</button><button class="mini-action" data-goal-remove="${g.i}" title="Delete goal">×</button></div></div></div>`,
          )
          .join("")
      : '<div class="empty" style="grid-column:1/-1">No goals found. Create a goal to make your next step count.</div>';
    box.querySelectorAll("[data-goal-progress]").forEach(
      (b) =>
        (b.onclick = () => {
          let g = state.goals[+b.dataset.goalProgress];
          if (!g) return;
          advanceGoal(g);
          persist();
          paintGoals();
        }),
    );
    box.querySelectorAll("[data-goal-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          let g = state.goals[+b.dataset.goalEdit],
            n = prompt("Edit goal name", g.name);
          if (n?.trim()) {
            g.name = n.trim();
            persist();
            paintGoals();
            toast("Goal updated");
          }
        }),
    );
    box.querySelectorAll("[data-goal-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          let i = +b.dataset.goalRemove;
          if (confirm(`Remove “${state.goals[i].name}”?`)) {
            state.goals.splice(i, 1);
            persist();
            paintGoals();
            toast("Goal removed");
          }
        }),
    );
  }
  function questsView() {
    return `<h1>Quest Board</h1><p class="intro">Daily quests are repeatable and award XP once per day when completed. Side quests are optional one-time missions that award XP on completion. AI estimates effort and XP; every reward is capped by quest type and difficulty.</p><div class="tools"><button class="primary" data-new-quest>＋ Add quest</button><input id="quest-search-pro" placeholder="Find a quest…"><select id="quest-state-filter"><option value="all">All quests</option><option value="active">Active</option><option value="done">Completed</option></select><select id="quest-sort-pro"><option value="default">Sort: current order</option><option value="reward">Sort: XP reward</option><option value="name">Sort: name</option></select></div><div id="quests-pro" class="card"></div><div class="card"><div class="cardhead"><div><h3>Side-quest goals</h3><p>Bigger milestones that stay connected to your progress.</p></div></div><div id="side-quest-goals"></div></div>`;
  }
  function paintSideQuestGoals() {
    const box = $("#side-quest-goals");
    if (!box) return;
    const goals = state.goals
      .map((goal, index) => ({ goal, index }))
      .filter(({ goal }) => goal.type === "side");
    box.innerHTML = goals.length
      ? goals
          .map(({ goal, index }) =>
            goalCardMarkup(goal, index, "data-side-goal-progress"),
          )
          .join("")
      : '<div class="empty">Add a goal as a side quest to see it here.</div>';
    box.querySelectorAll("[data-side-goal-progress]").forEach((button) => {
      button.onclick = () => {
        const goal = state.goals[Number(button.dataset.sideGoalProgress)];
        if (!goal) return;
        advanceGoal(goal);
        persist();
        draw();
      };
    });
  }
  function paintQuests() {
    let box = $("#quests-pro");
    if (!box) return;
    let q = ($("#quest-search-pro")?.value || "").toLowerCase(),
      f = $("#quest-state-filter")?.value || "all",
      sort = $("#quest-sort-pro")?.value || "default",
      list = state.quests
        .map((x, i) => ({ ...x, i }))
        .filter(
          (x) =>
            (x.name + " " + x.meta).toLowerCase().includes(q) &&
            (f === "all" || (f === "done" ? x.done : !x.done)),
        );
    if (sort === "reward") list.sort((a, b) => b.xp - a.xp);
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    box.innerHTML = list.length
      ? list
          .map(
            (x) =>
              `<div class="rowline"><button class="check ${x.done ? "done" : ""}" data-qtoggle="${x.i}" aria-label="Mark ${x.done ? "active" : "complete"}"><svg viewBox="0 0 16 16" fill="none" stroke="white" stroke-width="2"><path d="m3 8 3 3 7-7"/></svg></button><div class="fill"><strong style="font-size:11px">${esc(x.name)}</strong><small style="display:block;color:#858ba7;margin-top:4px">${x.questType === "daily" ? "Daily · resets each day" : "Side quest · one-time"} · ${formatQuestDuration(x.minutes)}${x.meta ? " · " + esc(x.meta) : ""}${x.due ? " · Due " + dateShort(x.due) : ""} · ${x.assessmentSource === "ai" ? "AI" : "Local"} · ${esc(categoryLabel(x.aiCategory || x.effort || classifyEffort(x.name, x.meta, x.minutes)))}</small></div><span class="reward">✦ ${x.xp} XP</span><button class="mini-action" data-qedit="${x.i}">Edit</button><button class="mini-action" data-qremove="${x.i}">×</button></div>`,
          )
          .join("")
      : '<div class="empty">No quests match these filters.</div>';
    box.querySelectorAll("[data-qtoggle]").forEach(
      (b) =>
        (b.onclick = () => {
          toggleQuest(state.quests[Number(b.dataset.qtoggle)]);
          paintQuests();
        }),
    );
    box.querySelectorAll("[data-qedit]").forEach(
      (b) =>
        (b.onclick = () => {
          let x = state.quests[+b.dataset.qedit],
            name = prompt("Quest name", x.name);
          if (name?.trim()) {
            x.name = name.trim();
            x.meta = prompt("Quest details", x.meta) || x.meta;
            persist();
            paintQuests();
            toast("Quest updated");
          }
        }),
    );
    box.querySelectorAll("[data-qremove]").forEach(
      (b) =>
        (b.onclick = () => {
          let i = +b.dataset.qremove;
          if (confirm(`Delete “${state.quests[i].name}”?`)) {
            state.quests.splice(i, 1);
            persist();
            paintQuests();
            toast("Quest removed");
          }
        }),
    );
  }
  function planner() {
    let today = new Date(),
      days = Array.from(
        { length: 7 },
        (_, i) =>
          new Date(today.getFullYear(), today.getMonth(), today.getDate() + i),
      ),
      items = state.quests.map((q, i) => ({ ...q, i, due: q.due || "" })),
      firstDay = dateKey(days[0]),
      lastDay = dateKey(days[6]),
      outsideWeek = items.filter(
        (q) =>
          q.questType !== "daily" &&
          q.due &&
          (q.due < firstDay || q.due > lastDay),
      ),
      unscheduled = items.filter(
        (q) => q.questType !== "daily" && !q.due,
      );
    let calendar = days
      .map((d) => {
        let key = dateKey(d),
          list = [
            ...items
              .filter((q) => q.questType === "daily")
              .map((q) => ({
                ...q,
                done: key === firstDay && q.done,
                plannerPreview: key !== firstDay,
              })),
            ...items.filter(
              (q) => q.questType !== "daily" && q.due === key,
            ),
          ];
        return `<div class="calendar-day${key === firstDay ? " is-today" : ""}"><div class="dayname${key === firstDay ? " is-today" : ""}"><span>${new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(d).toUpperCase()}</span><small>${dateShort(key)}</small></div><div class="daytasks">${list.length ? list.map((q) => {
          const label =
            q.questType === "daily"
              ? q.plannerPreview
                ? "repeats daily"
                : q.done
                  ? "cleared today"
                  : "click to complete"
              : q.done
                ? "cleared"
                : "click to complete";
          return `<button type="button" class="event planner-event" data-planner-toggle="${q.i}" aria-pressed="${q.done}" ${q.plannerPreview ? "disabled" : ""}><span style="color:${q.done ? "#70d7b1" : "#ae88ff"}">${q.done ? "✓" : "◈"}</span><b>${esc(q.name)}</b><small>${q.xp} XP · ${label}</small></button>`;
        }).join("") : '<span class="planner-empty-day">No tasks planned</span>'}</div></div>`;
      })
      .join("");
    let outside = outsideWeek.length
      ? `<div class="card planner-outside"><div class="cardhead"><div><h3>Outside this week</h3><p>Scheduled side quests beyond these seven days</p></div><span class="pill">${outsideWeek.length}</span></div><div class="planner-outside-list">${outsideWeek.map((q) => `<button type="button" class="event planner-event planner-outside-event" data-planner-toggle="${q.i}" aria-pressed="${q.done}"><time>${dateShort(q.due)}</time><span style="color:${q.done ? "#70d7b1" : "#ae88ff"}">${q.done ? "✓" : "◈"}</span><b>${esc(q.name)}</b><small>${q.xp} XP ${q.done ? "· cleared" : "· click to complete"}</small></button>`).join("")}</div></div>`
      : "";
    const unscheduledCard = unscheduled.length
      ? `<div class="card planner-outside"><div class="cardhead"><div><h3>Side quests without a date</h3><p>Add a due date to place a side quest on the calendar.</p></div><span class="pill">${unscheduled.length}</span></div><div class="planner-outside-list">${unscheduled.map((q) => `<button type="button" class="event planner-event" data-planner-toggle="${q.i}" aria-pressed="${q.done}"><span style="color:${q.done ? "#70d7b1" : "#ae88ff"}">${q.done ? "✓" : "◈"}</span><b>${esc(q.name)}</b><small>${q.xp} XP ${q.done ? "· cleared" : "· click to complete"}</small></button>`).join("")}</div></div>`
      : "";
    const shortTermGoals = state.goals
      .map((goal, index) => ({ goal, index }))
      .filter(({ goal }) => goal.type === "daily");
    const longTermGoals = state.goals
      .map((goal, index) => ({ goal, index }))
      .filter(({ goal }) => goal.type === "side");
    const goalSection = (title, items) =>
      `<div class="card"><div class="cardhead"><div><h3>${title}</h3><p>Keep your goals visible while you plan.</p></div></div>${items.length ? items.map(({ goal, index }) => goalCardMarkup(goal, index, "data-planner-goal-progress")).join("") : '<div class="empty">No goals in this section yet.</div>'}</div>`;
    const activeTasks = items.filter((q) => !q.done).length;
    return `<div class="planner-header"><div><span class="page-kicker">PLAN WITH INTENTION</span><h1>Week Planner</h1><p class="intro">Daily quests repeat across the week; future-day entries are previews. Complete a daily quest from today once per local day.</p></div><div class="planner-header-actions"><span class="pill"><strong>${activeTasks}</strong> active ${activeTasks === 1 ? "quest" : "quests"}</span><button class="primary" data-new-quest>＋ Add quest</button></div></div><section class="card planner-calendar-card" aria-label="Seven-day schedule"><div class="planner-calendar-head"><div><span class="page-kicker">YOUR NEXT 7 DAYS</span><h2>Weekly schedule</h2></div><span class="planner-week-count">${items.length} ${items.length === 1 ? "quest" : "quests"} total</span></div><div class="planner-calendar">${calendar}</div></section>${outside}${unscheduledCard}${goalSection("Short-term goals", shortTermGoals)}${goalSection("Long-term goals", longTermGoals)}`;
  }
  function progressView() {
    let done = state.quests.filter((q) => q.done).length,
      all = state.quests.length,
      avg = state.goals.length
        ? Math.round(
            state.goals.reduce((a, g) => a + (g.pct || 0), 0) /
              state.goals.length,
          )
        : 0;
    return `<h1>Progress</h1><p class="intro">Earn XP by completing quests and checking in daily. Each level requires 25% more XP than the last.</p><div class="stats"><div class="stat"><div class="stathead">LIFETIME EXPERIENCE</div><div class="statnum">${(state.xp || 0).toLocaleString()}<small>XP</small></div></div><div class="stat"><div class="stathead">XP RESERVE</div><div class="statnum">${(state.xpBalance || 0).toLocaleString()}<small>XP</small></div></div><div class="stat"><div class="stathead">CURRENT LEVEL</div><div class="statnum">${state.level}</div></div><div class="stat"><div class="stathead">QUEST COMPLETION</div><div class="statnum">${done}<small> / ${all}</small></div></div><div class="stat"><div class="stathead">AVG. GOAL PROGRESS</div><div class="statnum">${avg}<small>%</small></div></div></div><div class="pro-grid"><div class="card"><div class="cardhead"><div><h3>Weekly experience</h3><p>Recent XP activity</p></div></div><div class="chartbox"></div></div><div class="card"><div class="cardhead"><div><h3>Goal progress</h3><p>One step at a time</p></div></div>${state.goals.map((g) => `<div class="goal"><div class="goalrow">${badgeIcon(g)}<div class="goalname"><strong>${esc(g.name)}</strong><small>${esc(g.cat)} · ${g.type === "side" ? "Side quest" : "Daily goal"}</small></div><span class="goalpercent">${g.pct}%</span></div><div class="bar"><i style="width:${Math.min(g.pct, 100)}%"></i></div></div>`).join("") || '<div class="empty">Add a goal to begin tracking progress.</div>'}</div></div><div class="card"><div class="cardhead"><h3>Recent activity</h3></div>${
      (db().activity || [])
        .slice(0, 6)
        .map(
          (x) =>
            `<div class="notice-row"><span>✦</span><span>${esc(x.message)}<small style="display:block;color:#767d98;margin-top:3px">${new Date(x.at).toLocaleString()}</small></span></div>`,
        )
        .join("") ||
      '<div class="empty">Your activity will show up here as you complete quests and check in.</div>'
    }</div>`;
  }
  function achievements() {
    let qs = state.questsDone || 0,
      all = [
        ["First steps", "Clear your first quest", qs >= 1, "✧", Math.min(qs, 1), 1],
        ["Building momentum", "Clear 10 quests", qs >= 10, "↗", Math.min(qs, 10), 10],
        ["Quest master", "Clear 25 quests", qs >= 25, "⚔", Math.min(qs, 25), 25],
        ["Seven-day streak", "Check in 7 times", state.streak >= 7, "🔥", Math.min(state.streak, 7), 7],
        ["Goal setter", "Create your first goal", state.goals.length > 0, "◎", Math.min(state.goals.length, 1), 1],
        ["Awakening", "Reach level 10", state.level >= 10, "✦", Math.min(state.level, 10), 10],
        [
          "Focused mind",
          "Complete a focus session",
          !!state.focusDone,
          "◷",
          state.focusDone ? 1 : 0,
          1,
        ],
      ];
    const unlockedCount = all.filter(([, , unlocked]) => unlocked).length;
    return `<div class="achievement-heading"><div><span class="page-kicker">MILESTONES</span><h1>Achievements</h1><p class="intro">Celebrate the progress you’ve made and see what you’re working toward next.</p></div><div class="achievement-overview"><div><strong>${unlockedCount}<span> / ${all.length}</span></strong><small>milestones unlocked</small></div><div class="achievement-overview-track"><i style="width:${Math.round((unlockedCount / all.length) * 100)}%"></i></div></div></div><div class="pro-grid achievement-grid">${all.map(([name, desc, unlocked, icon, current, target]) => { const progress = Math.round((current / target) * 100); return `<article class="card achievement-card ${unlocked ? "is-unlocked" : "is-locked"}"><div class="achievement-card-top"><div class="achicon achievement-icon">${icon}</div><span class="achievement-status">${unlocked ? "UNLOCKED" : "IN PROGRESS"}</span></div><div class="achievement-copy"><strong>${name}</strong><small>${desc}</small></div><div class="achievement-progress"><div class="achievement-progress-track"><i style="width:${progress}%"></i></div><small>${current} / ${target}</small></div></article>`; }).join("")}</div>`;
  }
  function journal() {
    let entries = db().journal || [];
    return `<h1>Hunter’s Journal</h1><p class="intro">Capture what you learned, what went well, and what you want to try next.</p><div class="card"><div class="cardhead"><div><h3>Daily reflection</h3><p>Your notes are saved to your Supabase account.</p></div><span class="pill">${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date())}</span></div><textarea class="journal-box" id="journal-entry" placeholder="What went well today? What is one thing you want to improve tomorrow?"></textarea><div class="tools" style="margin:10px 0 0"><button class="primary" id="journal-save">Save reflection</button><span style="font-size:9px;color:#8389a5">Only you can access your saved progress.</span></div></div><div class="card"><div class="cardhead"><h3>Past reflections</h3></div>${entries.length ? entries.map((e, i) => `<div class="rowline"><div class="fill"><small style="color:#ae91ec">${new Date(e.at).toLocaleString()}</small><p style="font-size:11px;color:#c2c6d8;line-height:1.6;margin:6px 0">${esc(e.text)}</p></div><button class="mini-action" data-journal-delete="${i}">Delete</button></div>`).join("") : '<div class="empty">Your saved reflections will appear here.</div>'}</div>`;
  }
  function settingsView() {
    return `<h1>Settings</h1><p class="intro">Make the system feel right for you. Preferences are saved on this device.</p><div class="settings-grid"><div class="card settings-card settings-experience"><div class="cardhead"><h3>Experience</h3><p>Choose how ASCEND supports your routine.</p></div>${[
      [
        "dailyReminder",
        "Daily reminder",
        "Show a reminder prompt when you open the dashboard",
      ],
      [
        "celebrations",
        "Level-up celebrations",
        "Show a celebration when you advance a level",
      ],
      ["compact", "Compact layout", "Use tighter spacing in the dashboard"],
    ]
      .map(
        ([key, label, desc]) =>
          `<div class="settingrow"><div><strong>${label}</strong><small style="display:block;color:#858ba7;margin-top:4px">${desc}</small></div><button type="button" class="switch ${settings[key] ? "on" : ""}" data-pref="${key}" aria-pressed="${Boolean(settings[key])}" aria-label="Toggle ${label}"></button></div>`,
      )
      .join(
        "",
      )}<div class="settingrow"><div><strong>Light appearance</strong><small style="display:block;color:#858ba7;margin-top:4px">Switch between dark violet and light surfaces</small></div><button type="button" class="switch ${settings.light ? "on" : ""}" data-pref="light" aria-pressed="${Boolean(settings.light)}" aria-label="Toggle Light appearance"></button></div></div><div class="card settings-card"><div class="cardhead"><h3>Profile</h3><p>Personalize how your workspace greets you.</p></div><div class="settingrow profile-setting-row"><div><strong>Display name</strong><small style="display:block;color:#858ba7;margin-top:4px">Shown on your dashboard and profile</small></div><input id="profile-name" value="${esc(localStorage.getItem("ascend-name") || "Hunter")}" maxlength="30"></div><button class="primary" id="save-profile">Save profile</button></div><div class="card settings-card"><div class="cardhead"><h3>Data controls</h3><p>Your progress remains yours to manage.</p></div><p class="settings-data-copy">Export a JSON copy of your goals, quests, and progress, or reset your Supabase account data.</p><div class="tools"><button class="mini-action" id="export-data">Export my data</button><button class="mini-action" id="import-data">Import JSON</button><button class="delete" id="reset-app">Reset my progress</button><input type="file" id="import-file" accept="application/json" hidden></div></div></div>`;
  }
  function notifications() {
    let events = db().activity || [];
    let box = document.createElement("div");
    box.className = "system-popover";
    box.id = "notice-popover";
    box.innerHTML = `<button id="close-notice" aria-label="Close">×</button><strong>System notifications</strong>${
      events
        .slice(0, 5)
        .map(
          (e) =>
            `<p>✦ &nbsp;${esc(e.message)}<small style="display:block;color:#777d99;margin-top:3px">${new Date(e.at).toLocaleString()}</small></p>`,
        )
        .join("") ||
      "<p>No recent notifications. Your next milestone will appear here.</p>"
    }`;
    let top = $(".top");
    $("#notice-popover")?.remove();
    top.append(box);
    $("#close-notice").onclick = () => box.remove();
  }
  function draw() {
    scheduleDailyQuestRefresh();
    const today = dayKey();
    state.quests.forEach((quest) => {
      if (quest.questType === "daily")
        quest.done = quest.completedOn === today;
    });
    state.questsDone = state.quests.filter((quest) => quest.done).length;
    let views = {
      Dashboard: homeMarkup,
      "My Goals": goalsView(),
      "Quest Board": questsView(),
      Progress: progressView(),
      Achievements: achievements(),
      Settings: settingsView(),
      "Week Planner": planner(),
      "Hunter Journal": journal(),
    };
    host.innerHTML = views[page] || homeMarkup;
    syncProfile();
    if (page === "Dashboard") {
      dashQuestFilter = 0;
      render();
      enhanceDashboard();
      paintActivity();
    }
    host
      .querySelectorAll(".chartbox")
      .forEach((b) => (b.innerHTML = chartMarkup()));
    bindChartHover(host);
    if (page === "My Goals") {
      paintGoals();
      $("#goal-search-pro").oninput = paintGoals;
      $("#goal-order").onchange = paintGoals;
    }
    if (page === "Quest Board") {
      paintQuests();
      paintSideQuestGoals();
      $("#quest-search-pro").oninput = paintQuests;
      $("#quest-state-filter").onchange = paintQuests;
      $("#quest-sort-pro").onchange = paintQuests;
    }
    host.querySelectorAll("[data-planner-goal-progress]").forEach((button) => {
      button.onclick = () => {
        const goal = state.goals[Number(button.dataset.plannerGoalProgress)];
        if (!goal) return;
        advanceGoal(goal);
        persist();
        draw();
      };
    });
    if (page === "Settings") bindSettings();
    if (page === "Hunter Journal") bindJournal();
    host
      .querySelectorAll("[data-new-goal]")
      .forEach((b) => (b.onclick = () => openGoalModal(null)));
    host
      .querySelectorAll("[data-new-quest]")
      .forEach((b) => (b.onclick = () => newQuest()));
    let c = $(".crumb");
    if (c)
      c.innerHTML = `WORKSPACE&nbsp; / &nbsp;<b style="color:#d4c6f7">${page.toUpperCase()}</b>`;
    observeAppReveals();
    animateStatCounters(host);
    syncScrollState();
  }
  function classifyEffort(title, details, minutes) {
    let text = (title + " " + details).toLowerCase(),
      m = Math.max(5, +minutes || 30),
      hard =
        /exam|project|workout|run|presentation|essay|build|finish|study|practice|clean|prepare|complete|chapter|assignment|interview|deadline/.test(
          text,
        ),
      easy =
        /drink water|make bed|read 1 page|stretch|meditate|plan day|review notes|walk/.test(
          text,
        );
    let score = Math.min(10, m / 30 + (hard ? 2 : 0) - (easy ? 1 : 0));
    if (score <= 0.5) return "Very Easy";
    if (score <= 2.4) return "Easy";
    if (score <= 6) return "Medium";
    if (score <= 8) return "Tough";
    return "Very Tough";
  }
  function estimateQuestXP(title, details, minutes, questType = "side", category) {
    const type = questType === "daily" ? "daily" : "side";
    const effortCategory = questAICategories.includes(category)
      ? category
      : classifyEffort(title, details, minutes)
          .toLowerCase()
          .replace(/ /g, "_");
    const [minimum, maximum] = questRewardBands[type][effortCategory];
    return Math.round((minimum + maximum) / 2);
  }
  function localGoalAssessment(title, description, minutes, type) {
    const categoryName = classifyEffort(title, description, minutes),
      category = {
        "very easy": "very_easy",
        easy: "easy",
        medium: "medium",
        tough: "tough",
        "very tough": "very_tough",
      }[categoryName.toLowerCase()];
    return {
      category,
      recommendedXP: estimateQuestXP(title, description, minutes, type, category),
    };
  }
  function readGoalDuration() {
    const values = [
      $("#goal-effort-days").value,
      $("#goal-effort-hours").value,
      $("#goal-effort-minutes").value,
    ];
    if (values.some((value) => value === "" || !/^\d+$/.test(value)))
      return { minutes: 0, valid: false };
    const [days, hours, minutes] = values.map(Number);
    const total = days * 1440 + hours * 60 + minutes;
    return {
      minutes: total,
      valid:
        days <= 30 &&
        hours <= 23 &&
        minutes <= 59 &&
        total >= 5 &&
        total <= MAX_QUEST_MINUTES,
    };
  }
  function bindDurationSteppers(container) {
    const buttons = [...container.querySelectorAll("[data-duration-step]")];
    const refresh = (input) => {
      const current =
          input.value === "" ? Number(input.min || 0) : Number(input.value),
        minimum = input.min === "" ? -Infinity : Number(input.min),
        maximum = input.max === "" ? Infinity : Number(input.max);
      buttons
        .filter((button) => button.dataset.stepTarget === input.id)
        .forEach((button) => {
          const next = current + Number(button.dataset.durationStep);
          button.disabled = !Number.isFinite(current) || next < minimum || next > maximum;
        });
    };
    buttons.forEach((button) => {
      const input = document.getElementById(button.dataset.stepTarget);
      if (!input || !container.contains(input)) return;
      button.onclick = () => {
        const minimum = input.min === "" ? -Infinity : Number(input.min),
          maximum = input.max === "" ? Infinity : Number(input.max),
          current =
            input.value === "" ? Number(input.min || 0) : Number(input.value),
          next = Math.max(
            minimum,
            Math.min(maximum, current + Number(button.dataset.durationStep)),
          );
        input.value = String(next);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      };
      if (input.dataset.durationStepperBound !== "true") {
        input.addEventListener("input", () => refresh(input));
        input.dataset.durationStepperBound = "true";
      }
      refresh(input);
    });
  }
  function setupGoalAssessment(index) {
    const form = $("#goal-form"),
      panel = $("#goal-ai-panel"),
      status = $("#goal-ai-status"),
      categoryBadge = $("#goal-ai-category"),
      reasonText = $("#goal-ai-reason"),
      preview = $("#goal-ai-local-preview"),
      retryButton = $("#goal-ai-retry"),
      saveButton = $("#goal-submit"),
      providerButtons = [...panel.querySelectorAll("[data-goal-ai-provider]")],
      session = String(++goalAssessmentSession);
    let revision = 0,
      timer = null,
      selectedProvider =
        index !== null && state.goals[index]?.aiProvider
          ? state.goals[index].aiProvider
          : preferredQuestProvider;
    form.dataset.goalAssessmentSession = session;
    const localAssessment = () => {
      const title = $("#goal-title").value.trim(),
        details = $("#goal-description").value.trim(),
        duration = readGoalDuration(),
        type = $("#goal-type").value === "daily" ? "daily" : "side";
      return localGoalAssessment(title, details, duration.minutes, type);
    },
      setPanel = (nextState, message, result = null, source = "ai") => {
        panel.dataset.state = nextState;
        status.textContent = message;
        const visibleResult =
          result || (nextState === "error" ? localAssessment() : null);
        categoryBadge.hidden = !visibleResult;
        reasonText.hidden = !result?.reason;
        providerButtons.forEach(
          (button) => (button.disabled = nextState === "pending"),
        );
        if (visibleResult) {
          categoryBadge.textContent = `${source === "ai" ? "AI recommendation" : "Local estimate"} · ${categoryLabel(visibleResult.category)} · ${visibleResult.recommendedXP} XP`;
          reasonText.textContent = result?.reason || "";
        } else {
          categoryBadge.textContent = "";
          reasonText.textContent = "";
        }
        retryButton.hidden = nextState !== "error";
        saveButton.disabled =
          nextState === "pending" || nextState === "idle";
        form.dataset.goalAssessmentState = nextState;
        form.dataset.goalAssessmentSource = source;
        if (visibleResult) {
          form.dataset.goalAICategory = visibleResult.category;
          form.dataset.goalAIXP = String(visibleResult.recommendedXP);
          form.dataset.goalAIProvider =
            source === "ai" ? visibleResult.provider : "";
        } else {
          delete form.dataset.goalAICategory;
          delete form.dataset.goalAIXP;
          delete form.dataset.goalAIProvider;
        }
        preview.hidden = Boolean(result) || nextState === "error";
      },
      updatePreview = () => {
        const duration = readGoalDuration();
        if (!duration.valid) {
          preview.textContent =
            "Set an effort estimate of at least 5 minutes (maximum 30 days).";
          return;
        }
        const estimate = localAssessment();
        preview.textContent =
          `Local preview while AI assesses: ${categoryLabel(estimate.category)} · ${estimate.recommendedXP} XP.`;
      },
      scheduleAssessment = (immediate = false) => {
        updatePreview();
        revision++;
        const currentRevision = revision,
          title = $("#goal-title").value.trim(),
          details = $("#goal-description").value.trim(),
          duration = readGoalDuration();
        clearTimeout(timer);
        if (title.length < 3 || details.length < 10 || !duration.valid) {
          setPanel(
            "idle",
            title.length < 3
              ? "Enter a goal name with at least 3 characters."
              : details.length < 10
                ? "Describe what success looks like in at least 10 characters."
                : "Enter an effort estimate of at least 5 minutes.",
          );
          return;
        }
        const providerName = selectedProvider === "gemini" ? "Gemini" : "Groq";
        setPanel("pending", `Asking ${providerName} to assess this goal.`);
        timer = setTimeout(async () => {
          if (
            form.dataset.goalAssessmentSession !== session ||
            currentRevision !== revision
          )
            return;
          const target = $("#goal-target").value,
            timeframe =
              $("#goal-type").value === "daily" ? "Short-term" : "Long-term",
            goalDetails = `${timeframe}; ${details}${target ? `; due ${target}` : ""}`,
            payload = {
              title,
              description: goalDetails.slice(0, 90),
              minutes: duration.minutes,
              provider: selectedProvider,
              questType: $("#goal-type").value === "daily" ? "daily" : "side",
            };
          try {
            if (!authClient || !authUser)
                throw new Error(
                  "Sign in to your ASCEND account to request an AI assessment.",
                );
            const result = await requestQuestAssessment(payload);
            if (
              form.dataset.goalAssessmentSession !== session ||
              currentRevision !== revision
            )
              return;
            setPanel(
              "ready",
              result.provider === selectedProvider
                ? `${providerName} assessed the goal difficulty and reward.`
                : `${providerName} was unavailable; ${result.provider === "gemini" ? "Gemini" : "Groq"} completed the backup assessment.`,
              result,
            );
            preferredQuestProvider = result.provider;
            selectedProvider = result.provider;
            providerButtons.forEach((button) =>
              button.setAttribute(
                "aria-pressed",
                String(button.dataset.goalAiProvider === selectedProvider),
              ),
            );
          } catch (error) {
            if (
              form.dataset.goalAssessmentSession !== session ||
              currentRevision !== revision
            )
              return;
            setPanel(
              "error",
              `${error instanceof Error ? error.message : "AI assessment failed."} Retry or switch providers; you can also save the clearly marked local estimate.`,
              null,
              "local",
            );
          }
        }, immediate ? 0 : 650);
      };
    providerButtons.forEach((button) => {
      button.disabled = false;
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.goalAiProvider === selectedProvider),
      );
      button.onclick = () => {
        const provider = button.dataset.goalAiProvider;
        if (
          (provider !== "gemini" && provider !== "groq") ||
          provider === selectedProvider
        )
          return;
        selectedProvider = provider;
        preferredQuestProvider = provider;
        providerButtons.forEach((option) =>
          option.setAttribute(
            "aria-pressed",
            String(option.dataset.goalAiProvider === selectedProvider),
          ),
        );
        scheduleAssessment(true);
      };
    });
    ["#goal-title", "#goal-description", "#goal-target"].forEach((selector) => {
      $(selector).onchange = scheduleAssessment;
    });
    $("#goal-category").onchange = scheduleAssessment;
    $("#goal-type").onchange = scheduleAssessment;
    [
      "#goal-effort-days",
      "#goal-effort-hours",
      "#goal-effort-minutes",
    ].forEach((selector) => {
      $(selector).onchange = scheduleAssessment;
    });
    bindDurationSteppers(form);
    retryButton.onclick = () => scheduleAssessment(true);
    form.dataset.goalAssessmentState = "idle";
    updatePreview();
    scheduleAssessment();
  }
  const providerFailureText = {
    quota_or_rate_limit: "quota or rate limit reached",
    invalid_model_configuration: "model configuration is invalid",
    invalid_model: "configured model is unavailable",
    invalid_json: "returned malformed JSON",
    empty_response: "returned no assessment",
    invalid_assessment: "returned data outside the allowed schema",
    timeout: "request timed out",
    provider_unavailable: "service is temporarily unavailable",
    provider_request_failed: "rejected the request",
    request_failed: "request failed",
  };
  async function assessmentFailureMessage(error) {
    const response = error?.context;
    if (!response || typeof response.clone !== "function")
      return "The Supabase assessment function could not be reached. Check the connection and function deployment.";
    let payload;
    try {
      payload = await response.clone().json();
    } catch {
      return "The Supabase assessment function returned an unreadable error. Check its logs; no AI result was used.";
    }
    if (payload?.code !== "both_providers_failed")
      return "The Supabase assessment function is temporarily unavailable. Check its logs; no AI result was used.";
    const failures = payload?.failures;
    if (!failures || typeof failures !== "object")
      return "Both AI providers failed. Check their quotas or rate limits and the Supabase function logs. No AI result was used.";
    const descriptions = ["gemini", "groq"].flatMap((provider) => {
      const code = failures[provider];
      const providerName = provider === "gemini" ? "Gemini" : "Groq",
        secretName =
          provider === "gemini" ? "GEMINI_API_KEY" : "GROQ_API_KEY";
      if (code === "missing_api_key")
        return [
          `${providerName}: ${secretName} is missing from this project's Supabase Edge Function Secrets.`,
        ];
      if (code === "invalid_api_key")
        return [
          `${providerName}: ${secretName} was rejected; verify it with the provider and update it in this project's Supabase Edge Function Secrets.`,
        ];
      if (
        typeof code !== "string" ||
        !Object.prototype.hasOwnProperty.call(providerFailureText, code)
      )
        return [];
      return [
        `${providerName}: ${providerFailureText[code]}.`,
      ];
    });
    if (!descriptions.length)
      return "Both AI providers failed. Check their quotas or rate limits and the Supabase function logs. No AI result was used.";
    return `Both AI providers failed. ${descriptions.join(" ")} No AI result was used.`;
  }
  function requestQuestAssessment(payload) {
    const key = JSON.stringify([
      payload.provider,
      payload.questType,
      payload.title,
      payload.description,
      payload.minutes,
    ]);
    if (questAssessmentRequests.has(key))
      return questAssessmentRequests.get(key);
    const request = authClient.functions
      .invoke("assess-quest", { body: payload })
      .then(async ({ data, error }) => {
        if (error) {
          const status = Number(error?.context?.status || error?.status || 0);
          if (status === 503)
            throw new Error(await assessmentFailureMessage(error));
          if (status === 401)
            throw new Error(
              "Your sign-in session is invalid. Sign in again to use AI assessment.",
            );
          if (status === 404)
            throw new Error(
              "The Supabase assess-quest function is not deployed for this project.",
            );
          if (status === 400)
            throw new Error(
              "The assessment details were rejected. Check the title, description, duration, and quest type.",
            );
          if (status === 408 || status === 504)
            throw new Error(
              "The assessment request timed out. Retry or switch providers.",
            );
          if (status === 429)
            throw new Error(
              "Supabase rate-limited the assessment request. Wait briefly before retrying.",
            );
          if (status >= 500)
            throw new Error(
              `The Supabase assessment function failed (HTTP ${status}). Check its logs and retry.`,
            );
          if (status)
            throw new Error(
              `The AI assessment request failed (HTTP ${status}). Check the Supabase function logs.`,
            );
          throw new Error(
            "Could not reach the Supabase AI assessment function. Check your connection and function deployment.",
          );
        }
        if (!data || typeof data !== "object")
          throw new Error(
            "The Supabase AI function returned an invalid response. Check its deployment and logs.",
          );
        const keys = Object.keys(data).sort();
        if (
          keys.length !== 4 ||
          keys[0] !== "category" ||
          keys[1] !== "provider" ||
          keys[2] !== "reason" ||
          keys[3] !== "recommendedXP" ||
          !questAICategories.includes(data.category) ||
          (data.provider !== "gemini" && data.provider !== "groq") ||
          typeof data.reason !== "string" ||
          !data.reason.trim() ||
          data.reason.trim().length > 240 ||
          typeof data.recommendedXP !== "number" ||
          !Number.isInteger(data.recommendedXP)
        )
          throw new Error(
            "The Supabase AI function returned an invalid assessment. Check its deployment and logs.",
          );
        const [minimum, maximum] =
          questRewardBands[payload.questType][data.category];
        if (data.recommendedXP < minimum || data.recommendedXP > maximum)
          throw new Error(
            "The Supabase AI function returned an XP amount outside its allowed range.",
          );
        return {
          category: data.category,
          reason: data.reason.trim(),
          recommendedXP: data.recommendedXP,
          provider: data.provider,
        };
      });
    questAssessmentRequests.set(key, request);
    request.then(
      () => {
        if (questAssessmentRequests.get(key) === request)
          questAssessmentRequests.delete(key);
      },
      () => {
        if (questAssessmentRequests.get(key) === request)
          questAssessmentRequests.delete(key);
      },
    );
    return request;
  }
  function saveQuestForm(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const box = $("#quest-modal"),
      raw = box.dataset.edit || "",
      i = Number(raw),
      old =
        raw !== "" && Number.isInteger(i) && i >= 0
          ? state.quests[i]
          : null,
      title = $("#quest-title-input").value.trim(),
      description = $("#quest-desc-input").value.trim(),
      duration = readQuestDuration(),
      minutes = duration.minutes,
      questType = $("#quest-type-input").value === "daily" ? "daily" : "side";
    if (title.length < 3) {
      $("#quest-title-input").setCustomValidity(
        "Use at least 3 characters for the quest name.",
      );
      $("#quest-title-input").reportValidity();
      return;
    }
    $("#quest-title-input").setCustomValidity("");
    if (description.length < 10) {
      $("#quest-desc-input").setCustomValidity(
        "Describe the completion outcome in at least 10 characters.",
      );
      $("#quest-desc-input").reportValidity();
      return;
    }
    $("#quest-desc-input").setCustomValidity("");
    if (!duration.valid) {
      $("#quest-minutes-input").setCustomValidity(
        "Enter at least 5 minutes, with no more than 30 days total.",
      );
      $("#quest-minutes-input").reportValidity();
      return;
    }
    $("#quest-minutes-input").setCustomValidity("");
    if (raw !== "" && !old) return;
    if (!old && box.dataset.assessmentState === "pending") {
      toast("Wait for the AI assessment to finish, or try again.");
      return;
    }
    if (
      !old &&
      box.dataset.assessmentState !== "ready" &&
      box.dataset.assessmentState !== "error"
    ) {
      toast("Complete the task details before saving.");
      return;
    }
    const assessment =
      !old && box.dataset.assessmentState === "ready"
        ? {
            category: box.dataset.aiCategory,
            reason: box.dataset.aiReason || "",
            recommendedXP: Number(box.dataset.aiXP),
            provider:
              box.dataset.aiProvider === "groq"
                ? "groq"
                : "gemini",
          }
        : null;
    const selectedCategory = old?.aiCategory
      ? $("#quest-ai-category-edit").value
      : assessment?.category;
    const category = questAICategories.includes(selectedCategory)
      ? selectedCategory
      : null;
    const obj = {
      name: title,
      meta: description || "Personal quest",
      minutes,
      effort: category || classifyEffort(title, description, minutes),
      xp:
        assessment && Number.isInteger(assessment.recommendedXP)
          ? assessment.recommendedXP
          : estimateQuestXP(title, description, minutes, questType, category),
      questType,
      completedOn: old?.completedOn || "",
      done: !!old?.done,
      rewarded: Boolean(old?.rewarded || old?.done),
      assessmentSource: category ? "ai" : "local",
      aiProvider: assessment?.provider || old?.aiProvider || "",
      due: $("#quest-due-input").value,
    };
    if (old?.aiCategory) {
      obj.aiCategory = category || old.aiCategory;
      obj.aiReason =
        obj.aiCategory === old.aiCategory
          ? old.aiReason || ""
          : "Category adjusted by you.";
    } else if (assessment && category) {
      obj.aiCategory = category;
      obj.aiReason = assessment.reason;
    }
    if (old) {
      Object.assign(old, obj);
      feed(
        `Quest updated: ${obj.name} · ${
          obj.assessmentSource === "ai" ? "AI assessment" : "Local estimate"
        }: ${categoryLabel(obj.aiCategory || obj.effort)} · ${formatQuestDuration(
          obj.minutes,
        )} · ${obj.xp} XP${
          obj.aiProvider ? ` · ${categoryLabel(obj.aiProvider)}` : ""
        }`,
      );
      toast("Quest updated");
    } else {
      state.quests.push(obj);
      feed(
        `New quest added: ${obj.name} · ${
          obj.assessmentSource === "ai" ? "AI assessment" : "Local estimate"
        }: ${categoryLabel(obj.aiCategory || obj.effort)} · ${formatQuestDuration(
          obj.minutes,
        )} · +${obj.xp} XP${
          obj.aiProvider ? ` · ${categoryLabel(obj.aiProvider)}` : ""
        }`,
      );
      toast("Quest added to your board");
    }
    box.dataset.assessmentSession = String(++questAssessmentSession);
    delete box.dataset.edit;
    persist();
    box.classList.remove("open");
    draw();
  }
  function questDialog(index = null) {
    let q = index === null ? {} : state.quests[index];
    let box = $("#quest-modal");
    if (!box) {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div class="quest-modal-back" id="quest-modal">
          <section class="quest-modal" role="dialog" aria-modal="true" aria-labelledby="quest-modal-title">
            <div class="quest-modal-glow" aria-hidden="true"></div>
            <h2 id="quest-modal-title">New quest</h2>
            <form id="quest-form">
              <div class="field"><label for="quest-title-input">QUEST NAME</label><input id="quest-title-input" maxlength="64" required placeholder="e.g. Review chapter notes"></div>
              <div class="field"><label for="quest-desc-input">WHAT DOES COMPLETION LOOK LIKE?</label><input id="quest-desc-input" maxlength="90" placeholder="Describe the outcome you want to achieve"></div>
              <div class="field"><label for="quest-type-input">QUEST TYPE</label><select id="quest-type-input"><option value="daily">Daily quest · repeatable</option><option value="side">Side quest · one-time</option></select><small>Daily quests reset each day and award XP once when completed. Side quests are one-time missions and award XP on completion.</small></div>
              <div class="quest-ai-panel" id="quest-ai-panel" data-state="idle">
                <div class="quest-ai-heading"><div><span class="quest-ai-kicker">AI EFFORT &amp; XP ASSESSMENT</span><strong>Choose your assistant</strong></div><span class="quest-ai-secure">PRIVATE &amp; SECURE</span></div>
                <div class="quest-ai-provider-grid" role="group" aria-label="Preferred AI provider">
                  <button type="button" class="quest-ai-provider" data-ai-provider="gemini" aria-pressed="true"><span class="quest-ai-provider-icon gemini" aria-hidden="true">✦</span><span class="quest-ai-provider-copy"><strong>Gemini</strong><small>Thoughtful analysis</small></span><span class="quest-ai-provider-check" aria-hidden="true">✓</span></button>
                  <button type="button" class="quest-ai-provider" data-ai-provider="groq" aria-pressed="false"><span class="quest-ai-provider-icon groq" aria-hidden="true">ϟ</span><span class="quest-ai-provider-copy"><strong>Groq</strong><small>Fast alternative</small></span><span class="quest-ai-provider-check" aria-hidden="true">✓</span></button>
                </div>
                <p class="quest-ai-provider-note">Choose your preferred AI. The other provider automatically takes over if this one is unavailable.</p>
                <div class="quest-ai-status-row"><span class="quest-ai-spinner" aria-hidden="true"></span><strong id="quest-ai-status">Add a title and details for an AI difficulty and XP estimate.</strong></div>
                <span class="quest-ai-category" id="quest-ai-category" hidden></span>
                <p class="quest-ai-reason" id="quest-ai-reason" hidden></p>
                <button type="button" class="quest-ai-retry" id="quest-ai-retry" hidden>Retry assessment</button>
              </div>
              <div class="field quest-ai-edit-field" id="quest-ai-edit-field" hidden><label for="quest-ai-category-edit">EFFORT · YOU CAN CORRECT THIS</label><select id="quest-ai-category-edit"><option value="very_easy">Very easy</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="tough">Difficult</option><option value="very_tough">Very difficult</option></select><small id="quest-ai-edit-reason"></small></div>
              <fieldset class="field quest-duration-field">
                <legend>ESTIMATED TIME</legend>
                <div class="quest-duration-grid">
                  <div class="duration-control">
                    <label for="quest-days-input">Days</label>
                    <div class="duration-stepper">
                      <input id="quest-days-input" type="number" min="0" max="30" step="1" value="0" inputmode="numeric">
                      <div class="duration-stepper-buttons">
                        <button type="button" data-duration-step="+1" data-step-target="quest-days-input" aria-label="Increase quest days"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 7 3-3 3 3"/></svg></button>
                        <button type="button" data-duration-step="-1" data-step-target="quest-days-input" aria-label="Decrease quest days"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 5 3 3 3-3"/></svg></button>
                      </div>
                    </div>
                  </div>
                  <div class="duration-control">
                    <label for="quest-hours-input">Hours</label>
                    <div class="duration-stepper">
                      <input id="quest-hours-input" type="number" min="0" max="23" step="1" value="0" inputmode="numeric">
                      <div class="duration-stepper-buttons">
                        <button type="button" data-duration-step="+1" data-step-target="quest-hours-input" aria-label="Increase quest hours"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 7 3-3 3 3"/></svg></button>
                        <button type="button" data-duration-step="-1" data-step-target="quest-hours-input" aria-label="Decrease quest hours"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 5 3 3 3-3"/></svg></button>
                      </div>
                    </div>
                  </div>
                  <div class="duration-control">
                    <label for="quest-minutes-input">Minutes</label>
                    <div class="duration-stepper">
                      <input id="quest-minutes-input" type="number" min="0" max="59" step="1" value="30" inputmode="numeric">
                      <div class="duration-stepper-buttons">
                        <button type="button" data-duration-step="+1" data-step-target="quest-minutes-input" aria-label="Increase quest minutes"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 7 3-3 3 3"/></svg></button>
                        <button type="button" data-duration-step="-1" data-step-target="quest-minutes-input" aria-label="Decrease quest minutes"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 5 3 3 3-3"/></svg></button>
                      </div>
                    </div>
                  </div>
                </div>
                <small id="quest-effort-hint">Set an estimate from 5 minutes up to 30 days. AI uses it to assess effort and XP.</small>
              </fieldset>
              <div class="field"><label for="quest-due-input">DUE DATE (OPTIONAL)</label><input id="quest-due-input" type="date"></div>
              <div class="modalactions"><button type="button" class="secondary" id="quest-cancel">Cancel</button><button class="primary">Save quest</button></div>
            </form>
          </section>
        </div>`,
      );
      box = $("#quest-modal");
    }
    let assessmentTimer = null,
      assessmentRevision = 0,
      selectedProvider = preferredQuestProvider;
    const session = String(++questAssessmentSession),
      panel = $("#quest-ai-panel"),
      status = $("#quest-ai-status"),
      categoryBadge = $("#quest-ai-category"),
      reasonText = $("#quest-ai-reason"),
      retryButton = $("#quest-ai-retry"),
      providerButtons = [...panel.querySelectorAll("[data-ai-provider]")],
      saveButton = $("#quest-form .primary"),
      editCategoryField = $("#quest-ai-edit-field"),
      setPanel = (nextState, message, result = null) => {
        panel.dataset.state = nextState;
        status.textContent = message;
        categoryBadge.hidden = !result;
        reasonText.hidden = !result;
        providerButtons.forEach(
          (button) => (button.disabled = nextState === "pending"),
        );
        categoryBadge.textContent = result
          ? `${categoryLabel(result.category)} · ${result.recommendedXP} XP`
          : "";
        reasonText.textContent = result?.reason || "";
        if (result) {
          selectedProvider = result.provider;
          preferredQuestProvider = result.provider;
          providerButtons.forEach((button) =>
            button.setAttribute(
              "aria-pressed",
              String(button.dataset.aiProvider === selectedProvider),
            ),
          );
        }
        retryButton.hidden = nextState !== "error";
        saveButton.disabled = nextState === "pending";
        box.dataset.assessmentState = nextState;
        if (result) {
          box.dataset.aiCategory = result.category;
          box.dataset.aiReason = result.reason;
          box.dataset.aiXP = String(result.recommendedXP);
          box.dataset.aiProvider = result.provider;
        } else {
          delete box.dataset.aiCategory;
          delete box.dataset.aiReason;
          delete box.dataset.aiXP;
          delete box.dataset.aiProvider;
        }
      },
      dismiss = () => {
        assessmentRevision++;
        clearTimeout(assessmentTimer);
        box.dataset.assessmentSession = String(++questAssessmentSession);
        box.classList.remove("open");
      };
    providerButtons.forEach((button) => {
      button.disabled = false;
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.aiProvider === selectedProvider),
      );
    });
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    box.dataset.assessmentSession = session;
    box.onclick = (e) => {
      if (e.target === box) dismiss();
    };
    $("#quest-cancel").onclick = dismiss;
    $("#quest-form").onsubmit = saveQuestForm;
    box.dataset.edit = index === null ? "" : String(index);
    $("#quest-modal-title").textContent =
      index === null ? "Create a quest" : "Edit quest";
    $("#quest-form .primary").textContent =
      index === null ? "Save quest" : "Save changes";
    $("#quest-title-input").value = q.name || "";
    $("#quest-desc-input").value = q.meta || "";
    $("#quest-type-input").value = q.questType || "daily";
    const storedMinutes = Math.max(5, Math.round(Number(q.minutes) || 30));
    $("#quest-days-input").value = Math.floor(storedMinutes / 1440);
    $("#quest-hours-input").value = Math.floor((storedMinutes % 1440) / 60);
    $("#quest-minutes-input").value = storedMinutes % 60;
    $("#quest-due-input").value = q.due || "";
    editCategoryField.hidden = !q.aiCategory;
    panel.hidden = index !== null;
    if (q.aiCategory) {
      $("#quest-ai-category-edit").value = questAICategories.includes(
        q.aiCategory,
      )
        ? q.aiCategory
        : "medium";
      $("#quest-ai-edit-reason").textContent = q.aiReason || "";
    }
    if (index !== null) {
      saveButton.disabled = false;
      box.dataset.assessmentState = "edit";
    } else {
      setPanel("idle", "Add task details to get an effort suggestion.");
    }
    let updateEstimate = () => {
      const duration = readQuestDuration();
      if (!duration.valid) {
        $("#quest-effort-hint").textContent =
          "Enter at least 5 minutes, with a maximum duration of 30 days.";
        return;
      }
      const title = $("#quest-title-input").value,
        description = $("#quest-desc-input").value,
        minutes = duration.minutes,
        questType = $("#quest-type-input").value,
        aiReady = index === null && box.dataset.assessmentState === "ready",
        selectedEditCategory =
          index !== null && q.aiCategory
            ? $("#quest-ai-category-edit").value
            : "",
        category = aiReady
          ? box.dataset.aiCategory
          : questAICategories.includes(selectedEditCategory)
            ? selectedEditCategory
            : null,
        effort = category
          ? categoryLabel(category)
          : categoryLabel(classifyEffort(title, description, minutes)),
        xp = aiReady
          ? Number(box.dataset.aiXP)
          : estimateQuestXP(title, description, minutes, questType, category),
        bonusPct = state.streakBonusPct || 0,
        earned = Math.round(xp * (1 + bonusPct / 100)),
        levelProgress = getLevelProgress(state.xp),
        remaining = levelProgress.requiredXP - levelProgress.progressXP,
        levelHint =
          earned >= remaining
            ? "enough to reach your next level"
            : `${remaining - earned} XP to your next level`,
        estimateSource =
          aiReady
            ? "AI recommendation"
            : box.dataset.assessmentState === "error" && index === null
              ? "Local estimate (AI unavailable)"
              : "Estimate";
      $("#quest-effort-hint").textContent =
        `${estimateSource}: ${effort} · ${xp} base XP · ${earned} XP with your current +${bonusPct}% streak bonus · ${levelHint}.`;
    };
    const scheduleAssessment = (immediate = false) => {
      updateEstimate();
      if (index !== null) return;
      assessmentRevision++;
      const revision = assessmentRevision,
        title = $("#quest-title-input").value.trim(),
        description = $("#quest-desc-input").value.trim(),
        duration = readQuestDuration(),
        minutes = duration.minutes;
      clearTimeout(assessmentTimer);
      if (title.length < 3 || description.length < 10 || !duration.valid) {
        setPanel(
          "idle",
          title.length < 3
            ? "Enter a quest name with at least 3 characters."
            : description.length < 10
              ? "Add a completion description of at least 10 characters."
              : "Enter an estimate of at least 5 minutes to request an AI assessment.",
        );
        updateEstimate();
        return;
      }
      const providerName =
        selectedProvider === "gemini" ? "Gemini" : "Groq";
      setPanel("pending", `Asking ${providerName} to assess this task.`);
      updateEstimate();
      assessmentTimer = setTimeout(async () => {
        if (
          box.dataset.assessmentSession !== session ||
          revision !== assessmentRevision
        )
          return;
        const payload = {
          title,
          description,
          minutes,
          provider: selectedProvider,
          questType: $("#quest-type-input").value,
        };
        try {
          if (!authClient || !authUser)
            throw new Error(
              "Sign in to your ASCEND account to request an AI assessment.",
            );
          const result = await requestQuestAssessment(payload);
          if (
            box.dataset.assessmentSession !== session ||
            revision !== assessmentRevision
          )
            return;
          setPanel(
            "ready",
            result.provider === selectedProvider
              ? `${providerName} assessed the task effort; ASCEND calculated the XP reward.`
              : `${providerName} was unavailable; ${result.provider === "gemini" ? "Gemini" : "Groq"} assessed the task effort, and ASCEND calculated the XP reward.`,
            result,
          );
          updateEstimate();
        } catch (error) {
          if (
            box.dataset.assessmentSession !== session ||
            revision !== assessmentRevision
          )
            return;
          setPanel(
            "error",
            `${error instanceof Error ? error.message : "AI assessment failed."} Retry or switch providers; you can still save using the clearly marked local estimate.`,
          );
          updateEstimate();
        }
      }, immediate ? 0 : 650);
    };
    providerButtons.forEach((button) => {
      button.onclick = () => {
        const provider = button.dataset.aiProvider;
        if (
          index !== null ||
          (provider !== "gemini" && provider !== "groq") ||
          provider === selectedProvider
        )
          return;
        selectedProvider = provider;
        preferredQuestProvider = provider;
        providerButtons.forEach((option) =>
          option.setAttribute(
            "aria-pressed",
            String(option.dataset.aiProvider === selectedProvider),
          ),
        );
        scheduleAssessment(true);
      };
    });
    ["#quest-title-input", "#quest-desc-input"].forEach(
      (sel) => ($(sel).oninput = scheduleAssessment),
    );
    ["#quest-days-input", "#quest-hours-input", "#quest-minutes-input"].forEach(
      (selector) => {
        $(selector).oninput = () => {
          $("#quest-minutes-input").setCustomValidity("");
          scheduleAssessment();
        };
      },
    );
    bindDurationSteppers(box);
    $("#quest-type-input").onchange = scheduleAssessment;
    $("#quest-ai-category-edit").onchange = updateEstimate;
    retryButton.onclick = () => {
      if (index !== null) return;
      clearTimeout(assessmentTimer);
      scheduleAssessment(true);
    };
    updateEstimate();
    box.classList.add("open");
    setTimeout(() => $("#quest-title-input").focus(), 20);
  }
  function newQuest() {
    questDialog();
  }
  function bindSettings() {
    const settingsIntro = host.querySelector(".intro");
    if (settingsIntro) {
      settingsIntro.insertAdjacentHTML(
        "afterend",
        `<div class="card auth-account-card"><div class="cardhead"><h3>Account</h3></div><div class="auth-account-row"><div><strong>Signed in</strong><small>${esc(authUser?.email || "Supabase account")}</small></div><button class="mini-action" id="sign-out" type="button">Sign out</button></div><p class="auth-account-note">Goals, tasks, XP, and reflections are synced to your Supabase account. Display preferences stay on this device.</p></div>`,
      );
    }
    const signOutButton = $("#sign-out", host);
    if (signOutButton) {
      signOutButton.onclick = async () => {
        if (!authClient) {
          setAuthMessage(
            "Supabase authentication is unavailable. Check the connection and try again.",
            "error",
          );
          return;
        }
        signOutButton.disabled = true;
        try {
          const { error } = await authClient.auth.signOut();
          if (error) {
            console.error("Supabase sign-out failed.", error);
            toast(`Sign out failed: ${error.message}`);
            return;
          }
          authUser = null;
          stateOwnerId = null;
          state = createEmptyState();
          authMessage = "You have signed out.";
          history.replaceState(
            null,
            "",
            location.pathname + location.search,
          );
          showLanding();
        } catch (error) {
          console.error("Supabase sign-out request failed.", error);
          toast(
            `Sign out failed: ${error instanceof Error ? error.message : "Unexpected network error."}`,
          );
        } finally {
          if (signOutButton.isConnected) signOutButton.disabled = false;
        }
      };
    }
    host.querySelectorAll("[data-pref]").forEach(
      (b) =>
        (b.onclick = () => {
          let k = b.dataset.pref;
          settings[k] = !settings[k];
          localStorage.setItem("ascend-settings", JSON.stringify(settings));
          b.classList.toggle("on", settings[k]);
          b.setAttribute("aria-pressed", String(Boolean(settings[k])));
          if (k === "light")
            document.body.classList.toggle("light-mode", settings.light);
          if (k === "compact")
            document.body.classList.toggle("compact-mode", settings.compact);
          toast("Preference saved");
        }),
    );
    $("#profile-name").value = localStorage.getItem("ascend-name") || "Hunter";
    $("#save-profile").onclick = () => {
      localStorage.setItem(
        "ascend-name",
        $("#profile-name").value.trim() || "Hunter",
      );
      let n = localStorage.getItem("ascend-name");
      $$(".profile strong").forEach((x) => (x.textContent = n));
      toast("Profile saved");
    };
    $("#export-data").onclick = () => {
      let blob = new Blob(
          [
            JSON.stringify(
              {
                ...state,
                activity: db().activity || [],
                journal: db().journal || [],
              },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
        a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "ascend-progress.json";
      a.click();
      URL.revokeObjectURL(a.href);
      toast("Progress export downloaded");
    };
    $("#import-data").onclick = () => $("#import-file").click();
    $("#import-file").onchange = async (e) => {
      try {
        let obj = JSON.parse(await e.target.files[0].text());
        if (!Array.isArray(obj.goals) || !Array.isArray(obj.quests))
          throw new Error("The backup must contain goal and task lists.");
        const previousState = state;
        state = normalizeState(obj);
        if (!(await persist())) {
          state = previousState;
          draw();
          return;
        }
        draw();
        toast("Progress imported to your Supabase account");
      } catch (error) {
        console.error("Could not import ASCEND backup.", error);
        toast(
          error instanceof Error
            ? `Import failed: ${error.message}`
            : "Import failed: the file is not a valid ASCEND backup.",
        );
      }
    };
    $("#reset-app").onclick = async () => {
      if (
        confirm(
          "Permanently clear your goals, tasks, and progress from your Supabase account?",
        )
      ) {
        const previousState = state;
        state = createEmptyState();
        if (!(await persist())) {
          state = previousState;
          draw();
          return;
        }
        draw();
        toast("Your cloud progress has been reset");
      }
    };
    document.body.classList.toggle("light-mode", !!settings.light);
    document.body.classList.toggle("compact-mode", !!settings.compact);
  }
  function bindJournal() {
    let input = $("#journal-entry");
    $("#journal-save").onclick = async () => {
      let text = input.value.trim();
      if (!text) return toast("Write a reflection before saving");
      const previousState = JSON.parse(JSON.stringify(state));
      state.journal = [
        { text, at: new Date().toISOString() },
        ...(state.journal || []),
      ];
      feed("Journal reflection saved");
      if (!(await persist())) {
        state = previousState;
        draw();
        return;
      }
      draw();
      toast("Reflection saved to your Supabase account");
    };
    host.querySelectorAll("[data-journal-delete]").forEach(
      (b) =>
        (b.onclick = async () => {
          const previousState = JSON.parse(JSON.stringify(state));
          state.journal.splice(+b.dataset.journalDelete, 1);
          if (!(await persist())) {
            state = previousState;
            draw();
            return;
          }
          draw();
          toast("Reflection deleted");
        }),
    );
  }
  function syncProfile() {
    let n = localStorage.getItem("ascend-name") || "Hunter";
    $$(".profile strong").forEach((x) => (x.textContent = n));
    $$(".profile small").forEach(
      (x) => (x.textContent = `Shadow Hunter · Level ${state.level}`),
    );
    let h = $(".greeting h1", host);
    if (h)
      h.innerHTML = `Welcome back, ${esc(n)} <span style="color:#c6a7ff">✦</span>`;
  }
  const appRoot = document.querySelector(".app");
  const appBackgroundVideo = $("#app-background-video", appRoot);
  const landingSamples = [
    {
      id: "stretch",
      title: "Morning stretch & hydration",
      details: "10-minute mobility reset",
      minutes: 10,
      tag: "Wellbeing",
    },
    {
      id: "notes",
      title: "Review chapter notes",
      details: "Summarize key concepts and flashcards",
      minutes: 30,
      tag: "Learning",
    },
    {
      id: "project",
      title: "Build portfolio feature",
      details: "Finish responsive layout and test flow",
      minutes: 60,
      tag: "Career",
    },
  ];
  const landingPreviewTabs = {
    dashboard: {
      route: "Dashboard",
      cta: "Sign Up to Continue",
      badge: "HOME COMMAND CENTER",
      title: "Rank, XP reserve & daily focus in one glance",
      desc: "See your permanent level, today’s at-risk XP protection notice, active goals, and daily quests without clutter.",
      html: `<div class="lp-mock-dash">
        <div class="lp-mock-banner">
          <div><span class="lp-mock-chip">EXAMPLE · LEVEL 3</span><h4>Lifetime XP: 1,250 XP</h4><p>Permanent progression · 125 / 781 XP to Lv. 4</p></div>
          <div class="lp-mock-reserve"><span>XP RESERVE</span><strong>1,250 XP</strong><small>Protected today</small></div>
        </div>
        <div class="lp-mock-grid2">
          <div class="lp-mock-panel"><div class="lp-mock-panel-head"><span>⚡ Daily Quests</span><b>3 open</b></div>
            <div class="lp-mock-row done"><i>✓</i><span>Morning meditation</span><em>+15 XP</em></div>
            <div class="lp-mock-row"><i></i><span>Read 20 pages</span><em>+28 XP</em></div>
            <div class="lp-mock-row"><i></i><span>Complete workout</span><em>+45 XP</em></div>
          </div>
          <div class="lp-mock-panel"><div class="lp-mock-panel-head"><span>🎯 Active Goals</span><b>Momentum</b></div>
            <div class="lp-mock-goal"><div><span>Master Japanese</span><b>68%</b></div><div class="lp-mock-bar"><i style="width:68%"></i></div></div>
            <div class="lp-mock-goal"><div><span>Run a half marathon</span><b>42%</b></div><div class="lp-mock-bar"><i style="width:42%;background:linear-gradient(90deg,#65c9ff,#9d70ff)"></i></div></div>
            <div class="lp-mock-goal"><div><span>Read 24 books</span><b>83%</b></div><div class="lp-mock-bar"><i style="width:83%;background:linear-gradient(90deg,#fc68bc,#9d70ff)"></i></div></div>
          </div>
        </div>
      </div>`,
    },
    quests: {
      route: "Quest Board",
      cta: "Sign Up to Continue",
      badge: "MISSION ORGANIZER",
      title: "Write your quests—AI recommends effort & rewards",
      desc: "Choose Gemini or Groq for a five-tier difficulty and XP recommendation, with automatic provider failover and a local estimate if both are unavailable.",
      html: `<div class="lp-mock-quests">
        <div class="lp-mock-toolbar"><span>Search quests…</span><span>Filter: Active</span><span>Sort: XP Reward</span></div>
        <div class="lp-mock-qitem"><div><strong>Draft project proposal</strong><small>Side quest · 45 min · Hard (AI-assisted)</small></div><span class="lp-mock-xp">✦ 95 XP</span></div>
        <div class="lp-mock-qitem"><div><strong>Review chapter 4 flashcards</strong><small>Daily quest · 25 min · Medium (AI-assisted)</small></div><span class="lp-mock-xp">✦ 28 XP</span></div>
        <div class="lp-mock-qitem"><div><strong>Evening 15-min walk</strong><small>Daily quest · 15 min · Easy (AI-assisted)</small></div><span class="lp-mock-xp">✦ 15 XP</span></div>
      </div>`,
    },
    planner: {
      route: "Week Planner",
      cta: "Sign Up to Continue",
      badge: "7-DAY SCHEDULE",
      title: "Plan your week and clear quests from one unified flow",
      desc: "See scheduled missions across the next seven days. Completing a quest here uses the exact same XP and streak engine.",
      html: `<div class="lp-mock-planner">
        <div class="lp-mock-day"><span>MON</span><div><b>Morning meditation</b><small>50 XP · cleared</small></div></div>
        <div class="lp-mock-day active"><span>TUE</span><div><b>Read 20 pages</b><small>75 XP · scheduled today</small></div></div>
        <div class="lp-mock-day"><span>WED</span><div><b>Complete workout</b><small>100 XP · scheduled</small></div></div>
        <div class="lp-mock-day"><span>THU</span><div><b>Journal today’s wins</b><small>40 XP · scheduled</small></div></div>
      </div>`,
    },
    progression: {
      route: "Progress",
      cta: "Sign Up to Continue",
      badge: "TRANSPARENT RULES",
      title: "Permanent levels, streak tiers, and real activity charts",
      desc: "Track lifetime XP separately from XP reserve, unlock permanent streak bonuses up to +20%, and review real saved trends.",
      html: `<div class="lp-mock-prog">
        <div class="lp-mock-tiers">
          <div class="lp-mock-tier unlocked"><span>3 DAYS</span><strong>+5% XP</strong><small>Unlocked</small></div>
          <div class="lp-mock-tier unlocked"><span>7 DAYS</span><strong>+10% XP</strong><small>Unlocked</small></div>
          <div class="lp-mock-tier"><span>14 DAYS</span><strong>+15% XP</strong><small>Next tier</small></div>
          <div class="lp-mock-tier"><span>30 DAYS</span><strong>+20% XP</strong><small>Mastery</small></div>
        </div>
        <div class="lp-mock-safeguard"><strong>Permanent Mastery Guarantee</strong><p>Missing a day only deducts from your separate XP reserve (capped at 3 days on return). Your level, lifetime XP, and unlocked tiers stay yours.</p></div>
      </div>`,
    },
  };
  const arrowSvg = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3.5 10h12m-5-5 5 5-5 5"/></svg>`;
  const brandSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 2 4.5 6.4v11.2L12 22l7.5-4.4V6.4L12 2Z"/><path d="m8 14 4-8 4 8-4-2-4 2Z"/></svg>`;
  appRoot.insertAdjacentHTML(
    "beforebegin",
    `
    <section class="landing-screen" id="landing-screen" aria-labelledby="landing-title" hidden>
      <video class="landing-background-video" id="landing-background-video" muted loop playsinline preload="none" poster="assets/landing-background-poster-4k.webp?v=art-refine-1" aria-hidden="true">
        <source data-standard-src="assets/landing-background-1080p.mp4?v=optimized-1" data-high-src="assets/landing-background-4k.mp4?v=quest-rules-4k-1" type="video/mp4">
      </video>
      <div class="landing-video-shade" aria-hidden="true"></div>
      <div class="landing-aurora" aria-hidden="true"></div>
      <div class="landing-shell">
        <header class="landing-header" id="landing-top">
          <a class="landing-brand" href="#landing-top" data-scroll-to="landing-top" aria-label="ASCEND home">
            <span class="landing-brand-mark">${brandSvg}</span>
            <span>ASCEND</span>
            <span class="landing-brand-tag">PRIVATE CLOUD SYNC</span>
          </a>
          <nav class="landing-nav" id="landing-nav" aria-label="Landing page">
            <button type="button" data-scroll-to="landing-overview">Features</button>
            <button type="button" data-scroll-to="landing-preview">Live Preview</button>
            <button type="button" data-scroll-to="landing-progression">Fair Rules</button>
            <button type="button" data-scroll-to="landing-how">How It Works</button>
            <button type="button" class="landing-nav-signin" data-open-auth="signin">Sign In</button>
            <button type="button" class="landing-nav-cta" data-enter-app>Sign Up ${arrowSvg}</button>
          </nav>
          <button type="button" class="landing-mobile-toggle" id="landing-mobile-toggle" aria-expanded="false" aria-controls="landing-mobile-drawer" aria-label="Toggle navigation menu">
            <span></span><span></span><span></span>
          </button>
        </header>
        <div class="landing-mobile-drawer" id="landing-mobile-drawer" hidden>
          <button type="button" data-scroll-to="landing-overview">Features</button>
          <button type="button" data-scroll-to="landing-preview">Live Preview</button>
          <button type="button" data-scroll-to="landing-progression">Fair Rules</button>
          <button type="button" data-scroll-to="landing-how">How It Works</button>
          <button type="button" class="landing-mobile-signin" data-open-auth="signin">Sign In</button>
          <button type="button" class="landing-cta" data-enter-app>Sign Up ${arrowSvg}</button>
        </div>

        <main class="landing-main">
          <div class="landing-copy">
            <div class="landing-eyebrow"><i aria-hidden="true"></i>PERSONAL GOALS · QUEST TRACKER · PROGRESSION</div>
            <h1 class="landing-title" id="landing-title">Turn daily discipline<br>into <span>visible evolution.</span></h1>
            <p class="landing-description">ASCEND turns your goals into repeatable daily quests and optional one-time side quests. Choose Gemini or Groq for a five-tier difficulty assessment and fair XP recommendation, with automatic failover if a provider is unavailable.</p>
            <div class="landing-actions">
              <button type="button" class="landing-cta" data-enter-app>Sign Up ${arrowSvg}</button>
              <button type="button" class="landing-secondary-btn" data-scroll-to="landing-preview">Explore Workspace Preview <span aria-hidden="true">↓</span></button>
            </div>
            <div class="landing-trust-strip" aria-label="Core product guarantees">
              <div class="landing-trust-item"><strong>100% User-Authored</strong><span>You write every goal &amp; quest</span></div>
              <div class="landing-trust-item"><strong>Permanent Levels</strong><span>Lifetime XP &amp; tiers never drop</span></div>
              <div class="landing-trust-item"><strong>Private by account</strong><span>Progress syncs securely; preferences stay on this device</span></div>
            </div>
          </div>

          <div class="landing-visual">
            <div class="landing-portal" aria-hidden="true">
              <div class="landing-portal-ring"></div>
              <div class="landing-portal-core">
                <svg viewBox="0 0 100 100" fill="none"><path d="M50 10 77 25v32L50 73 23 57V25L50 10Z" stroke="currentColor" stroke-width="1.2"/><path d="m35 54 15-31 15 31-15-8-15 8Z" fill="currentColor" fill-opacity=".75"/><path d="M50 73v17m-27-33-14 8m68-8 14 8" stroke="currentColor" stroke-opacity=".55"/></svg>
              </div>
              <i class="landing-orbit-dot one"></i>
              <i class="landing-orbit-dot two"></i>
              <i class="landing-orbit-dot three"></i>
            </div>

            <div class="landing-system-card" aria-label="Interactive automatic effort estimator preview">
              <div class="landing-card-top">
                <span>SYSTEM INTERFACE · LIVE ESTIMATOR</span>
                <span class="landing-live"><i></i>LOCAL SAMPLE</span>
              </div>
              <div class="landing-hero-rank">
                <div><small>CURRENT PROGRESSION</small><strong>Level ${state.level || 12} · Shadow Hunter</strong></div>
                <span class="landing-bonus-pill">+${state.streakBonusPct || 0}% Streak Bonus</span>
              </div>
              <div class="landing-hero-bar"><i style="width:${(() => { const lp = getLevelProgress(state.xp || 2450); return Math.max(12, Math.min(100, Math.round((lp.progressXP / lp.requiredXP) * 100))); })()}%"></i></div>
              <div class="landing-estimator-box">
                <span class="landing-est-label">TRY A SIDE-QUEST XP ESTIMATE</span>
                <div class="landing-est-chips" role="group" aria-label="Sample quest presets">
                  ${landingSamples.map((s, idx) => `<button type="button" class="landing-est-chip ${idx === 1 ? "active" : ""}" data-sample-index="${idx}">${esc(s.tag)}</button>`).join("")}
                </div>
                <div class="landing-est-result" id="landing-est-result"></div>
              </div>
              <div class="landing-card-foot">
                <span>Lifetime XP stays permanent</span>
                <button type="button" class="landing-inline-enter" data-enter-app>Sign Up to Continue →</button>
              </div>
            </div>
          </div>
        </main>

        <section class="landing-overview landing-reveal" id="landing-overview" aria-labelledby="landing-overview-title">
          <div class="landing-section-heading">
            <div>
              <div class="landing-eyebrow"><i aria-hidden="true"></i>BUILT FOR FOLLOW-THROUGH</div>
              <h2 id="landing-overview-title">A personal system built<br>for real <span>momentum.</span></h2>
            </div>
            <p>No bloated social feeds or pre-made life templates. ASCEND gives your own ambitions a clear structure—combining goal tracking, automatic quest sizing, weekly planning, focus timers, and private reflection.</p>
          </div>
          <div class="landing-feature-grid">
            <article class="landing-feature">
              <div class="landing-feature-top">
                <span class="landing-feature-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg></span>
                <span class="landing-feature-number">01 / DIRECTION</span>
              </div>
              <h3>Goals that belong to you</h3>
              <p>Define personal goals across Learning, Fitness, Career, Wellbeing, Creative, or Growth. Set target dates and update progress at your pace.</p>
              <div class="landing-feature-mini" aria-hidden="true">
                <div class="mini-pill-row"><span>Learning</span><span>Fitness</span><span>Career</span></div>
                <div class="mini-meter"><span>Master Japanese</span><b>68%</b></div>
                <div class="mini-track"><i style="width:68%"></i></div>
              </div>
            </article>
            <article class="landing-feature">
              <div class="landing-feature-top">
                <span class="landing-feature-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></span>
                <span class="landing-feature-number">02 / QUESTS</span>
              </div>
              <h3>AI-guided effort &amp; XP</h3>
              <p>Choose Gemini or Groq for a very easy-to-very difficult assessment and fair XP reward. If the selected AI is unavailable, the other provider is tried automatically.</p>
              <div class="landing-feature-mini" aria-hidden="true">
                <div class="mini-tier-line"><span>Very easy → Easy</span><b>Daily 5–20 · Side 5–35</b></div>
                <div class="mini-tier-line active"><span>Medium</span><b>Daily 21–35 · Side 36–70</b></div>
                <div class="mini-tier-line"><span>Difficult → Very difficult</span><b>Daily 36–70 · Side 71–180</b></div>
              </div>
            </article>
            <article class="landing-feature">
              <div class="landing-feature-top">
                <span class="landing-feature-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-5 5"/></svg></span>
                <span class="landing-feature-number">03 / MOMENTUM</span>
              </div>
              <h3>Real streaks &amp; milestones</h3>
              <p>Every completed quest updates your XP, level, achievements, and 7-day activity chart—and unlocks permanent streak bonuses up to +20%.</p>
              <div class="landing-feature-mini" aria-hidden="true">
                <div class="mini-streak-row"><span>3d +5%</span><span class="on">7d +10%</span><span>14d +15%</span><span>30d +20%</span></div>
              </div>
            </article>
            <article class="landing-feature">
              <div class="landing-feature-top">
                <span class="landing-feature-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
                <span class="landing-feature-number">04 / DAILY TOOLS</span>
              </div>
              <h3>Focus, planner &amp; journal</h3>
              <p>Schedule missions in the 7-day planner, run 15/25/50-minute focus sessions, check in daily, and keep private reflections in your Hunter Journal.</p>
              <div class="landing-feature-mini" aria-hidden="true">
                <div class="mini-tools-row"><span>◷ 25:00 Focus</span><span>◈ Week Planner</span><span>✎ Journal</span></div>
              </div>
            </article>
          </div>
        </section>

        <section class="landing-preview landing-reveal" id="landing-preview" aria-labelledby="landing-preview-title">
          <div class="landing-section-heading">
            <div>
              <div class="landing-eyebrow"><i aria-hidden="true"></i>INSIDE THE WORKSPACE</div>
              <h2 id="landing-preview-title">Inspect every surface<br>before you <span>step in.</span></h2>
            </div>
            <p>Switch between the core ASCEND views below to see how your goals, quests, weekly schedule, and progression rules connect seamlessly.</p>
          </div>
          <div class="landing-preview-shell">
            <div class="landing-preview-tabs" role="tablist" aria-label="Workspace views">
              <button type="button" role="tab" aria-selected="true" class="active" data-preview-tab="dashboard">Dashboard</button>
              <button type="button" role="tab" aria-selected="false" data-preview-tab="quests">Quest Board</button>
              <button type="button" role="tab" aria-selected="false" data-preview-tab="planner">Week Planner</button>
              <button type="button" role="tab" aria-selected="false" data-preview-tab="progression">Progress &amp; Streaks</button>
            </div>
            <div class="landing-preview-window">
              <div class="landing-window-bar">
                <div class="landing-window-dots" aria-hidden="true"><i></i><i></i><i></i></div>
                <span class="landing-window-title" id="landing-preview-badge">HOME COMMAND CENTER</span>
                <button type="button" class="landing-window-launch" id="landing-preview-launch" data-enter-app>Sign Up to Continue →</button>
              </div>
              <div class="landing-preview-body">
                <div class="landing-preview-summary">
                  <h3 id="landing-preview-heading"></h3>
                  <p id="landing-preview-desc"></p>
                </div>
                <div class="landing-preview-stage" id="landing-preview-stage"></div>
              </div>
            </div>
          </div>
        </section>

        <section class="landing-progression landing-reveal" id="landing-progression" aria-labelledby="landing-progression-title">
          <div class="landing-section-heading">
            <div>
              <div class="landing-eyebrow"><i aria-hidden="true"></i>FAIR BY DESIGN</div>
              <h2 id="landing-progression-title">Progress you earn<br>is yours to <span>keep.</span></h2>
            </div>
            <p>Most habit trackers punish a busy week by wiping everything out. ASCEND separates permanent mastery from your daily XP reserve so rules stay motivating and transparent.</p>
          </div>
          <div class="landing-rules-grid">
            <article class="landing-rule-card permanent">
              <span class="landing-rule-tag">PERMANENT MASTERY</span>
              <h3>Never loses your hard-won rank</h3>
              <ul>
                <li><strong>Lifetime XP &amp; Levels never drop</strong>—not on missed days, reopened quests, or deleted tasks.</li>
                <li><strong>Best streak &amp; bonus tiers stay unlocked</strong> permanently once reached (3, 7, 14, and 30 days).</li>
                <li><strong>Locked-in quest rewards</strong> preserve the exact XP awarded when you cleared them.</li>
              </ul>
            </article>
            <article class="landing-rule-card reserve">
              <span class="landing-rule-tag">XP RESERVE &amp; SAFEGUARDS</span>
              <h3>Clear warnings, capped penalties</h3>
              <ul>
                <li><strong>Separate XP reserve</strong> absorbs missed-day deductions (up to 20 XP/day) and never goes negative.</li>
                <li><strong>Advance daily protection alert</strong> tells you what is at risk before the day ends.</li>
                <li><strong>Capped catch-up</strong> applies at most 3 missed days after a long break—never charged twice.</li>
              </ul>
            </article>
          </div>
        </section>

        <section class="landing-how landing-reveal" id="landing-how" aria-labelledby="landing-how-title">
          <div class="landing-how-heading">
            <div class="landing-eyebrow"><i aria-hidden="true"></i>SIMPLE BY DESIGN</div>
            <h2 id="landing-how-title">Three quiet steps.<br>Compounding <span>results.</span></h2>
            <p>Start with one meaningful goal and one doable quest today. Let the system handle estimation, streaks, and momentum.</p>
          </div>
          <div class="landing-how-steps">
            <article><span>01</span><h3>Choose a direction</h3><p>Name your goal, choose daily goal or side quest, pick a category, and set an optional target date.</p></article>
            <article><span>02</span><h3>Create a quest</h3><p>Choose Daily for once-per-day repeats or Side for a one-time mission. Review the AI reward and level impact, or the labeled local fallback.</p></article>
            <article><span>03</span><h3>Climb steadily</h3><p>Clear quests from Dashboard, Quest Board, or Planner and review real trends in Progress.</p></article>
          </div>
        </section>

        <section class="landing-local landing-reveal" aria-label="Private, cloud-synced progress">
          <div class="landing-local-mark" aria-hidden="true">✦</div>
          <div>
            <span class="landing-feature-number">PRIVATE BY DEFAULT · CLOUD SYNCED</span>
            <h2>Your progress syncs to your Supabase account.</h2>
            <p>Supabase stores your goals, quests, experience, and journal entries in your account. Row-level security keeps each account’s progress private; you can export a JSON backup anytime.</p>
          </div>
          <button type="button" class="landing-cta" data-enter-app>Sign Up ${arrowSvg}</button>
        </section>

        <footer class="landing-footer landing-reveal">
          <div class="landing-footer-brand">
            <a class="landing-brand" href="#landing-top" data-scroll-to="landing-top"><span class="landing-brand-mark">${brandSvg}</span>ASCEND</a>
            <small>A personal goal &amp; quest progression workspace—designed for clarity, consistency, and calm momentum.</small>
          </div>
          <div class="landing-footer-cols">
            <div>
              <b>ON THIS PAGE</b>
              <button type="button" data-scroll-to="landing-overview">Features</button>
              <button type="button" data-scroll-to="landing-preview">Live Preview</button>
              <button type="button" data-scroll-to="landing-progression">Fair Rules</button>
              <button type="button" data-scroll-to="landing-how">How It Works</button>
            </div>
            <div>
              <b>WORKSPACE</b>
              <button type="button" data-enter-app data-enter-page="Dashboard">Dashboard</button>
              <button type="button" data-enter-app data-enter-page="My Goals">My Goals</button>
              <button type="button" data-enter-app data-enter-page="Quest Board">Quest Board</button>
              <button type="button" data-enter-app data-enter-page="Week Planner">Week Planner</button>
              <button type="button" data-enter-app data-enter-page="Hunter Journal">Hunter Journal</button>
            </div>
          </div>
          <div class="landing-footer-meta">
            <span>© ${new Date().getFullYear()} ASCEND · Private, cloud-synced progression</span>
            <span>Goals, quests &amp; reflections sync to Supabase · preferences stay on this device</span>
          </div>
        </footer>
      </div>
    </section>
  `,
  );
  const landingScreen = $("#landing-screen");
  landingScreen.insertAdjacentHTML(
    "afterend",
    `
    <section class="auth-screen" id="auth-screen" aria-label="ASCEND account access" hidden>
      <div class="auth-shell">
        <header class="auth-header">
          <a class="landing-brand auth-brand" href="#" data-auth-home aria-label="Return to ASCEND landing page">
            <span class="landing-brand-mark">${brandSvg}</span><span>ASCEND</span>
          </a>
          <button type="button" class="auth-back-link" data-auth-home>← Back to website</button>
        </header>
        <main class="auth-layout">
          <section class="auth-story" aria-label="Your next chapter">
            <div class="auth-story-glow" aria-hidden="true"></div>
            <div class="auth-story-copy">
              <span class="auth-eyebrow"><i></i> YOUR NEXT CHAPTER</span>
              <h1>Make room for<br><span>your next level.</span></h1>
              <p>Give your goals a home, turn intention into quests, and keep moving forward at your own pace.</p>
            </div>
            <div class="auth-story-card">
              <span class="auth-story-symbol" aria-hidden="true">✦</span>
              <div><strong>One step at a time.</strong><small>Your progress begins with showing up.</small></div>
              <span class="auth-story-level">LV. 01</span>
            </div>
            <div class="auth-story-footer"><span>PRIVATE BY DESIGN</span><span>BUILT FOR YOUR MOMENTUM</span></div>
          </section>
          <section class="auth-panel" aria-live="polite">
            <div class="auth-panel-top"><span class="auth-step" id="auth-step">01 / CREATE YOUR ACCOUNT</span><span class="auth-step-line"></span><span class="auth-step-total">02 STEPS</span></div>
            <div class="auth-form-slot" id="auth-form-slot"></div>
            <p class="auth-integration-note">Sign-in and private goal, task, and progression data are stored in Supabase.</p>
          </section>
        </main>
        <footer class="auth-footer"><span>© ${new Date().getFullYear()} ASCEND</span><span>Your journey, your pace.</span></footer>
      </div>
    </section>
  `,
  );
  const authScreen = $("#auth-screen");
  const authFormSlot = $("#auth-form-slot");
  let pendingSignupEmail = "";
  function authConfigurationMessage() {
    return window.supabase?.createClient
      ? "Supabase authentication is not configured. Check the project URL and publishable key."
      : "Supabase could not load. Check your internet connection and reload the page.";
  }
  function authErrorMessage(error) {
    const message =
      typeof error?.message === "string"
        ? error.message
        : "The authentication request failed. Please try again.";
    if (message.toLowerCase().includes("email rate limit exceeded")) {
      return "Supabase has reached this project's Auth email limit. Check your inbox and spam folder, then wait for the limit to reset before trying again. The built-in email service allows 2 emails per hour; custom SMTP can raise that limit.";
    }
    return message;
  }
  function setAuthMessage(message, type = "status") {
    authMessage = message;
    authMessageType = type;
    const messageElement = $("#auth-message", authFormSlot);
    const resendButton = $("#resend-confirmation", authFormSlot);
    if (messageElement) {
      messageElement.textContent = message;
      messageElement.dataset.state = type;
      messageElement.hidden = !message;
    }
    if (resendButton) resendButton.hidden = type !== "unconfirmed";
  }
  function applyAuthenticatedUser(user) {
    authUser = user;
    const displayName =
      user.user_metadata?.display_name ||
      user.user_metadata?.name ||
      user.email?.split("@")[0];
    if (
      displayName &&
      (!localStorage.getItem("ascend-name") ||
        localStorage.getItem("ascend-name") === "Alex Morgan" ||
        localStorage.getItem("ascend-name") === "Hunter")
    )
      localStorage.setItem("ascend-name", displayName);
    syncProfile();
  }
  async function ensureCloudState(user) {
    if (stateOwnerId === user.id) return;
    if (stateLoadPromise && stateLoadUserId === user.id)
      return stateLoadPromise;
    stateLoadUserId = user.id;
    const loading = loadCloudState(user);
    stateLoadPromise = loading;
    try {
      await loading;
    } finally {
      if (stateLoadPromise === loading) {
        stateLoadPromise = null;
        stateLoadUserId = null;
      }
    }
  }
  async function enterAuthenticatedApp(user) {
    applyAuthenticatedUser(user);
    try {
      await ensureCloudState(user);
    } catch (error) {
      console.error("Could not load ASCEND state from Supabase.", error);
      authMessage =
        "Your account is signed in, but ASCEND could not load your saved goals and progress. Check your connection and try again.";
      authMessageType = "error";
      showAuthPage("signin", false);
      setAuthMessage(authMessage, "error");
      return;
    }
    if (authUser?.id !== user.id) return;
    setAuthMessage("");
    history.replaceState(
      null,
      "",
      location.pathname + location.search + "#dashboard",
    );
    hideLanding();
    route("Dashboard", false);
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  const landingHeader = landingScreen.querySelector(".landing-header");
  const mobileToggle = $("#landing-mobile-toggle", landingScreen);
  const mobileDrawer = $("#landing-mobile-drawer", landingScreen);
  const estResult = $("#landing-est-result", landingScreen);
  function paintLandingSample(idx) {
    const s = landingSamples[idx] || landingSamples[1];
    const effort = classifyEffort(s.title, s.details, s.minutes);
    const base = estimateQuestXP(s.title, s.details, s.minutes);
    const bonusPct = state.streakBonusPct || 0;
    const total = Math.round(base * (1 + bonusPct / 100));
    landingScreen
      .querySelectorAll("[data-sample-index]")
      .forEach((btn, i) => btn.classList.toggle("active", i === idx));
    if (estResult) {
      estResult.innerHTML = `<div class="landing-est-task"><strong>${esc(s.title)}</strong><small>${esc(s.details)} · ${formatQuestDuration(s.minutes)}</small></div><div class="landing-est-metrics"><span class="effort-badge effort-${effort.toLowerCase().replace(/ /g, "-")}">${categoryLabel(effort)}</span><span class="xp-pill">${base} base + ${bonusPct}% bonus = <b>${total} XP</b></span></div>`;
      estResult.classList.remove("pop-in");
      void estResult.offsetWidth;
      estResult.classList.add("pop-in");
    }
  }
  function paintPreviewTab(key) {
    const tab = landingPreviewTabs[key] || landingPreviewTabs.dashboard;
    landingScreen.querySelectorAll("[data-preview-tab]").forEach((btn) => {
      const active = btn.dataset.previewTab === key;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    const badge = $("#landing-preview-badge", landingScreen);
    const heading = $("#landing-preview-heading", landingScreen);
    const desc = $("#landing-preview-desc", landingScreen);
    const stage = $("#landing-preview-stage", landingScreen);
    const launch = $("#landing-preview-launch", landingScreen);
    if (badge) badge.textContent = tab.badge;
    if (heading) heading.textContent = tab.title;
    if (desc) desc.textContent = tab.desc;
    if (stage) {
      stage.innerHTML = tab.html;
      stage.classList.remove("stage-in");
      void stage.offsetWidth;
      stage.classList.add("stage-in");
    }
    if (launch) {
      launch.dataset.enterPage = tab.route;
      launch.textContent = `${tab.cta} →`;
    }
  }
  paintLandingSample(1);
  paintPreviewTab("dashboard");
  if (mobileToggle && mobileDrawer) {
    mobileToggle.addEventListener("click", () => {
      const open = mobileDrawer.hidden;
      mobileDrawer.hidden = !open;
      mobileToggle.classList.toggle("open", open);
      mobileToggle.setAttribute("aria-expanded", String(open));
    });
  }
  const scrollBar = document.createElement("div");
  scrollBar.className = "scroll-progress-bar";
  scrollBar.setAttribute("aria-hidden", "true");
  scrollBar.innerHTML = "<i></i>";
  document.body.prepend(scrollBar);
  const scrollBarFill = scrollBar.firstElementChild;
  const appTopbar = $(".top");
  const reducedMotionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  function syncAppBackgroundPlayback() {
    if (!appBackgroundVideo) return;
    const shouldPlay = !(
      appRoot.hidden ||
      !authUser ||
      reducedMotionQuery.matches
    );
    if (!shouldPlay) {
      appBackgroundVideo.pause();
      return;
    }
    configureBackgroundVideo(appBackgroundVideo);
    appBackgroundVideo.play().catch((error) => {
      if (error.name !== "AbortError")
        console.error("App background video playback failed.", error);
    });
  }
  document.addEventListener("visibilitychange", syncAppBackgroundPlayback);
  if (reducedMotionQuery.addEventListener)
    reducedMotionQuery.addEventListener("change", syncAppBackgroundPlayback);
  else reducedMotionQuery.addListener(syncAppBackgroundPlayback);
  const coarsePointerQuery = matchMedia("(pointer: coarse)");
  const landingBackgroundVideo = $("#landing-background-video", landingScreen);
  function configureBackgroundVideo(video) {
    const source = video?.querySelector("source");
    const nextSrc = source?.dataset.standardSrc;
    if (source && nextSrc && source.getAttribute("src") !== nextSrc) {
      source.setAttribute("src", nextSrc);
      video.preload = "auto";
      video.load();
    }
  }
  let smoothTargetY = window.scrollY,
    smoothCurrentY = window.scrollY,
    expectedScrollY = window.scrollY,
    smoothRaf = null,
    revealObserverApp = null;
  function updateScrollDecor() {
    const doc = document.scrollingElement || document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.max(0, Math.min(1, window.scrollY / max));
    if (scrollBarFill) scrollBarFill.style.transform = `scaleX(${pct})`;
    document.documentElement.style.setProperty(
      "--scroll-y",
      `${Math.min(window.scrollY, 900).toFixed(1)}px`,
    );
    if (landingHeader)
      landingHeader.classList.toggle("scrolled", window.scrollY > 20);
    if (appTopbar) appTopbar.classList.toggle("scrolled", window.scrollY > 16);
    if (landingScreen)
      landingScreen.style.setProperty("--lp-scroll", `${window.scrollY.toFixed(1)}px`);
  }
  function syncScrollState() {
    smoothTargetY = window.scrollY;
    smoothCurrentY = window.scrollY;
    expectedScrollY = window.scrollY;
    if (smoothRaf) {
      cancelAnimationFrame(smoothRaf);
      smoothRaf = null;
    }
    updateScrollDecor();
  }
  function runSmoothLoop() {
    const diff = smoothTargetY - smoothCurrentY;
    if (Math.abs(diff) < 0.5) {
      const finalY = Math.round(smoothTargetY);
      expectedScrollY = finalY;
      window.scrollTo({ top: finalY, behavior: "instant" });
      smoothCurrentY = finalY;
      smoothRaf = null;
      updateScrollDecor();
      return;
    }
    smoothCurrentY += diff * 0.12;
    const nextY = Math.round(smoothCurrentY);
    expectedScrollY = nextY;
    window.scrollTo({ top: nextY, behavior: "instant" });
    updateScrollDecor();
    smoothRaf = requestAnimationFrame(runSmoothLoop);
  }
  function smoothScrollToY(destY) {
    const doc = document.scrollingElement || document.documentElement;
    const max = Math.max(0, doc.scrollHeight - window.innerHeight);
    const clamped = Math.max(0, Math.min(max, destY));
    if (reducedMotionQuery.matches) {
      window.scrollTo({ top: clamped, behavior: "auto" });
      syncScrollState();
      return;
    }
    smoothCurrentY = window.scrollY;
    smoothTargetY = clamped;
    if (!smoothRaf) smoothRaf = requestAnimationFrame(runSmoothLoop);
  }
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.clientX >= document.documentElement.clientWidth - 22 && smoothRaf) {
        cancelAnimationFrame(smoothRaf);
        smoothRaf = null;
        smoothCurrentY = smoothTargetY = expectedScrollY = window.scrollY;
      }
    },
    { passive: true },
  );
  window.addEventListener(
    "wheel",
    (e) => {
      if (
        reducedMotionQuery.matches ||
        coarsePointerQuery.matches ||
        e.ctrlKey ||
        e.metaKey
      )
        return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if ($(".modalback.open") || $(".quest-modal-back.open")) return;
      if (e.target.closest("textarea, select, .system-popover")) return;
      const doc = document.scrollingElement || document.documentElement;
      const max = Math.max(0, doc.scrollHeight - window.innerHeight);
      if (max <= 2) return;
      e.preventDefault();
      if (!smoothRaf) smoothCurrentY = smoothTargetY = window.scrollY;
      const unit =
        e.deltaMode === 1
          ? 36
          : e.deltaMode === 2
            ? window.innerHeight * 0.85
            : 1;
      smoothTargetY = Math.max(
        0,
        Math.min(max, smoothTargetY + e.deltaY * unit),
      );
      if (!smoothRaf) smoothRaf = requestAnimationFrame(runSmoothLoop);
    },
    { passive: false },
  );
  window.addEventListener(
    "scroll",
    () => {
      if (!smoothRaf || Math.abs(window.scrollY - expectedScrollY) > 3) {
        if (smoothRaf) {
          cancelAnimationFrame(smoothRaf);
          smoothRaf = null;
        }
        smoothTargetY = smoothCurrentY = expectedScrollY = window.scrollY;
      }
      updateScrollDecor();
    },
    { passive: true },
  );
  window.addEventListener("resize", syncScrollState, { passive: true });

  function observeAppReveals() {
    if (revealObserverApp) {
      revealObserverApp.disconnect();
      revealObserverApp = null;
    }
    const items = host.querySelectorAll(
      ".hero, .xp-protection-card, .daily-tool-card, .stats .stat, .columns .card, .pageview > .card, .pageview .pro-grid .card",
    );
    items.forEach((el, idx) => {
      el.classList.add("app-reveal");
      el.style.setProperty("--reveal-delay", `${Math.min(idx * 45, 270)}ms`);
    });
    if (reducedMotionQuery.matches || !("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in-view"));
      return;
    }
    revealObserverApp = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            revealObserverApp?.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.06, rootMargin: "0px 0px -18px 0px" },
    );
    items.forEach((el) => revealObserverApp.observe(el));
  }

  function animateStatCounters(root = document) {
    if (reducedMotionQuery.matches) return;
    root.querySelectorAll(".stats .statnum").forEach((el) => {
      const targetNode =
        [...el.childNodes].find(
          (n) => n.nodeType === 3 && /\d/.test(n.textContent),
        ) || el.querySelector("span[id]");
      if (!targetNode) return;
      const raw = (targetNode.textContent || "").replace(/,/g, "").trim();
      const end = parseInt(raw, 10);
      if (!Number.isFinite(end) || end <= 0) return;
      const start = Math.max(0, Math.round(end * 0.65));
      const t0 = performance.now(),
        dur = 520;
      const step = (now) => {
        const p = Math.min(1, (now - t0) / dur),
          eased = 1 - Math.pow(1 - p, 3);
        targetNode.textContent = Math.round(
          start + (end - start) * eased,
        ).toLocaleString();
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  document.addEventListener(
    "pointermove",
    (e) => {
      if (reducedMotionQuery.matches || coarsePointerQuery.matches) return;
      const target = e.target.closest(
        ".stat, .card, .landing-feature, .landing-rule-card",
      );
      if (target) {
        const r = target.getBoundingClientRect();
        target.style.setProperty("--mx", `${e.clientX - r.left}px`);
        target.style.setProperty("--my", `${e.clientY - r.top}px`);
      }
      const card = e.target.closest(".landing-system-card");
      if (card) {
        const r = card.getBoundingClientRect();
        const dx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        const dy = ((e.clientY - r.top) / r.height - 0.5) * 2;
        card.style.setProperty("--ry", `${(dx * 4).toFixed(2)}deg`);
        card.style.setProperty("--rx", `${(-dy * 4).toFixed(2)}deg`);
      }
    },
    { passive: true },
  );
  landingScreen.addEventListener("pointerleave", () => {
    const card = $(".landing-system-card", landingScreen);
    if (card) {
      card.style.setProperty("--rx", "0deg");
      card.style.setProperty("--ry", "0deg");
    }
  });

  const sideBrand = $(".side .brand");
  if (sideBrand) {
    sideBrand.tabIndex = 0;
    sideBrand.setAttribute("role", "button");
    sideBrand.setAttribute("title", "Return to ASCEND welcome page");
    sideBrand.setAttribute("aria-label", "Return to ASCEND welcome page");
    const goWelcome = () => {
      history.pushState(null, "", location.pathname + location.search);
      syncRoute();
      window.scrollTo(0, 0);
      syncScrollState();
    };
    sideBrand.addEventListener("click", goWelcome);
    sideBrand.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        goWelcome();
      }
    });
  }

  function showLanding() {
    landingScreen.hidden = false;
    authScreen.hidden = true;
    appRoot.hidden = true;
    syncAppBackgroundPlayback();
    document.body.classList.remove("auth-active");
    document.body.classList.add("landing-active");
    document.documentElement.classList.add("landing-mode");
    appRoot.setAttribute("aria-hidden", "true");
    configureBackgroundVideo(landingBackgroundVideo);
    syncLandingVideoPlayback();
    syncScrollState();
  }
  function syncLandingVideoPlayback() {
    if (!landingBackgroundVideo) return;
    if (landingScreen.hidden || reducedMotionQuery.matches) {
      landingBackgroundVideo.pause();
      return;
    }
    configureBackgroundVideo(landingBackgroundVideo);
    landingBackgroundVideo.play().catch((error) => {
      if (error.name !== "AbortError")
        console.error("Landing background video playback failed.", error);
    });
  }
  document.addEventListener("visibilitychange", syncLandingVideoPlayback);
  function hideLanding() {
    landingBackgroundVideo?.pause();
    landingScreen.hidden = true;
    authScreen.hidden = true;
    appRoot.hidden = false;
    syncAppBackgroundPlayback();
    document.body.classList.remove("landing-active", "auth-active");
    document.documentElement.classList.remove("landing-mode");
    appRoot.removeAttribute("aria-hidden");
    syncScrollState();
  }
  function showAuthPage(stage, writeHistory = true) {
    const currentStage = stage === "signin" ? "signin" : "signup";
    const hash = currentStage === "signup" ? "#sign-up" : "#sign-in";
    if (writeHistory && location.hash !== hash)
      history.pushState(null, "", location.pathname + location.search + hash);
    landingBackgroundVideo?.pause();
    landingScreen.hidden = true;
    appRoot.hidden = true;
    syncAppBackgroundPlayback();
    authScreen.hidden = false;
    document.body.classList.remove("landing-active");
    document.body.classList.add("auth-active");
    document.documentElement.classList.remove("landing-mode");
    appRoot.setAttribute("aria-hidden", "true");
    const signup = currentStage === "signup";
    $("#auth-step").textContent = signup
      ? "01 / CREATE YOUR ACCOUNT"
      : "02 / WELCOME BACK";
    authFormSlot.innerHTML = signup
      ? `
      <div class="auth-heading">
        <span class="auth-kicker">START YOUR ASCENT</span>
        <h2 id="auth-title">Create your account</h2>
        <p>Set up your space and take the first step toward your goals.</p>
      </div>
      <p class="auth-message" id="auth-message" role="status" aria-live="polite" hidden></p>
      <form class="auth-form" id="ascend-signup-form">
        <div class="auth-field"><label for="auth-name">YOUR NAME</label><input id="auth-name" name="name" type="text" autocomplete="name" maxlength="60" placeholder="How should we call you?" required></div>
        <div class="auth-field"><label for="auth-signup-email">EMAIL ADDRESS</label><input id="auth-signup-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required></div>
        <div class="auth-field-pair">
          <div class="auth-field"><label for="auth-signup-password">PASSWORD</label><input id="auth-signup-password" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required></div>
          <div class="auth-field"><label for="auth-confirm-password">CONFIRM PASSWORD</label><input id="auth-confirm-password" name="confirm-password" type="password" autocomplete="new-password" minlength="8" placeholder="Repeat password" required></div>
        </div>
        <button class="auth-submit" type="submit">Create account ${arrowSvg}</button>
      </form>
      <p class="auth-switch">Already have an account? <button type="button" data-auth-stage="signin">Sign in</button></p>
    `
      : `
      <div class="auth-heading">
        <span class="auth-kicker">YOUR JOURNEY CONTINUES</span>
        <h2 id="auth-title">Welcome back</h2>
        <p>Sign in to return to your goals, quests, and progress.</p>
      </div>
      <p class="auth-message" id="auth-message" role="status" aria-live="polite" hidden></p>
        <button class="auth-resend" id="resend-confirmation" type="button" hidden>Resend confirmation email</button>
      <form class="auth-form" id="ascend-signin-form">
        <div class="auth-field"><label for="auth-signin-email">EMAIL ADDRESS</label><input id="auth-signin-email" name="email" type="email" autocomplete="email" value="${esc(pendingSignupEmail)}" placeholder="you@example.com" required></div>
        <div class="auth-field"><label for="auth-signin-password">PASSWORD</label><input id="auth-signin-password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required></div>
        <button class="auth-submit" type="submit">Sign in to your dashboard ${arrowSvg}</button>
      </form>
      <p class="auth-switch">New to ASCEND? <button type="button" data-auth-stage="signup">Create an account</button></p>
    `;
    if (!authClient) setAuthMessage(authConfigurationMessage(), "error");
    else setAuthMessage(authMessage, authMessageType);
    window.scrollTo({ top: 0, behavior: "auto" });
    syncScrollState();
  }
  async function resendConfirmationEmail(button) {
    if (!authClient) {
      setAuthMessage(authConfigurationMessage(), "error");
      return;
    }
    const emailInput = $("#auth-signin-email", authFormSlot);
    const email = emailInput?.value.trim();
    if (!email) {
      setAuthMessage("Enter your email address first.", "error");
      emailInput?.focus();
      return;
    }
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = "Sending…";
    setAuthMessage("Sending confirmation email…");
    try {
      const { error } = await authClient.auth.resend({
        type: "signup",
        email,
      });
      if (error) {
        console.error("Supabase confirmation resend failed.", error);
        setAuthMessage(authErrorMessage(error), "error");
        return;
      }
      setAuthMessage(
        "Confirmation email sent. Check your inbox and spam folder.",
        "success",
      );
    } catch (error) {
      console.error("Supabase confirmation resend request failed.", error);
      setAuthMessage(
        error instanceof Error
          ? error.message
          : "The confirmation email could not be sent. Please try again.",
        "error",
      );
    } finally {
      if (button.isConnected) {
        button.textContent = originalLabel;
        button.disabled = false;
      }
    }
  }
  authScreen.addEventListener("click", (e) => {
    const resendButton = e.target.closest("#resend-confirmation");
    if (resendButton) {
      resendConfirmationEmail(resendButton);
      return;
    }
    const stageButton = e.target.closest("[data-auth-stage]");
    if (stageButton) {
      setAuthMessage("");
      showAuthPage(stageButton.dataset.authStage);
      return;
    }
    if (e.target.closest("[data-auth-home]")) {
      e.preventDefault();
      setAuthMessage("");
      history.pushState(null, "", location.pathname + location.search);
      showLanding();
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  });
  authScreen.addEventListener("input", (e) => {
    if (
      e.target.id === "auth-confirm-password" ||
      e.target.id === "auth-signup-password"
    )
      $("#auth-confirm-password")?.setCustomValidity("");
  });
  authScreen.addEventListener("submit", async (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === "ascend-signup-form") {
      e.preventDefault();
      const password = $("#auth-signup-password"),
        confirmation = $("#auth-confirm-password");
      if (password.value !== confirmation.value) {
        confirmation.setCustomValidity("Passwords do not match.");
        confirmation.reportValidity();
        return;
      }
      confirmation.setCustomValidity("");
      if (!authClient) {
        setAuthMessage(authConfigurationMessage(), "error");
        return;
      }
      const email = $("#auth-signup-email").value.trim();
      const name = $("#auth-name").value.trim();
      const submitButton = $('button[type="submit"]', form);
      const originalMarkup = submitButton.innerHTML;
      submitButton.disabled = true;
      submitButton.textContent = "Creating account…";
      setAuthMessage("Creating your account…");
      try {
        const { data, error } = await authClient.auth.signUp({
          email,
          password: password.value,
          options: { data: { display_name: name } },
        });
        if (error) {
          setAuthMessage(authErrorMessage(error), "error");
          return;
        }
        if (!data.user) {
          setAuthMessage(
            "Supabase did not return an account. Please try again.",
            "error",
          );
          return;
        }
        pendingSignupEmail = email;
        if (data.session) {
          await enterAuthenticatedApp(data.user);
          return;
        }
        showAuthPage("signin");
        setAuthMessage(
          `Account created for ${email}. Check your email to confirm the account, then sign in.`,
          "success",
        );
      } catch (error) {
        console.error("Supabase sign-up request failed.", error);
        setAuthMessage(
          error instanceof Error
            ? error.message
            : "The sign-up request failed. Check your connection and try again.",
          "error",
        );
      } finally {
        if (submitButton.isConnected) {
          submitButton.innerHTML = originalMarkup;
          submitButton.disabled = false;
        }
      }
      return;
    }
    if (form.id === "ascend-signin-form") {
      e.preventDefault();
      if (!authClient) {
        setAuthMessage(authConfigurationMessage(), "error");
        return;
      }
      const email = $("#auth-signin-email").value.trim();
      const password = $("#auth-signin-password").value;
      const submitButton = $('button[type="submit"]', form);
      const originalMarkup = submitButton.innerHTML;
      submitButton.disabled = true;
      submitButton.textContent = "Signing in…";
      setAuthMessage("Signing in…");
      try {
        const { data, error } = await authClient.auth.signInWithPassword({
          email,
          password,
        });
        if (error) {
          const needsConfirmation =
            error.code === "email_not_confirmed" ||
            error.message.toLowerCase().includes("email not confirmed");
          setAuthMessage(
            error.message,
            needsConfirmation ? "unconfirmed" : "error",
          );
          return;
        }
        if (!data.user || !data.session) {
          setAuthMessage(
            "Supabase did not return a session. Please try signing in again.",
            "error",
          );
          return;
        }
        pendingSignupEmail = "";
        await enterAuthenticatedApp(data.user);
      } catch (error) {
        console.error("Supabase sign-in request failed.", error);
        setAuthMessage(
          error instanceof Error
            ? error.message
            : "The sign-in request failed. Check your connection and try again.",
          "error",
        );
      } finally {
        if (submitButton.isConnected) {
          submitButton.innerHTML = originalMarkup;
          submitButton.disabled = false;
        }
      }
    }
  });
  landingScreen.addEventListener("click", (e) => {
    let openAuth = e.target.closest("[data-open-auth]");
    if (openAuth) {
      if (mobileDrawer && !mobileDrawer.hidden) {
        mobileDrawer.hidden = true;
        mobileToggle?.classList.remove("open");
        mobileToggle?.setAttribute("aria-expanded", "false");
      }
      showAuthPage(openAuth.dataset.openAuth);
      return;
    }
    let sampleBtn = e.target.closest("[data-sample-index]");
    if (sampleBtn) {
      paintLandingSample(+sampleBtn.dataset.sampleIndex);
      return;
    }
    let tabBtn = e.target.closest("[data-preview-tab]");
    if (tabBtn) {
      paintPreviewTab(tabBtn.dataset.previewTab);
      return;
    }
    let enter = e.target.closest("[data-enter-app]");
    if (enter) {
      if (mobileDrawer && !mobileDrawer.hidden) {
        mobileDrawer.hidden = true;
        mobileToggle?.classList.remove("open");
        mobileToggle?.setAttribute("aria-expanded", "false");
      }
      showAuthPage("signup");
      return;
    }
    let scroll = e.target.closest("[data-scroll-to]");
    if (scroll) {
      e.preventDefault();
      if (mobileDrawer && !mobileDrawer.hidden) {
        mobileDrawer.hidden = true;
        mobileToggle?.classList.remove("open");
        mobileToggle?.setAttribute("aria-expanded", "false");
      }
      const targetEl = $("#" + scroll.dataset.scrollTo);
      if (targetEl) {
        const top = targetEl.getBoundingClientRect().top + window.scrollY - 84;
        smoothScrollToY(top);
      }
    }
  });
  host.addEventListener("click", (e) => {
    let b = e.target.closest("[data-new-goal]");
    if (b && typeof openModal === "function") openModal();
  });
  nav.insertAdjacentHTML(
    "beforeend",
    `<div class="eyebrow" style="margin-top:21px">TOOLS</div><button data-page="Week Planner"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>Week Planner</button><button data-page="Hunter Journal"><svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM8 8h8M8 12h8M8 16h5"/></svg>Hunter Journal</button>`,
  );
  document.addEventListener(
    "click",
    (e) => {
      let n = e.target.closest("#nav [data-page]");
      if (n) {
        e.preventDefault();
        e.stopImmediatePropagation();
        route(n.dataset.page);
      }
      let note = e.target.closest("#notify");
      if (note) {
        e.preventDefault();
        e.stopImmediatePropagation();
        notifications();
        localStorage.setItem("ascend-unread", "0");
        let dot = document.querySelector("#notify .dot");
        if (dot) dot.hidden = true;
      }
      let gl = e.target.closest("#goals-link");
      if (gl) {
        e.preventDefault();
        e.stopImmediatePropagation();
        route("My Goals");
      }
      let qf = e.target.closest("#quest-filter");
      if (qf) {
        e.preventDefault();
        e.stopImmediatePropagation();
        dashQuestFilter = (dashQuestFilter + 1) % 3;
        qf.textContent = ["TODAY⌄", "ACTIVE⌄", "COMPLETED⌄"][dashQuestFilter];
        document
          .querySelectorAll("#quests .quest")
          .forEach(
            (q) =>
              (q.style.display =
                dashQuestFilter === 0
                  ? ""
                  : dashQuestFilter === 1
                    ? q.classList.contains("done")
                      ? "none"
                      : ""
                    : q.classList.contains("done")
                      ? ""
                      : "none"),
          );
      }
      let weekly = e.target.closest(".linkbtn");
      if (weekly && weekly.textContent.includes("THIS WEEK")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        route("Progress");
      }
    },
    true,
  );
  function isAuthRouteHash(hash) {
    return ["sign-up", "signup", "sign-in", "signin", "login"].includes(
      hash.replace(/^#/, "").toLowerCase(),
    );
  }
  function isProtectedRouteHash(hash) {
    return Boolean(hash && !isAuthRouteHash(hash));
  }
  function syncRoute() {
    if (!authInitialized) return;
    if (!location.hash) {
      if (authUser) {
        history.replaceState(
          null,
          "",
          location.pathname + location.search + "#dashboard",
        );
        hideLanding();
        route("Dashboard", false);
      } else {
        route("Dashboard", false);
        showLanding();
      }
      return;
    }
    let s = location.hash.slice(1).toLowerCase();
    if (s === "sign-up" || s === "signup") {
      if (authUser) {
        enterAuthenticatedApp(authUser);
        return;
      }
      showAuthPage("signup", false);
      return;
    }
    if (s === "sign-in" || s === "signin" || s === "login") {
      if (authUser) {
        enterAuthenticatedApp(authUser);
        return;
      }
      showAuthPage("signin", false);
      return;
    }
    if (!authUser) {
      authMessage = "Sign in to access your ASCEND workspace.";
      authMessageType = "error";
      history.replaceState(
        null,
        "",
        location.pathname + location.search + "#sign-in",
      );
      showAuthPage("signin", false);
      return;
    }
    let normalized = s.replaceAll("-", " "),
      match = [
        "Dashboard",
        "My Goals",
        "Quest Board",
        "Progress",
        "Achievements",
        "Settings",
        "Week Planner",
        "Hunter Journal",
      ].find((x) => x.toLowerCase() === normalized);
    if (!match) {
      history.replaceState(
        null,
        "",
        location.pathname + location.search + "#dashboard",
      );
    }
    hideLanding();
    route(match || "Dashboard", false);
  }
  window.addEventListener("hashchange", syncRoute);
  window.addEventListener("popstate", syncRoute);
  async function initializeAuth() {
    if (!authClient) {
      authInitialized = true;
      syncRoute();
      return;
    }
    authClient.auth.onAuthStateChange((_event, session) => {
      authUser = session?.user || null;
      if (authUser) applyAuthenticatedUser(authUser);
      else {
        stateOwnerId = null;
        state = createEmptyState();
      }
      if (!authInitialized) return;
      if (authUser && isAuthRouteHash(location.hash)) {
        enterAuthenticatedApp(authUser);
        return;
      }
      if (!authUser && isProtectedRouteHash(location.hash)) {
        authMessage = "Your session has ended. Please sign in again.";
        authMessageType = "error";
        history.replaceState(
          null,
          "",
          location.pathname + location.search + "#sign-in",
        );
        showAuthPage("signin", false);
      }
    });
    try {
      const { data, error } = await authClient.auth.getSession();
      if (error) {
        console.error("Could not restore the Supabase session.", error);
        authMessage =
          "Could not restore your sign-in session. Please sign in again.";
        authMessageType = "error";
      } else {
        authUser = data.session?.user || null;
        if (authUser) applyAuthenticatedUser(authUser);
      }
    } catch (error) {
      console.error("Supabase session restoration failed.", error);
      authMessage =
        error instanceof Error
          ? error.message
          : "Could not restore your sign-in session. Please sign in again.";
      authMessageType = "error";
    }
    authInitialized = true;
    syncRoute();
  }
  document.addEventListener(
    "click",
    (e) => {
      let edit = e.target.closest("[data-qedit]");
      if (edit) {
        e.preventDefault();
        e.stopImmediatePropagation();
        questDialog(+edit.dataset.qedit);
        return;
      }
      let ci = e.target.closest("#checkin-button");
      if (ci) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (state.checkinDate === dayKey()) return;
        state.checkinDate = dayKey();
        state.checkinsCount = (state.checkinsCount || 0) + 1;
        awardXP(10);
        feed("Daily check-in · +10 XP");
        draw();
        toast("Check-in complete · +10 XP");
        return;
      }
      let fs = e.target.closest("#focus-start");
      if (fs && timer <= 0) {
        state.focusDone = true;
        persist();
      }
    },
    true,
  );
  document.addEventListener(
    "submit",
    (e) => {
      if (e.target.id !== "goal-form") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      let name = $("#goal-title").value.trim(),
        description = $("#goal-description").value.trim(),
        cat = $("#goal-category").value,
        type = $("#goal-type").value,
        target = $("#goal-target").value,
        assessmentState = e.target.dataset.goalAssessmentState,
        assessmentSource = e.target.dataset.goalAssessmentSource,
        duration = readGoalDuration(),
        icons = {
          Learning: "文",
          Fitness: "↗",
          Career: "✦",
          Wellbeing: "♡",
          Creative: "✎",
          "Personal Growth": "◈",
        };
      if (!name || description.length < 10 || !duration.valid) {
        toast("Complete the goal details and estimated effort first.");
        return;
      }
      const isAI = assessmentState === "ready" && assessmentSource === "ai",
        isLocal = assessmentState === "error" && assessmentSource === "local";
      if (!isAI && !isLocal) {
        toast("Wait for the assessment, or complete the required details.");
        return;
      }
      const previous =
          goalEditIndex === null ? null : state.goals[goalEditIndex],
        local = isLocal
          ? localGoalAssessment(name, description, duration.minutes, type)
          : null,
        goalXP = isAI
          ? Number(e.target.dataset.goalAIXP)
          : local.recommendedXP,
        goalCategory = isAI
          ? e.target.dataset.goalAICategory
          : local.category,
        goalProvider = isAI ? e.target.dataset.goalAIProvider || "" : "";
      if (
        !Number.isInteger(goalXP) ||
        !questAICategories.includes(goalCategory) ||
        (isAI && !goalProvider)
      ) {
        toast("The assessment is incomplete. Retry before saving this goal.");
        return;
      }
      let message;
      const assessmentLabel = isAI ? "AI assessment" : "Local estimate",
        difficultyLabel = categoryLabel(goalCategory),
        providerLabel = goalProvider ? ` · ${categoryLabel(goalProvider)}` : "",
        assessmentLog =
          `${assessmentLabel}: ${difficultyLabel} · ${goalXP} XP${providerLabel}`;
      if (goalEditIndex === null) {
        state.goals.push({
          name,
          description,
          cat,
          type,
          pct: 0,
          minutes: duration.minutes,
          xp: goalXP,
          aiCategory: goalCategory,
          aiReason:
            isAI ? $("#goal-ai-reason").textContent.trim() : "",
          aiProvider: goalProvider,
          assessmentSource: isAI ? "ai" : "local",
          rewarded: false,
          icon: icons[cat] || "✦",
          color: "#bd9aff",
          ...(target ? { target } : {}),
        });
        message = `New goal created: ${name} · ${assessmentLog} · reward on completion`;
        toast(`Goal added · ${goalXP} XP on completion`);
      } else {
        if (!previous) return;
        Object.assign(previous, {
          name,
          description,
          cat,
          type,
          target,
          minutes: duration.minutes,
          xp: goalXP,
          aiCategory: goalCategory,
          aiReason: isAI ? $("#goal-ai-reason").textContent.trim() : "",
          aiProvider: goalProvider,
          assessmentSource: isAI ? "ai" : "local",
          rewarded: Boolean(previous.rewarded),
          icon: icons[cat] || previous.icon,
        });
        message = `Goal updated: ${name} · ${assessmentLog} · reward on completion`;
        toast("Goal changes saved");
      }
      goalEditIndex = null;
      e.target.dataset.goalAssessmentSession = String(++goalAssessmentSession);
      persist();
      $("#modal").classList.remove("open");
      e.target.reset();
      feed(message);
      draw();
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      let edit = e.target.closest("#pageview [data-goal-edit]");
      if (edit) {
        e.preventDefault();
        e.stopImmediatePropagation();
        openGoalModal(+edit.dataset.goalEdit);
        return;
      }
      let add = e.target.closest("#add-goal,#pageview [data-new-goal]");
      if (add) {
        e.preventDefault();
        e.stopImmediatePropagation();
        openGoalModal(null);
        return;
      }
      if (e.target.id === "cancel" || e.target.id === "modal") {
        goalEditIndex = null;
        $("#goal-form").dataset.goalAssessmentSession =
          String(++goalAssessmentSession);
      }
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      if (e.target.closest(".side .profile")) route("Settings");
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      let qb = e.target.closest("#pageview [data-q]");
      if (qb) {
        e.preventDefault();
        e.stopImmediatePropagation();
        let q = state.quests[Number(qb.dataset.q)];
        if (!q) return;
        toggleQuest(q);
        draw();
        return;
      }
      let all = e.target.closest("#pageview .cardhead .linkbtn");
      if (all && all.textContent.includes("VIEW ALL")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        route("Achievements");
        return;
      }
      if (all && all.textContent.includes("•••")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        route("Progress");
        return;
      }
      let avatar = e.target.closest(".topright .avatar");
      if (avatar) {
        e.preventDefault();
        route("Settings");
      }
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      let b = e.target.closest("[data-planner-toggle]");
      const goalButton = e.target.closest("[data-planner-goal-progress]");
      if (!b && !goalButton) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (goalButton) {
        const goal = state.goals[Number(goalButton.dataset.plannerGoalProgress)];
        if (!goal) return;
        advanceGoal(goal);
      } else {
        toggleQuest(state.quests[Number(b.dataset.plannerToggle)]);
      }
      draw();
    },
    true,
  );
  document.addEventListener(
    "submit",
    (e) => {
      if (e.target.id !== "quest-form") return;
      saveQuestForm(e);
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    let profile = e.target.closest?.(".side .profile");
    if (profile && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      route("Settings");
      return;
    }
    if (e.key !== "Escape") return;
    $("#modal")?.classList.remove("open");
    const questModal = $("#quest-modal");
    if (questModal) {
      questModal.dataset.assessmentSession = String(++questAssessmentSession);
      questModal.classList.remove("open");
    }
    $("#notice-popover")?.remove();
    goalEditIndex = null;
  });
  document.addEventListener(
    "change",
    (e) => {
      if (e.target.id === "import-file" && !e.target.files?.length)
        e.stopImmediatePropagation();
    },
    true,
  );
  document.body.classList.toggle("light-mode", !!settings.light);
  document.body.classList.toggle("compact-mode", !!settings.compact);
  let unreadDot = document.querySelector("#notify .dot");
  if (unreadDot)
    unreadDot.hidden = localStorage.getItem("ascend-unread") !== "1";
  initializeAuth();
})();
