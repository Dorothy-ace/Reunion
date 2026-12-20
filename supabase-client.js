const SUPABASE_URL = "https://selokppdlnokeeashzxp.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_18dLGSJyVkmq7BxTCYprhA_ZlHg_3Ix";

window.supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY
);
if (!document.querySelector('script[src="supabase-client.js"]')) {
  ["supabase-client.js", "supabase-bridge.js"].forEach((file) => {
    const tag = document.createElement("script");
    tag.src = file;
    tag.async = false;
    document.head.appendChild(tag);
  });
}
