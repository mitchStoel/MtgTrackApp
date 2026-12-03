// Initialize the page after all feature scripts are loaded
  async function initializeAuthenticatedApp() {
    await loadUserPreferences();
    await loadWinConditions();
    await loadCommanders();
    document.getElementById("deckOwner").value = currentAccountOwner;
    applyUserPreferences();
    await loadStats();
  }

  (async function init() {
    setTodayDate();
    renderPowerSelector();
    if (await checkAuth()) {
      await initializeAuthenticatedApp();
    }
  })();
