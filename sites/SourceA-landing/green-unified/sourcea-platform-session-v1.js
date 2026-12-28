/**
 * SourceA Platform session — Sign in → Profile → Workspace.
 * Browser: localStorage · Mac Forge: ~/.sina/sourcea-platform-session-v1.json via API.
 */
(function (global) {
  "use strict";

  const SCHEMA = "sourcea-platform-session-v1";
  const STORAGE_KEY = "sourcea-platform-session-v1";
  const VERSION = "1.6.0";
  const STEPS = ["sign-in", "profile", "workspace"];
  const ROUTES = {
    signin: "/auth/sign-in",
    signup: "/auth/sign-up",
    callback: "/auth/callback",
    signout: "/auth/sign-out",
    signinForge: "/sourcea/forge/terminal/signin",
    signupForge: "/sourcea/forge/terminal/signup",
    profile: "/sourcea/forge/terminal/profile",
    workspace: "/sourcea/forge/terminal/workspace",
    demo: "/sourcea/forge/terminal",
    platform: "/platform",
  };

  function emptySession() {
    return { schema: SCHEMA, step: "sign-in" };
  }

  // This is a UI preference projection, not an authentication store. Only
  // the Auth module's freshly server-verified user can unlock private UI.
  const PROFILE_FIELDS = ["email", "name", "supabase_user_id", "signed_in_at", "auth_provider",
    "org", "project_name", "goal", "workspace_slug", "workspace_path", "profile",
    "provisioned_at", "updated_at", "step"];
  function cleanProjection(row) {
    const clean = emptySession();
    if (!row || typeof row !== "object") return clean;
    for (const key of PROFILE_FIELDS) {
      if (typeof row[key] === "string") clean[key] = row[key].slice(0, 2048);
    }
    if (typeof row.workspace_ready === "boolean") clean.workspace_ready = row.workspace_ready;
    return clean;
  }
  function clearLocal() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }

  function readLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      if (raw && raw.schema === SCHEMA) return cleanProjection(raw);
      return emptySession();
    } catch {
      return emptySession();
    }
  }

  function writeLocal(row) {
    const prev = readLocal();
    const next = cleanProjection(Object.assign({}, prev, row, { updated_at: new Date().toISOString() }));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
    return next;
  }

  function isSignedIn(session) {
    const s = session || readLocal();
    const auth = global.SourceAPlatformAuth;
    return !!(s.supabase_user_id && auth && auth.hasVerifiedSession && auth.hasVerifiedSession(s.supabase_user_id));
  }

  function stepIndex(step) {
    const i = STEPS.indexOf(step);
    return i >= 0 ? i : 0;
  }

  function canAccess(step, session) {
    const s = session || readLocal();
    if (step === "sign-in") return true;
    if (step === "profile") return isSignedIn(s);
    if (step === "workspace") return isSignedIn(s) && !!s.project_name;
    return false;
  }

  function establishLocalSession() {
    // Guest mode is the existing public demo; never write an account-shaped
    // identity or send a guest's email to the native host.
    return emptySession();
  }

  function mountStepNav(navEl, currentStep, opts) {
    if (!navEl) return;
    opts = opts || {};
    const cur = readLocal();
    const order = ["sign-in", "profile", "workspace"];
    const steps = [
      { key: "sign-in", label: opts.signLabel || "1 · Sign in", route: ROUTES.signin },
      { key: "profile", label: "2 · Profile", route: ROUTES.profile },
      { key: "workspace", label: "3 · Workspace", route: ROUTES.workspace },
    ];
    const curIdx = order.indexOf(currentStep);
    navEl.innerHTML = "";
    steps.forEach(function (s, i) {
      const active = s.key === currentStep;
      const done = curIdx > i;
      const canGo = canAccess(s.key, cur) && !active;
      let node;
      if (canGo) {
        node = document.createElement("a");
        node.href = s.route;
        node.className = "sa-po-step is-link" + (done ? " is-done" : "");
      } else {
        node = document.createElement("span");
        node.className = "sa-po-step" + (active ? " is-active" : "") + (done ? " is-done" : "");
      }
      node.textContent = s.label;
      navEl.appendChild(node);
    });
  }

  function currentPath() {
    if (typeof window === "undefined") return "/";
    return (window.location.pathname || "/") + (window.location.search || "");
  }

  function signInUrl(nextPath) {
    var next = nextPath || currentPath();
    var base = ROUTES.signin;
    if (
      !next ||
      next.indexOf("/auth/sign-in") === 0 ||
      next.indexOf("/auth/sign-up") === 0 ||
      next.indexOf("/auth/callback") === 0
    ) {
      return base;
    }
    return base + "?next=" + encodeURIComponent(next);
  }

  function redirectToSignin(nextPath) {
    if (typeof window === "undefined") return;
    var path = window.location.pathname || "";
    if (path.indexOf("/sign-in") !== -1 || path.indexOf("/signin") !== -1 || path.indexOf("/auth/callback") !== -1) {
      return;
    }
    window.location.replace(signInUrl(nextPath));
  }

  function bootTier2HeadGuard(step) {
    if (typeof window === "undefined") return;
    // The head executes before Auth is loaded. Do not redirect using cache;
    // DOMContentLoaded calls routeGuardAsync before rendering private data.
    if (document.documentElement) document.documentElement.dataset.saAuthPending = step;
  }

  function routeGuard(step) {
    const s = readLocal();
    if (canAccess(step, s)) return s;
    if (step === "workspace" && isSignedIn(s)) {
      window.location.replace(ROUTES.profile);
      return s;
    }
    redirectToSignin();
    return s;
  }

  async function routeGuardAsync(step) {
    let s = emptySession();
    if (global.SourceAPlatformAuth && global.SourceAPlatformAuth.hydratePlatformSession) {
      s = await global.SourceAPlatformAuth.hydratePlatformSession();
    }
    if (document.documentElement) delete document.documentElement.dataset.saAuthPending;
    if (canAccess(step, s)) return s;
    if (step === "workspace" && isSignedIn(s)) {
      window.location.replace(ROUTES.profile);
      return s;
    }
    redirectToSignin();
    return s;
  }

  async function forgeApi(body) {
    const base = "http://127.0.0.1:13029";
    // Public SourceA login does not authorize a native host or allow its
    // loopback capability to be fetched. Existing native app may operate
    // same-origin; remote browser handoff requires a paired host receipt.
    if (global.location.origin !== base || !isSignedIn(readLocal())) {
      throw new Error("Native host pairing required");
    }
    const health = await fetch(base + "/health", { cache: "no-store" });
    if (!health.ok) throw new Error("Forge Terminal not running on this Mac");
    const token = (await health.json()).forge_local_token || "";
    const res = await fetch(base + "/api/forge-terminal/v1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forge-Token": token,
      },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  async function syncToMac(session) {
    try {
      if (!isSignedIn(session)) return false;
      await forgeApi({ action: "platform_session_save", session: cleanProjection(session) });
      return true;
    } catch {
      return false;
    }
  }

  async function provisionOnMac(profile) {
    try {
      return await forgeApi({
        action: "provision_user_workspace",
        email: profile.email,
        name: profile.name,
        org: profile.org,
        project_name: profile.project_name,
        slug: profile.workspace_slug,
        profile: profile.profile || "startup",
      });
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  }

  async function pullFromMac() {
    try {
      const row = await forgeApi({ action: "platform_session_get" });
      if (row.session && row.session.workspace_path &&
          row.session.supabase_user_id === readLocal().supabase_user_id &&
          isSignedIn(readLocal())) {
        writeLocal(row.session);
      }
      return row;
    } catch {
      return null;
    }
  }

  async function signOut() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {
      /* quiet */
    }
    // The explicit sign-out page performs and verifies provider sign-out.
    // Do not redirect through a private page or claim success before it returns.
    if (typeof window !== "undefined") window.location.replace(ROUTES.signout);
  }

  function initials(name, email) {
    const n = String(name || email || "?").trim();
    const parts = n.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return n.slice(0, 2).toUpperCase();
  }

  global.SourceAPlatformSession = {
    VERSION: VERSION,
    SCHEMA: SCHEMA,
    STEPS: STEPS,
    ROUTES: ROUTES,
    read: readLocal,
    write: writeLocal,
    clear: clearLocal,
    isSignedIn: isSignedIn,
    canAccess: canAccess,
    signInUrl: signInUrl,
    currentPath: currentPath,
    routeGuard: routeGuard,
    routeGuardAsync: routeGuardAsync,
    bootTier2HeadGuard: bootTier2HeadGuard,
    stepIndex: stepIndex,
    syncToMac: syncToMac,
    provisionOnMac: provisionOnMac,
    pullFromMac: pullFromMac,
    forgeApi: forgeApi,
    signOut: signOut,
    initials: initials,
    establishLocalSession: establishLocalSession,
    mountStepNav: mountStepNav,
  };
})(typeof window !== "undefined" ? window : globalThis);
