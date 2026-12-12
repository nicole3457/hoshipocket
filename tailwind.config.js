/** @type {import('tailwindcss').Config} */
module.exports = {
  // Las clases están en el HTML y dentro de los textos del JavaScript del mismo archivo
  content: ['./index.html'],
  // Los efectos hover: solo en dispositivos con mouse (en el celular el toque los dispara por error)
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {
      // Usado por los fondos de los modales; Tailwind v3 no lo trae por defecto
      backdropBlur: { xs: '2px' }
    }
  },
  plugins: []
};
