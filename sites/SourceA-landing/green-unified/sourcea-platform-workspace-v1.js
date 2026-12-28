/**
 * SourceA Platform workspace — provision + living chat (signed-in project context).
 */
(function (global) {
  "use strict";

  const VERSION = "1.6.0";
  const PRODUCT = "forge_terminal";
  const CONFIG_URL = "/sourcea/data/sourcea-brain-chat-config-v1.json";
  const DEFAULT_API =
    "https://sourcea-brain-chat-v1.sina-kazemnezhad-ca.workers.dev/api/brain/chat/v1";
  const MODELS_PUBLIC_URL = "/sourcea/data/forge-terminal-models-public-v1.json";
  const MODEL_KEY = "sourcea-platform-workspace-model-v1";
  const STATUS_TIMEOUT_MS = 12000;

  function isAiReady(data) {
    if (!data || typeof data !== "object") return false;
    return Boolean(data.ai_model_ready ?? data.openrouter_ready);
  }

  const $ = (id) => document.getElementById(id);
  let session = null;
  let apiUrl = DEFAULT_API;
  let history = [];
  let busy = false;
  let selectedModel = "google/gemini-2.5-flash";

  function escHtml(s) {
    const d = document.createElement("div");
    d.textContent = String(s || "");
    return d.innerHTML;
  }

  function isSectionLine(line) {
    const t = line.trim();
    if (!t) return false;
    if (/^#{1,3}\s/.test(t)) return true;
    if (/^\d+\)\s/.test(t)) return true;
    if (/^(BOTTOM LINE|WHAT THIS MEANS|BLOCKERS|RISKS|SUGGESTED NEXT|IF BLOCKED)/i.test(t)) return true;
    if (/^[A-Z][A-Z0-9\s/&'’-]{4,}$/.test(t) && t.length < 72) return true;
    return false;
  }

  function sectionTitle(line) {
    return line.trim().replace(/^#{1,3}\s*/, "").replace(/^\d+\)\s*/, "");
  }

  function renderSections(reply) {
    if (!reply) return "";
    const lines = String(reply).split(/\n/);
    let html = "";
    let buf = [];
    function flushBuf() {
      if (!buf.length) return;
      const para = buf.join(" ").trim();
      if (!para) return;
      const body = escHtml(para).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
      html += '<p class="sa-ws-body">' + body + "</p>";
      buf = [];
    }
    lines.forEach(function (line) {
      const trimmed = line.trim();
      if (!trimmed) {
        flushBuf();
        return;
      }
      if (isSectionLine(trimmed)) {
        flushBuf();
        html += '<div class="sa-ws-section">' + escHtml(sectionTitle(trimmed)) + "</div>";
        return;
      }
      buf.push(trimmed);
    });
    flushBuf();
    if (!html) {
      return (
        '<div class="sa-ws-answer">' +
        escHtml(reply).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>") +
        "</div>"
      );
    }
    return '<div class="sa-ws-answer">' + html + "</div>";
  }

  function appendBubble(role, html, plain) {
    const thread = $("sa-ws-thread");
    if (!thread) return;
    const ph = $("sa-ws-placeholder");
    if (ph) ph.remove();
    const el = document.createElement("div");
    el.className = "sa-ws-bubble " + role;
    if (role === "assistant" && html) {
      el.innerHTML = html;
    } else {
      el.textContent = plain || html || "";
    }
    thread.appendChild(el);
    thread.scrollTop = thread.scrollHeight;
    return el;
  }

  // This is an advisory provider, not the private execution or credential
  // broker. Do not serialize account identity, workspace path, project data,
  // credential metadata or token into its input. Only explicitly typed text.
  function forgeMission(text) {
    const raw = String(text || "").trim();
    const goal = raw.split(/[.!?\n]/)[0].trim() || raw;
    return [
      "GOAL: " + goal.slice(0, 280),
      "CONTEXT: SourceA Forge Terminal advisory; do not request credentials, and do not claim actual dispatch.",
      "VERIFY: Explain the approach, blockers and next governed action. Execution requires an independent permit and receipt.",
      "",
      "User-approved message:",
      raw.slice(0, 1200),
    ].join("\n");
  }

  function likelyCredential(text) {
    return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:authorization\s*:\s*bearer|password|passwd|client[_ -]?secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token)\s*[:=]\s*\S{4,}|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[A-Za-z0-9_-]{12,}/i.test(text);
  }

  function setLive(text, on) {
    const el = $("sa-ws-live");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("is-on", !!on);
  }

  function fetchJson(url, body, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(function () {
      ctrl.abort();
    }, timeoutMs || STATUS_TIMEOUT_MS);
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      credentials: "omit",
      redirect: "error",
    })
      .then(function (res) {
        clearTimeout(timer);
        return res.json();
      })
      .catch(function (err) {
        clearTimeout(timer);
        throw err;
      });
  }

  function applyModels(models, defaultModel) {
    const sel = $("sa-ws-model");
    if (!sel || !models || !models.length) return;
    const groups = {};
    models.forEach(function (m) {
      const g = m.group || m.provider || "Models";
      if (!groups[g]) groups[g] = [];
      groups[g].push(m);
    });
    sel.replaceChildren();
    Object.keys(groups).forEach(function (g) {
      const group = document.createElement("optgroup");
      group.label = String(g);
      groups[g].forEach(function (m) {
        const id = m.id || m.api_model;
        if (typeof id !== "string" || !/^[a-z0-9._:/-]{1,120}$/i.test(id)) return;
        const option = document.createElement("option");
        option.value = id;
        option.textContent = String(m.label || id);
        group.appendChild(option);
      });
      if (group.childNodes.length) sel.appendChild(group);
    });
    const saved = localStorage.getItem(MODEL_KEY);
    const pick = saved || defaultModel || selectedModel;
    if (Array.from(sel.options).some(function (o) { return o.value === pick; })) {
      sel.value = pick;
    }
    selectedModel = sel.value;
  }

  async function loadChatConfig() {
    try {
      const res = await fetch(CONFIG_URL, { cache: "no-store" });
      if (res.ok) {
        const row = await res.json();
        // Only the exact existing advisory owner endpoint may receive data.
        if (row.api_worker_url && row.api_worker_url !== DEFAULT_API) {
          apiUrl = null;
          throw new Error("Advisory endpoint changed");
        }
      }
      const models = await fetch(MODELS_PUBLIC_URL).then(function (r) { return r.json(); });
      const rows = (models.models || []).filter(function (m) {
        return m.provider === "openrouter" || String(m.api_model || m.id || "").includes("/");
      }).map(function (m) {
        return { id: m.api_model || m.id, label: m.label, group: m.group };
      });
      if (rows.length) applyModels(rows, models.default_model);
      setLive("Advisory only · consent required · runner not connected", false);
    } catch (_) {
      setLive(apiUrl ? "Advisory status unverified" : "Advisory endpoint needs review", false);
    }
  }

  async function sendChat(forged) {
    if (apiUrl !== DEFAULT_API) throw new Error("Advisory endpoint needs review");
    const model = ($("sa-ws-model") && $("sa-ws-model").value) || selectedModel;
    const row = await fetchJson(
      apiUrl,
      { action: "chat", product: PRODUCT, message: forged, model: model, history: history },
      90000,
    );
    if (!row.ok && !row.reply) throw new Error(row.error || row.message || "Chat failed");
    return row.reply || row.message || "No reply";
  }

  async function onSend() {
    if (busy) return;
    const input = $("sa-ws-input");
    const text = ((input && input.value) || "").trim();
    if (!text) return;
    const consent = $("sa-ws-advisory-consent");
    if (!consent || !consent.checked) {
      setLive("Review and approve advisory data sharing before sending.", false);
      return;
    }
    if (likelyCredential(text)) {
      input.value = "";
      setLive("Possible credential removed from composer. Use Secure Access, not chat.", false);
      return;
    }
    busy = true;
    $("sa-ws-send") && ($("sa-ws-send").disabled = true);
    // Verify the same current account before any external advisory action
    // and never transfer the Supabase user JWT to the model provider.
    const S = global.SourceAPlatformSession;
    const verified = await global.SourceAPlatformAuth.hydratePlatformSession();
    if (!S.isSignedIn(verified) || !session || verified.supabase_user_id !== session.supabase_user_id ||
        !consent.checked || apiUrl !== DEFAULT_API) {
      history = [];
      setLive("Session, consent or advisory endpoint must be verified again.", false);
      busy = false;
      $("sa-ws-send") && ($("sa-ws-send").disabled = false);
      return;
    }
    appendBubble("user", "", text);
    history.push({ role: "user", content: text });
    const typing = appendBubble("typing", "", "Thinking…");
    setLive("Sending approved advisory message…", true);
    try {
      const reply = await sendChat(forgeMission(text));
      if (typing && typing.parentNode) typing.parentNode.removeChild(typing);
      if (likelyCredential(reply)) throw new Error("Sensitive advisory response");
      history.push({ role: "assistant", content: reply });
      appendBubble("assistant", renderSections(reply), reply);
      setLive("Advisory reply received · no execution receipt", true);
      if (input) {
        input.value = "";
        input.focus();
      }
    } catch (e) {
      if (typing && typing.parentNode) typing.parentNode.removeChild(typing);
      appendBubble("assistant", "", "Advisory request failed. No execution was authorized.");
      setLive("Send failed", false);
    } finally {
      busy = false;
      $("sa-ws-send") && ($("sa-ws-send").disabled = false);
    }
  }

  function paintSidebar(s) {
    $("sa-ws-project-title") && ($("sa-ws-project-title").textContent = s.project_name || "Your project");
    $("sa-ws-org") && ($("sa-ws-org").textContent = s.org || s.name || s.email || "");
    $("sa-ws-goal-text") && ($("sa-ws-goal-text").textContent = s.goal || "Add a goal in profile to seed your first session.");
    const pill = $("sa-ws-provision-pill");
    const pathEl = $("sa-ws-path");
    if (s.workspace_path) {
      if (pill) {
        pill.textContent = "Workspace ready";
        pill.className = "sa-ws-status-pill is-ready";
      }
      if (pathEl) {
        pathEl.textContent = s.workspace_path;
        pathEl.hidden = false;
      }
      const mac = $("sa-ws-open-mac");
      if (mac && s.workspace_slug) {
        mac.href = "http://127.0.0.1:13029/terminal/?workspace=" + encodeURIComponent(s.workspace_slug);
        mac.hidden = false;
      }
    } else if (pill) {
      pill.textContent = "Cloud workspace";
      pill.className = "sa-ws-status-pill is-pending";
    }
    const input = $("sa-ws-input");
    if (input && s.goal && !input.value) input.value = s.goal;
  }

  async function provision(s) {
    // A verified web account is not a paired native host. No implicit
    // loopback request, disk action, credential or execution admission.
    const statusEl = $("sa-ws-provision-status");
    const pill = $("sa-ws-provision-pill");
    const browserOnly = Object.assign({}, s, { workspace_path: "", workspace_slug: "", workspace_ready: false });
    paintSidebar(browserOnly);
    if (pill) { pill.textContent = "Browser workspace"; pill.className = "sa-ws-status-pill is-pending"; }
    if (statusEl) statusEl.textContent = "Native execution and credential binding require an independent paired-host grant.";
    return browserOnly;
  }

  function bindChips() {
    document.querySelectorAll(".sa-ws-chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const input = $("sa-ws-input");
        if (input) {
          input.value = btn.getAttribute("data-prompt") || "";
          input.focus();
        }
      });
    });
  }

  function bind(sessionRow) {
    session = sessionRow;
    $("sa-ws-send") && $("sa-ws-send").addEventListener("click", onSend);
    $("sa-ws-input") &&
      $("sa-ws-input").addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey) {
          ev.preventDefault();
          onSend();
        }
      });
    const modelSel = $("sa-ws-model");
    if (modelSel) {
      modelSel.addEventListener("change", function () {
        selectedModel = modelSel.value;
        localStorage.setItem(MODEL_KEY, selectedModel);
      });
    }
    $("sa-po-signout") &&
      $("sa-po-signout").addEventListener("click", function () {
        global.SourceAPlatformSession.signOut();
      });
    bindChips();
    paintSidebar(sessionRow);
    loadChatConfig();
  }

  async function init() {
    const S = global.SourceAPlatformSession;
    const cur = await S.routeGuardAsync("workspace");
    if (!S.canAccess("workspace", cur)) return;
    session = await provision(cur);
    bind(session);
  }

  global.SourceAPlatformWorkspace = { init: init, VERSION: VERSION };
})(typeof window !== "undefined" ? window : globalThis);
