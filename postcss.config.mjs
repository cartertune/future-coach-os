// Tailwind v4 uses the dedicated PostCSS plugin entry point.
// Do NOT use the old `tailwindcss` postcss plugin — it is v3 and silently no-ops in v4.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
