/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/index.html', './src/renderer/overlay.html', './src/renderer/region.html', './src/renderer/src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // 补上设计稿里用到、但 Tailwind 默认刻度没有的透明度档位
      opacity: {
        8: '0.08',
        12: '0.12',
        15: '0.15'
      },
      colors: {
        // 对齐原项目 DESIGN_SYSTEM.md 的语义色板
        app: {
          bg: 'rgb(var(--app-bg) / <alpha-value>)',
          surface: 'rgb(var(--app-surface) / <alpha-value>)',
          'surface-2': 'rgb(var(--app-surface-2) / <alpha-value>)',
          border: 'rgb(var(--app-border) / <alpha-value>)',
          text: 'rgb(var(--app-text) / <alpha-value>)',
          muted: 'rgb(var(--app-muted) / <alpha-value>)'
        },
        accent: {
          DEFAULT: 'rgb(var(--app-accent) / <alpha-value>)',
          soft: 'rgb(var(--app-accent-soft) / <alpha-value>)'
        }
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Microsoft YaHei UI',
          'Microsoft YaHei',
          'PingFang SC',
          'sans-serif'
        ],
        mono: ['Cascadia Code', 'Consolas', 'Menlo', 'monospace']
      },
      borderRadius: {
        xl: '12px',
        '2xl': '16px',
        '3xl': '20px'
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        },
        'pulse-dot': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' }
        }
      },
      animation: {
        'fade-in': 'fade-in 0.18s ease-out',
        'pulse-dot': 'pulse-dot 1.2s ease-in-out infinite'
      }
    }
  },
  plugins: []
}
