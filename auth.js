(() => {
  "use strict";

  const authView = document.getElementById("authView");
  const authLoading = document.getElementById("authLoading");
  const gameApp = document.getElementById("gameApp");
  const authMessage = document.getElementById("authMessage");
  const authTitle = document.getElementById("authTitle");
  const authIntro = document.getElementById("authIntro");
  const forms = {
    login: document.getElementById("loginForm"),
    register: document.getElementById("registerForm"),
    forgot: document.getElementById("forgotForm"),
    reset: document.getElementById("resetForm")
  };
  let resetToken = new URLSearchParams(window.location.search).get("resetToken") || "";
  let gameScriptLoaded = false;

  const modeCopy = {
    login: ["Welcome back", "Sign in to continue your Photo Fly adventure."],
    register: ["Create your account", "Join the game and keep your personal flight records."],
    forgot: ["Reset your password", "We’ll email a secure link if an account matches that address."],
    reset: ["Choose a new password", "Create a new password for your Photo Fly account."]
  };

  function setMessage(message, success) {
    authMessage.textContent = message;
    authMessage.classList.toggle("success", Boolean(success));
  }

  function showMode(mode) {
    const selected = forms[mode] ? mode : "login";
    for (const [name, form] of Object.entries(forms)) form.hidden = name !== selected;
    authTitle.textContent = modeCopy[selected][0];
    authIntro.textContent = modeCopy[selected][1];
    setMessage("", false);
  }

  function showAuth(mode) {
    authLoading.hidden = true;
    gameApp.hidden = true;
    authView.hidden = false;
    showMode(mode);
  }

  function enterGame() {
    authLoading.hidden = true;
    authView.hidden = true;
    gameApp.hidden = false;
    if (gameScriptLoaded) return;
    gameScriptLoaded = true;
    const script = document.createElement("script");
    script.src = "/game.js";
    script.onerror = () => {
      gameScriptLoaded = false;
      gameApp.hidden = true;
      authView.hidden = false;
      showMode("login");
      setMessage("The game could not load. Please try again.", false);
    };
    document.body.appendChild(script);
  }

  async function submitJson(endpoint, values) {
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
    return result;
  }

  async function handleForm(form, endpoint, getValues, onSuccess) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      setMessage("Please wait…", true);
      try {
        const result = await submitJson(endpoint, getValues(new FormData(form)));
        await onSuccess(result);
      } catch (error) {
        setMessage(error.message || "The request could not be completed. Please try again.", false);
      } finally {
        button.disabled = false;
      }
    });
  }

  for (const button of document.querySelectorAll("[data-auth-mode]")) {
    button.addEventListener("click", () => showMode(button.dataset.authMode));
  }

  handleForm(forms.login, "/auth/login", data => ({
    email: data.get("email"),
    password: data.get("password")
  }), () => {
    window.history.replaceState(null, "", "/");
    enterGame();
  });

  handleForm(forms.register, "/auth/register", data => ({
    fullName: data.get("fullName"),
    email: data.get("email"),
    password: data.get("password"),
    confirmPassword: data.get("confirmPassword")
  }), () => {
    window.history.replaceState(null, "", "/");
    enterGame();
  });

  handleForm(forms.forgot, "/auth/forgot-password", data => ({
    email: data.get("email")
  }), result => setMessage(result.message, true));

  handleForm(forms.reset, "/auth/reset-password", data => ({
    token: resetToken,
    password: data.get("password"),
    confirmPassword: data.get("confirmPassword")
  }), result => {
    resetToken = "";
    window.history.replaceState(null, "", "/");
    showMode("login");
    setMessage(result.message, true);
  });

  async function checkSession() {
    try {
      const response = await fetch("/auth/me", { credentials: "same-origin" });
      if (!response.ok) throw new Error(`Account check failed (${response.status}).`);
      const result = await response.json();
      if (result.user) {
        enterGame();
      } else {
        showAuth(resetToken ? "reset" : "login");
      }
    } catch (error) {
      showAuth(resetToken ? "reset" : "login");
      setMessage("Could not check your account. Please refresh and try again.", false);
      console.error("Could not check the signed-in account.", error);
    }
  }

  checkSession();
})();
