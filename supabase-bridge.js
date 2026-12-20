(function () {
  const CDN_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";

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
    return window.supabaseClient;
  }

  async function syncCloudState(authUserId, email, password = "") {
    const sb = await ensureSupabaseReady();
    if (!sb) return;

    if (authUserId) {
      await sb.from("profiles")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("id", authUserId);
    }

    const { data: profs } = await sb.from("profiles")
      .select("id, full_name, email, phone, role, assigned_role, last_seen_at")
      .order("last_seen_at", { ascending: false });

    if (profs && Array.isArray(window.users)) {
      window.users.length = 0;
      profs.forEach(p => {
        window.users.push({
          id: p.id,
          name: p.full_name,
          email: p.email,
          phone: p.phone || "",
          role: p.assigned_role || p.role || "Member",
          assignedRole: p.assigned_role || null,
          lastLogin: p.last_seen_at ? new Date(p.last_seen_at).toLocaleString() : "",
          fines: 0,
          savedPayment: { phone: p.phone || "", amount: "", tier: "100", week: "Week 1", paypalRef: "" }
        });
      });

      const me = window.users.find(u => u.email.toLowerCase() === (email || "").toLowerCase());
      if (me) {
        window.currentUser = me;
        if (typeof saveLoginCredential === "function") {
          saveLoginCredential(me.email, password, me.name);
        }
      }
    }

    if (authUserId && Array.isArray(window.dms)) {
      const { data: msgRows } = await sb.from("messages")
        .select("id, sender_id, recipient_id, body, created_at")
        .or(`sender_id.eq.${authUserId},recipient_id.eq.${authUserId}`)
        .order("created_at", { ascending: true });

      if (msgRows) {
        window.dms.length = 0;
        msgRows.forEach(m => {
          window.dms.push({
            id: m.id,
            fromId: m.sender_id,
            toId: m.recipient_id,
            text: m.body,
            time: new Date(m.created_at).toLocaleTimeString()
          });
        });
      }
    }

    if (typeof saveAll === "function") saveAll();
  }

  window.addEventListener("DOMContentLoaded", async () => {
    const sb = await ensureSupabaseReady();
    if (!sb) return;

    // Intercept login & signup forms in capture phase so local-only handlers don't block cloud auth
    const loginForm = document.getElementById("login-form");
    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        const email = document.getElementById("login-email").value.trim().toLowerCase();
        const pass = document.getElementById("login-pass").value;
        const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
        if (error) return alert(error.message);
        await syncCloudState(data.user.id, email, pass);
        if (typeof initApp === "function") initApp();
      }, true);
    }

    const signupForm = document.getElementById("signup-form");
    if (signupForm) {
      signupForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        const name = document.getElementById("signup-name").value.trim();
        const email = document.getElementById("signup-email").value.trim().toLowerCase();
        const phone = document.getElementById("signup-phone").value.trim();
        const pass = document.getElementById("signup-pass").value;
        const confirmPass = document.getElementById("signup-confirm-pass").value;
        if (pass !== confirmPass) return alert("Passwords do not match.");

        const { data, error } = await sb.auth.signUp({
          email,
          password: pass,
          options: { data: { full_name: name, phone } }
        });
        if (error) return alert(error.message);
        if (data.user) {
          await sb.from("profiles").upsert({
            id: data.user.id,
            full_name: name,
            email,
            phone,
            role: "Member",
            last_seen_at: new Date().toISOString()
          });
          await syncCloudState(data.user.id, email, pass);
          if (typeof initApp === "function") initApp();
        } else {
          alert("Check your email to confirm your account, then log in.");
        }
      }, true);
    }

    // Subscribe to live member & DM updates
    sb.channel("osc-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, async () => {
        const { data: { user } } = await sb.auth.getUser();
        await syncCloudState(user?.id, window.currentUser?.email);
        if (typeof renderChats === "function") renderChats();
        if (typeof isTreasurerUs === "function" && isTreasurerUs(window.currentUser) && typeof renderTreasurerPage === "function") {
          renderTreasurerPage();
        }
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, async () => {
        const { data: { user } } = await sb.auth.getUser();
        await syncCloudState(user?.id, window.currentUser?.email);
        if (typeof renderChats === "function") renderChats();
      })
      .subscribe();
  });
})();
