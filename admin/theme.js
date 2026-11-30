// Applies the saved light or dark theme before the admin draws, so it does not flash.
try { var t = localStorage.getItem('tal-theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
