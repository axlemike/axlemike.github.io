/* gameography_art.js
   Key art for the Gameography list (rendered by Javascript/gameography.js).
   Keys must match the game title text on the page exactly.
     image:  path to the art (~960px wide is plenty)
     focus:  [left, top, right, bottom] of the part to feature (logo or character), as fractions
             of the image (0 = left/top edge, 1 = right/bottom edge). It is fitted into the bright
             middle of the banner.
     aspect: optional image width / height (default 16/9)
   Titles without an entry stay as plain rows.

   Art is official key art from ea.com, halowaypoint.com and the Xbox Store (NBA Live).
*/
window.GAMEOGRAPHY_ART = {
    // Sports titles: framed on the title logo
    'FC 27':               { image: 'images/gameography/banners/fc-27.jpg',               focus: [0.04, 0.40, 0.46, 0.64] },
    'NHL 27':              { image: 'images/gameography/banners/nhl-27.jpg',              focus: [0.06, 0.42, 0.45, 0.64] },
    'Madden NFL 27':       { image: 'images/gameography/banners/madden-nfl-27.jpg',       focus: [0.28, 0.03, 0.72, 0.28], aspect: 2 },
    'College Football 27': { image: 'images/gameography/banners/college-football-27.jpg', focus: [0.30, 0.03, 0.72, 0.25] },
    'UFC 6':               { image: 'images/gameography/banners/ufc-6.jpg',               focus: [0.05, 0.40, 0.45, 0.60] },
    'NBA Live 18':         { image: 'images/gameography/banners/nba-live-18.jpg',         focus: [0.33, 0.33, 0.65, 0.58] },
    'NBA Live 16':         { image: 'images/gameography/banners/nba-live-16.jpg',         focus: [0.34, 0.36, 0.67, 0.63] },
    'NBA Live 15':         { image: 'images/gameography/banners/nba-live-15.jpg',         focus: [0.52, 0.20, 0.95, 0.52] },
    'NBA Live 14':         { image: 'images/gameography/banners/nba-live-14.jpg',         focus: [0.51, 0.23, 0.93, 0.52] },

    // Halo: framed on the characters
    'Halo Infinite':                           { image: 'images/gameography/banners/halo-infinite.jpg',               focus: [0.40, 0.10, 0.62, 0.45] },
    'Halo Infinite: Season 1 Heroes of Reach': { image: 'images/gameography/banners/halo-infinite-s1.jpg',            focus: [0.15, 0.10, 0.55, 0.45] },
    'Halo Infinite: Season 2 Lone Wolves':     { image: 'images/gameography/banners/halo-infinite-s2.jpg',            focus: [0.30, 0.15, 0.80, 0.50] },
    'Halo Infinite: Winter Update':            { image: 'images/gameography/banners/halo-infinite-winter-update.jpg', focus: [0.60, 0.02, 0.82, 0.40] }
};
