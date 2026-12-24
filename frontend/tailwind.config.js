/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        pitch: {
          950: '#07111a',
          900: '#0b1824',
          800: '#112233',
          700: '#1b3147',
        },
        turf: {
          500: '#10b981',
          400: '#34d399',
        },
      },
    },
  },
  plugins: [],
};
