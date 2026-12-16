// Color-combination detail and Scryfall images
let actualCommanderStatsPage = 0;
  const scryfallCardCache = new Map();
  let playerColorComboHighlightMode = "off";
  let glowingPlayerColorCombo = null;
  let colorComboProfileOwner = null;

  function createScryfallCardTile(card, role) {
    const tile = document.createElement("article");
    tile.className = "color-combo-card";

    const heading = document.createElement("div");
    heading.className = "color-combo-card-heading";

    const nameLink = document.createElement("a");
    nameLink.className = "scryfall-card-link";
    nameLink.href = scryfallSearchUrl(card.name);
    nameLink.target = "_blank";
    nameLink.rel = "noopener noreferrer";
    nameLink.textContent = card.name;

    const roleLabel = document.createElement("span");
    roleLabel.className = "color-combo-card-role";
    roleLabel.textContent = role;
    heading.append(nameLink, roleLabel);

    const imageLink = document.createElement("a");
    imageLink.className = "color-combo-card-image-link";
    imageLink.href = scryfallSearchUrl(card.name);
    imageLink.target = "_blank";
    imageLink.rel = "noopener noreferrer";
    imageLink.hidden = true;

    const image = document.createElement("img");
    image.className = "color-combo-card-image";
    image.alt = `Kaartafbeelding van ${card.name}`;
    image.loading = "lazy";
    imageLink.appendChild(image);

    const status = document.createElement("p");
    status.className = "color-combo-card-status";
    status.textContent = "Afbeelding laden vanaf Scryfall...";
    image.addEventListener("error", () => {
      imageLink.hidden = true;
      status.hidden = false;
      status.textContent = `De afbeelding van ${card.name} kon niet worden geladen vanaf Scryfall.`;
    });

    tile.append(heading, imageLink, status);
    return { tile, image, imageLink, status };
  }

  async function loadScryfallCardImage(cardName, image, imageLink, status) {
    const cacheKey = cardName.toLowerCase();
    let request = scryfallCardCache.get(cacheKey);
    if (!request) {
      const fetchRequest = fetch(`https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cardName)}`, {
        headers: { "Accept": "application/json" }
      }).then(async response => {
        const card = await response.json();
        if (!response.ok) {
          throw new Error(card.details || `Scryfall returned HTTP ${response.status}`);
        }
        return card;
      });
      request = fetchRequest.catch(error => {
        if (scryfallCardCache.get(cacheKey) === request) {
          scryfallCardCache.delete(cacheKey);
        }
        throw error;
      });
      scryfallCardCache.set(cacheKey, request);
    }

    try {
      const card = await request;
      const imageUris = card.image_uris || card.card_faces?.find(face => face.image_uris)?.image_uris;
      const imageUrl = imageUris?.normal || imageUris?.small;
      if (!imageUrl) {
        throw new Error("Er is geen kaartafbeelding gevonden.");
      }

      imageLink.href = card.scryfall_uri || scryfallSearchUrl(cardName);
      image.src = imageUrl;
      imageLink.hidden = false;
      status.hidden = true;
    } catch (error) {
      status.hidden = false;
      status.textContent = `De afbeelding van ${cardName} is niet beschikbaar via Scryfall: ${error.message}`;
    }
  }

  async function loadColorComboImages(cardTiles) {
    for (const cardTile of cardTiles) {
      await loadScryfallCardImage(
        cardTile.name,
        cardTile.image,
        cardTile.imageLink,
        cardTile.status
      );
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }

  function openColorCombinationPage(owner, colorKey) {
    const combo = ALL_32_COMBINATIONS.find(item => item.key === colorKey);
    if (!combo) return;

    const matchingDecks = commanders
      .filter(deck =>
        deck.owner === owner &&
        !deck.is_deleted &&
        getColorIdentityKey(deck.colors) === colorKey
      )
      .sort((a, b) => getDeckDisplayName(a).localeCompare(getDeckDisplayName(b)));

    const container = document.getElementById("playerProfileContent");
    container.replaceChildren();

    const page = document.createElement("section");
    page.className = "card color-combo-detail";

    const header = document.createElement("div");
    header.className = "color-combo-detail-header";

    const backButton = document.createElement("button");
    backButton.type = "button";
    backButton.className = "small secondary color-combo-back";
    backButton.textContent = "Back to player profile";
    backButton.addEventListener("click", renderPlayerProfile);

    const title = document.createElement("h2");
    title.textContent = `${combo.name} (${combo.key}) Commanders`;

    const subtitle = document.createElement("p");
    subtitle.textContent = `${owner} · ${matchingDecks.length} geregistreerd${matchingDecks.length === 1 ? "" : "e"} ${matchingDecks.length === 1 ? "deck" : "decks"}`;

    header.append(backButton, title, subtitle);
    page.appendChild(header);

    const cardTiles = [];
    if (!matchingDecks.length) {
      const empty = document.createElement("p");
      empty.className = "color-combo-empty";
      empty.textContent = "Deze speler heeft geen decks met deze kleurenidentiteit.";
      page.appendChild(empty);
    }

    matchingDecks.forEach(deck => {
      const deckSection = document.createElement("section");
      deckSection.className = "color-combo-deck";

      const deckHeader = document.createElement("div");
      deckHeader.className = "color-combo-deck-header";

      const deckName = document.createElement("h3");
      deckName.textContent = getDeckDisplayName(deck);
      deckHeader.appendChild(deckName);

      if ((deck.is_active ?? 1) === 0) {
        const inactive = document.createElement("span");
        inactive.className = "inactive-badge";
        inactive.textContent = "Inactief";
        deckHeader.appendChild(inactive);
      }

      const cardsGrid = document.createElement("div");
      cardsGrid.className = "color-combo-cards";
      const deckCards = [
        { name: deck.commander_1, role: "Main commander" },
        ...(deck.commander_2 ? [{ name: deck.commander_2, role: "Partner / Background" }] : []),
        ...(deck.alternatives || []).map(alternative => ({
          name: alternative.name,
          role: "Alternative commander"
        }))
      ];

      deckCards.forEach(card => {
        const cardTile = createScryfallCardTile(card, card.role);
        cardsGrid.appendChild(cardTile.tile);
        cardTiles.push({ name: card.name, ...cardTile });
      });

      deckSection.append(deckHeader, cardsGrid);
      page.appendChild(deckSection);
    });

    container.appendChild(page);
    loadColorComboImages(cardTiles);
  }


// Stats navigation and player wins chart
  function switchStatsView(view) {
    document.getElementById("stats-total").style.display = view === "total" ? "block" : "none";
    document.getElementById("stats-player").style.display = view === "player" ? "block" : "none";
    document.getElementById("stats-token-overview").style.display = view === "tokens" ? "block" : "none";
  }

  async function openTokenOverview() {
    const container = document.getElementById("stats-token-overview");
    switchStatsView("tokens");
    container.replaceChildren();

    const page = document.createElement("section");
    page.className = "card token-overview-page";
    const header = document.createElement("div");
    header.className = "token-overview-header";
    const backButton = document.createElement("button");
    backButton.type = "button";
    backButton.className = "small secondary color-combo-back";
    backButton.textContent = "Back to stats";
    backButton.addEventListener("click", closeTokenOverview);
    const title = document.createElement("h2");
    title.textContent = "Token overview";
    const filterSelect = document.createElement("select");
    filterSelect.className = "token-overview-filter";
    filterSelect.setAttribute("aria-label", "Filter tokens by included status");
    [
      { value: "all", label: "All tokens" },
      { value: "included", label: "Included" },
      { value: "not-included", label: "Not included" }
    ].forEach(option => filterSelect.add(new Option(option.label, option.value)));
    header.append(backButton, title, filterSelect);

    const subtitle = document.createElement("p");
    subtitle.textContent = "Tokens currently registered in active decks.";
    page.append(header, subtitle);
    container.appendChild(page);

    const grid = document.createElement("div");
    grid.className = "color-combo-cards token-overview-grid";
    const loading = document.createElement("p");
    loading.className = "color-combo-empty";
    loading.textContent = "Loading tokens...";
    const empty = document.createElement("p");
    empty.className = "color-combo-empty";
    empty.hidden = true;
    page.append(loading, empty, grid);

    try {
      const response = await fetch("/api/tokens");
      const tokens = await response.json();
      if (!response.ok) {
        throw new Error(tokens.error || `Token overview failed (HTTP ${response.status})`);
      }

      loading.remove();
      if (!tokens.length) {
        applyTokenOverviewFilter(grid, empty, filterSelect.value, 0);
        return;
      }

      const cardTiles = [];
      tokens.forEach(token => {
        const tile = createScryfallCardTile(
          token,
          `${token.decks.length} active ${token.decks.length === 1 ? "deck" : "decks"}`
        );
        const heading = tile.tile.querySelector(".color-combo-card-heading");
        const nameLink = heading.querySelector(".scryfall-card-link");
        const role = heading.querySelector(".color-combo-card-role");
        const headingRow = document.createElement("div");
        headingRow.className = "token-overview-card-header";
        const includedLabel = document.createElement("label");
        includedLabel.className = "token-overview-included";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Number(token.included) === 1;
        checkbox.setAttribute(
          "aria-label",
          checkbox.checked ? `${token.name} is included` : `Include ${token.name}`
        );
        includedLabel.appendChild(checkbox);
        headingRow.append(nameLink, includedLabel);
        heading.replaceChildren(headingRow, role);
        tile.tile.classList.add("token-overview-token");
        setTokenIncludedTileState(tile.tile, checkbox.checked);
        checkbox.addEventListener("change", () =>
          updateTokenIncluded(token, checkbox, tile.tile, grid, empty, filterSelect)
        );

        const decks = document.createElement("p");
        decks.className = "token-overview-decks";
        decks.textContent = token.decks
          .map(deck => `${deck.name} (${deck.owner})`)
          .join(", ");
        tile.tile.appendChild(decks);
        grid.appendChild(tile.tile);
        cardTiles.push({ name: token.name, ...tile });
      });
      filterSelect.addEventListener("change", () =>
        applyTokenOverviewFilter(grid, empty, filterSelect.value, tokens.length)
      );
      applyTokenOverviewFilter(grid, empty, filterSelect.value, tokens.length);
      loadColorComboImages(cardTiles);
    } catch (error) {
      loading.textContent = `Token overview could not be loaded: ${error.message}`;
      showToast(error.message, true);
    }
  }

  function setTokenIncludedTileState(tile, included) {
    tile.dataset.included = included ? "1" : "0";
    tile.classList.toggle("token-included", included);
    tile.classList.toggle("token-not-included", !included);
  }

  function applyTokenOverviewFilter(grid, empty, filter, tokenCount) {
    let visibleCount = 0;
    grid.querySelectorAll(".token-overview-token").forEach(tile => {
      const included = tile.dataset.included === "1";
      const visible = filter === "all" ||
        (filter === "included" && included) ||
        (filter === "not-included" && !included);
      tile.hidden = !visible;
      if (visible) visibleCount += 1;
    });

    empty.hidden = visibleCount > 0;
    if (visibleCount > 0) return;
    if (tokenCount === 0) {
      empty.textContent = "No tokens are registered in active decks.";
    } else if (filter === "included") {
      empty.textContent = "No included tokens are registered in active decks.";
    } else if (filter === "not-included") {
      empty.textContent = "All active-deck tokens are included.";
    }
  }

  async function updateTokenIncluded(token, checkbox, tile, grid, empty, filterSelect) {
    const included = checkbox.checked;
    checkbox.disabled = true;
    try {
      const response = await fetch("/api/tokens/included", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: token.name, included })
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || `Token status could not be saved (HTTP ${response.status})`);
      }

      token.included = included ? 1 : 0;
      setTokenIncludedTileState(tile, included);
      checkbox.setAttribute(
        "aria-label",
        included ? `${token.name} is included` : `Include ${token.name}`
      );
      applyTokenOverviewFilter(grid, empty, filterSelect.value, grid.children.length);
      showToast(included ? "Token marked as included." : "Token marked as not included.");
    } catch (error) {
      checkbox.checked = !included;
      showToast(error.message, true);
    } finally {
      checkbox.disabled = false;
    }
  }

  function closeTokenOverview() {
    handleStatsViewChange();
  }

function getSelectedProfileOwner() {
  const selection = document.getElementById("statsViewSelect").value;
  return selection.startsWith("player:") ? selection.slice("player:".length) : "";
}

function handleStatsViewChange() {
  const selector = document.getElementById("statsViewSelect");
  const owner = getSelectedProfileOwner();
  switchStatsView(owner ? "player" : "total");
  if (owner) {
    renderPlayerProfile();
  } else {
    document.body.removeAttribute("data-player-color-preference");
  }
  if (document.activeElement === selector) selector.blur();
}

function getPlayerChartColorMap(additionalOwners = []) {
  const quarterlyOwners = statsData?.quarterly_player_stats?.series?.map(player => player.owner) || [];
  const owners = Array.from(new Set([...quarterlyOwners, ...additionalOwners]))
    .sort((a, b) => a.localeCompare(b));
  return new Map(owners.map((owner, index) => [
    owner,
    PLAYER_WIN_CHART_COLORS[index % PLAYER_WIN_CHART_COLORS.length]
  ]));
}

  function openPlayerProfile(owner) {
    const select = document.getElementById("statsViewSelect");
    const value = `player:${owner}`;
    const option = Array.from(select.options).find(item => item.value === value);
    if (!option) return;

    select.value = value;
    handleStatsViewChange();
  }

  function renderPlayerWinsPie(players) {
    const container = document.getElementById("playerWinsPieChart");
    container.replaceChildren();

    if (!players.length) {
      const empty = document.createElement("div");
      empty.className = "player-wins-empty";
      empty.textContent = "Geen overwinningen in deze periode.";
      container.appendChild(empty);
      return;
    }

    const svgNamespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNamespace, "svg");
    const center = 100;
    const radius = 88;
    const totalWins = players.reduce((sum, player) => sum + player.wins, 0);
    const playerColors = getPlayerChartColorMap(players.map(player => player.owner));
    svg.setAttribute("viewBox", "0 0 200 200");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Aandeel per speler in ${totalWins} overwinningen in totaal`);

    const clickableSlice = (element, player, percentage) => {
      const color = playerColors.get(player.owner);
      const openProfile = () => openPlayerProfile(player.owner);
      element.setAttribute("fill", color);
      element.setAttribute("stroke", "#0b0f17");
      element.setAttribute("stroke-width", "2");
      element.setAttribute("tabindex", "0");
      element.setAttribute("role", "button");
      element.setAttribute(
        "aria-label",
        `${player.owner}: ${player.wins} ${player.wins === 1 ? "overwinning" : "overwinningen"}, ${percentage.toFixed(1)}% van alle overwinningen. Open het spelersprofiel.`
      );
      element.classList.add("player-wins-slice");
      element.addEventListener("click", openProfile);
      element.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openProfile();
        }
      });

      const title = document.createElementNS(svgNamespace, "title");
      title.textContent = `${player.owner}: ${player.wins} ${player.wins === 1 ? "overwinning" : "overwinningen"} (${percentage.toFixed(1)}%)`;
      element.appendChild(title);
    };

    const activePlayers = players.filter(player => player.wins > 0);
    if (totalWins === 0) {
      const emptyCircle = document.createElementNS(svgNamespace, "circle");
      emptyCircle.setAttribute("cx", center);
      emptyCircle.setAttribute("cy", center);
      emptyCircle.setAttribute("r", radius);
      emptyCircle.setAttribute("fill", "#1b2534");
      emptyCircle.setAttribute("stroke", "#4b5563");
      emptyCircle.setAttribute("stroke-width", "2");
      svg.appendChild(emptyCircle);

      const emptyText = document.createElementNS(svgNamespace, "text");
      emptyText.setAttribute("x", center);
      emptyText.setAttribute("y", center);
      emptyText.setAttribute("text-anchor", "middle");
      emptyText.setAttribute("dominant-baseline", "middle");
      emptyText.setAttribute("fill", "#a69f92");
      emptyText.textContent = "Geen overwinningen";
      svg.appendChild(emptyText);
    } else if (activePlayers.length === 1) {
      const player = activePlayers[0];
      const circle = document.createElementNS(svgNamespace, "circle");
      circle.setAttribute("cx", center);
      circle.setAttribute("cy", center);
      circle.setAttribute("r", radius);
      clickableSlice(circle, player, 100);
      svg.appendChild(circle);
    } else {
      let startAngle = -Math.PI / 2;
      activePlayers.forEach(player => {
        const percentage = (player.wins / totalWins) * 100;
        const endAngle = startAngle + (percentage / 100) * Math.PI * 2;
        const startX = center + radius * Math.cos(startAngle);
        const startY = center + radius * Math.sin(startAngle);
        const endX = center + radius * Math.cos(endAngle);
        const endY = center + radius * Math.sin(endAngle);
        const largeArc = percentage > 50 ? 1 : 0;
        const path = document.createElementNS(svgNamespace, "path");
        path.setAttribute(
          "d",
          `M ${center} ${center} L ${startX} ${startY} A ${radius} ${radius} 0 ${largeArc} 1 ${endX} ${endY} Z`
        );
        clickableSlice(path, player, percentage);
        svg.appendChild(path);
        startAngle = endAngle;
      });
    }

    const pie = document.createElement("div");
    pie.className = "player-wins-pie";
    pie.appendChild(svg);
    const legend = document.createElement("div");
    legend.className = "player-wins-legend";

    players.forEach(player => {
      const percentage = totalWins ? (player.wins / totalWins) * 100 : 0;
      const item = document.createElement("button");
      item.type = "button";
      item.className = "player-wins-legend-item";
      item.addEventListener("click", () => openPlayerProfile(player.owner));

      const swatch = document.createElement("span");
      swatch.className = "player-wins-legend-swatch";
      swatch.style.backgroundColor = playerColors.get(player.owner);

      const name = document.createElement("span");
      name.className = "player-wins-legend-name";
      name.textContent = player.owner;

      const value = document.createElement("span");
      value.className = "player-wins-legend-value";
      value.textContent = `${player.wins} ${player.wins === 1 ? "overwinning" : "overwinningen"} · ${percentage.toFixed(1)}%`;

      item.append(swatch, name, value);
      legend.appendChild(item);
    });

    container.append(pie, legend);
  }

function renderPlayerQuarterlyWinrateChart(data) {
  const container = document.getElementById("playerQuarterlyWinrateChart");
  if (!container) return;
  container.replaceChildren();

  const quarters = data?.quarters || [];
  const totalGames = data?.total_games || [];
  const series = data?.series || [];
  if (!quarters.length || !series.length) {
    const empty = document.createElement("div");
    empty.className = "player-quarterly-empty";
    empty.textContent = "Geen kwartaalgegevens over winstpercentages voor deze periode.";
    container.appendChild(empty);
    return;
  }

  const svgNamespace = "http://www.w3.org/2000/svg";
  const chartHeight = 280;
  const chartWidth = 760;
  const plot = { left: 48, right: chartWidth - 16, top: 16, bottom: 232 };
  const plotHeight = plot.bottom - plot.top;
  const labelStep = Math.max(1, Math.ceil(quarters.length / 8));
  const playerColors = getPlayerChartColorMap(series.map(player => player.owner));
  const xForIndex = index => quarters.length === 1
    ? (plot.left + plot.right) / 2
    : plot.left + index * (plot.right - plot.left) / (quarters.length - 1);
  const yForRate = rate => plot.bottom - (rate / 100) * plotHeight;
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", `0 0 ${chartWidth} ${chartHeight}`);
  svg.setAttribute("width", chartWidth);
  svg.setAttribute("height", chartHeight);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Winstpercentage per speler per kalenderkwartaal");

  [0, 25, 50, 75, 100].forEach(rate => {
    const y = yForRate(rate);
    const gridline = document.createElementNS(svgNamespace, "line");
    gridline.setAttribute("x1", plot.left);
    gridline.setAttribute("x2", plot.right);
    gridline.setAttribute("y1", y);
    gridline.setAttribute("y2", y);
    gridline.setAttribute("class", "player-quarterly-gridline");
    svg.appendChild(gridline);

    const label = document.createElementNS(svgNamespace, "text");
    label.setAttribute("x", plot.left - 8);
    label.setAttribute("y", y + 4);
    label.setAttribute("text-anchor", "end");
    label.textContent = `${rate}%`;
    svg.appendChild(label);
  });

  quarters.forEach((quarter, index) => {
    if (index % labelStep !== 0 && index !== quarters.length - 1) return;
    const label = document.createElementNS(svgNamespace, "text");
    label.setAttribute("x", xForIndex(index));
    label.setAttribute("y", plot.bottom + 17);
    label.setAttribute("text-anchor", "middle");
    const quarterName = document.createElementNS(svgNamespace, "tspan");
    quarterName.textContent = quarter;
    label.appendChild(quarterName);
    const gameCount = document.createElementNS(svgNamespace, "tspan");
    gameCount.setAttribute("x", xForIndex(index));
    gameCount.setAttribute("dy", "13");
    gameCount.setAttribute("class", "player-quarterly-game-count");
    gameCount.textContent = `${totalGames[index] || 0} games`;
    label.appendChild(gameCount);
    svg.appendChild(label);
  });

  const legend = document.createElement("div");
  legend.className = "player-quarterly-legend";
  series.forEach(player => {
    const color = playerColors.get(player.owner);
    const legendItem = document.createElement("div");
    legendItem.className = "player-quarterly-legend-item";

    const swatch = document.createElement("span");
    swatch.className = "player-quarterly-legend-swatch";
    swatch.style.backgroundColor = color;

    const name = document.createElement("span");
    name.textContent = player.owner;
    legendItem.append(swatch, name);
    legend.appendChild(legendItem);

    const segments = [];
    let segment = [];
    player.values.forEach((value, index) => {
      if (!value) {
        if (segment.length) segments.push(segment);
        segment = [];
        return;
      }
      segment.push({ index, value, x: xForIndex(index), y: yForRate(value.winrate) });
    });
    if (segment.length) segments.push(segment);

    segments.forEach(points => {
      if (points.length > 1) {
        const path = document.createElementNS(svgNamespace, "path");
        path.setAttribute("d", points.map((point, index) =>
          `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
        ).join(" "));
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", color);
        path.setAttribute("stroke-width", "2");
        path.setAttribute("stroke-dasharray", "1 5");
        path.setAttribute("stroke-opacity", "0.72");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.appendChild(path);
      }

      points.forEach(point => {
        const circle = document.createElementNS(svgNamespace, "circle");
        circle.setAttribute("cx", point.x);
        circle.setAttribute("cy", point.y);
        circle.setAttribute("r", "4");
        circle.setAttribute("fill", color);
        circle.setAttribute("stroke", "#101722");
        circle.setAttribute("stroke-width", "2");
        const title = document.createElementNS(svgNamespace, "title");
        title.textContent = `${player.owner} · ${quarters[point.index]}: ${point.value.winrate}% (${point.value.wins} overwinningen / ${point.value.games} games); ${totalGames[point.index] || 0} games in dit kwartaal`;
        circle.appendChild(title);
        svg.appendChild(circle);
      });
    });
  });

  svg.classList.add("player-quarterly-chart-svg");
  container.append(svg, legend);
}


// Commander links and color-combination grid
function setStatsPodFilter(podVal) {
    statsPodFilter = podVal;
    ["all", "3", "4"].forEach(val => {
      const btn = document.getElementById(`podFilterBtn_${val}`);
      if (btn) btn.classList.toggle("active", val === podVal);
    });
    loadStats();
  }

function setRecentGamesExpanded(expanded) {
  recentGamesExpanded = expanded;
  recentGamesPage = 0;
  renderRecentGames();
}

function setRecentGamesPage(page) {
  recentGamesPage = page;
  renderRecentGames();
}

function renderSeatWinrateChart(seats) {
  const container = document.getElementById("seatWinrateChart");
  if (!container) return;

  const data = Array.isArray(seats) ? seats : [];
  container.innerHTML = `
    <div class="seat-winrate-y-axis" aria-hidden="true">
      <span>100%</span>
      <span>75%</span>
      <span>50%</span>
      <span>25%</span>
      <span>0%</span>
    </div>
    <div class="seat-winrate-bars" role="img" aria-label="Staafdiagram van winstpercentages per zitplaats">
      ${data.map(seat => `
        <div class="seat-winrate-item" style="--seat-height:${seat.winrate}%">
          <span class="seat-winrate-value">${seat.winrate}%</span>
          <div class="seat-winrate-track" title="Zitplaats ${seat.seat_order}: ${seat.winrate}% winstpercentage, ${seat.wins} overwinningen in ${seat.games} games">
            <div class="seat-winrate-bar"></div>
            <span class="seat-winrate-games">${seat.games}</span>
          </div>
          <span class="seat-winrate-label">Zitplaats ${seat.seat_order}</span>
        </div>
      `).join("")}
    </div>
  `;
}

function getActualCommanderAverageWinrate(commanders) {
  return commanders.length
    ? commanders.reduce((total, commander) => total + commander.winrate, 0) / commanders.length
    : 0;
}

function renderActualCommanderStatsChart(commanders, showOwner = false, averageWinrate = null) {
  if (!commanders.length) {
    return `<p class="actual-commander-stats-empty">Geen games in deze periode.</p>`;
  }

  const average = averageWinrate === null
    ? getActualCommanderAverageWinrate(commanders)
    : averageWinrate;
  const axisHtml = `
    <div class="actual-commander-stats-axis">
      <span>Commander</span>
      <div class="actual-commander-stats-axis-track">
        <span class="actual-commander-axis-tick" style="left:0%;">0%</span>
        <span class="actual-commander-axis-tick" style="left:50%;">50%</span>
        <span class="actual-commander-axis-tick" style="left:100%;">100%</span>
        <span class="actual-commander-average-marker" style="left:${average}%;">
          <span>Gemiddeld ${average.toFixed(1)}%</span>
        </span>
      </div>
      <span class="actual-commander-stats-axis-result">Winstpercentage</span>
    </div>
  `;
  const rowsHtml = commanders.map(commander => `
      <div class="actual-commander-stat-row" style="--average-rate:${average}%; --commander-rate:${commander.winrate}%;">
        <div class="actual-commander-stat-identity">
          <div class="actual-commander-stat-line">
            <span class="actual-commander-stat-name">${renderScryfallCommanderLinks(commander.actual_commander)}</span>
            ${showOwner ? `<span class="actual-commander-stat-owner">${escapeHtml(commander.owner)}</span>` : ""}
            <span class="actual-commander-stat-pips">${renderPips(commander.colors, 15)}</span>
          </div>
        </div>
        <div class="actual-commander-stat-bar" title="${commander.winrate}% winstpercentage · ${commander.wins} overwinningen in ${commander.games_played} games">
          <span></span>
        </div>
        <div class="actual-commander-stat-result">
          <strong>${commander.winrate}%</strong>
          <span>${commander.wins}-${commander.games_played - commander.wins}</span>
        </div>
      </div>
    `).join("");
  return `${axisHtml}<div class="actual-commander-stats-rows">${rowsHtml}</div>`;
}

function renderActualCommanderStats(commanders) {
  const container = document.getElementById("actualCommanderStatsList");
  if (!container) return;

  const pageSize = 10;
  const pageCount = Math.ceil(commanders.length / pageSize);
  actualCommanderStatsPage = Math.max(0, Math.min(actualCommanderStatsPage, pageCount - 1));
  const start = actualCommanderStatsPage * pageSize;
  const visibleCommanders = commanders.slice(start, start + pageSize);
  const averageWinrate = getActualCommanderAverageWinrate(commanders);
  const paginationHtml = pageCount > 1 ? `
    <div class="actual-commander-stats-pagination">
      <span>${start + 1}-${Math.min(start + pageSize, commanders.length)} of ${commanders.length}</span>
      <div>
        <button type="button" class="small secondary" aria-label="Vorige commanderpagina"
          onclick="setActualCommanderStatsPage(${actualCommanderStatsPage - 1})"
          ${actualCommanderStatsPage === 0 ? "disabled" : ""}>&lt;</button>
        <span>${actualCommanderStatsPage + 1} of ${pageCount}</span>
        <button type="button" class="small secondary" aria-label="Volgende commanderpagina"
          onclick="setActualCommanderStatsPage(${actualCommanderStatsPage + 1})"
          ${actualCommanderStatsPage >= pageCount - 1 ? "disabled" : ""}>&gt;</button>
      </div>
    </div>
  ` : "";

  container.innerHTML = commanders.length
    ? `${renderActualCommanderStatsChart(visibleCommanders, true, averageWinrate)}${paginationHtml}`
    : `<p class="actual-commander-stats-empty">Geen games in deze periode.</p>`;
}

function setActualCommanderStatsPage(page) {
  actualCommanderStatsPage = page;
  renderActualCommanderStats(statsData?.actual_commander_stats || []);
}

function renderRecentGames() {
  const container = document.getElementById("recentGamesList");
  if (!container) return;

  const games = statsData?.recent_games || [];
  let visibleGames = games.slice(0, 2);

  if (recentGamesExpanded) {
    const pageSize = 10;
    const pageCount = Math.max(1, Math.ceil(games.length / pageSize));
    recentGamesPage = Math.min(recentGamesPage, pageCount - 1);
    visibleGames = games.slice(recentGamesPage * pageSize, (recentGamesPage + 1) * pageSize);
  }

  const gamesHtml = visibleGames.map(g => {
    const playersHtml = g.participants.map(p => {
      const deckName = p.commander_2 ? `${p.commander_1} & ${p.commander_2}` : p.commander_1;
      const cmd = p.is_alternative
        ? `${deckName} <span style="color:var(--gold-bright);">(played ${p.played_commander})</span>`
        : deckName;
      return `<div style="font-size:0.96rem; ${p.is_winner ? 'color:var(--success); font-weight:700;' : 'color:var(--muted);'}">
        #${p.seat_order} ${cmd} (${p.owner}) ${p.is_winner ? '🏆' : ''}
      </div>`;
    }).join("");
    return `
      <div style="background:rgba(12, 18, 28, 0.56); border:1px solid var(--border-subtle); border-radius:10px; padding:10px; margin-bottom:8px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <span style="font-size:0.9rem; color:var(--gold-bright);">${g.played_date} • Turn ${g.turns} (${g.win_condition})</span>
          <div style="display:flex; gap:6px;">
            <button type="button" class="small secondary" style="padding:3px 10px; font-size:0.72rem; margin:0;" onclick="startEditGame(${g.id})">Edit</button>
            <button type="button" class="small danger" style="padding:3px 10px; font-size:0.72rem; margin:0;" onclick="deleteGame(${g.id})">Del</button>
          </div>
        </div>
        ${playersHtml}
      </div>
    `;
  }).join("");

  let footerHtml = "";
  if (!recentGamesExpanded) {
    if (games.length > 2) {
      footerHtml = `
        <div style="display:flex; justify-content:flex-end; margin-top:4px;">
          <button type="button" class="small secondary" onclick="setRecentGamesExpanded(true)">View all</button>
        </div>
      `;
    }
  } else {
    const pageSize = 10;
    const pageCount = Math.max(1, Math.ceil(games.length / pageSize));
    footerHtml = `
      <div style="display:flex; justify-content:flex-end; align-items:center; gap:8px; margin-top:4px;">
        <button type="button" class="small secondary" style="margin:0;" onclick="setRecentGamesPage(${recentGamesPage - 1})"
          ${recentGamesPage === 0 ? "disabled" : ""}>&lt;</button>
        <span style="font-size:0.9rem; color:var(--muted);">${recentGamesPage + 1} of ${pageCount}</span>
        <button type="button" class="small secondary" style="margin:0;" onclick="setRecentGamesPage(${recentGamesPage + 1})"
          ${recentGamesPage >= pageCount - 1 ? "disabled" : ""}>&gt;</button>
      </div>
    `;
  }

  container.innerHTML = (gamesHtml || `<span style="color:var(--muted); font-size:0.96rem;">Geen recente games in deze periode.</span>`) + footerHtml;
}

function escapeHtml(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, character => entities[character]);
}

function scryfallSearchUrl(cardName) {
  return `https://scryfall.com/search?q=${encodeURIComponent(`!"${cardName}"`)}`;
}

function renderScryfallCommanderLinks(commanderName) {
  return String(commanderName || "").split(" & ").map(cardName => `
    <a class="scryfall-card-link" href="${scryfallSearchUrl(cardName)}" target="_blank" rel="noopener noreferrer">
      ${escapeHtml(cardName)}
    </a>
  `).join(' <span class="commander-pair-separator">&amp;</span> ');
}

function getColorIdentityKey(colors) {
  const identity = new Set(colors || []);
  const coloredKey = WUBRG_ORDER.filter(color => identity.has(color)).join("");
  return coloredKey || "C";
}

function renderColorComboGrid(
  owner,
  activeIds,
  inactiveIds,
  activeCounts = {},
  inactiveCounts = {},
  winsByIdentity = {},
  highlightMode = "off",
  glowingKey = null
) {
  const activeSet = new Set(activeIds || []);
  const inactiveSet = new Set(inactiveIds || []);

  const tilesHtml = ALL_32_COMBINATIONS.map(combo => {
    const activeCount = activeCounts[combo.key] || 0;
    const inactiveCount = inactiveCounts[combo.key] || 0;
    const hasActive = activeSet.has(combo.key) || activeCount > 0;
    const hasInactiveOnly = !hasActive && (inactiveSet.has(combo.key) || inactiveCount > 0);

    let stateClass = "missing";
    let statusLabel = "0 decks";
    if (hasActive) {
      stateClass = "owned";
      const count = activeCount || 1;
      statusLabel = `${count} ${count === 1 ? "deck" : "decks"}`;
    } else if (hasInactiveOnly) {
      stateClass = "owned-inactive";
      const count = inactiveCount || 1;
      statusLabel = `${count} non-actief`;
    }
    const wins = winsByIdentity[combo.key] || 0;
    const hasDeck = hasActive || hasInactiveOnly;
    const isBright = hasDeck && (
      (highlightMode === "won" && wins > 0) ||
      (highlightMode === "neverwon" && wins === 0)
    );
    const isPastel = hasDeck && (
      (highlightMode === "won" && wins === 0) ||
      (highlightMode === "neverwon" && wins > 0)
    );
    const highlightClass = isBright
      ? "combo-highlighted combo-highlight-bright"
      : isPastel
        ? "combo-highlighted combo-highlight-pastel"
        : "";
    const glowClass = isBright && combo.key === glowingKey ? "combo-glow" : "";

    return `
      <button type="button" class="combo-tile ${stateClass} ${highlightClass} ${glowClass}" data-color-key="${combo.key}"
              title="${combo.name} (${combo.key}) - ${statusLabel} - ${wins} ${wins === 1 ? "overwinning" : "overwinningen"}"
              aria-label="Toon de ${combo.name}-commanders van ${escapeHtml(owner)}; ${wins} ${wins === 1 ? "overwinning" : "overwinningen"}">
        <span class="combo-pips">${renderPips(combo.colors, 18)}</span>
        <span class="combo-name">${combo.name}</span>
        <span class="combo-status-tag">${statusLabel}</span>
      </button>
    `;
  }).join("");

  return `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <h2 style="margin:0;">Kleurencombinaties</h2>
        <span style="font-family:var(--font-display); font-size:0.85rem; color:var(--gold-bright); font-weight:700;">
          ${activeSet.size} / 32
        </span>
      </div>
      <div class="combo-highlight-controls">
        <div class="combo-highlight-switch" role="group" aria-label="Markeer kleurencombinaties">
          <button type="button" class="combo-highlight-mode ${highlightMode === "won" ? "active" : ""}"
                  data-highlight-mode="won" aria-pressed="${highlightMode === "won"}">won</button>
          <button type="button" class="combo-highlight-mode ${highlightMode === "neverwon" ? "active" : ""}"
                  data-highlight-mode="neverwon" aria-pressed="${highlightMode === "neverwon"}">neverwon</button>
          <button type="button" class="combo-highlight-mode ${highlightMode === "off" ? "active" : ""}"
                  data-highlight-mode="off" aria-pressed="${highlightMode === "off"}">off</button>
        </div>
        <button type="button" class="combo-glow-button">Glow</button>
      </div>
      <div class="combo-grid" data-highlight-mode="${highlightMode}">${tilesHtml}</div>
    </div>
  `;
}


function getRegisteredDeckCount(owner = null) {
  return commanders.filter(deck =>
    !deck.is_deleted &&
    (!owner || deck.owner === owner)
  ).length;
}

// Stats data and player profile rendering
  async function loadStats() {
    const minGames = document.getElementById("minGamesFilter").value || 1;
    const period = document.getElementById("timePeriodFilter").value || "all";
    const res = await fetch(`/api/stats?min_games=${minGames}&period=${period}&pod_size=${statsPodFilter}`);
    statsData = await res.json();

    document.getElementById("headerGameCount").textContent = `${statsData.total_games} Games`;
    document.getElementById("kpiTotalGames").textContent = statsData.total_games;
    document.getElementById("kpiAvgTurns").textContent = statsData.avg_turns;
    document.getElementById("kpiTotalDecks").textContent = getRegisteredDeckCount();
    document.getElementById("kpiTotalWins").textContent = statsData.player_stats.reduce(
      (total, player) => total + (Number(player.wins) || 0),
      0
    );

    const leaderboard = document.getElementById("playerLeaderboardBody");
    leaderboard.innerHTML = statsData.player_stats.map((p, index) => `
      <tr>
        <td><button type="button" class="player-leaderboard-link" data-player-index="${index}">${p.owner}</button></td>
        <td>${p.games_played}</td>
        <td>${p.wins}</td>
        <td><strong>${p.winrate}%</strong></td>
      </tr>
    `).join("") || `<tr><td colspan="4" style="color:var(--muted);">Geen games in deze periode.</td></tr>`;
    leaderboard.querySelectorAll(".player-leaderboard-link").forEach(button => {
      button.addEventListener("click", () => {
        const player = statsData.player_stats[Number(button.dataset.playerIndex)];
        if (player) openPlayerProfile(player.owner);
      });
    });
    renderPlayerQuarterlyWinrateChart(statsData.quarterly_player_stats);

    document.getElementById("topPlayedBody").innerHTML = statsData.top_played.map(c => `
      <tr>
        <td>${c.display_name}</td>
        <td>${c.owner}</td>
        <td>${c.games_played}</td>
        <td>${c.wins}</td>
      </tr>
    `).join("") || `<tr><td colspan="4" style="color:var(--muted);">Geen gegevens voor deze periode.</td></tr>`;

    document.getElementById("topWinrateBody").innerHTML = statsData.top_winrate.map(c => `
      <tr>
        <td>${c.display_name} <span style="color:var(--muted); font-size:0.9rem;">(${c.owner})</span></td>
        <td>${c.wins}W - ${c.games_played - c.wins}L</td>
        <td><strong>${c.winrate}%</strong></td>
      </tr>
    `).join("") || `<tr><td colspan="3" style="color:var(--muted);">Geen commanders voldoen aan het minimumaantal games.</td></tr>`;

    actualCommanderStatsPage = 0;
    renderActualCommanderStats(statsData.actual_commander_stats);

    renderSeatWinrateChart(statsData.seat_stats);

    const totalG = statsData.total_games || 1;
    document.getElementById("winconBreakdown").innerHTML = statsData.wincon_stats.map(w => {
      const pct = Math.round((w.count / totalG) * 100);
      return `
        <div style="margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; font-size:0.96rem;">
            <span>${w.win_condition}</span>
            <span>${w.count} (${pct}%)</span>
          </div>
          <div class="bar-wrap"><div class="bar-fill" style="width:${pct}%;"></div></div>
        </div>
      `;
    }).join("") || `<span style="color:var(--muted); font-size:0.96rem;">Geen games in deze periode.</span>`;

    renderRecentGames();

    const owners = Object.keys(statsData.player_profiles);
    const select = document.getElementById("statsViewSelect");
    const currentSelection = select.value;
    select.innerHTML = "";
    select.add(new Option("Overall", "overall"));
    owners.forEach(owner => select.add(new Option(owner, `player:${owner}`)));
    select.value = owners.some(owner => `player:${owner}` === currentSelection)
      ? currentSelection
      : "overall";
    handleStatsViewChange();
    renderPlayerWinsPie(statsData.player_stats);
  }

  function setPlayerSort(column) {
    if (playerDeckSortBy === column) {
      playerDeckSortDir = playerDeckSortDir === "asc" ? "desc" : "asc";
    } else {
      playerDeckSortBy = column;
      playerDeckSortDir = "desc";
    }
    renderPlayerProfile();
  }

  function handlePlayerSearchInput(val) {
    playerDeckSearch = val.toLowerCase();
    renderPlayerProfile();
  }

  function formatPowerVoteDate(value) {
    const timestamp = String(value || "");
    const normalized = timestamp.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
    const date = new Date(normalized);
    return Number.isNaN(date.getTime())
      ? timestamp
      : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function formatPowerVoteTimestamp(value) {
    const timestamp = String(value || "");
    const normalized = timestamp.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
    const date = new Date(normalized);
    return Number.isNaN(date.getTime())
      ? timestamp
      : date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit"
      });
  }

  function renderPowerLevelVoteHistoryChart(history, commanderName) {
    if (!Array.isArray(history) || history.length === 0) {
      return `<p class="player-power-level-empty">Voor dit deck is nog geen stemgeschiedenis vastgelegd.</p>`;
    }

    const width = 760;
    const height = 280;
    const plot = { left: 48, right: width - 16, top: 16, bottom: 232 };
    const plotWidth = plot.right - plot.left;
    const plotHeight = plot.bottom - plot.top;
    const voterNames = [...new Set(history.map(vote => vote.owner))]
      .sort((a, b) => a.localeCompare(b));
    const voterColors = getPlayerChartColorMap(voterNames);
    const points = history.map((vote, index) => {
      const level = Math.min(5, Math.max(1, Number(vote.power_level) || 1));
      return {
        x: history.length === 1 ? plot.left + plotWidth / 2 : plot.left + index / (history.length - 1) * plotWidth,
        y: plot.top + (5 - level) / 4 * plotHeight,
        level,
        vote
      };
    });
    const gridLines = [1, 2, 3, 4, 5].map(level => {
      const y = plot.top + (5 - level) / 4 * plotHeight;
      return `
        <line class="player-quarterly-gridline" x1="${plot.left}" y1="${y}" x2="${plot.right}" y2="${y}"></line>
        <text x="${plot.left - 8}" y="${y + 4}" text-anchor="end">${level}</text>
      `;
    }).join("");
    const lineSegments = points.slice(1).map((point, index) => {
      const previous = points[index];
      const color = voterColors.get(point.vote.owner) || "#d9932c";
      return `
        <line class="player-power-level-chart-line"
              x1="${previous.x}" y1="${previous.y}" x2="${point.x}" y2="${point.y}"
              stroke="${color}"></line>
      `;
    }).join("");
    const labelIndexes = history.length <= 4
      ? history.map((_, index) => index)
      : [...new Set([0, Math.round((history.length - 1) / 3), Math.round((history.length - 1) * 2 / 3), history.length - 1])];
    const dateLabels = labelIndexes.map(index => `
      <text x="${points[index].x}" y="${plot.bottom + 17}" text-anchor="middle">
        ${escapeHtml(formatPowerVoteDate(history[index].voted_at))}
      </text>
    `).join("");
    const votePoints = points.map(point => {
      const description = `${formatPowerVoteTimestamp(point.vote.voted_at)} — ${point.vote.owner}: niveau ${point.level}`;
      const color = voterColors.get(point.vote.owner) || "#d9932c";
      return `
        <g>
          <title>${escapeHtml(description)}</title>
          <circle class="player-power-level-chart-point" cx="${point.x}" cy="${point.y}" r="4"
                  fill="${color}" stroke="#101722" stroke-width="2"></circle>
        </g>
      `;
    }).join("");
    const legend = voterNames.map(owner => {
      const color = voterColors.get(owner) || "#d9932c";
      return `
        <div class="player-quarterly-legend-item">
          <span class="player-quarterly-legend-swatch" style="background-color:${color}"></span>
          <span>${escapeHtml(owner)}</span>
        </div>
      `;
    }).join("");

    return `
      <div class="player-power-level-chart-wrap">
        <p class="player-power-level-chart-help">Elk punt is een uitgebrachte stem, weergegeven in chronologische volgorde. Beweeg over een punt om te zien wie heeft gestemd en welk niveau diegene heeft gekozen.</p>
        <svg class="player-quarterly-chart-svg player-power-level-vote-chart" viewBox="0 0 ${width} ${height}" role="img"
             aria-label="Alle powerlevelstemmen door de tijd heen voor ${escapeHtml(commanderName)}">
          <title>Stemgeschiedenis van ${escapeHtml(commanderName)}</title>
          ${gridLines}
          ${lineSegments}
          ${votePoints}
          ${dateLabels}
        </svg>
        <div class="player-quarterly-legend">${legend}</div>
      </div>
    `;
  }

  function renderPlayerProfile() {
    const owner = getSelectedProfileOwner();
    const container = document.getElementById("playerProfileContent");
    if (owner !== colorComboProfileOwner) {
      colorComboProfileOwner = owner;
      glowingPlayerColorCombo = null;
    }
    if (!owner || !statsData || !statsData.player_profiles[owner]) {
      document.body.removeAttribute("data-player-color-preference");
      container.innerHTML = `<div class="card">Er zijn nog geen spelersgegevens beschikbaar.</div>`;
      return;
    }
    const p = statsData.player_profiles[owner];
    const deckCount = getRegisteredDeckCount(p.owner);
    const preferenceColors = ["W", "U", "B", "R", "G"];
    const preferredColor = preferenceColors.reduce((preferred, color) =>
      (p.color_counts[color] || 0) > (p.color_counts[preferred] || 0) ? color : preferred,
      preferenceColors[0]
    );
    if ((p.color_counts[preferredColor] || 0) > 0) {
      document.body.dataset.playerColorPreference = preferredColor;
    } else {
      document.body.removeAttribute("data-player-color-preference");
    }

    const colorComboWins = {};
    p.commanders.forEach(deck => {
      const colorKey = getColorIdentityKey(deck.colors);
      colorComboWins[colorKey] = (colorComboWins[colorKey] || 0) + deck.wins;
    });
    const comboGridCardHtml = renderColorComboGrid(
      owner,
      p.active_identities,
      p.inactive_identities,
      p.active_identity_counts,
      p.inactive_identity_counts,
      colorComboWins,
      playerColorComboHighlightMode,
      glowingPlayerColorCombo && glowingPlayerColorCombo.owner === owner
        ? glowingPlayerColorCombo.key
        : null
    );

    const colorNames = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green", C: "Colorless" };
    const maxCol = Math.max(...Object.values(p.color_counts), 1);

    const colorBarsHtml = ["W", "U", "B", "R", "G", "C"].map(col => {
      const count = p.color_counts[col] || 0;
      const pct = Math.round((count / maxCol) * 100);
      return `
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
          <span style="display:inline-flex; align-items:center;">${getManaImgHtml(col, 22)}</span>
          <span style="width:76px; font-size:0.96rem;">${colorNames[col]}</span>
          <div class="bar-wrap" style="flex:1; margin:0;">
            <div class="bar-fill" style="width:${pct}%;"></div>
          </div>
          <span style="width:24px; text-align:right; font-size:0.96rem;">${count}</span>
        </div>
      `;
    }).join("");

    let decks = [...p.commanders];
    if (playerDeckSearch) {
      decks = decks.filter(c => c.display_name.toLowerCase().includes(playerDeckSearch));
    }

    decks.sort((a, b) => {
      let valA, valB;
      if (playerDeckSortBy === "name") {
        valA = a.display_name.toLowerCase();
        valB = b.display_name.toLowerCase();
        return playerDeckSortDir === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA);
      } else if (playerDeckSortBy === "games_played") {
        valA = a.games_played;
        valB = b.games_played;
      } else if (playerDeckSortBy === "wins") {
        valA = a.wins;
        valB = b.wins;
      } else if (playerDeckSortBy === "winrate") {
        valA = a.winrate;
        valB = b.winrate;
      }
      return playerDeckSortDir === "asc" ? valA - valB : valB - valA;
    });

    const getSortIndicator = (col) => {
      if (playerDeckSortBy !== col) return "";
      return playerDeckSortDir === "asc" ? " ▲" : " ▼";
    };

    const powerLevelDecks = Array.isArray(p.power_level_decks) ? p.power_level_decks : [];
    const ratingsByVoter = new Map();
    powerLevelDecks.forEach(deck => {
      (Array.isArray(deck.votes) ? deck.votes : []).forEach(vote => {
        const key = String(vote.owner).trim().toLowerCase();
        const rating = Number(vote.power_level);
        if (!key || !Number.isFinite(rating)) return;
        const current = ratingsByVoter.get(key) || { owner: vote.owner, total: 0, deckCount: 0 };
        current.total += rating;
        current.deckCount += 1;
        ratingsByVoter.set(key, current);
      });
    });
    const averageRatingsHtml = [...ratingsByVoter.values()]
      .sort((a, b) => a.owner.localeCompare(b.owner))
      .map(rating => {
        const average = (rating.total / rating.deckCount).toFixed(1);
        const deckLabel = rating.deckCount === 1 ? "deck" : "decks";
        return `
          <div class="player-power-level-average">
            <strong>${escapeHtml(rating.owner)}</strong>
            <span>Gem. ${average}</span>
            <small>${rating.deckCount} ${deckLabel}</small>
          </div>
        `;
      }).join("");

    const powerLevelDecksHtml = powerLevelDecks.map(deck => {
      const votes = Array.isArray(deck.votes) ? deck.votes : [];
      const votesHtml = votes.length
        ? votes.map(vote => `
            <span class="player-power-level-vote">
              <span>${escapeHtml(vote.owner)}</span>
              <strong>LV. ${vote.power_level}</strong>
            </span>
          `).join("")
        : `<span class="player-power-level-no-votes">Nog geen stemmen</span>`;
      const deckId = String(deck.id);
      const voteCountLabel = votes.length === 1 ? "1 stem" : `${votes.length} stemmen`;
      return `
        <div class="player-power-level-row">
          <button type="button" class="player-power-level-summary" data-deck-id="${deckId}"
                  aria-expanded="false" aria-controls="player-power-level-details-${deckId}"
                  title="Toon deckdetails">
            <span class="player-power-level-summary-name">
              <strong>${escapeHtml(deck.display_name)}</strong>
              ${deck.is_active ? "" : `<span class="player-power-level-inactive">Inactief</span>`}
            </span>
            <span class="player-power-level-summary-votes">${votes.length ? voteCountLabel : "Geen stemmen"}</span>
            <span class="player-power-level-current">
              <span>Huidig</span>
              ${getPowerImgHtml(deck.power_level, 26)}
            </span>
          </button>
          <div class="player-power-level-details" id="player-power-level-details-${deckId}" hidden>
            <div class="player-power-level-votes">
              <span class="player-power-level-votes-label">Meest recente beoordelingen</span>
              <div class="player-power-level-vote-list">${votesHtml}</div>
            </div>
            <div class="player-power-level-history" id="player-power-level-history-${deckId}"
                 data-deck-id="${deckId}" hidden></div>
          </div>
        </div>
      `;
    }).join("");

    const decksHtml = decks.map(c => `
      <tr>
        <td>
          <div style="display:flex; align-items:center; gap:8px;">
            ${renderPowerBadge(c.power_level)}
            <div>
              <div>${c.display_name}</div>
              <div style="margin-top:2px;">${renderPips(c.colors, 20)}</div>
            </div>
          </div>
        </td>
        <td>${c.games_played}</td>
        <td>${c.wins}</td>
        <td><strong>${c.winrate}%</strong></td>
      </tr>
    `).join("");

    container.innerHTML = `
      <div class="stats-highlights">
        <div class="stats-highlight">
          <strong class="stats-highlight-value">${p.games_played}</strong>
          <span class="stats-highlight-label">Played Games</span>
        </div>
        <div class="stats-highlight">
          <strong class="stats-highlight-value">${deckCount}</strong>
          <span class="stats-highlight-label">Decks</span>
        </div>
        <div class="stats-highlight">
          <strong class="stats-highlight-value">${p.wins}</strong>
          <span class="stats-highlight-label">Wins</span>
        </div>
        <div class="stats-highlight">
          <strong class="stats-highlight-value">${p.winrate}%</strong>
          <span class="stats-highlight-label">Winrate</span>
        </div>
        <div class="stats-highlight">
          <strong class="stats-highlight-value">${p.avg_win_turns || "-"}</strong>
          <span class="stats-highlight-label">Avg. Turn on Win</span>
        </div>
        <div class="stats-highlight">
          <strong class="stats-highlight-value">${escapeHtml(p.favorite_wincon)}</strong>
          <span class="stats-highlight-label">Signature Wincon</span>
        </div>
      </div>

      <div class="card">
        <h2>Color Preference</h2>
        ${colorBarsHtml}
      </div>

      ${comboGridCardHtml}

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:8px;">
          <h2 style="margin:0;">${p.owner}'s Commanders</h2>
          <input type="text" placeholder="Zoek op decknaam..." value="${playerDeckSearch}"
                 autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false"
                 oninput="handlePlayerSearchInput(this.value)" 
                 style="width:auto; flex:1; min-width:160px; max-width:220px; padding:6px 10px; font-size:0.92rem;" />
        </div>
        <table>
          <thead>
            <tr>
              <th style="cursor:pointer;" onclick="setPlayerSort('name')">Commander${getSortIndicator('name')}</th>
              <th style="cursor:pointer;" onclick="setPlayerSort('games_played')">Played${getSortIndicator('games_played')}</th>
              <th style="cursor:pointer;" onclick="setPlayerSort('wins')">Wins${getSortIndicator('wins')}</th>
              <th style="cursor:pointer;" onclick="setPlayerSort('winrate')">Winrate${getSortIndicator('winrate')}</th>
            </tr>
          </thead>
          <tbody>${decksHtml || `<tr><td colspan="4" style="color:var(--muted);">Geen decks gevonden.</td></tr>`}</tbody>
        </table>
      </div>

      <div class="card">
        <h2>Actual Commander Stats</h2>
        ${renderActualCommanderStatsChart(p.actual_commanders)}
      </div>

      <div class="card player-power-levels-card">
        <h2>Latest Deck Power Levels</h2>
        <div class="player-power-level-averages">
          <div class="player-power-level-average-heading">
            <h3>Gemiddelde meest recente beoordeling per persoon</h3>
            <p>Per deck van ${escapeHtml(p.owner)} telt de meest recente stem van iedere persoon mee.</p>
          </div>
          <div class="player-power-level-average-list">
            ${averageRatingsHtml || `<span class="player-power-level-empty">Nog geen beoordelingen.</span>`}
          </div>
        </div>
        <div class="player-power-level-list">
          ${powerLevelDecksHtml || `<p class="player-power-level-empty">Deze speler heeft nog geen decks geregistreerd.</p>`}
        </div>
      </div>
    `;

    container.querySelectorAll(".player-power-level-summary").forEach(button => {
      button.addEventListener("click", () => {
        const deckId = button.dataset.deckId;
        const detailsPanel = container.querySelector(`#player-power-level-details-${deckId}`);
        const historyPanel = container.querySelector(`#player-power-level-history-${deckId}`);
        const isExpanded = button.getAttribute("aria-expanded") === "true";
        if (!detailsPanel || !historyPanel) return;

        if (!isExpanded && historyPanel.dataset.loaded !== "true") {
          const deck = powerLevelDecks.find(item => String(item.id) === deckId);
          historyPanel.innerHTML = renderPowerLevelVoteHistoryChart(
            deck ? deck.vote_history : [],
            deck ? deck.display_name : ""
          );
          historyPanel.dataset.loaded = "true";
        }
        detailsPanel.hidden = isExpanded;
        historyPanel.hidden = isExpanded;
        button.setAttribute("aria-expanded", String(!isExpanded));
        button.title = isExpanded ? "Verberg deckdetails" : "Toon deckdetails";
      });
    });

    container.querySelectorAll(".combo-tile").forEach(tile => {
      tile.addEventListener("click", () => openColorCombinationPage(owner, tile.dataset.colorKey));
    });

    container.querySelectorAll(".combo-highlight-mode").forEach(button => {
      button.addEventListener("click", () => {
        const mode = button.dataset.highlightMode;
        if (!["won", "neverwon", "off"].includes(mode) || mode === playerColorComboHighlightMode) return;
        playerColorComboHighlightMode = mode;
        glowingPlayerColorCombo = null;
        renderPlayerProfile();
      });
    });

    const glowButton = container.querySelector(".combo-glow-button");
    const brightCombos = container.querySelectorAll(".combo-tile.combo-highlight-bright");
    glowButton.disabled = brightCombos.length === 0;
    glowButton.addEventListener("click", () => {
      const currentHighlights = Array.from(container.querySelectorAll(".combo-tile.combo-highlight-bright"));
      if (!currentHighlights.length) return;
      const selectedTile = currentHighlights[Math.floor(Math.random() * currentHighlights.length)];
      glowingPlayerColorCombo = { owner, key: selectedTile.dataset.colorKey };
      renderPlayerProfile();
    });

    container.appendChild(createRandomDeckPickerCard(owner));
  }

