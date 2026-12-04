// Authentication and password management
  let currentAccountOwner = "";
  let userPreferences = {};

  function updateHeaderAccountOwner() {
    const label = document.getElementById("headerCurrentAccount");
    label.textContent = currentAccountOwner;
    label.hidden = !currentAccountOwner;
  }

  async function loadLoginOwners() {
    const res = await fetch("/api/auth/owners");
    if (!res.ok) throw new Error("Namen konden niet worden geladen");
    const owners = await res.json();
    const select = document.getElementById("loginOwnerSelect");
    select.innerHTML = '<option value="">Selecteer je naam</option>';
    owners.forEach(owner => select.add(new Option(owner, owner)));
    if (!owners.length) {
      select.innerHTML = '<option value="">Geen deckeigenaren gevonden</option>';
    }
  }

  async function checkAuth() {
    const res = await fetch("/api/auth/status");
    const data = await res.json();
    await loadLoginOwners();
    if (!data.logged_in) {
      document.getElementById("loginOverlay").style.display = "flex";
      document.getElementById("loginForm").style.display = "block";
      document.getElementById("firstLoginPasswordSection").style.display = "none";
      document.getElementById("forgotPasswordButton").style.display = "inline-block";
      document.getElementById("addAccountButton").style.display = "inline-block";
      document.getElementById("loginInstructions").textContent = "Kies je naam en voer je persoonlijke wachtwoord in.";
      return false;
    }

    currentAccountOwner = data.owner || "";
    updateHeaderAccountOwner();
    if (data.must_change_password) {
      showFirstLoginPasswordSetup();
      return false;
    } else {
      document.getElementById("loginOverlay").style.display = "none";
      document.getElementById("currentAccountLabel").textContent = `Ingelogd als ${currentAccountOwner}`;
    }
    return true;
  }

  async function handleLogin(e) {
    e.preventDefault();
    const owner = document.getElementById("loginOwnerSelect").value;
    const password = document.getElementById("loginPasswordInput").value;
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, password })
    });

    if (res.ok) {
      const data = await res.json();
      currentAccountOwner = data.owner;
      updateHeaderAccountOwner();
      document.getElementById("loginPasswordInput").value = "";
      document.getElementById("loginError").style.display = "none";
      if (data.must_change_password) {
        showFirstLoginPasswordSetup();
      } else {
        document.getElementById("loginOverlay").style.display = "none";
        document.getElementById("currentAccountLabel").textContent = `Ingelogd als ${currentAccountOwner}`;
        await initializeAuthenticatedApp();
      }
    } else {
      const err = await res.json();
      showLoginError(err.error || "Onjuist wachtwoord");
    }
  }

  function showFirstLoginPasswordSetup() {
    document.getElementById("loginOverlay").style.display = "flex";
    document.getElementById("loginForm").style.display = "none";
    document.getElementById("firstLoginPasswordSection").style.display = "block";
    document.getElementById("forgotPasswordButton").style.display = "none";
    document.getElementById("addAccountButton").style.display = "none";
    document.getElementById("passwordResetSection").style.display = "none";
    document.getElementById("createAccountSection").style.display = "none";
    document.getElementById("loginInstructions").textContent = `Welkom ${currentAccountOwner}, wijzig je standaardwachtwoord.`;
  }

  async function completeFirstLoginPassword(e) {
    e.preventDefault();
    const new_password = document.getElementById("firstLoginNewPassword").value;
    const res = await fetch("/api/auth/complete_password_setup", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_password })
    });
    if (!res.ok) {
      const err = await res.json();
      showLoginError(err.error || "Wachtwoord kon niet worden opgeslagen");
      return;
    }

    document.getElementById("firstLoginNewPassword").value = "";
    document.getElementById("loginOverlay").style.display = "none";
    document.getElementById("currentAccountLabel").textContent = `Ingelogd als ${currentAccountOwner}`;
    document.getElementById("loginError").style.display = "none";
    await initializeAuthenticatedApp();
  }

  function showLoginError(message) {
    const errDiv = document.getElementById("loginError");
    errDiv.textContent = message;
    errDiv.style.display = "block";
  }

  function togglePasswordReset() {
    const section = document.getElementById("passwordResetSection");
    section.style.display = section.style.display === "none" ? "block" : "none";
    document.getElementById("loginError").style.display = "none";
  }

  function toggleAccountCreation() {
    const section = document.getElementById("createAccountSection");
    section.style.display = section.style.display === "none" ? "block" : "none";
    document.getElementById("loginError").style.display = "none";
  }

  async function createOwnerAccount() {
    const owner = document.getElementById("newAccountOwner").value.trim();
    const pod_password = document.getElementById("newAccountPodPassword").value;
    const res = await fetch("/api/auth/create_account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, pod_password })
    });
    if (!res.ok) {
      const err = await res.json();
      showLoginError(err.error || "Account kon niet worden aangemaakt");
      return;
    }

    await loadLoginOwners();
    document.getElementById("loginOwnerSelect").value = owner;
    document.getElementById("loginPasswordInput").value = "edh1234";
    document.getElementById("newAccountOwner").value = "";
    document.getElementById("newAccountPodPassword").value = "";
    document.getElementById("createAccountSection").style.display = "none";
    showLoginError("Account aangemaakt. Het startwachtwoord is edh1234; wijzig dit na het inloggen.");
  }

  async function resetAccountPassword() {
    const owner = document.getElementById("loginOwnerSelect").value;
    const pod_password = document.getElementById("resetAuthorizationPassword").value;
    const res = await fetch("/api/auth/reset_password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, pod_password })
    });
    if (!res.ok) {
      const err = await res.json();
      showLoginError(err.error || "Wachtwoord kon niet worden gereset");
      return;
    }
    document.getElementById("resetAuthorizationPassword").value = "";
    document.getElementById("passwordResetSection").style.display = "none";
    showLoginError("Wachtwoord gereset naar edh1234. Wijzig het na het inloggen.");
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    location.reload();
  }

  async function changePassword() {
    const current_password = document.getElementById("currentPassword").value;
    const new_password = document.getElementById("newPassword").value;

    const res = await fetch("/api/auth/change_password", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_password, new_password })
    });

    if (res.ok) {
      document.getElementById("currentPassword").value = "";
      document.getElementById("newPassword").value = "";
      showToast("Wachtwoord succesvol gewijzigd!");
    } else {
      const err = await res.json();
      showToast(err.error || "Fout bij wijzigen wachtwoord", true);
    }
  }

  async function loadUserPreferences() {
    const res = await fetch("/api/auth/preferences");
    if (!res.ok) throw new Error("Voorkeuren konden niet worden geladen");
    userPreferences = await res.json();
  }

  function applyUserPreferences() {
    const preferenceElements = {
      deckSortBy: userPreferences.deck_sort_by,
      deckStatusFilter: userPreferences.deck_status_filter,
      deckPowerFilter: userPreferences.deck_power_filter,
      deckOwnerFilter: userPreferences.deck_owner_filter
    };
    Object.entries(preferenceElements).forEach(([id, value]) => {
      const element = document.getElementById(id);
      if (value !== undefined && Array.from(element.options).some(option => option.value === value)) {
        element.value = value;
      }
    });
    renderDecksTable();
  }

  async function saveUserPreferences() {
    if (!currentAccountOwner) return;
    const statsSelection = document.getElementById("statsViewSelect").value;
    const body = {
      deck_sort_by: document.getElementById("deckSortBy").value,
      deck_status_filter: document.getElementById("deckStatusFilter").value,
      deck_power_filter: document.getElementById("deckPowerFilter").value,
      deck_owner_filter: document.getElementById("deckOwnerFilter").value,
      personal_stats_name: statsSelection.startsWith("player:")
        ? statsSelection.slice("player:".length)
        : userPreferences.personal_stats_name || ""
    };
    const res = await fetch("/api/auth/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const err = await res.json();
      showToast(err.error || "Voorkeuren konden niet worden opgeslagen", true);
      return;
    }
    userPreferences = body;
  }

  ["deckSortBy", "deckStatusFilter", "deckPowerFilter", "deckOwnerFilter", "statsViewSelect"]
    .forEach(id => document.getElementById(id).addEventListener("change", saveUserPreferences));

