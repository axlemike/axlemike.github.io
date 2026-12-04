/* gameography_art.js
   Key art for the Gameography list (rendered by Javascript/gameography.js).
   Keys must match the game title text on the page exactly.
     image:  the banner the page loads, built from banners/source/ by tools/build_banners.py
     focus:  [left, top, right, bottom] of the part to feature (logo or character), as fractions
             of the image (0 = left/top edge, 1 = right/bottom edge). It is fitted into the bright
             middle of the banner.
     aspect: optional image width / height (default 16/9)
   Titles without an entry stay as plain rows.

   Art is official key art from ea.com, halowaypoint.com and the Xbox Store (NBA Live).
*/
window.GAMEOGRAPHY_ART = {
    // Sports titles: framed on the title logo
    'FC 27':               { image: 'images/gameography/banners/fc-27.webp', focus: [0.04, 0.42, 0.46, 0.6], crop: [0, 0.257, 0.549, 0.763] },
    'NHL 27':              { image: 'images/gameography/banners/nhl-27.webp', focus: [0.06, 0.42, 0.45, 0.64], crop: [0, 0.293, 0.56, 0.767] },
    'Madden NFL 27':       { image: 'images/gameography/banners/madden-nfl-27.webp', focus: [0.28, 0.03, 0.72, 0.28], aspect: 2, crop: [0.128, 0, 0.812, 0.57] },
    'College Football 27': { image: 'images/gameography/banners/college-football-27.webp', focus: [0.3, 0.03, 0.72, 0.25], crop: [0.154, 0, 0.815, 0.487] },
    'UFC 6':               { image: 'images/gameography/banners/ufc-6.webp', focus: [0.07, 0.406, 0.42, 0.586], crop: [0, 0.282, 0.498, 0.71] },
    'NBA Live 18':         { image: 'images/gameography/banners/nba-live-18.webp', focus: [0.33, 0.33, 0.65, 0.58], crop: [0.088, 0.257, 0.834, 0.653] },
    'NBA Live 16':         { image: 'images/gameography/banners/nba-live-16.webp', focus: [0.34, 0.36, 0.67, 0.63], crop: [0.072, 0.292, 0.875, 0.698] },
    'NBA Live 15':         { image: 'images/gameography/banners/nba-live-15.webp', focus: [0.52, 0.2, 0.95, 0.52], crop: [0.076, 0.101, 1, 0.619] },
    'NBA Live 14':         { image: 'images/gameography/banners/nba-live-14.webp', focus: [0.51, 0.23, 0.93, 0.52], crop: [0.161, 0.122, 1, 0.628] },

    // Halo: framed on the characters
    'Halo Infinite':                           { image: 'images/gameography/banners/halo-infinite.webp', focus: [0.4, 0.1, 0.62, 0.45], crop: [0, 0.069, 0.984, 0.481] },
    'Halo Infinite: Season 1 Heroes of Reach': { image: 'images/gameography/banners/halo-infinite-s1.webp', focus: [0.15, 0.1, 0.55, 0.45], crop: [0, 0.033, 0.824, 0.517] },
    'Halo Infinite: Season 2 Lone Wolves':     { image: 'images/gameography/banners/halo-infinite-s2.webp', focus: [0.3, 0.15, 0.8, 0.5], crop: [0, 0.027, 1, 0.623] },
    'Halo Infinite: Winter Update':            { image: 'images/gameography/banners/halo-infinite-winter-update.webp', focus: [0.6, 0.02, 0.82, 0.4], crop: [0, 0, 1, 0.432] }
};
