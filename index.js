// cfp-algorithm.js - Pure algorithmic college football playoff rankings
// Node.js app pulling from CollegeFootballData.com API (free)
// Run: node cfp-algorithm.js

require("dotenv").config();

const WEIGHTS = {
  winningPercentage: 0.45,
  strengthOfSchedule: 0.3,
  adjustedMarginOfVictory: 0.25,
};
const https = require("https");
const readline = require("readline");

class CFPPureAlgorithm {
  constructor(season = 2025) {
    this.teams = new Map(); // teamId -> team data
    this.games = []; // all games array
    this.season = season;
  }

  // Fetch all FBS games for season from CollegeFootballData.com
  async fetchGames() {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: "api.collegefootballdata.com",
        path: `/games?year=${this.season}&classification=fbs&seasonType=regular`,
        method: "GET",
        headers: {
          // CollegeFootballData uses Bearer token auth
          Authorization: `Bearer ${process.env.KEY}`,
          Accept: "application/json",
        },
      };

      const req = https.request(options, (res) => {
        let data = "";

        res.on("data", (chunk) => (data += chunk));
        res.on("end", async () => {
          try {
            const parsed = JSON.parse(data);

            // Debug what the API actually returned
            console.log(
              "Status:",
              res.statusCode,
              "Type:",
              Array.isArray(parsed) ? "array" : typeof parsed
            );
            if (res.statusCode !== 200) {
              console.error("Non-200 response:", parsed);
              throw new Error(`API error ${res.statusCode}`);
            }
            if (!Array.isArray(parsed)) {
              console.error("Unexpected response shape:", parsed);
              throw new Error("API response is not an array");
            }

            this.games = parsed;

            // DEBUG: Show actual game structure
            console.log("Game fields:", Object.keys(this.games[0] || {}));
            console.log("Sample completed game:", {
              homeId: this.games[0]?.homeId,
              awayId: this.games[0]?.awayId,
              home_points: this.games[0]?.home_points,
              away_points: this.games[0]?.away_points,
            });

            this._buildTeams();
            await this.fetchTeamNames();
            console.log(
              `Loaded ${this.games.length} games, ${this.teams.size} teams`
            );

            console.log(
              `Loaded ${this.games.length} games, ${this.teams.size} teams`
            );
            resolve();
          } catch (e) {
            reject(e);
          }
        });
      });

      req.on("error", reject);
      req.end();
    });
  }

  async fetchTeamNames() {
    const options = {
      hostname: "api.collegefootballdata.com",
      path: "/teams?classification=fbs",
      method: "GET",
      headers: {
        Authorization: `Bearer ${process.env.KEY}`,
        Accept: "application/json",
      },
    };

    return new Promise((resolve, reject) => {
      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            console.log("Teams response:", Object.keys(parsed)); // DEBUG

            // Handle { teams: [...] } structure
            const teamList = parsed.teams || parsed;
            if (!Array.isArray(teamList)) {
              console.warn("No teams array found:", parsed);
              return resolve();
            }

            const nameMap = new Map();
            teamList.forEach((t) => {
              if (t.id && t.school) nameMap.set(t.id, t.school);
            });

            // Update our teams
            let named = 0;
            this.teams.forEach((team) => {
              team.name = nameMap.get(team.id) || `Team_${team.id}`;
              team.conference =
                teamList.find((t) => t.id === team.id)?.conference || "";
              if (nameMap.has(team.id)) named++;
            });

            console.log(`Named ${named}/${this.teams.size} teams`);

            // DEBUG BYU
            const byuTeam = teamList.find((t) =>
              t.school?.toLowerCase().includes("byu")
            );
            if (byuTeam)
              console.log(`BYU found: ID ${byuTeam.id} (${byuTeam.school})`);

            // After naming teams, log conference distribution
            const confs = new Map();
            this.teams.forEach((t) => {
              if (t.conference) {
                confs.set(t.conference, (confs.get(t.conference) || 0) + 1);
              }
            });
            console.log("Conferences:", Object.fromEntries(confs));

            resolve();
          } catch (e) {
            console.warn("Team names failed:", e.message);
            resolve();
          }
        });
      });
      req.on("error", reject);
      req.end();
    });
  }

  _buildTeams() {
    console.log("First game sample IDs:", {
      homeId: this.games[0]?.homeId,
      awayId: this.games[0]?.awayId,
    });

    const teamIds = new Set();

    this.games.forEach((game, i) => {
      if (!game || typeof game !== "object") return;

      // CORRECT FIELDS: homeId and awayId are numbers
      const homeId = game.homeId;
      const awayId = game.awayId;

      if (typeof homeId === "number" && typeof awayId === "number") {
        teamIds.add(homeId);
        teamIds.add(awayId);
      }
    });

    console.log(`Found ${teamIds.size} unique numeric team IDs`);

    // Initialize teams
    teamIds.forEach((id) => {
      this.teams.set(id, {
        id,
        name: `Team_${id}`,
        games: [],
        wins: 0,
        losses: 0,
        wp: 0,
        sos: 0,
        adjMoV: 0,
        rating: 0.5,
      });
    });

    console.log(`Initialized ${this.teams.size} teams`);

    let unknowns = 0;
    this.teams.forEach((t) => {
      if (t.name.startsWith("Team_")) unknowns++;
    });
    console.log(`Unknown teams before naming: ${unknowns}/${this.teams.size}`);
  }

  // Main algorithm: iterate to convergence
  computeRankings() {
    const teamArray = Array.from(this.teams.values());
    let iteration = 0;
    const MAX_ITER = 15;

    // Use ALL games - no season_type filter since it's missing
    const relevantGames = this.games.filter(
      (g) =>
        g.homePoints !== null &&
        g.homePoints !== undefined &&
        g.awayPoints !== null &&
        g.awayPoints !== undefined &&
        g.homeId &&
        g.awayId &&
        g.completed === true && // Only completed games
        // STRICT FBS-ONLY: both teams must be FBS
        (g.homeClassification === "fbs" || g.homeConference) &&
        (g.awayClassification === "fbs" || g.awayConference)
    );

    console.log(`Using ${relevantGames.length} completed games for rankings`);

    while (iteration < MAX_ITER) {
      teamArray.forEach((team) => {
        team.wp = this._computeWP(team.id, relevantGames);
        team.sos = this._computeSOS(team.id, relevantGames);
        team.adjMoV = this._computeAdjMoV(team.id, relevantGames);

        const isUndefeated = team.wp > 0.95;
        team.champBonus = isUndefeated ? 0.25 : 0;

        let sos = team.sos;
        if (team.wp < 0.5) {
          sos = sos * 0.5; // SOS counts half as much if you still lost most of them
        }

        team.rating =
          team.wp * WEIGHTS.winningPercentage +
          team.sos * WEIGHTS.strengthOfSchedule +
          team.adjMoV * WEIGHTS.adjustedMarginOfVictory +
          team.champBonus;

        const confMultiplier = ["Big Ten", "SEC"].includes(team.conference)
          ? 1.08 // Tier 1
          : ["Big 12", "ACC"].includes(team.conference)
          ? 1.05 // Tier 2
          : team.conference === "Pac-12"
          ? 1.03 // Tier 3
          : 1.0;

        if (team.wp < 0.4) {
          // Strongly downweight bad records
          team.rating -= (0.4 - team.wp) * 4.0; // tune factor
        }

        team.rating *= confMultiplier;
      });

      iteration++;
      if (iteration % 3 === 0) {
        const topRating = Math.max(...teamArray.map((t) => t.rating));
        console.log(
          `Iteration ${iteration}: Top rating ${topRating.toFixed(3)}`
        );
      }
    }

    console.log(`Final convergence after ${iteration} iterations`);

    // Filter for teams with meaningful games (WP significantly > default)
    const filteredTeams = teamArray.filter(
      (t) =>
        t.wp >= 0.7 && !t.name.startsWith("Team_") && (t.gameCount || 0) >= 8
    );

    return filteredTeams.sort((a, b) => b.rating - a.rating).slice(0, 25);
  }

  _computeWP(teamId, games) {
    const teamGames = games.filter(
      (g) => g.homeId === teamId || g.awayId === teamId
    );
    if (teamGames.length === 0) return 0.5;

    const team = this.teams.get(teamId);
    if (team) {
      team.gameCount = teamGames.length;
    }

    let wins = 0;
    teamGames.forEach((game) => {
      const isHome = game.homeId === teamId;
      const teamScore = isHome ? game.homePoints : game.awayPoints;
      const oppScore = isHome ? game.awayPoints : game.homePoints;

      if (
        teamScore !== undefined &&
        oppScore !== undefined &&
        teamScore > oppScore
      ) {
        wins += 1;
        if (isHome && teamScore - oppScore > 10) wins += 0.02;
      }
    });

    return (wins + 0.5) / (teamGames.length + 1);
  }

  _computeSOS(teamId, games) {
    const teamGames = games.filter(
      (g) => g.homeId === teamId || g.awayId === teamId
    );
    if (teamGames.length === 0) return 0.5;

    let totalOppStrength = 0,
      validGames = 0;
    teamGames.forEach((game) => {
      const oppId = game.homeId === teamId ? game.awayId : game.homeId;
      const oppTeam = this.teams.get(oppId);
      if (!oppTeam) return;

      const oppRating = oppTeam.rating || 0.5;
      const hfa = game.homeId === teamId ? 0.03 : -0.03;
      totalOppStrength += oppRating + hfa;
      validGames++;
    });

    return validGames ? totalOppStrength / validGames : 0.5;
  }

  _computeAdjMoV(teamId, games) {
    const teamGames = games.filter(
      (g) => g.homeId === teamId || g.awayId === teamId
    );
    if (teamGames.length === 0) return 0;

    let totalWinMoV = 0,
      totalLossMoV = 0,
      winCount = 0,
      lossCount = 0;

    teamGames.forEach((game) => {
      const isHome = game.homeId === teamId;
      const teamScore = isHome ? game.homePoints : game.awayPoints;
      const oppScore = isHome ? game.awayPoints : game.homePoints;

      if (teamScore === undefined || oppScore === undefined) return; // Skip incomplete

      const mov = teamScore - oppScore;
      const oppId = isHome ? game.awayId : game.homeId;
      const oppTeam = this.teams.get(oppId);
      const oppRating = oppTeam ? oppTeam.rating : 0.5;

      const ratingDiff = 0.5 - oppRating; // Simplified for first pass
      const expWinProb = 1 / (1 + Math.pow(10, -ratingDiff / 25));

      let adjustedMoV = Math.abs(mov) * expWinProb;
      adjustedMoV = Math.min(adjustedMoV, mov > 0 ? 14 : 21);

      if (mov > 0) {
        totalWinMoV += adjustedMoV;
        winCount++;
      } else {
        totalLossMoV += adjustedMoV;
        lossCount++;
      }
    });

    const avgWin = winCount ? totalWinMoV / winCount : 0;
    const avgLoss = lossCount ? totalLossMoV / lossCount : 0;
    return avgWin - avgLoss;
  }

  _checkConvergence(prevRatings, teamArray) {
    for (let team of teamArray) {
      const prev = prevRatings.get(team.id) || 0;
      if (Math.abs(team.rating - prev) > 0.001) return false;
    }
    return true;
  }

  printTop25(top25) {
    console.log("\n=== CFP PURE ALGORITHM TOP 25 (Playoff Seeds) ===\n");
    top25.forEach((team, i) => {
      const displayName = team.name || `Team_${team.id}`;
      const rank = i + 1;

      // Playoff status
      let playoffStatus = rank <= 4 ? "[BYE] " : "";

      console.log(
        `${rank}. ${(playoffStatus + displayName).padEnd(
          25
        )} | R:${team.rating.toFixed(3)} | WP:${team.wp.toFixed(
          3
        )} | SOS:${team.sos.toFixed(3)} | MoV:${team.adjMoV.toFixed(1)} | CB:${
          team.champBonus
        }`
      );
    });
  }
}

async function runForSeason(season) {
  const cfp = new CFPPureAlgorithm();
  cfp.season = season; // override default 2025

  try {
    await cfp.fetchGames();
    const rankings = cfp.computeRankings();
    console.log(`\n=== RESULTS FOR SEASON ${season} ===`);
    cfp.printTop25(rankings);
  } catch (error) {
    console.error("Error:", error.message);
    console.log("API error: https://api.collegefootballdata.com");
  }
}

function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.question("Enter season year (e.g. 2025): ", async (answer) => {
    rl.close();
    const year = parseInt(answer, 10);

    if (Number.isNaN(year) || year < 2014 || year > 2025) {
      console.log("Invalid year. Please enter a number between 2014 and 2025.");
      return;
    }

    await runForSeason(year);
  });
}

main();
