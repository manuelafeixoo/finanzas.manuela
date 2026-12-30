# finanzas.manuela — Contabilidad Mensual del Hogar

Aplicación web privada con **React + Vite + Tailwind CSS + Supabase** (Auth + RLS + Realtime), desplegada en **GitHub Pages**:
`https://manuelafeixoo.github.io/finanzas.manuela/`

## Configuración rápida
- **Supabase Project:** `finanzas-manuela` (`https://bkodvgeabachqfupszzl.supabase.co`)
- **Household ID:** `hogar-principal`
- **GitHub Pages Source:** Settings → Pages → Build and deployment → **GitHub Actions**
- **Secrets (opcionales si ya están en `src/lib/supabase.js`):**
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
  - `VITE_HOUSEHOLD_ID` (`hogar-principal`) 
