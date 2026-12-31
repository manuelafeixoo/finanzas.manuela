import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL =
  import.meta.env?.VITE_SUPABASE_URL || 'https://bkodvgeabachqfupszzl.supabase.co';

const SUPABASE_ANON_KEY =
  import.meta.env?.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_wrlsmG6sBx1cXyR5BXk8jw_opWvkZO-';

export const HOUSEHOLD_ID =
  import.meta.env?.VITE_HOUSEHOLD_ID || 'hogar-principal';

export const hasSupabaseConfig = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = hasSupabaseConfig
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;