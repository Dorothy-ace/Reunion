(() => {
  const url = "https://selokppdlnokeeashzxp.supabase.co";
  const key = "sb_publishable_18dLGSJyVkmq7BxTCYprhA_ZlHg_3Ix";

  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    console.error("[Supabase] CDN did not load window.supabase");
    return;
  }

  window.supabaseClient = window.supabase.createClient(url, key);
  console.log("[Supabase] Ready:", !!window.supabaseClient);
})();
