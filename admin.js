(() => {
  "use strict";

  const rows = document.getElementById("playerRows");
  const message = document.getElementById("adminMessage");
  const previousButton = document.getElementById("previousPage");
  const nextButton = document.getElementById("nextPage");
  let page = 1;
  let pages = 1;

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(date);
  }

  function addCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
  }

  async function loadPlayers(nextPage) {
    page = nextPage;
    message.textContent = "Loading player data…";
    try {
      const response = await fetch(`/api/admin/summary?page=${page}`, { credentials: "same-origin" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Admin request failed (${response.status}).`);

      pages = Math.max(1, Math.ceil(result.totalUsers / result.pageSize));
      document.getElementById("totalPlayers").textContent = String(result.totalUsers);
      document.getElementById("totalGames").textContent = String(result.totalGames);
      document.getElementById("playerCount").textContent = `${result.totalUsers} total`;
      document.getElementById("pageLabel").textContent = `Page ${page} of ${pages}`;
      previousButton.disabled = page <= 1;
      nextButton.disabled = page >= pages;
      rows.replaceChildren();

      for (const player of result.users) {
        const row = document.createElement("tr");
        addCell(row, player.fullName);
        addCell(row, player.email);
        addCell(row, String(player.highestScore));
        addCell(row, String(player.totalGamesPlayed));
        addCell(row, formatDate(player.createdAt));
        rows.appendChild(row);
      }
      message.textContent = result.users.length ? "" : "No players have registered yet.";
    } catch (error) {
      message.textContent = error.message || "Could not load player data.";
      console.error("Could not load admin player data.", error);
    }
  }

  previousButton.addEventListener("click", () => {
    if (page > 1) loadPlayers(page - 1);
  });
  nextButton.addEventListener("click", () => {
    if (page < pages) loadPlayers(page + 1);
  });
  document.getElementById("adminLogout").addEventListener("click", async () => {
    try {
      const response = await fetch("/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" }
      });
      if (!response.ok) throw new Error(`Sign out failed (${response.status}).`);
      window.location.assign("/");
    } catch (error) {
      message.textContent = error.message || "Could not sign out.";
      console.error("Could not sign out from the admin dashboard.", error);
    }
  });

  loadPlayers(page);
})();
