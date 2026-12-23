(function () {
  const CDN_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
  let bridgeReady = false;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  async function ensureSupabaseReady() {
    if (!window.supabase) await loadScript(CDN_URL);
    if (!window.supabaseClient && typeof SUPABASE_URL !== "undefined") {
      window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
    return window.supabaseClient || null;
  }

  function showAuthError(error, action) {
    const message = (error && error.message) || "Please try again.";
    console.error(`[Supabase] ${action} failed`, error);
    alert(`${action} failed: ${message}`);
  }

  async function syncCloudState(authUserId, email) {
    const sb = await ensureSupabaseReady();
    if (!sb) throw new Error("Cloud authentication is not configured.");

    const { data: authData } = await sb.auth.getUser();
    const authUser = authData?.user;
    if (authUserId) {
      const { error: seenError } = await sb.from("profiles")
        .update({ last_seen_at: new Date().toISOString() }).eq("id", authUserId);
      if (seenError) console.warn("Could not update profile last-seen time", seenError);
    }

    const { data: profs, error: profileError } = await sb.from("profiles")
      .select("id, full_name, email, phone, role, assigned_role, last_seen_at")
      .order("last_seen_at", { ascending: false });
    if (profileError) console.warn("Could not load shared profiles; continuing with the signed-in account", profileError);

    if (Array.isArray(window.users)) {
      window.users.length = 0;
      (profs || []).forEach(p => window.users.push({
        id: p.id,
        name: p.full_name || p.email || "Member",
        email: (p.email || "").trim(),
        phone: p.phone || "",
        role: p.assigned_role || p.role || "Member",
        assignedRole: p.assigned_role || null,
        lastLogin: p.last_seen_at ? new Date(p.last_seen_at).toLocaleString() : "",
        fines: 0,
        savedPayment: { phone: p.phone || "", amount: "", tier: "100", week: "Week 1", paypalRef: "" }
      }));

      let me = window.users.find(u => (u.email || "").toLowerCase() === (email || "").toLowerCase());
      if (!me && authUser) {
        const meta = authUser.user_metadata || {};
        me = {
          id: authUser.id,
          name: meta.full_name || meta.name || email || authUser.email,
          email: email || authUser.email,
          phone: meta.phone || "",
          role: "Member",
          assignedRole: null,
          lastLogin: new Date().toLocaleString(),
          fines: 0,
          savedPayment: { phone: meta.phone || "", amount: "", tier: "100", week: "Week 1", paypalRef: "" }
        };
        window.users.push(me);
        // A schema/RLS problem should not strand a user after Supabase has authenticated them.
        const { error: upsertError } = await sb.from("profiles").upsert({
          id: authUser.id, full_name: me.name, email: me.email, phone: me.phone,
          role: "Member", last_seen_at: new Date().toISOString()
        }, { onConflict: "id" });
        if (upsertError) console.error("Could not save profile row; user can still enter this session", upsertError);
      }
      if (!me) throw new Error("Authentication succeeded but Supabase did not return the signed-in account.");
      if (typeof window.setAuthenticatedUser === "function") window.setAuthenticatedUser(me);
      else window.currentUser = me;
    }

    if (authUserId && Array.isArray(window.dms)) {
      const { data: msgRows, error: messagesError } = await sb.from("messages")
        .select("id, sender_id, recipient_id, body, created_at")
        .or(`sender_id.eq.${authUserId},recipient_id.eq.${authUserId}`)
        .order("created_at", { ascending: true });
      if (messagesError) console.warn("Could not load cloud messages", messagesError);
      if (msgRows) {
        window.dms.length = 0;
        msgRows.forEach(m => {
          const sender = window.users.find(u => u.id === m.sender_id);
          const recipient = window.users.find(u => u.id === m.recipient_id);
          window.dms.push({
            id: m.id,
            from: sender?.email || "",
            to: recipient?.email || "",
            fromId: m.sender_id,
            toId: m.recipient_id,
            text: m.body || "",
            time: new Date(m.created_at).toLocaleTimeString()
          });
        });
      }
    }
    if (typeof saveAll === "function") saveAll();
  }

  async function persistProfile(sb, user, details = {}) {
    const email = (details.email || user?.email || "").trim().toLowerCase();
    if (!user?.id || !email) throw new Error("Supabase did not return an account ID and email.");
    const meta = user.user_metadata || {};
    const profile = {
      id: user.id,
      full_name: (details.name || meta.full_name || meta.name || email).trim(),
      email,
      phone: details.phone || meta.phone || "",
      role: "Member",
      last_seen_at: new Date().toISOString()
    };
    const { error } = await sb.from("profiles").upsert(profile, { onConflict: "id" });
    if (error) throw error;
    return profile;
  }

  async function saveProfileChanges(user) {
    const sb = await ensureSupabaseReady();
    if (!sb || !user || !user.id) return;
    const { error } = await sb.from("profiles").update({
      assigned_role: user.assignedRole || null,
      role: user.role || "Member"
    }).eq("id", user.id);
    if (error) throw error;
  }

  async function saveProgress(items) {
    const sb = await ensureSupabaseReady();
    if (!sb) return;
    const { error } = await sb.from("site_progress").upsert(items.map(item => ({
      id: item.id, label: item.label, done: !!item.done, updated_at: new Date().toISOString()
    })), { onConflict: "id" });
    if (error) throw error;
  }

  async function loadProgress() {
    const sb = await ensureSupabaseReady();
    if (!sb) return;
    const { data, error } = await sb.from("site_progress").select("id, label, done");
    if (error) {
      // Keep the browser defaults available when the shared progress table is not set up yet.
      if (error.code !== "42P01") console.warn("Could not load shared site progress", error);
      return;
    }
    if (data && data.length && Array.isArray(window.siteProgress)) {
      window.siteProgress.splice(0, window.siteProgress.length, ...data);
      if (typeof saveAll === "function") saveAll();
    }
  }

  window.saveCloudProfileChanges = saveProfileChanges;
  window.saveCloudProgress = saveProgress;
  window.loadCloudProgress = loadProgress;

  window.addEventListener("DOMContentLoaded", async () => {
    let sb;
    try { sb = await ensureSupabaseReady(); }
    catch (error) { console.error("[Supabase] Could not load client", error); alert("Login is unavailable because the Supabase client could not load. Check your internet connection and redeploy the site."); return; }
    if (!sb) { alert("Login is unavailable because the Supabase client is not configured. Check supabase-client.js and redeploy the site."); return; }
    if (bridgeReady) return;
    bridgeReady = true;

    const loginForm = document.getElementById("login-form");
    if (loginForm) loginForm.addEventListener("submit", async e => {
      e.preventDefault(); e.stopImmediatePropagation();
      const email = document.getElementById("login-email").value.trim().toLowerCase();
      const password = document.getElementById("login-pass").value;
      const button = loginForm.querySelector('button[type="submit"]');
      if (button) { button.disabled = true; button.textContent = "Logging in…"; }
      try {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await syncCloudState(data.user.id, email);
      } catch (loginError) {
        showAuthError(loginError, "Login");
        if (button) { button.disabled = false; button.textContent = "Login"; }
        return;
      }
      try {
        if (typeof initApp === "function") initApp();
      } catch (pageError) {
        console.error("[App] Login succeeded but page rendering failed", pageError);
        showAuthError(pageError, "Opening the page");
      }
      finally { if (button) { button.disabled = false; button.textContent = "Login"; } }
    }, true);

    const signupForm = document.getElementById("signup-form");
    if (signupForm) signupForm.addEventListener("submit", async e => {
      e.preventDefault(); e.stopImmediatePropagation();
      const name = document.getElementById("signup-name").value.trim();
      const email = document.getElementById("signup-email").value.trim().toLowerCase();
      const phone = document.getElementById("signup-phone").value.trim();
      const password = document.getElementById("signup-pass").value;
      const confirmPassword = document.getElementById("signup-confirm-pass").value;
      if (password !== confirmPassword) return alert("Passwords do not match.");
      const button = signupForm.querySelector('button[type="submit"]');
      if (button) { button.disabled = true; button.textContent = "Creating account…"; }
      try {
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: name, phone } } });
        if (error) throw error;
        if (!data.user || !data.session) {
          alert("Your account was created. Supabase email confirmation is enabled, so confirm the email once, or ask the project admin to disable Confirm email in Supabase Authentication settings.");
          return;
        }
        await persistProfile(sb, data.user, { name, email, phone });
        await syncCloudState(data.user.id, email);
        if (typeof initApp === "function") initApp();
      } catch (signupError) { showAuthError(signupError, "Sign up"); }
      finally { if (button) { button.disabled = false; button.textContent = "Sign Up"; } }
    }, true);

    // Load shared progress after auth handlers are live; a slow/missing table must
    // never delay login or let the local-only form handler take over.
    loadProgress().catch(error => console.warn("Could not load shared progress", error));

    const googleButton = document.getElementById("google-login");
    if (googleButton) googleButton.addEventListener("click", async () => {
      googleButton.disabled = true;
      googleButton.textContent = "Opening Google…";
      try {
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error } = await sb.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo }
        });
        if (error) throw error;
      } catch (error) {
        const details = error?.message || "Unknown error";
        showAuthError(new Error(`${details}. Check that Google is enabled in Supabase Auth and that ${window.location.origin} is listed in the allowed redirect URLs.`), "Google login");
        googleButton.disabled = false;
        googleButton.textContent = "Continue with Google";
      }
    });

    // Restore OAuth sessions and create the app profile on first Google login.
    const { data: sessionData } = await sb.auth.getSession();
    const activeUser = sessionData?.session?.user;
    if (activeUser) {
      const email = (activeUser.email || "").toLowerCase();
      try {
        await persistProfile(sb, activeUser);
        await syncCloudState(activeUser.id, email);
        if (typeof initApp === "function") initApp();
      } catch (error) { showAuthError(error, "Loading your account"); }
    }

    sb.channel("osc-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, async () => {
        const { data: { user } } = await sb.auth.getUser();
        if (!user) return;
        try { await syncCloudState(user.id, window.currentUser?.email); } catch (error) { console.warn("Profile refresh failed", error); }
        if (typeof renderChats === "function") renderChats();
        if (typeof isTreasurerUs === "function" && isTreasurerUs(window.currentUser) && typeof renderTreasurerPage === "function") renderTreasurerPage();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "site_progress" }, async () => {
        if (typeof loadCloudProgress === "function") await loadCloudProgress();
        if (typeof renderTreasurerPage === "function") renderTreasurerPage();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, async () => {
        const { data: { user } } = await sb.auth.getUser();
        if (!user) return;
        try { await syncCloudState(user.id, window.currentUser?.email); } catch (error) { console.warn("Message refresh failed", error); }
        if (typeof renderChats === "function") renderChats();
      }).subscribe();
  });
})();
