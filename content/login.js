

(function () {
  const JournalExt = self.JournalExt || (self.JournalExt = {});
  const { storage, messaging } = JournalExt;

  function isLoginPage() {
    return /\/auth\/login(?:\/|$)/i.test(location.pathname);
  }

  const html = document.documentElement;
  let gen = 0;
  let applying = false;
  let loginUiDisabled = false;
  let errorObserver = null;
  let forgotObserver = null;

  const CUSTOM_HTML = `
    <div class="card">
      <form id="je-login-form" method="post" action="">
        <h1 data-i18n="title">Journal</h1>
        <p class="subtitle" data-i18n="subtitle">Войдите в свой аккаунт</p>

        <input class="input" type="text" data-i18n-ph="username" placeholder="Имя пользователя" autocomplete="username" required>
        <input class="input" type="password" data-i18n-ph="password" placeholder="Пароль" autocomplete="current-password" required>

        <div class="row">
          <label><input type="checkbox"> <span data-i18n="remember">Запомнить меня</span></label>
          <a href="#" id="je-forgot" data-i18n="forgot">Забыли пароль?</a>
        </div>

        <p class="je-error" id="je-login-error" hidden></p>
        <button class="btn-login" type="submit" data-i18n="login">Войти</button>
      </form>

      <form id="je-forgot-form" hidden>
        <h1 data-i18n="title">Journal</h1>
        <p class="subtitle" data-i18n="forgotSubtitle">Введите почту, чтобы получить новый пароль</p>

        <input class="input" type="email" data-i18n-ph="email" placeholder="Электронная почта" autocomplete="email" required>

        <p class="je-error" id="je-forgot-error" hidden></p>
        <p class="je-ok" id="je-forgot-ok" hidden></p>
        <button class="btn-login" type="submit" data-i18n="send">Отправить</button>
        <p class="back"><a href="#" id="je-back" data-i18n="back">Вернуться ко входу</a></p>
      </form>

      <div class="lang" id="je-lang">
        <button type="button" data-lang="ru" class="active">RU</button>
        <button type="button" data-lang="en">EN</button>
        <button type="button" data-lang="es">ES</button>
        <button type="button" data-lang="tr">TR</button>
      </div>
    </div>`;

  const T = {
    ru: {
      title: "Journal",
      subtitle: "Войдите в свой аккаунт",
      username: "Имя пользователя",
      password: "Пароль",
      remember: "Запомнить меня",
      forgot: "Забыли пароль?",
      login: "Войти",
      forgotSubtitle: "Введите почту, чтобы получить новый пароль",
      email: "Электронная почта",
      send: "Отправить",
      back: "Вернуться ко входу",
    },
    en: {
      title: "Journal",
      subtitle: "Login to your account",
      username: "Username",
      password: "Password",
      remember: "Remember me",
      forgot: "Forgot password?",
      login: "Login",
      forgotSubtitle: "Enter your email to get a new password",
      email: "Email",
      send: "Send",
      back: "Back to login",
    },
    es: {
      title: "Journal",
      subtitle: "Inicia sesión en tu cuenta",
      username: "Usuario",
      password: "Contraseña",
      remember: "Recordarme",
      forgot: "¿Olvidaste tu contraseña?",
      login: "Entrar",
      forgotSubtitle: "Introduce tu correo para recibir una nueva contraseña",
      email: "Correo electrónico",
      send: "Enviar",
      back: "Volver al inicio de sesión",
    },
    tr: {
      title: "Journal",
      subtitle: "Hesabınıza giriş yapın",
      username: "Kullanıcı adı",
      password: "Şifre",
      remember: "Beni hatırla",
      forgot: "Şifremi unuttum?",
      login: "Giriş yap",
      forgotSubtitle: "Yeni şifre için e-postanızı girin",
      email: "E-posta",
      send: "Gönder",
      back: "Girişe dön",
    },
  };

  const LANG_KEY = "je-login-lang";

  function setLang(code) {
    if (!T[code]) code = "ru";
    document.documentElement.lang = code;
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (T[code][key] != null) el.textContent = T[code][key];
    });
    document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
      const key = el.getAttribute("data-i18n-ph");
      if (T[code][key] != null) el.placeholder = T[code][key];
    });
    document.querySelectorAll("#je-lang button").forEach((b) => {
      b.classList.toggle("active", b.dataset.lang === code);
    });
    try {
      localStorage.setItem(LANG_KEY, code);
    } catch (e) {}
  }

  function waitForPasswordInput(timeoutMs = 8000) {
    return new Promise((resolve) => {
      const found = () =>
        document.querySelector("input[type='password']") || null;
      const hit = found();
      if (hit) return resolve(hit);
      const t0 = Date.now();
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        try {
          obs.disconnect();
        } catch (e) {}
        resolve(val);
      };
      const obs = new MutationObserver(() => {
        const el = found();
        if (el) finish(el);
        else if (Date.now() - t0 > timeoutMs) finish(null);
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => finish(found()), timeoutMs);
    });
  }

  function captureRealForm(pwInput) {
    const form = pwInput && pwInput.closest ? pwInput.closest("form") : null;
    if (!form) return null;
    const loginInput = form.querySelector(
      "#username, input[name='username'], input[type='text'], input[type='email'], input[name]:not([type='password']):not([type='hidden']):not([type='checkbox'])"
    );
    const submitBtn = form.querySelector(
      "button[type='submit'], button.login-action, input[type='submit']"
    );
    return { form, loginInput, pwInput, submitBtn };
  }

  function writeField(el, value) {
    if (!el) return;
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function captureForgotForm() {
    const email = document.querySelector(
      "input[formcontrolname='userEmail'], #email, input[name='email']"
    );
    if (!email || (email.closest && email.closest("#je-login-root"))) return null;
    const form = email.closest ? email.closest("form") : null;
    const submitBtn = form
      ? form.querySelector("button[type='submit'], button.login-action")
      : null;
    return { email, form, submitBtn };
  }

  function showView(name) {
    const login = document.getElementById("je-login-form");
    const forgot = document.getElementById("je-forgot-form");
    if (login) login.hidden = name !== "login";
    if (forgot) forgot.hidden = name !== "forgot";
  }

  function unmountLoginUI() {
    const root = document.getElementById("je-login-root");
    const active =
      applying ||
      root ||
      html.classList.contains("je-login-ui") ||
      html.classList.contains("je-login-pending");
    if (!active) return;
    gen++;
    applying = false;
    if (root) root.remove();
    if (errorObserver) {
      errorObserver.disconnect();
      errorObserver = null;
    }
    if (forgotObserver) {
      forgotObserver.disconnect();
      forgotObserver = null;
    }
    html.classList.remove("je-login-ui", "je-login-pending");
  }

  async function applyCustomUI() {
    if (
      loginUiDisabled ||
      applying ||
      document.getElementById("je-login-root") ||
      !isLoginPage()
    ) {
      return;
    }
    const myGen = gen;
    applying = true;

    const settings = storage ? await storage.getSettings() : {};
    if (myGen !== gen) return;
    if (settings.customLoginUI === false) {
      loginUiDisabled = true;
      applying = false;
      html.classList.remove("je-login-pending");
      console.log("[JournalExt] custom login UI disabled by settings");
      return;
    }

    const pw = await waitForPasswordInput();
    if (myGen !== gen || !isLoginPage()) {
      applying = false;
      return;
    }
    const real = pw ? captureRealForm(pw) : null;
    applying = false;
    if (document.getElementById("je-login-root")) return;

    const root = document.createElement("div");
    root.id = "je-login-root";
    root.innerHTML = CUSTOM_HTML;
    document.body.appendChild(root);
    html.classList.remove("je-login-pending");
    html.classList.add("je-login-ui");
    if (JournalExt.applyAppearance) JournalExt.applyAppearance();

    const form = document.getElementById("je-login-form");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!real || !real.loginInput || !real.pwInput) {
          console.warn("[JournalExt] real login form not found; submit skipped");
          return;
        }
        const inputs = form.querySelectorAll(
          'input[type="text"], input[type="password"]'
        );
        writeField(real.loginInput, inputs[0] ? inputs[0].value : "");
        writeField(real.pwInput, inputs[1] ? inputs[1].value : "");
        if (real.submitBtn) real.submitBtn.click();
        else if (real.form.requestSubmit) real.form.requestSubmit();
        console.log("[JournalExt] login submitted via original form");
      });
    }

    const errEl = document.getElementById("je-login-error");
    if (real && real.form && errEl) {
      const syncError = () => {
        const text = Array.from(real.form.querySelectorAll(".flaw"))
          .map((el) => el.textContent.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join(" ");
        errEl.textContent = text;
        errEl.hidden = !text;
      };
      errorObserver = new MutationObserver(syncError);
      errorObserver.observe(real.form, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    }

    let savedLang = "ru";
    try {
      const stored = localStorage.getItem(LANG_KEY);
      if (stored && T[stored]) savedLang = stored;
    } catch (e) {}
    setLang(savedLang);

    const langBar = document.getElementById("je-lang");
    if (langBar) {
      langBar.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (btn && btn.dataset.lang) setLang(btn.dataset.lang);
      });
    }

    const forgotLink = document.getElementById("je-forgot");
    const forgotForm = document.getElementById("je-forgot-form");
    const backLink = document.getElementById("je-back");
    const account = captureForgotForm();

    if (forgotLink) {
      forgotLink.addEventListener("click", (e) => {
        e.preventDefault();
        showView("forgot");
        const input = forgotForm && forgotForm.querySelector("input");
        if (input) input.focus();
      });
    }
    if (backLink) {
      backLink.addEventListener("click", (e) => {
        e.preventDefault();
        showView("login");
      });
    }
    if (forgotForm) {
      forgotForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const target = account || captureForgotForm();
        const input = forgotForm.querySelector("input");
        if (!target || !target.email) {
          console.warn("[JournalExt] real forgot form not found");
          return;
        }
        writeField(target.email, input ? input.value : "");
        if (target.submitBtn) target.submitBtn.click();
        else if (target.form && target.form.requestSubmit) target.form.requestSubmit();
      });
    }

    const forgotErr = document.getElementById("je-forgot-error");
    const forgotOk = document.getElementById("je-forgot-ok");
    if (account && account.form && (forgotErr || forgotOk)) {
      const syncForgot = () => {
        const flaw = Array.from(account.form.querySelectorAll(".flaw"))
          .map((el) => el.textContent.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join(" ");
        const toastOk = Array.from(
          document.querySelectorAll(
            "#toast-container .toast-success .toast-message, .toast-success .toast-message"
          )
        )
          .map((el) => el.textContent.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join(" ");
        const toastErr = Array.from(
          document.querySelectorAll(
            "#toast-container .toast-error .toast-message, .toast-error .toast-message"
          )
        )
          .map((el) => el.textContent.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join(" ");
        const errText = flaw || toastErr;
        if (forgotErr && forgotErr.textContent !== errText) {
          forgotErr.textContent = errText;
          forgotErr.hidden = !errText;
        }
        if (forgotOk && forgotOk.textContent !== toastOk) {
          forgotOk.textContent = toastOk;
          forgotOk.hidden = !toastOk;
        }
      };
      forgotObserver = new MutationObserver(syncForgot);
      forgotObserver.observe(account.form, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      forgotObserver.observe(document.body, { childList: true, subtree: true });
    }

    const pageInfo = {
      url: location.href,
      host: location.hostname,
      path: location.pathname,
      title: document.title,
      page: { section: "login", label: "Вход (кастомный UI)" },
      replaced: true,
      realFormFound: !!real,
    };
    JournalExt.page = pageInfo;
    if (messaging) {
      messaging.send("page-detected", pageInfo).catch(() => {});
    }
  }

  function syncRoute() {
    if (isLoginPage()) applyCustomUI();
    else unmountLoginUI();
  }

  const origPush = history.pushState;
  const origReplace = history.replaceState;
  history.pushState = function () {
    const ret = origPush.apply(this, arguments);
    syncRoute();
    return ret;
  };
  history.replaceState = function () {
    const ret = origReplace.apply(this, arguments);
    syncRoute();
    return ret;
  };
  window.addEventListener("popstate", syncRoute);
  setInterval(syncRoute, 300);
  syncRoute();
})();
