try {
  var cachedTheme = localStorage.getItem("pi_desktop_theme");
  if (cachedTheme === "light" || cachedTheme === "dark") {
    document.documentElement.setAttribute("data-theme", cachedTheme);
  }
} catch (e) {}
