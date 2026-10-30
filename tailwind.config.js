/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/renderer/index.html',
    './src/renderer/overlay.html',
    './src/renderer/region.html',
    './src/renderer/src/**/*.{js,ts,jsx,tsx}'
  ],
  theme: {
    extend: {
      colors: {
        app: {
          bg: '#f5f5f7',
          surface: '#ffffff',
          border: '#e2e2e7',
          text: '#1b1b1f',
          muted: '#6b6b76'
        }
      }
    }
  },
  plugins: []
}
