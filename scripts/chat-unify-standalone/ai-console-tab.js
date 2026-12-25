(function () {
  "use strict";

  var API = window.__CHAT_UNIFY_API_BASE__ || window.location.origin;
  var root = document.getElementById("panel-ai-console");
  if (!root) return;
  var state = { loaded: false, loading: false, advisors: [], recent: [], taskId: "", task: null, decision: null, decisionId: "", synthesisPrompt: "", desktop: {}, lastExport: null };
  var $ = function (id) { return document.getElementById(id); };
  var statusLine = $("ai-console-status");
  var runtimeLine = $("ai-console-runtime");
  var logLine = $("ai-console-log");

  function setStatus(message, tone) {
    if (!statusLine) return;
    statusLine.textContent = message || "";
    statusLine.className = "aic-status" + (tone ? " is-" + tone : "");
  }
  function setRuntime(message, tone) {
    if (!runtimeLine) return;
    runtimeLine.textContent = message || "";
    runtimeLine.className = "aic-runtime" + (tone ? " is-" + tone : "");
  }
  function esc(value) {
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function api(path, options) {
    return fetch(API + path, Object.assign({ cache: "no-store", credentials: "same-origin" }, options || {})).then(function (response) {
      return response.text().then(function (raw) {
        var data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (_e) { throw new Error("AI Console API returned an unreadable response."); }
        if (!response.ok || data.ok === false) throw new Error(data.message || data.error || ("HTTP " + response.status));
        return data;
      });
    });
  }
  function post(action, data) {
    return api("/api/ai-console/v1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ action: action }, data || {}))
    });
  }
  function enabledIds() {
    return Array.prototype.slice.call(root.querySelectorAll("[data-aic-enabled]:checked")).map(function (node) { return node.value; });
  }
  function selectedAdvisor(id) {
    var row = state.advisors.find(function (item) { return item.id === id; });
    return row || null;
  }
  function taskReady() {
    if (!state.taskId) {
      setStatus("Create a task before collecting advisor responses.", "warning");
      return false;
    }
    return true;
  }
  function updateCounters() {
    var responses = state.task && state.task.responses ? state.task.responses.length : 0;
    var count = $("aic-response-count");
    if (count) count.textContent = String(responses);
    var title = $("aic-current-task");
    if (title) title.textContent = state.task && state.task.task ? state.task.task.title : "No task selected";
  }
  function renderRecent() {
    var el = $("aic-recent");
    if (!el) return;
    if (!state.recent.length) {
      el.innerHTML = '<p class="aic-empty">Your recent AI Console tasks will appear here.</p>';
      return;
    }
    el.innerHTML = state.recent.map(function (row) {
      var active = row.id === state.taskId ? " is-active" : "";
      return '<button type="button" class="aic-recent-item' + active + '" data-aic-load-task="' + esc(row.id) + '">' +
        '<span><strong>' + esc(row.title) + '</strong><small>' + esc(row.status) + '</small></span>' +
        '<small>' + esc((row.updated_at || "").slice(0, 10)) + '</small></button>';
    }).join("");
  }
  function renderAdvisorSelectors() {
    ["aic-capture-advisor", "aic-reasoning-advisor"].forEach(function (id) {
      var select = $(id);
      if (!select) return;
      var old = select.value;
      var rows = state.advisors.filter(function (row) { return row.enabled; });
      select.innerHTML = rows.map(function (row) {
        return '<option value="' + esc(row.id) + '">' + esc(row.name) + '</option>';
      }).join("");
      if (rows.some(function (row) { return row.id === old; })) select.value = old;
    });
  }
  function renderAdvisors() {
    var list = $("aic-advisors");
    if (!list) return;
    list.innerHTML = state.advisors.map(function (row) {
      return '<article class="aic-advisor-card">' +
        '<div class="aic-advisor-top"><label class="aic-enable"><input type="checkbox" data-aic-enabled value="' + esc(row.id) + '"' + (row.enabled ? " checked" : "") + '><span></span></label>' +
        '<div class="aic-advisor-name"><strong>' + esc(row.name) + '</strong><small>' + esc(row.url.replace(/^https:\/\//, "")) + '</small></div>' +
        '<span class="aic-calibrated ' + (row.prompt_calibrated ? "is-ready" : "") + '">' + (row.prompt_calibrated ? "Prompt ready" : "Prompt setup") + '</span></div>' +
        '<label class="aic-field"><span>Advisor role</span><input type="text" data-aic-role="' + esc(row.id) + '" value="' + esc(row.role) + '" maxlength="180"></label>' +
        '<div class="aic-advisor-actions"><button type="button" class="aic-link" data-aic-calibrate="prompt" data-aic-id="' + esc(row.id) + '">Calibrate composer</button>' +
        '<button type="button" class="aic-link" data-aic-calibrate="copy" data-aic-id="' + esc(row.id) + '">' + (row.copy_calibrated ? "Recalibrate Copy" : "Calibrate Copy") + '</button>' +
        '<span class="aic-cal-state">' + (row.copy_calibrated ? "Copy ready" : "Manual capture available") + '</span></div></article>';
    }).join("");
    renderAdvisorSelectors();
  }
  function renderResponses() {
    var list = $("aic-responses");
    if (!list) return;
    var rows = state.task && state.task.responses ? state.task.responses : [];
    if (!rows.length) {
      list.innerHTML = '<p class="aic-empty">No responses saved for this task yet.</p>';
      return;
    }
    list.innerHTML = rows.slice().reverse().map(function (row) {
      return '<article class="aic-response-row"><div><strong>' + esc(row.advisor_name) + '</strong><small>Round ' + esc(row.round_no) + ' · ' + esc((row.created_at || "").replace("T", " ").slice(0, 16)) + '</small></div>' +
        '<button type="button" data-aic-view-response="' + esc(row.id) + '">View response</button></article>';
    }).join("");
  }
  function renderDecision(decision, stale) {
    var panel = $("aic-decision");
    var box = $("aic-decision-content");
    if (!panel || !box) return;
    if (!decision) {
      state.decision = null;
      state.decisionId = "";
      panel.hidden = true;
      box.innerHTML = "";
      return;
    }
    state.decisionId = decision.id || "";
    var data = decision.data || decision;
    state.decision = data;
    var disagreements = (data.disagreements || []).map(function (item) {
      return '<li><strong>' + esc(item.topic) + '</strong> <span class="aic-impact">' + esc(item.impact) + '</span><ul>' +
        (item.positions || []).map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul></li>";
    }).join("");
    function items(rows) { return (rows || []).length ? "<ul>" + rows.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : '<p class="aic-empty">None reported.</p>'; }
    box.innerHTML = (stale ? '<div class="aic-status is-warning">New advisor responses were added after this synthesis. Rebuild and parse the decision before exporting.</div>' : '') +
      '<div class="aic-decision-status"><span>' + esc(data.decision_status) + '</span><p>' + esc(data.decision_summary) + '</p></div>' +
      '<div class="aic-decision-grid"><section><h4>Agreements</h4>' + items(data.agreements) + '</section>' +
      '<section><h4>Disagreements</h4>' + (disagreements ? "<ul>" + disagreements + "</ul>" : '<p class="aic-empty">None reported.</p>') + '</section>' +
      '<section><h4>Evidence gaps</h4>' + items(data.evidence_gaps) + '</section>' +
      '<section><h4>Risks</h4>' + items(data.risks) + '</section>' +
      '<section><h4>Validation warnings</h4>' + items(data.validation_warnings) + '</section>' +
      '<section><h4>Targeted reviews</h4>' + ((data.targeted_reviews || []).length ? "<ul>" + data.targeted_reviews.map(function (r) { return "<li><strong>" + esc(r.advisor_id) + ":</strong> " + esc(r.question) + "</li>"; }).join("") + "</ul>" : '<p class="aic-empty">No additional reviews requested.</p>') + '</section></div>';
    panel.hidden = false;
  }
  function renderTask(bundle) {
    var nextTaskId = bundle && bundle.task ? bundle.task.id : "";
    var nextDecisionId = bundle && bundle.decision ? bundle.decision.id : "";
    var taskChanged = nextTaskId && state.taskId && nextTaskId !== state.taskId;
    var decisionChanged = nextDecisionId && state.decisionId && nextDecisionId !== state.decisionId;
    if (taskChanged || decisionChanged || (bundle && bundle.decision_stale)) {
      state.synthesisPrompt = "";
      state.lastExport = null;
      $("aic-synthesis-prompt").value = "";
      $("aic-export-result").hidden = true;
      $("aic-human-approval").checked = false;
    }
    state.task = bundle;
    if (bundle && bundle.task) {
      state.taskId = bundle.task.id;
      $("aic-task-title").value = bundle.task.title || "";
      $("aic-task-prompt").value = bundle.task.prompt || "";
    }
    renderResponses();
    renderDecision(bundle && bundle.decision, !!(bundle && bundle.decision_stale));
    updateCounters();
    renderRecent();
  }
  function renderStatus(data) {
    state.advisors = data.advisors || [];
    state.recent = data.recent_tasks || [];
    state.desktop = data.desktop || {};
    renderAdvisors();
    renderRecent();
    var osName = state.desktop.operating_system || "";
    var desktop = state.desktop.automation_ready
      ? "Local desktop controls ready"
      : (!state.desktop.local_app
        ? "Local-only controls — open Chat Unify Desktop to use advisor automation"
        : (!state.desktop.dependencies_ready
          ? ("Install PyAutoGUI + pyperclip locally" + (osName === "Darwin" ? " and grant macOS Accessibility permission" : "") + "; manual paste is available now")
          : "Visible automation is unavailable on this operating system; manual paste is available"));
    setStatus(desktop + " · Provider APIs: off · Page scraping: off", state.desktop.automation_ready ? "success" : "warning");
    var runtime = data.runtime || {};
    setRuntime(runtime.busy ? ((runtime.label || "Desktop action") + " · " + (runtime.stage || "running")) : (runtime.stage === "error" ? (runtime.last_error || "Action failed") : "Idle"), runtime.busy ? "busy" : (runtime.stage === "error" ? "error" : "ok"));
    var audit = data.audit || {};
    if (logLine) {
      var auditLine = audit.verified
        ? ("Audit chain verified · " + (audit.event_count || 0) + " events")
        : ("AUDIT INTEGRITY WARNING · " + (audit.errors || []).join(" · "));
      logLine.textContent = auditLine + "\\n" + ((runtime.logs || []).slice(-7).map(function (row) { return "[" + (row.at || "").slice(11, 19) + "] " + row.message; }).join("\\n") || "Ready.");
    }
    updateCounters();
    state.loaded = true;
  }
  function loadStatus() {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    return api("/api/ai-console/v1?action=status").then(function (data) {
      renderStatus(data);
      if (state.taskId) return loadTask(state.taskId);
      if (state.recent.length) return loadTask(state.recent[0].id);
    }).catch(function (error) {
      setStatus("AI Console is a local SourceA desktop machine. " + error.message, "warning");
    }).finally(function () { state.loading = false; });
  }
  function loadTask(id) {
    return api("/api/ai-console/v1?action=task&task_id=" + encodeURIComponent(id)).then(function (data) {
      renderTask(data);
      return data;
    });
  }
  function ensureTask() {
    if (state.taskId && state.task && state.task.task) {
      return post("update_task", { task_id: state.taskId, title: $("aic-task-title").value, prompt: $("aic-task-prompt").value });
    }
    return post("create_task", { title: $("aic-task-title").value, prompt: $("aic-task-prompt").value });
  }
  function saveTask() {
    if (!String($("aic-task-prompt").value || "").trim()) {
      setStatus("Write the task prompt first.", "warning");
      return;
    }
    ensureTask().then(function (data) {
      renderTask(data);
      return refreshRecent();
    }).then(function () { setStatus("Task saved locally.", "success"); }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function refreshRecent() {
    return api("/api/ai-console/v1?action=status").then(function (data) {
      state.recent = data.recent_tasks || [];
      state.desktop = data.desktop || {};
      state.advisors = data.advisors || state.advisors;
      renderAdvisors();
      renderRecent();
      var runtime = data.runtime || {};
      setRuntime(runtime.busy ? ((runtime.label || "Desktop action") + " · " + (runtime.stage || "running")) : (runtime.stage === "error" ? (runtime.last_error || "Action failed") : "Idle"), runtime.busy ? "busy" : (runtime.stage === "error" ? "error" : "ok"));
        var audit = data.audit || {};
      var auditLine = audit.verified
        ? ("Audit chain verified · " + (audit.event_count || 0) + " events")
        : ("AUDIT INTEGRITY WARNING · " + (audit.errors || []).join(" · "));
      if (logLine) logLine.textContent = auditLine + "\\n" + ((runtime.logs || []).slice(-7).map(function (row) { return "[" + (row.at || "").slice(11, 19) + "] " + row.message; }).join("\\n") || "Ready.");
      return data;
    });
  }
  function refreshTask() {
    if (!state.taskId) return Promise.resolve();
    return loadTask(state.taskId).then(refreshRecent);
  }
  function saveAdvisors() {
    var rows = state.advisors.map(function (row) {
      var enabled = root.querySelector('[data-aic-enabled][value="' + row.id + '"]');
      var role = root.querySelector('[data-aic-role="' + row.id + '"]');
      return Object.assign({}, row, { enabled: !!(enabled && enabled.checked), role: role ? role.value.trim() : row.role });
    });
    return post("save_advisors", { advisors: rows }).then(function (data) {
      state.advisors = data.advisors || [];
      renderAdvisors();
      setStatus("Advisor settings saved.", "success");
      return data;
    }).catch(function (error) { setStatus(error.message, "error"); throw error; });
  }
  function runDesktop(action, payload) {
    post(action, payload || {}).then(function (data) {
      if (!data.ok) throw new Error(data.message || data.error || "Action failed.");
      setRuntime(data.message || "Action queued. Keep the browser visible.", "busy");
      setStatus("Desktop action started. Use Stop automation to interrupt at the next safe checkpoint.", "success");
      pollRuntime();
    }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function pollRuntime() {
    window.setTimeout(function () {
      refreshRecent().then(function (data) {
        if (data && data.runtime && data.runtime.busy) pollRuntime();
        else if (state.taskId) refreshTask();
      }).catch(function () {});
    }, 1400);
  }
  function openTabs() {
    saveAdvisors().then(function () {
      runDesktop("open_tabs", { advisor_ids: enabledIds() });
    }).catch(function () {});
  }
  function sendPrompts() {
    if (!String($("aic-task-prompt").value || "").trim()) {
      setStatus("Create a task before sending advisor prompts.", "warning");
      return;
    }
    saveAdvisors().then(function () {
      return ensureTask();
    }).then(function (bundle) {
      renderTask(bundle);
      return runDesktop("send_initial_prompts", { task_id: state.taskId, advisor_ids: enabledIds() });
    }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function saveResponse() {
    if (!taskReady()) return;
    var text = $("aic-response-text").value;
    post("save_response", { task_id: state.taskId, advisor_id: $("aic-capture-advisor").value, body: text }).then(function (data) {
      $("aic-response-text").value = "";
      renderTask(data);
      return refreshRecent();
    }).then(function () { setStatus("Advisor response saved to the local task record.", "success"); }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function buildSynthesis() {
    if (!taskReady()) return;
    post("build_synthesis_prompt", { task_id: state.taskId }).then(function (data) {
      state.synthesisPrompt = data.prompt || "";
      $("aic-synthesis-prompt").value = state.synthesisPrompt;
      setStatus("Synthesis prompt built from " + data.response_count + " saved responses.", "success");
    }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function copyText(text, label) {
    if (!text) return setStatus("There is no text to copy.", "warning");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { setStatus(label + " copied.", "success"); }).catch(function () { setStatus("Clipboard permission was denied. Select and copy the text manually.", "warning"); });
    } else {
      setStatus("Select and copy the text manually.", "warning");
    }
  }
  function sendSynthesis() {
    if (!taskReady()) return;
    var prompt = $("aic-synthesis-prompt").value.trim();
    if (!prompt) return setStatus("Build the synthesis prompt first.", "warning");
    runDesktop("send_synthesis", { task_id: state.taskId, advisor_id: $("aic-reasoning-advisor").value, prompt: prompt });
  }
  function parseDecision() {
    if (!taskReady()) return;
    post("parse_decision", { task_id: state.taskId, advisor_id: $("aic-reasoning-advisor").value }).then(function (data) {
      renderTask(data);
      refreshRecent();
      setStatus("Decision parsed and stored. Review disagreements and evidence gaps before approval.", "success");
    }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function sendTargetedReviews() {
    if (!taskReady()) return;
    runDesktop("send_targeted_reviews", { task_id: state.taskId });
  }
  function exportPackage() {
    if (!taskReady()) return;
    if (!$("aic-human-approval").checked) return setStatus("Review the decision, then confirm human approval to export.", "warning");
    post("approve_export", { task_id: state.taskId, human_approved: true }).then(function (data) {
      state.lastExport = data;
      $("aic-export-path").textContent = "Saved locally: " + data.export_path + " · scope: " + (data.export_scope || "unknown") + " · verified: " + !!(data.bundle_verification && data.bundle_verification.verified) + " · hash: " + (data.content_sha256 || "").slice(0, 16);
      $("aic-handoff").value = data.handoff_prompt || "";
      $("aic-export-result").hidden = false;
      renderTask(data);
      refreshRecent();
      setStatus("Approved export written to the private local workspace. No code was executed or deployed.", "success");
    }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function calibrate(button) {
    var id = button.getAttribute("data-aic-id");
    var target = button.getAttribute("data-aic-calibrate");
    setStatus("Switching to the browser. Move your pointer to the " + (target === "prompt" ? "message composer" : "response Copy button") + " within five seconds.", "warning");
    runDesktop("calibrate", { advisor_id: id, target: target });
  }
  function loadTaskFromButton(button) {
    var id = button.getAttribute("data-aic-load-task");
    loadTask(id).then(function () { setStatus("Task loaded from local history.", "success"); }).catch(function (error) { setStatus(error.message, "error"); });
  }
  function viewResponse(button) {
    if (!state.task || !state.task.responses) return;
    var row = state.task.responses.find(function (item) { return item.id === button.getAttribute("data-aic-view-response"); });
    if (!row) return;
    $("aic-response-view-title").textContent = row.advisor_name + " · Round " + row.round_no;
    $("aic-response-view-body").textContent = row.body;
    $("aic-response-view").hidden = false;
  }
  function newTask() {
    state.taskId = "";
    state.task = null;
    state.decision = null;
    state.decisionId = "";
    state.synthesisPrompt = "";
    state.lastExport = null;
    $("aic-task-title").value = "";
    $("aic-task-prompt").value = "";
    $("aic-synthesis-prompt").value = "";
    $("aic-response-text").value = "";
    $("aic-export-result").hidden = true;
    $("aic-decision").hidden = true;
    $("aic-human-approval").checked = false;
    updateCounters();
    renderResponses();
    renderRecent();
    setStatus("New task ready. Existing tasks remain saved locally.", "success");
  }
  function bindEvents() {
    root.addEventListener("click", function (event) {
      var button = event.target.closest("button");
      if (!button) return;
      if (button.id === "aic-save-task") return saveTask();
      if (button.id === "aic-new-task") return newTask();
      if (button.id === "aic-save-advisors") return saveAdvisors();
      if (button.id === "aic-open-tabs") return openTabs();
      if (button.id === "aic-send-prompts") return sendPrompts();
      if (button.id === "aic-save-response") return saveResponse();
      if (button.id === "aic-capture-clipboard") { if (!taskReady()) return; return runDesktop("capture_clipboard", { task_id: state.taskId, advisor_id: $("aic-capture-advisor").value }); }
      if (button.id === "aic-auto-capture") { if (!taskReady()) return; return runDesktop("auto_capture", { task_id: state.taskId, advisor_id: $("aic-capture-advisor").value }); }
      if (button.id === "aic-build-synthesis") return buildSynthesis();
      if (button.id === "aic-copy-synthesis") return copyText($("aic-synthesis-prompt").value, "Synthesis prompt");
      if (button.id === "aic-send-synthesis") return sendSynthesis();
      if (button.id === "aic-parse-decision") return parseDecision();
      if (button.id === "aic-targeted-reviews") return sendTargetedReviews();
      if (button.id === "aic-export-package") return exportPackage();
      if (button.id === "aic-copy-handoff") return copyText($("aic-handoff").value, "Coding-agent handoff");
      if (button.id === "aic-stop") return post("stop").then(function () {
        setStatus("Stop requested. Current desktop action will stop at its next safe checkpoint.", "warning");
        pollRuntime();
      }).catch(function (error) { setStatus(error.message, "error"); });
      if (button.hasAttribute("data-aic-calibrate")) return calibrate(button);
      if (button.hasAttribute("data-aic-load-task")) return loadTaskFromButton(button);
      if (button.hasAttribute("data-aic-view-response")) return viewResponse(button);
      if (button.id === "aic-close-response") { $("aic-response-view").hidden = true; return; }
    });
  }
  window.sinaLoadAiConsole = function () {
    if (!state.loaded) loadStatus();
    else refreshRecent().catch(function () {});
  };
  bindEvents();
  window.sinaLoadAiConsole();
})();