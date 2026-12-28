/**
 * SourceA Platform auth — Supabase (Google · GitHub · email · magic link).
 * Public config: /sourcea/data/sourcea-platform-auth-config-v1.json
 */
(function (global) {
  "use strict";

  const AUTH_VERSION = "1.6.0";
  const CONFIG_URL = "/sourcea/data/sourcea-platform-auth-config-v1.json";
  const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
  const DEFAULT_VENTURE = "sourcea";

  let config = null;
  let client = null;
  let verifiedUserId = null;
  let callbackAttempt = null;
  let recoveryUserId = null;
  let authListenerInstalled = false;
  let sessionEpoch = 0;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function hasVerifiedSession(id) {
    return !recoveryUserId && typeof id === "string" && verifiedUserId === id;
  }

  function invalidateIdentity() {
    verifiedUserId = null;
    recoveryUserId = null;
    sessionEpoch += 1;
  }

  function $(id) {
    return document.getElementById(id);
  }

  function showStatus(el, text, kind) {
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
    el.classList.toggle("is-error", kind === "error");
    el.classList.toggle("is-ok", kind === "ok");
  }

  function friendlyAuthError(err) {
    const msg = String((err && (err.message || err.error_description || err.msg)) || err || "");
    if (/redirect_uri|redirect url/i.test(msg)) {
      return "OAuth redirect mismatch — add this page URL in Supabase → Authentication → URL configuration.";
    }
    if (/provider is not enabled/i.test(msg)) {
      return "That sign-in provider is not enabled yet in Supabase → Authentication → Providers.";
    }
    if (/invalid login credentials/i.test(msg)) {
      return "Email or password is wrong — try again or use Google/GitHub.";
    }
    if (/email not confirmed/i.test(msg)) {
      return "Confirm your email first — check your inbox, then sign in.";
    }
    if (/session|expired|invalid grant|code verifier/i.test(msg)) {
      return "This sign-in or recovery link is no longer valid. Start again from sign in.";
    }
    if (/rate limit|too many requests/i.test(msg)) return "Too many attempts. Please wait and try again.";
    if (/wiring up|not configured/i.test(msg)) return "Account sign-in is not configured. You can use the public demo.";
    return "Account request could not be completed. Please try again.";
  }

  function ventureClaim() {
    const body = document.body;
    if (body && body.dataset && body.dataset.saVenture) return body.dataset.saVenture;
    return (config && config.venture) || DEFAULT_VENTURE;
  }

  function callbackUrl() {
    return global.location.origin + "/auth/callback";
  }

  function redirectUrl() {
    const path = global.location.pathname || "";
    if (path.indexOf("/auth/callback") !== -1) return callbackUrl();
    if (path.indexOf("/signup") !== -1 || path.indexOf("/sign-up") !== -1) {
      return global.location.origin + (path.indexOf("/auth/") === 0 ? path : "/auth/sign-up");
    }
    if (path.indexOf("/signin") !== -1 || path.indexOf("/sign-in") !== -1) {
      return global.location.origin + (path.indexOf("/auth/") === 0 ? path : "/auth/sign-in");
    }
    const fallback =
      (config && config.callback_path) ||
      "/auth/callback";
    return global.location.origin + fallback;
  }

  function sessionFromUser(user) {
    const meta = user.user_metadata || {};
    const name =
      meta.full_name ||
      meta.name ||
      (meta.given_name && meta.family_name ? meta.given_name + " " + meta.family_name : "") ||
      (user.email ? user.email.split("@")[0] : "Founder");
    return {
      email: user.email || "",
      name: name,
      signed_in_at: new Date().toISOString(),
      auth_provider: (user.app_metadata && user.app_metadata.provider) || "email",
      supabase_user_id: user.id,
      step: "profile",
    };
  }

  function applyUserToSession(user) {
    const S = global.SourceAPlatformSession;
    if (!S || !user) return S ? S.read() : {};
    if (!hasVerifiedSession(user.id)) return S.read();
    const prior = S.read();
    // Never merge another account's locally cached workspace/preferences.
    if (prior.supabase_user_id !== user.id) S.clear();
    return S.write(sessionFromUser(user));
  }

  function routeAfterSignIn(merged) {
    const S = global.SourceAPlatformSession;
    if (!S) return;
    const params = new URLSearchParams(global.location.search || "");
    const next = params.get("next");
    let pending = null;
    try {
      pending = sessionStorage.getItem("sourcea-auth-next-v1");
      sessionStorage.removeItem("sourcea-auth-next-v1");
    } catch (_) {}
    const safeNext = validatedNext(next) || validatedNext(pending);
    if (safeNext) {
      global.location.href = safeNext;
      return;
    }
    const R = S.ROUTES;
    if (merged.project_name) {
      global.location.href = R.workspace;
      return;
    }
    global.location.href = R.profile;
  }

  function validatedNext(next) {
    if (!next || !next.startsWith("/") || next.startsWith("//") ||
        /[\\\u0000-\u001f\u007f]/.test(next)) return null;
    try {
      const target = new URL(next, global.location.origin);
      if (target.origin !== global.location.origin || /^\/auth(?:\/|$)/.test(target.pathname)
          || /\/forge\/terminal\/(?:sign-?in|sign-?up)(?:\/|$)/.test(target.pathname)) return null;
      return target.pathname + target.search + target.hash;
    } catch (_) { return null; }
  }

  async function verifiedUser(sb) {
    const epoch = sessionEpoch;
    const row = await sb.auth.getUser();
    const user = row && !row.error && row.data && row.data.user;
    if (epoch !== sessionEpoch) return null;
    if (!user || user.is_anonymous === true ||
        !UUID.test(user.id || "") || typeof user.email !== "string" || !user.email) {
      verifiedUserId = null;
      return null;
    }
    return user;
  }

  async function verifyAccount() {
    const sb = await getClient();
    const user = await verifiedUser(sb);
    if (!user || recoveryUserId) return null;
    verifiedUserId = user.id;
    return applyUserToSession(user);
  }

  async function afterAuth() {
    const merged = await verifyAccount();
    if (!merged) throw new Error("Account session not verified");
    routeAfterSignIn(merged);
  }

  function clearAuthParamsFromUrl() {
    const url = new URL(global.location.href);
    // The callback can contain credentials; remove the complete query/hash.
    // Do not carry an attacker-selected parameter into the app or model.
    global.history.replaceState(null, "", url.pathname);
  }

  function parseUrlAuthError() {
    const params = new URLSearchParams(global.location.search || "");
    const hash = global.location.hash || "";
    const err =
      params.get("error_description") ||
      params.get("error") ||
      (hash.match(/error_description=([^&]+)/) || [])[1];
    if (!err) return "";
    try {
      return decodeURIComponent(String(err).replace(/\+/g, " "));
    } catch (_) {
      return String(err);
    }
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (global.supabase && global.supabase.createClient) {
        resolve();
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = function () {
        resolve();
      };
      s.onerror = function () {
        reject(new Error("Failed to load Supabase client"));
      };
      document.head.appendChild(s);
    });
  }

  async function loadConfig() {
    if (config) return config;
    const res = await fetch(CONFIG_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("Auth config missing");
    config = await res.json();
    return config;
  }

  async function getClient() {
    if (client) return client;
    const cfg = await loadConfig();
    if (!cfg.configured || !cfg.supabase_url || !cfg.supabase_anon_key) {
      throw new Error("Sign-in is not configured yet — try the public demo or Start your Forge project.");
    }
    await loadScript(SUPABASE_CDN);
    if (!global.supabase || !global.supabase.createClient) {
      throw new Error("Supabase client unavailable");
    }
    client = global.supabase.createClient(cfg.supabase_url, cfg.supabase_anon_key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Exchange only on the canonical callback. Auto consumption and
        // explicit exchange together can spend a one-time PKCE code twice.
        detectSessionInUrl: false,
        flowType: "pkce",
      },
    });
    return client;
  }

  async function consumeOAuthCallback(sb) {
    if (callbackAttempt) return callbackAttempt;
    callbackAttempt = (async function () {
      const params = new URLSearchParams(global.location.search || "");
      const code = params.get("code");
      const urlErr = parseUrlAuthError();
      if (urlErr || !code || params.getAll("code").length !== 1 ||
          (global.location.hash || "").includes("access_token")) {
        clearAuthParamsFromUrl();
        throw new Error("Invalid or expired callback session");
      }
      let recoveryEvent = false;
      // The provider SDK emits PASSWORD_RECOVERY when the issued PKCE flow
      // was a recovery. A user-controlled URL flag is never sufficient.
      const watch = sb.auth.onAuthStateChange(function (event) {
        if (event === "PASSWORD_RECOVERY") recoveryEvent = true;
      });
      try {
        const row = await sb.auth.exchangeCodeForSession(code);
        if (row.error || !row.data || !row.data.session || !row.data.session.user) {
          throw new Error("Invalid or expired callback session");
        }
        return { userId: row.data.session.user.id, recovery: recoveryEvent || row.data.redirectType === "recovery" };
      } finally {
        clearAuthParamsFromUrl();
        if (watch && watch.data && watch.data.subscription) watch.data.subscription.unsubscribe();
      }
    })();
    return callbackAttempt;
  }

  async function hydratePlatformSession() {
    const S = global.SourceAPlatformSession;
    if (!S) return {};
    if (recoveryUserId) return { schema: S.SCHEMA, step: "sign-in" };
    // Always revalidate the provider account. Browser profile JSON is not
    // session proof, even if it has a plausible email, UUID and timestamp.
    try {
      const merged = await verifyAccount();
      if (merged) return merged;
    } catch (_) {}
    invalidateIdentity();
    S.clear();
    return S.read();
  }

  function wireAuthStateListener() {
    getClient().then(function (sb) {
      if (authListenerInstalled) return;
      authListenerInstalled = true;
      sb.auth.onAuthStateChange(function (event) {
        // No redirects, model calls, or native writes from unverified SDK events.
        // The next action/route performs getUser() over the provider session.
        if (event === "SIGNED_OUT") {
          invalidateIdentity();
          const S = global.SourceAPlatformSession;
          if (S) S.clear();
        }
      });
    }).catch(function () {});
  }

  async function signOutSupabase() {
    invalidateIdentity();
    const S = global.SourceAPlatformSession;
    if (S) S.clear();
    try {
      const sb = await getClient();
      const row = await sb.auth.signOut({ scope: "local" });
      if (row.error) throw row.error;
      return true;
    } catch (_) {
      return false;
    }
  }

  async function handleOAuthReturn() {
    const merged = await hydratePlatformSession();
    const S = global.SourceAPlatformSession;
    if (S && S.isSignedIn(merged)) routeAfterSignIn(merged);
  }

  async function signInWithPassword(email, password) {
    const sb = await getClient();
    const row = await sb.auth.signInWithPassword({ email: email, password: password });
    if (row.error) throw row.error;
    if (!row.data || !row.data.user) throw new Error("Sign in failed");
    await afterAuth();
  }

  function rememberNext() {
    const next = validatedNext(new URLSearchParams(global.location.search || "").get("next"));
    try {
      sessionStorage.removeItem("sourcea-auth-next-v1");
      if (next) sessionStorage.setItem("sourcea-auth-next-v1", next);
    } catch (_) {}
  }

  async function signInWithMagicLink(email) {
    rememberNext();
    const sb = await getClient();
    const row = await sb.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: callbackUrl(), shouldCreateUser: false },
    });
    if (row.error) throw row.error;
    return { sent: true };
  }

  async function sendPasswordReset(email) {
    try { sessionStorage.removeItem("sourcea-auth-next-v1"); } catch (_) {}
    const sb = await getClient();
    const row = await sb.auth.resetPasswordForEmail(email, { redirectTo: callbackUrl() });
    if (row.error) throw row.error;
    return { sent: true };
  }

  async function signUpWithPassword(email, password, name) {
    const sb = await getClient();
    const venture = ventureClaim();
    const row = await sb.auth.signUp({
      email: email,
      password: password,
      options: {
        data: { full_name: name, name: name, venture: venture },
        emailRedirectTo: callbackUrl(),
      },
    });
    if (row.error) throw row.error;
    if (row.data && row.data.user && row.data.session) {
      await afterAuth();
      return;
    }
    return { needsEmailConfirm: true };
  }

  async function signInWithOAuth(provider) {
    rememberNext();
    const cfg = await loadConfig();
    if (!["google", "github"].includes(provider) ||
        !Array.isArray(cfg.oauth_providers) || !cfg.oauth_providers.includes(provider)) {
      throw new Error("Provider is not enabled");
    }
    const sb = await getClient();
    const row = await sb.auth.signInWithOAuth({
      provider: provider,
      options: {
        redirectTo: callbackUrl(),
        skipBrowserRedirect: false,
        queryParams: { venture: ventureClaim() },
      },
    });
    if (row.error) throw row.error;
  }

  function paintSupabaseUI(cfg) {
    const banner = $("sa-po-supabase-banner");
    const oauth = $("sa-po-supabase-oauth");
    const divider = $("sa-po-email-divider");
    const form = $("sa-po-signin-form") || $("sa-po-signup-form");
    const providers = (cfg && cfg.oauth_providers) || ["google", "github"];
    const google = $("sa-po-google");
    const github = $("sa-po-github");
    if (google) google.hidden = providers.indexOf("google") === -1;
    if (github) github.hidden = providers.indexOf("github") === -1;

    if (cfg && cfg.configured) {
      if (banner) {
        banner.hidden = false;
        banner.classList.remove("is-off");
        const text = $("sa-po-supabase-banner-text");
        if (text) {
          text.innerHTML =
            "<strong>Supabase auth</strong> — Google, GitHub, email, or magic link";
        }
      }
      return;
    }
    if (banner) {
      banner.hidden = false;
      banner.classList.add("is-off");
      const text = $("sa-po-supabase-banner-text");
      if (text) {
        text.innerHTML =
          "<strong>Supabase auth</strong> is wiring up — use Start your Forge project below or the public demo.";
      }
    }
    if (oauth) oauth.hidden = true;
    if (divider) divider.hidden = true;
    if (form) form.hidden = true;
  }

  function bindLocalForgeStart() {
    const btn = $("sa-ft-local-start");
    if (!btn) return;
    btn.addEventListener("click", function () {
      // No email/password or private workspace enrollment in guest mode.
      global.location.href = "/sourcea/forge/terminal";
    });
  }

  function bindMagicLinkAndReset() {
    const status = $("sa-po-auth-status");
    const magicBtn = $("sa-po-magic-link");
    const resetBtn = $("sa-po-forgot-password");
    if (magicBtn) {
      magicBtn.addEventListener("click", function (ev) {
        ev.preventDefault();
        const email = ($("sa-po-email") || {}).value.trim();
        if (!email) {
          showStatus(status, "Enter your email above first.", "error");
          return;
        }
        showStatus(status, "Sending magic link…", "ok");
        signInWithMagicLink(email)
          .then(function () {
            showStatus(status, "If this email has an account, check its inbox and open the sign-in link in this browser.", "ok");
          })
          .catch(function (e) {
            showStatus(status, friendlyAuthError(e), "error");
          });
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", function (ev) {
        ev.preventDefault();
        const email = ($("sa-po-email") || {}).value.trim();
        if (!email) {
          showStatus(status, "Enter your email above first.", "error");
          return;
        }
        showStatus(status, "Sending reset link…", "ok");
        sendPasswordReset(email)
          .then(function () {
            showStatus(status, "If an account exists, check its inbox for a recovery link. Open it in this browser.", "ok");
          })
          .catch(function (e) {
            showStatus(status, friendlyAuthError(e), "error");
          });
      });
    }
  }

  function bindSignIn() {
    const status = $("sa-po-auth-status");
    const form = $("sa-po-signin-form");
    const google = $("sa-po-google");
    const github = $("sa-po-github");

    loadConfig()
      .then(function (cfg) {
        paintSupabaseUI(cfg);
        const urlErr = parseUrlAuthError();
        if (urlErr) showStatus(status, friendlyAuthError(urlErr), "error");
        if (!cfg.configured) {
          showStatus(
            status,
            "Password & OAuth sign-in is wiring up — use Start your Forge project below or the public demo.",
            "error",
          );
          if (google) google.disabled = true;
          if (github) github.disabled = true;
          return;
        }
        wireAuthStateListener();
        return handleOAuthReturn();
      })
      .catch(function (e) {
        showStatus(status, friendlyAuthError(e), "error");
      });

    if (google) {
      google.addEventListener("click", function () {
        showStatus(status, "Redirecting to Google…", "ok");
        signInWithOAuth("google").catch(function (e) {
          showStatus(status, friendlyAuthError(e), "error");
        });
      });
    }
    if (github) {
      github.addEventListener("click", function () {
        showStatus(status, "Redirecting to GitHub…", "ok");
        signInWithOAuth("github").catch(function (e) {
          showStatus(status, friendlyAuthError(e), "error");
        });
      });
    }

    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        const email = ($("sa-po-email") || {}).value.trim();
        const passwordInput = $("sa-po-password");
        const password = (passwordInput || {}).value || "";
        if (!email || !password) return;
        // Browser password manager can offer to remember the password.
        // Do not put the value in status, local storage, or workspace state.
        showStatus(status, "Signing in…", "ok");
        signInWithPassword(email, password).catch(function (e) {
          showStatus(status, friendlyAuthError(e), "error");
        }).finally(function () { if (passwordInput) passwordInput.value = ""; });
      });
    }
    bindMagicLinkAndReset();
  }

  function bindSignUp() {
    const status = $("sa-po-auth-status");
    const form = $("sa-po-signup-form");
    const google = $("sa-po-google");
    const github = $("sa-po-github");

    loadConfig()
      .then(function (cfg) {
        paintSupabaseUI(cfg);
        const urlErr = parseUrlAuthError();
        if (urlErr) showStatus(status, friendlyAuthError(urlErr), "error");
        if (!cfg.configured) {
          showStatus(
            status,
            "Supabase account creation is wiring up — try the public demo or start from sign in.",
            "error",
          );
          if (google) google.disabled = true;
          if (github) github.disabled = true;
          return;
        }
        wireAuthStateListener();
        return handleOAuthReturn();
      })
      .catch(function (e) {
        showStatus(status, friendlyAuthError(e), "error");
      });

    if (google) {
      google.addEventListener("click", function () {
        showStatus(status, "Redirecting to Google…", "ok");
        signInWithOAuth("google").catch(function (e) {
          showStatus(status, friendlyAuthError(e), "error");
        });
      });
    }
    if (github) {
      github.addEventListener("click", function () {
        showStatus(status, "Redirecting to GitHub…", "ok");
        signInWithOAuth("github").catch(function (e) {
          showStatus(status, friendlyAuthError(e), "error");
        });
      });
    }

    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        const name = ($("sa-po-name") || {}).value.trim();
        const email = ($("sa-po-email") || {}).value.trim();
        const password = ($("sa-po-password") || {}).value || "";
        const confirm = ($("sa-po-password-confirm") || {}).value || "";
        if (!name || !email || !password) return;
        if (password.length < 8) {
          showStatus(status, "Password must be at least 8 characters.", "error");
          return;
        }
        if (password !== confirm) {
          showStatus(status, "Passwords do not match.", "error");
          return;
        }
        showStatus(status, "Creating your account…", "ok");
        signUpWithPassword(email, password, name)
          .then(function (row) {
            if (row && row.needsEmailConfirm) {
              showStatus(
                status,
                "Check your email to confirm your account — then sign in.",
                "ok",
              );
              return;
            }
          })
          .catch(function (e) {
            showStatus(status, friendlyAuthError(e), "error");
          }).finally(function () {
            if ($("sa-po-password")) $("sa-po-password").value = "";
            if ($("sa-po-password-confirm")) $("sa-po-password-confirm").value = "";
          });
      });
    }
  }

  async function bootSignUpPage() {
    const S = global.SourceAPlatformSession;
    const merged = await hydratePlatformSession();
    if (S && S.isSignedIn(merged)) {
      routeAfterSignIn(merged);
      return;
    }
    bindSignUp();
  }

  async function bootSignInPage() {
    const S = global.SourceAPlatformSession;
    const merged = await hydratePlatformSession();
    if (S && S.isSignedIn(merged)) {
      routeAfterSignIn(merged);
      return;
    }
    bindSignIn();
    bindLocalForgeStart();
  }

  async function bootCallbackPage() {
    const status = $("sa-auth-callback-status");
    const form = $("sa-auth-recovery-form");
    try {
      const sb = await getClient();
      const callback = await consumeOAuthCallback(sb);
      const user = await verifiedUser(sb);
      if (!user || user.id !== callback.userId) throw new Error("Account session not verified");
      if (callback.recovery) {
        recoveryUserId = user.id;
        verifiedUserId = null;
        const S = global.SourceAPlatformSession;
        if (S) S.clear();
        if (!form) throw new Error("Recovery form unavailable");
        showStatus(status, "Choose a new password. Your recovery session is verified.", "ok");
        form.hidden = false;
        let busy = false;
        form.addEventListener("submit", async function (event) {
          event.preventDefault();
          if (busy || !recoveryUserId) return;
          const password = $("sa-auth-new-password"), confirmation = $("sa-auth-confirm-password");
          if (!password || !confirmation || password.value.length < 8 || password.value !== confirmation.value) {
            showStatus(status, "Enter matching passwords with at least 8 characters.", "error");
            return;
          }
          const nextPassword = password.value;
          busy = true;
          try {
            const verified = await verifiedUser(sb);
            if (!verified || verified.id !== recoveryUserId) throw new Error("Recovery session expired");
            const row = await sb.auth.updateUser({ password: nextPassword });
            if (row.error) throw row.error;
            form.hidden = true;
            if (!(await signOutSupabase())) {
              showStatus(status, "Password updated. Sign out of this browser before continuing.", "error");
              return;
            }
            showStatus(status, "Password updated. Sign in with your new password.", "ok");
            global.location.replace("/auth/sign-in");
          } catch (e) {
            showStatus(status, friendlyAuthError(e), "error");
          } finally {
            password.value = ""; confirmation.value = ""; busy = false;
          }
        });
        return;
      }
      verifiedUserId = user.id;
      routeAfterSignIn(applyUserToSession(user));
    } catch (e) {
      invalidateIdentity();
      if (global.SourceAPlatformSession) global.SourceAPlatformSession.clear();
      if (form) form.hidden = true;
      showStatus(status, friendlyAuthError(e), "error");
    }
  }

  global.SourceAPlatformAuth = {
    VERSION: AUTH_VERSION,
    loadConfig: loadConfig,
    getClient: getClient,
    bindSignIn: bindSignIn,
    bindSignUp: bindSignUp,
    afterAuth: afterAuth,
    hydratePlatformSession: hydratePlatformSession,
    hasVerifiedSession: hasVerifiedSession,
    verifyAccount: verifyAccount,
    signOutSupabase: signOutSupabase,
    bootSignInPage: bootSignInPage,
    bootSignUpPage: bootSignUpPage,
    bootCallbackPage: bootCallbackPage,
    friendlyAuthError: friendlyAuthError,
    callbackUrl: callbackUrl,
    ventureClaim: ventureClaim,
  };
})(typeof window !== "undefined" ? window : globalThis);
