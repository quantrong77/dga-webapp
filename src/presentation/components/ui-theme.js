/* ui-theme.js — Menu chọn giao diện ở header: Sáng · Nổi mềm · Tối. Giao diện được áp sớm ở early-layout.js để không
   nháy nền trắng; file này chỉ lo đổi và ghi nhớ lựa chọn. Bảng màu nằm ở src/presentation/styles/tokens.css, quy tắc
   riêng của Nổi mềm ở style-theme-soft.css. */

const THEME_STORAGE_KEY = "dga_theme";
const UI_THEMES = {
  light: { label: "Sáng", icon: "#icon-sun" },
  soft: { label: "Nổi mềm", icon: "#icon-soft" },
  dark: { label: "Tối", icon: "#icon-moon" },
};

function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return Object.prototype.hasOwnProperty.call(UI_THEMES, t) ? t : "light";
}

/** Đồ thị vẽ trên canvas nên không tự theo CSS, phải đặt màu chữ và lưới theo giao diện. */
function applyThemeToChartDefaults() {
  if (typeof Chart === "undefined") return;
  const css = getComputedStyle(document.documentElement);
  Chart.defaults.color = css.getPropertyValue("--gray-600").trim();
  Chart.defaults.borderColor = css.getPropertyValue("--gray-200").trim();
  Chart.defaults.font.family = '"Be Vietnam Pro", "Segoe UI", sans-serif';
}

function renderThemeButton() {
  const theme = UI_THEMES[currentTheme()];
  const btn = $("btnToggleTheme");
  const label = "Giao diện: " + theme.label;
  btn.title = label;
  btn.setAttribute("aria-label", label);
  $("themeIconUse").setAttribute("href", theme.icon);
  document.querySelectorAll("#themeMenu [data-theme-choice]").forEach((item) => {
    item.setAttribute("aria-pressed", item.dataset.themeChoice === currentTheme() ? "true" : "false");
  });
}

function setTheme(theme) {
  if (!Object.prototype.hasOwnProperty.call(UI_THEMES, theme)) return;
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch (e) { /* trình duyệt chặn lưu: vẫn đổi được trong phiên này */ }
  applyThemeToChartDefaults();
  renderThemeButton();
  document.dispatchEvent(new Event("dga:themechange"));
}

/** Gọi 1 lần ở init() (ui-auth.js). Máy tính: bấm nút → menu bật ra. Điện thoại: 3 nút hiện sẵn trong menu ⋯. */
function setupTheme() {
  applyThemeToChartDefaults();
  renderThemeButton();
  const btn = $("btnToggleTheme");
  const menu = $("themeMenu");
  const setOpen = (open) => {
    menu.classList.toggle("is-open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !menu.classList.contains("is-open");
    setOpen(open);
    if (open) {
      // Nút mở menu chặn lan sự kiện click nên menu tài khoản không tự đóng — báo để nó đóng (ui-header.js).
      document.dispatchEvent(new CustomEvent("dga:headermenuopen", { detail: "themeMenu" }));
      const pick = menu.querySelector('[aria-pressed="true"]') || menu.querySelector("[data-theme-choice]");
      if (pick) pick.focus();
    }
  });
  document.addEventListener("dga:headermenuopen", (e) => { if (e.detail !== "themeMenu") setOpen(false); });
  menu.addEventListener("click", (e) => {
    const item = e.target.closest("[data-theme-choice]");
    if (!item) return;
    setTheme(item.dataset.themeChoice);
    if (menu.classList.contains("is-open")) { setOpen(false); btn.focus(); }
  });
  document.addEventListener("click", (e) => { if (!menu.contains(e.target) && e.target !== btn) setOpen(false); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.classList.contains("is-open")) { setOpen(false); btn.focus(); }
  });
}
