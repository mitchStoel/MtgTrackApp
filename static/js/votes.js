// Deck power-level voting
  let voteDeckLoadRequest = 0;

  async function loadVoteDecks() {
    const container = document.getElementById("voteDeckList");
    const ownerSelect = document.getElementById("voteOwnerSelect");
    const requestId = ++voteDeckLoadRequest;
    container.replaceChildren();

    try {
      const ownerResponse = await fetch("/api/votes/owners");
      if (!ownerResponse.ok) {
        const err = await ownerResponse.json();
        throw new Error(err.error || "Deck owners could not be loaded.");
      }
      const owners = await ownerResponse.json();
      const previousOwner = ownerSelect.value;
      ownerSelect.replaceChildren(new Option(
        owners.length ? "Select a deck owner to rate" : "No other active deck owners",
        ""
      ));
      owners.forEach(owner => ownerSelect.add(new Option(owner, owner)));
      if (owners.includes(previousOwner)) ownerSelect.value = previousOwner;

      if (requestId !== voteDeckLoadRequest) return;
      if (!ownerSelect.value) {
        showVoteMessage(
          owners.length
            ? "Choose a player above to see their active decks."
            : "There are no active decks owned by other players to vote on."
        );
        return;
      }

      const res = await fetch(`/api/votes?owner=${encodeURIComponent(ownerSelect.value)}`);
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Decks could not be loaded.");
      }
      const decks = await res.json();
      if (requestId !== voteDeckLoadRequest) return;
      if (!decks.length) {
        showVoteMessage("The selected player has no active decks to vote on.");
        return;
      }
      decks.forEach(deck => container.appendChild(createPowerVoteCard(deck)));
    } catch (error) {
      if (requestId === voteDeckLoadRequest) {
        showVoteMessage(error.message || "Could not connect to load decks for voting.");
      }
    }
  }

  function showVoteMessage(message) {
    const emptyState = document.createElement("div");
    emptyState.className = "vote-empty-state";
    emptyState.textContent = message;
    document.getElementById("voteDeckList").replaceChildren(emptyState);
  }

  function createPowerVoteCard(deck) {
    const card = document.createElement("article");
    card.className = "vote-deck-card";

    const heading = document.createElement("div");
    heading.className = "vote-deck-heading";
    const deckDetails = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = deck.commander_2
      ? `${deck.commander_1} & ${deck.commander_2}`
      : deck.commander_1;
    const owner = document.createElement("div");
    owner.className = "vote-deck-owner";
    owner.textContent = `Owned by ${deck.owner}`;
    deckDetails.append(title, owner);

    heading.appendChild(deckDetails);

    const currentLevel = Math.min(5, Math.max(1, Number(deck.power_level) || 2));
    const latestLevel = deck.my_vote ? `LV. ${deck.my_vote}` : "Not rated yet";
    const ratings = document.createElement("div");
    ratings.className = "vote-deck-ratings";
    ratings.append(
      createVoteRating("Current rating", `LV. ${currentLevel}`),
      createVoteRating("Your latest rating", latestLevel)
    );

    const status = document.createElement("div");
    status.className = "vote-deck-status";
    const voteProgress = document.createElement("span");
    voteProgress.textContent = `${deck.vote_count} of ${deck.eligible_count} eligible players voted`;
    status.appendChild(voteProgress);

    const newestVoteLabel = document.createElement("div");
    newestVoteLabel.className = "vote-choice-label";
    newestVoteLabel.textContent = "Your newest vote";

    const choices = document.createElement("div");
    choices.className = "vote-level-choices";
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", `Choose a power level for ${deck.commander_1}`);
    const choiceButtons = [];
    let selectedLevel = deck.my_vote ? Number(deck.my_vote) : null;

    for (let level = 1; level <= 5; level += 1) {
      const config = POWER_LEVELS[level];
      const choice = document.createElement("button");
      choice.type = "button";
      choice.className = "vote-level-choice";
      choice.setAttribute("aria-label", `${config.label}: ${config.desc}`);
      choice.setAttribute("aria-pressed", String(selectedLevel === level));
      choice.title = `${config.label} - ${config.desc}`;

      const icon = document.createElement("img");
      icon.src = `/static/icons/power/powerlevel-${level}.png`;
      icon.alt = "";
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("strong");
      label.textContent = config.label;
      const description = document.createElement("span");
      description.textContent = config.desc;
      choice.append(icon, label, description);
      choice.addEventListener("click", () => {
        selectedLevel = level;
        choiceButtons.forEach(button => {
          button.setAttribute("aria-pressed", String(button === choice));
        });
        submitButton.disabled = false;
        submitButton.textContent = deck.my_vote ? "Submit new vote" : "Submit vote";
      });
      choiceButtons.push(choice);
      choices.appendChild(choice);
    }

    const submitButton = document.createElement("button");
    submitButton.type = "button";
    submitButton.className = "vote-submit";
    submitButton.textContent = deck.my_vote ? "Submit new vote" : "Submit vote";
    submitButton.disabled = selectedLevel === null || deck.eligible_count === 0;
    submitButton.addEventListener("click", () => {
      if (selectedLevel !== null) submitPowerVote(deck.id, selectedLevel, submitButton);
    });

    card.append(heading, ratings, status, newestVoteLabel, choices, submitButton);
    return card;
  }

  function createVoteRating(labelText, valueText) {
    const metric = document.createElement("div");
    metric.className = "vote-rating-metric";
    const label = document.createElement("span");
    label.textContent = labelText;
    const value = document.createElement("strong");
    value.textContent = valueText;
    metric.append(label, value);
    return metric;
  }

  async function submitPowerVote(commanderId, powerLevel, button) {
    button.disabled = true;
    let res;
    try {
      res = await fetch(`/api/votes/${commanderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ power_level: powerLevel })
      });
    } catch (error) {
      showToast("Could not connect to save your vote.", true);
      button.disabled = false;
      return;
    }
    if (!res.ok) {
      const err = await res.json();
      showToast(err.error || "Vote could not be saved.", true);
      button.disabled = false;
      return;
    }

    const result = await res.json();
    showToast(`Vote saved. Deck power level is now ${result.power_level}.`);
    await Promise.all([loadVoteDecks(), loadCommanders()]);
  }
