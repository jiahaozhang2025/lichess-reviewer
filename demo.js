// Sample data for demo mode (`npm run demo`). Nothing here comes from Lichess:
// the games are generated from a fixed seed, opponent names contain spaces so
// they can never be real Lichess usernames, and every game links to the blank
// Lichess analysis board instead of a real game.

const DEMO_URL = 'https://lichess.org/analysis';

const OPPONENTS = [
  'Quiet Bishop', 'Rook Lift', 'Pawn Storm', 'Back Rank', 'Early Castle',
  'Open File', 'Knight Fork', 'Long Diagonal', 'Passed Pawn', 'Hanging Piece',
  'Endgame Owl', 'Zwischenzug', 'Fianchetto Fan', 'Queen Trade', 'Isolated Pawn',
  'Smothered Mate', 'Tempo Gain', 'Outpost Knight', 'Minority Attack', 'Opposite Castles',
];

const OPENINGS = [
  ['B90', 'Sicilian Defense: Najdorf Variation'],
  ['C65', 'Ruy Lopez: Berlin Defense'],
  ['D37', "Queen's Gambit Declined: Harrwitz Attack"],
  ['C50', 'Italian Game: Giuoco Pianissimo'],
  ['B12', 'Caro-Kann Defense: Advance Variation'],
  ['C02', 'French Defense: Advance Variation'],
  ['A45', 'Indian Defense'],
  ['D02', 'London System'],
  ['E60', "King's Indian Defense"],
  ['B01', 'Scandinavian Defense: Main Line'],
  ['A10', 'English Opening'],
  ['C42', 'Petrov\'s Defense'],
  ['B22', 'Sicilian Defense: Alapin Variation'],
  ['D20', "Queen's Gambit Accepted"],
  ['C44', 'Scotch Game'],
  ['B07', 'Pirc Defense'],
];

const SPEEDS = [['blitz', 0.55], ['rapid', 0.25], ['bullet', 0.15], ['classical', 0.05]];

// Small seeded PRNG so every demo run shows the same games.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(random, items) {
  return items[Math.floor(random() * items.length)];
}

function weighted(random, pairs) {
  let roll = random();
  for (const [value, weight] of pairs) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return pairs[pairs.length - 1][0];
}

function gameId(random) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return Array.from({ length: 8 }, () => pick(random, alphabet)).join('');
}

// Returns games in the shape the Lichess export API uses, so the server's own
// normalizeGame() handles them exactly like real games.
function demoRawGames(username, maxGames, now = Date.now()) {
  const random = mulberry32(20261211);
  const games = [];
  let time = now - 40 * 60 * 1000;
  let rating = 1712;

  for (let index = 0; index < maxGames; index += 1) {
    time -= Math.round((0.4 + random() * 14) * 60 * 60 * 1000);
    const speed = weighted(random, SPEEDS);
    const userIsWhite = random() < 0.5;
    const opponentRating = Math.round(rating + (random() - 0.5) * 260);
    const outcome = weighted(random, [['win', 0.48], ['loss', 0.45], ['draw', 0.07]]);
    const userColor = userIsWhite ? 'white' : 'black';
    const opponentColor = userIsWhite ? 'black' : 'white';
    const winner = outcome === 'win' ? userColor : outcome === 'loss' ? opponentColor : undefined;
    const status = outcome === 'draw'
      ? weighted(random, [['draw', 0.85], ['stalemate', 0.15]])
      : weighted(random, [['resign', 0.55], ['mate', 0.25], ['outoftime', 0.2]]);
    const [eco, name] = pick(random, OPENINGS);
    const user = { user: { name: username }, rating };
    const opponent = { user: { name: pick(random, OPPONENTS) }, rating: opponentRating };

    games.push({
      id: gameId(random),
      createdAt: time,
      lastMoveAt: time + 8 * 60 * 1000,
      rated: random() < 0.9,
      variant: 'standard',
      speed,
      perf: speed,
      status,
      ...(winner ? { winner } : {}),
      players: userIsWhite ? { white: user, black: opponent } : { white: opponent, black: user },
      opening: { eco, name },
      analysed: random() < 0.16,
    });

    // Walk the rating backwards in time so the history looks like steady progress.
    rating = Math.round(rating - (outcome === 'win' ? 6 : outcome === 'loss' ? -5 : 0) + (random() - 0.5) * 8);
  }
  return games;
}

// A few games already opened or reviewed, so the history panel is not empty.
function demoTracking(games, now = Date.now()) {
  const random = mulberry32(7);
  const tracking = {};
  const day = 24 * 60 * 60 * 1000;
  for (const game of games) {
    if (game.lichessAnalyzed) continue;
    const roll = random();
    if (roll >= 0.07) continue;
    // Opened some time after the game was played, within the last three weeks.
    const earliest = Math.max(game.createdAt + 60 * 60 * 1000, now - 21 * day);
    const latest = now - 60 * 60 * 1000;
    if (earliest >= latest) continue;
    const openedAt = Math.round(earliest + random() * (latest - earliest));
    tracking[game.id] = roll < 0.05
      ? { openedAt, reviewedAt: openedAt + 25 * 60 * 1000 }
      : { openedAt };
  }
  return tracking;
}

module.exports = { DEMO_URL, demoRawGames, demoTracking };
