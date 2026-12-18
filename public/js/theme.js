// Läuft vor dem ersten Zeichnen, damit die Seite nicht kurz im falschen Farbschema erscheint.
if (localStorage.getItem('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
