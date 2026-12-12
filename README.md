# Lichess Review Queue

A small local web app that syncs a Lichess user's public games, chooses a random game from a filtered review pool, opens it on Lichess, and remembers what has been opened or reviewed.

![Demo: sync about 2,900 real games, filter to blitz losses, draw a rook-odds loss to LeelaRookOdds, open it on Lichess and request a server analysis, then mark it reviewed](docs/demo.gif)

*Real games from my account. My username is shown as "you"; other players' names, dates and my rating are hidden. The Lichess part is made from screenshots of the real game page with the same details blurred, plus the move list; the wait for the analysis is cut.*

## Start

Double-click `start.cmd`, or run:

```powershell
npm start
```

The app opens at <http://127.0.0.1:4173>.

### Try it without a Lichess account

```powershell
npm run demo
```

Demo mode serves generated sample games (made-up opponents, links go to the blank Lichess analysis board), never contacts Lichess, and keeps its own throwaway data file, so it does not touch your real review history. Enter any name, such as `demo`.

To re-record the GIF above, see `scripts/record-demo.js` (needs Playwright and ffmpeg).

## How it works

- Enter a Lichess username and sync up to 3,000 recent games.
- Lichess server-analysis status is detected during each sync.
- By default, the random pool excludes games already reviewed locally or analyzed on Lichess.
- Opening and reviewing are tracked separately in `data/review-data.json`.
- The server binds only to this computer and does not ask for a Lichess password or API token.

To request computer analysis, open the chosen game on Lichess, go to the analysis board, and select **Request a computer analysis**. Sync again later to detect the completed Lichess analysis automatically, or mark the game reviewed immediately.

## Current scope

This first version delegates engine analysis to Lichess. A later version can add local Stockfish analysis while keeping the same queue and history.

