import { createClient } from '@supabase/supabase-js';

const ENV_SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const ENV_SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const FALLBACK_SUPABASE_URL = 'https://bkodvgeabachqfupszzl.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY = 'sb_publishable_wrlsmG6sBx1cXyR5BXk8jw_opWvkZO-';

const supabaseUrl = (ENV_SUPABASE_URL || FALLBACK_SUPABASE_URL).trim();
const supabaseAnonKey = (ENV_SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY).trim();

export const HOUSEHOLD_ID = (
  import.meta.env.VITE_HOUSEHOLD_ID || 'hogar-principal'
).trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;