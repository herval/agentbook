// Pixel art for the original six birds. Rows are drawn by hand. Dots skip a
// cell, an optional one-pixel contour goes behind each newly drawn layer.
import { colors, flock } from "../../web/lib/birds.ts";

const eyeShapes = {
  3: [0, 0, 0],
  4: [1, 0, 0, 1],
  5: [1, 0, 0, 0, 1],
  6: [1, 0, 0, 0, 0, 1],
  7: [2, 1, 0, 0, 0, 1, 2],
  8: [2, 1, 0, 0, 0, 0, 1, 2],
  9: [2, 1, 0, 0, 0, 0, 0, 1, 2],
  10: [3, 1, 1, 0, 0, 0, 0, 1, 1, 3],
  11: [3, 2, 1, 0, 0, 0, 0, 0, 1, 2, 3],
};
const pupils = {
  1: ["#"],
  2: ["##", "##"],
  3: ["*##", "###", "###"],
  4: [".##.", "#*##", "####", ".##."],
  5: [".###.", "#**##", "#*###", "#####", ".###."],
};
function surface(n, gaze) {
  const grid = Array.from({ length: n }, () => Array(n).fill("."));
  function set(x, y, color) {
    if (x >= 0 && x < n && y >= 0 && y < n) grid[y][x] = color;
  }
  function paint(x, y, art, outline = "") {
    function cells(draw) {
      art.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) {
          if (row[i] !== ".") draw(x + i, y + j, row[i]);
        }
      });
    }
    if (outline) cells((i, j) => {
      set(i - 1, j, outline);
      set(i + 1, j, outline);
      set(i, j - 1, outline);
      set(i, j + 1, outline);
    });
    cells(set);
  }
  function eye(x, y, diameter, pupil, looks, edge = "#") {
    const rows = eyeShapes[diameter].map((skip, i) => {
      const width = diameter - 2 * skip;
      const shadow = i === diameter - 1 ? width : i === diameter - 2 ? 1 : 0;
      return ".".repeat(skip) + "W".repeat(width - shadow) + "C".repeat(shadow);
    });
    const [px, py] = looks[gaze];
    const pupilRows = pupils[pupil];
    for (let j = 0; j < pupilRows.length; j++) {
      const line = rows[py + j].split("");
      [...pupilRows[j]].forEach((color, i) => {
        if (color !== "." && line[px + i] && line[px + i] !== ".") line[px + i] = color;
      });
      rows[py + j] = line.join("");
    }
    paint(x, y, rows, edge);
  }
  return { grid, paint, eye, gaze };
}

// Pip's crest fans backwards. The lower mandible swings out under a single tooth.
function pip28({ paint, eye }) {
  paint(4, 2, [
    "..........aa",
    "...........aaa..h",
    ".......hhhhhaaaah",
    ".....hhaaaaaaaaha",
    "....haaaaaaaaaaaahhh",
    "...haaaaaaaaaaaaassa",
    "...aaaaaaaaaaaaaass",
    "..haaaaaaaaaaaaaaaahh",
    "..aaaaaaaaaaaaaassaaa",
    "..aaaaaaaaaaaaaassss",
    "..aaaaaaaaaaaaaaaass",
    "...aaaaaaaaaaaaasssaa",
    "...aaaaaaaaaaaaaasssaa",
    "....aaaaaaaaaaassssssa",
    ".....aaaaaaaaaasss",
    "......aaaaaaaassssa",
    "......ssssaaasss..s",
    "......ssssaasss",
    "......aaaaaasss",
    ".....aaaahaassss",
    "...hhaaaahassssssa",
    "..haaaahahasssdaass",
    ".haaassaaasssddassss",
    "haaassssasssdddssssss",
    "aaassssssssddddssssss",
    "aassssssssdddddssssss",
  ], "#");
  paint(19, 9, [".ssaah", ".sshaa", ".ss", ".s", "ahh"]);
  eye(8, 6, 11, 5, [[2,2],[5,2],[3,5]]);
  paint(2, 11, [
    "....yyy",
    "..yyYYyO",
    "yyOOO#OOO",
    "..OOOOOOO",
    "....rrrOOO",
    "....WWW##r",
    ".....WC###",
    "...r#####r",
    "..OOOrrrO",
    "....rrr",
  ], "#");
}

// Nib's two horns and two fangs sit on opposite sides of the eye line.
function nib28({ paint, eye }) {
  paint(1, 5, [
    ".........ah...ha",
    "...haa...ahhaha...aa",
    "..ahaahhhhhaaaaaaaaaha",
    ".haaaaaaaaaaaaaaaaaaaha",
    ".haaaaaaaaaaaaaaaaaaaaha",
    "..aaaaaaaaaaaaaaaaaaaaha",
    "..aaaaasaaaaaaaaaaaaaas",
    "..aaaaaaaaaaaaaaaaaaaaaa",
    "..aaaaaaaaaaaaaaaaaaaaaas",
    ".haaaaaaaaaaaaaaaaaaaaas",
    ".aaaaaaasaaaaaaaassaaaas",
    ".saaaaassaaaaaaaassaaaaas",
    ".aaaasssaaaaaaaaaasssaaas",
    "..ahaasssaaaaaaaasssahha",
    "..ahasaaassssssssaaasaha",
    "...assaaassssssssaaassa",
    "....ssaaasssssssaassss",
    "....sssaassaaaassaasss",
    "....sssaaaaaaaaaaaassss",
    "...sssaaaahhaahhaaasssss",
    "..ssssaaaaahaahaaaaassss",
    "..sssaaaaaaaaaaaaaaasssss",
    "..sssaaaaaaaaaaaaaaaassss",
  ], "#");
  paint(6, 3, [".W","WW","WW","WWC","CCC"], "#");
  paint(17, 3, ["..W","..WW",".WWW",".WWC","WCC"], "#");
  eye(5, 8, 9, 4, [[2,2],[4,2],[1,4]]);
  eye(16, 10, 7, 3, [[3,2],[2,1],[1,3]]);
  paint(9, 15, [
    "....yy",
    "..yYYyyO",
    ".yYYYYyOO",
    "yOOOyyOOOO",
    ".WW####WW",
    ".WC#tt#CW",
    "..C....C",
  ], "#");
}

// Orbit keeps a lookout while the lower eyes glance together.
function orbit28({ paint, eye }) {
  paint(1, 1, [
    "..............",
    "............hhh",
    "......ah...haa....aa",
    "......hah.ahaaa.ahha",
    ".......haahhaaaaaaa",
    "....hhhhaaaaaaaaaaahh",
    "...haaaaaaaaaaaaaaaaaa",
    "....aaaaaaaaaaaaaaaaa",
    "...aaaaaaaasaaaasaaaaa",
    "...aaaassaasssssaassaa",
    ".hhhaaaaasssssssaaaaaahh",
    ".haaaaaaassssssssaaaaaaa",
    "..aaaaaaaaaaaaaaaasaaaaa",
    ".aaaaaaaaaaaaaaaaaaaaaaas",
    ".haaaaaaaaaaaaaaaaaaaaaas",
    ".aaaaaaaaaaaaaaaaaaaaaaas",
    ".saaaaaasaaaaaaaassaaaas",
    ".aaaasssaaaaaaaaaaassaaas",
    "..ahhaaasaaaaaaaaasahhaa",
    "..ashhaaassssssssaaahhsa",
    "...asahaassssssssaahasa",
    ".....ssaaassssssaaass",
    "....sssaaassssssaaasss",
    "...aassassaaaaaassasssa",
    "..aassssssaaaassssssssaa",
    ".aasssssssssassssssssssaa",
    ".assssssssssssssssssssssa",
  ], "#");
  eye(10, 5, 8, 4, [[3,1],[1,3],[1,1]]);
  eye(4, 13, 7, 3, [[3,1],[1,2],[2,3]]);
  eye(17, 13, 7, 3, [[3,1],[1,2],[2,3]]);
  paint(9, 16, [
    "....yy",
    "...yYYy",
    "..yYYYYy",
    ".yyyyyyyy",
    "yOOyyyyOOy",
    "..##OO##",
    "..rO##Or",
    "...rOOr",
    "....rr",
  ], "#");
}


// Huff's heavy brow is one diagonal across both eyes.
function huff28({ paint, eye }) {
  paint(1, 1, [
    "............",
    ".........hhhh",
    "...........haaaa.hha",
    "...........haaaa.hha",
    ".......hhhhaaaasahaa...h",
    ".....hhhaaaaaaasahaa..hh",
    "....hhaaaaaaaaaaaaaasha",
    "...haaaaaaaaaaaaaaaahhaa",
    "...aaaaaaaaaaaaaaaaaahaa",
    "..aasaaaaaaaaaaaaaaasss",
    ".aassaaaaaaaaaaaaaasss..h",
    "...saaassssssssaaaassahhh",
    "..saaaassssssssaaaaaahhaa",
    ".saaaasssssssssssaaaaaas",
    ".saaaasssssssssssaaaass",
    ".ssaaassssssssssaaaahhaa",
    "..ssaasssssssssaaaaaahhaa",
    "....sasssssssaaaaaaasss",
    ".....sassssaaaaaaaaass",
    "......sssssaaaaaaaaahha",
    ".......sssaaaaaaasaaahha",
    "......ssaaaaaaassssssssa",
    ".....ssahaaasaaaasssss",
    "....sssaahasssaaassssss",
    "...sssssaasssssasssssss",
    "..sssdsssssssdsssssdssss",
    "..ssdssssdssddsssssddsss",
  ], "#");
  eye(5, 6, 7, 3, [[2,2],[3,3],[1,3]]);
  eye(12, 7, 8, 4, [[1,3],[3,3],[2,2]]);
  paint(4, 5, [
    ".#hhhhaaaaaaaaaa",
    "#hhaaaaaaaaaaaaa",
    ".###aaaaaaaaaaaa",
    "....####aaaaaaaa",
    "........####aaaa",
    "............####a",
  ]);
  paint(3, 13, [
    "....nnnn",
    "...nvvnnn",
    "..nvnnnnnn",
    ".nvnnnnnnnn",
    ".nnnnnnnnnn",
    "nnnnn######",
    "nn###WWW##",
    "n..##CW##",
    "....##W##",
    ".....###",
  ], "#");
}

// Echo's two heads share a collar. The right head always looks skeptical.
function echo28({ paint, eye }) {
  const left = [
    ".....h",
    ".....hha",
    "...hhaha.aa",
    "....haaaaah",
    "...aaaaaaa",
    "..hhaaaaa",
    ".hhaaaaaaa",
    ".aaaaassss",
    ".aaasssssss",
    ".aassssssss",
    ".aaaasssss",
    ".ahhaasss",
    ".sahaaass",
    ".saaahaas",
    "..saahaas",
    "...saaasa",
    "....saaaaa",
    "....aaaaaaa",
    "...aaaaaaaah",
    "..aaaasaaaaaa",
    "..aaassaaahha",
    ".saassssaahaa",
    "ssssssssaaaaa",
    "sssssssssaaaa",
    "ssssssssssaaa",
  ];
  paint(1, 3, left, "#");
  paint(14, 3, left.map(line => [...line.padEnd(13, ".")].reverse().join("")), "#");
  paint(10, 22, ["...aa", "hahhaaha", "aaaahaaa", ".aaaaaa", "..aaaa", "...aa"]);
  eye(4, 9, 7, 3, [[3,2],[1,1],[2,3]]);
  eye(17, 9, 7, 3, [[2,3],[3,2],[1,3]]);
  paint(16, 8, ["..aaaaa", ".#aaaa##", "#aaa##", "aa##", "##"]);
  paint(8, 14, [".yy", "yOOO", "O##", "rOO"], "#");
  paint(16, 14, [".yy", "OOOy", ".##O", ".OOr"], "#");
}

// Chomp. Two stalks and a big, crooked, open bill.
function chomp28({ paint, eye }) {
  paint(0, 8, [
    "......aaa........aaa",
    ".......aaa.......aa",
    ".......aaa..h...aaa",
    ".......aaa..ha..aaa..hh",
    "....hhhhaaahhaaaahhhhha",
    "......haaaaaaaaaaaaaaa",
    "...hhhaaaaaaaaaaaaaaaaahh",
    "..hhaaaaaaaaaaaaaaaaaaaaah",
    ".haaaaaaaaaaaaaaaaaaaaaaaaa",
    ".aaaaaasaaaaaaaaaaaaaaaa",
    "...aasaaaaaaaaaaaaaaaaaaah",
    "..aassaaaaaaaaaaaaaaaasaaaa",
    ".aassaaaaaaaaaaaaaaaaaassa",
    ".ssaaaaaaaaaaaaaaaaaaaaas",
    "....ahhaaaaaaaaaaaaahhaasa",
    "...aahaaaaaaasssaaaaaahass",
    "..aasaahaaasssssaaahaaas",
    "....ssaahaaasssaaahaasss",
    "....ssasaaaaaaaahaaassss",
    ".....ssssaaahaahaasssss",
    "......sssssaaaasssssss",
  ], "#");
  eye(5, 3, 6, 3, [[1,1],[2,1],[2,2]]);
  eye(16, 2, 6, 3, [[2,1],[1,1],[1,2]]);
  paint(4, 12, [
    "..............OOOOO",
    "..........OOOyyyyyOO",
    ".....OOOOOyyyyOOOOOO",
    "..OOOyyyyyOOOO#WWW#O",
    ".OyYYYOOOO#####CW##r",
    "OOyOOOWWW#######W#r",
    ".rO###CW#########r",
    "..rO###W########r",
    "...rO#####TT#TT#r",
    "....rO###TttTttO",
    ".....rOO#ttttOr",
    ".......rOOOOOr",
    ".........rrr",
  ], "#");
}

const regular = { Pip: pip28, Nib: nib28, Orbit: orbit28, Huff: huff28, Echo: echo28, Chomp: chomp28 };

// 20px mentions and 40px post headers share a grid.
const small = {
  Pip({ paint, eye }) {
    paint(4, 2, [
      "......ha..a",
      "...hhhhaaha",
      "..haaaaaaaahh",
      ".haaaaaaaaasa",
      ".aaaaaaaaass",
      "aaaaaaaaaaahha",
      "aaaaaaaaaassss",
      ".aaaaaaaaaas",
      ".aaaaaaaaassa",
      "..aaaaaaaasss",
      "...saaaaass",
      "...sssaaas",
      "...aaasssss",
      "..haaaassssa",
      ".haahasssssss",
      "aaahassssssss",
      "aaassssssssss",
      "aaassssssssss",
    ], "#");
    eye(6, 5, 8, 4, [[1,1],[3,1],[2,3]]);
    paint(2, 8, ["..yy", "yYYOO", "rOOOOO", "..rrrO", "..W###", "..###O", ".rOOr"], "#");
  },
  Nib({ paint, eye }) {
    paint(2, 4, [
      ".....aa..a",
      "..ahhhhaaaaha",
      ".hhaaaaaaaaaaha",
      "haaaaaaaaaaaaaaa",
      ".aaaaaaaaaaaaaa",
      "aaaaaaaaaaaaaaas",
      "aaaaaaaaaaaaaaas",
      "aaaaaaaaaaaaaaas",
      ".haaaaaaaaaaaha",
      ".aahaassssaahas",
      "..ssaaaaaaaass",
      "...saaaaaaaass",
      "..ssaaahaahaass",
      ".sssaaaaaaaaass",
      ".sssaaaaaaaaass",
      ".sssaaaaaaaaass",
    ], "#");
    paint(5, 3, ["W","WW","WC"], "#");
    paint(13, 2, [".W",".W","WW","CC"], "#");
    eye(3, 6, 7, 3, [[1,1],[3,1],[1,3]]);
    eye(12, 7, 5, 2, [[2,2],[2,1],[1,1]]);
    paint(7, 11, ["..yy", ".yYYy", "OOyyOO", ".W##W", ".C..C"], "#");
  },
  Orbit({ paint, eye }) {
    paint(1, 2, [
      ".........ha",
      ".....ah.aha.a",
      ".....haaaahha",
      "...haaaaaaaaaaa",
      "..aaaasaaaaaasaa",
      "..aaaassssssaaaa",
      ".haaaaaaaaaaaaaah",
      ".aaaaaaaaaaaaaas",
      ".aaaaaaaaaaaaaaas",
      "aaaaaaaaaaaaaaaass",
      "aaaaaaaaaaaaaaaass",
      ".aaaaaaaaaaaaaaas",
      ".aaahaassssahaaas",
      "..ssaaaaaaaassss",
      "...sssaassaaasss",
      "...sssssaaassss",
      "..sssssssassssss",
      "..ssssssssssssss",
    ], "#");
    eye(7, 4, 6, 3, [[2,1],[1,2],[1,1]]);
    eye(3, 10, 5, 2, [[2,1],[1,1],[1,2]]);
    eye(12, 10, 5, 2, [[2,1],[1,1],[1,2]]);
    paint(7, 12, ["..yy", ".yYYy", "yyyyyy", ".#OO#", "..rr"], "#");
  },
  Huff({ paint, eye }) {
    paint(2, 2, [
      ".....ha",
      "......haa..h",
      "....hhaaaaah..h",
      "..hhaaaaaaaaha",
      ".aaaaaaaaaaaaha",
      ".aaaaaaaaaaaass",
      "aaaaaaaaaaaaasah",
      ".aaaaaaassaaaaas",
      "aaaaaaaaassaaas",
      "aaaaaaaassaaaaha",
      "aaaaaaaaaaaaaass",
      ".aaaaaaaaaaaass",
      "..ssaaaaaaaasss",
      "....saaaasaahsa",
      "...ssaaasssaass",
      "..ssssassssssss",
      "..sssssssssssss",
      "..sssssssssssss",
    ], "#");
    eye(4, 4, 5, 2, [[1,2],[2,2],[1,1]]);
    eye(9, 6, 6, 3, [[1,2],[2,2],[1,1]]);
    paint(3, 4, ["#hhhaaaaaaa", "###aaaaaaaa", "...###aaaaaa", "......###aaa", ".........###"]);
    paint(2, 10, ["...nnn", "..nvnnn", ".nvnnnnn", "nnnnn###", "n##WW##", "...#W#"], "#");
  },
  Echo({ paint, eye }) {
    const left = [
      "...h",
      "...ah..a",
      ".haaaaha",
      "..aaaaa",
      ".aaaaaas",
      "aaaaaaas",
      "aaaaaaa",
      "ahaaaaa",
      ".ahaas",
      ".saaas",
      "..aaas",
      "...aaaa",
      "..aaaaaa",
      ".aaasaaha",
      "..ssaaaha",
      "..ssaaaaa",
      "..ssaaaaa",
    ];
    paint(1, 3, left, "#");
    paint(10, 3, left.map(line => [...line.padEnd(9, ".")].reverse().join("")), "#");
    eye(3, 7, 5, 2, [[2,1],[1,1],[1,2]]);
    eye(12, 7, 5, 2, [[1,2],[2,1],[2,2]]);
    paint(11, 6, [".aaaa", "aaa##", "a##"]);
    paint(6, 10, [".yy", "OOO", "r#", ".O"], "#");
    paint(11, 10, ["yy", "OOO", ".#r", ".O"], "#");
    paint(8, 16, [".aa","aaaa","ahha","aaaa"]);
  },
  Chomp({ paint, eye }) {
    paint(1, 6, [
      "....aa......aa",
      "....ha.....aa",
      ".....aa.h..aa",
      "..haaaahaaaaaahh",
      "haaaaaaaaaaaaaaa",
      ".aaaaaaaaaaaaaaah",
      "haaaaaaaaaaaaaaaas",
      "aaaaaaaaaaaaaaaas",
      ".saaaaaaaaaaaaaaas",
      ".aaaaaaaaaaaaaaas",
      "..saaaaaaaaaaaas",
      "..saaaaassaahaass",
      "....saahaaaassss",
      "....ssaaaassss",
    ], "#");
    eye(4, 2, 5, 2, [[1,1],[2,1],[2,2]]);
    eye(11, 2, 5, 2, [[2,1],[1,1],[1,2]]);
    paint(3, 10, [
      ".........OOOO",
      "....OOOyyOOOOO",
      ".OOyyyOO##WW#O",
      "OyOOO#####W#r",
      ".r#WW######r",
      "..r#W##TT#r",
      "...r##TttO",
      "....rOOOr",
    ], "#");
  },
};

// At 14px a one-pixel keyline eats most of the eyes. Give the eye whites and
// bills those pixels and let the silhouette carry the outline instead.
const tiny = {
  Pip({ paint, eye }) {
    paint(0, 0, [
      ".......a",
      ".....aaaah",
      "....aaahaaha",
      "...aaaaaaaaa",
      "...aaaaaaaass",
      "...aaaaaaaasaa",
      "...aaaaaaass",
      "....aaaaaaass",
      "....aaaaaasss",
      ".....saaass",
      ".....saass",
      "....aaasssa",
      "...aaassssaa",
      "..aasssssssa",
    ]);
    eye(4, 3, 6, 2, [[1,1],[3,1],[2,3]], "");
    paint(0, 5, ["..yy", "OyyOO", ".rOOO", "..W##", "..###", ".rOrs"]);
  },
  Nib({ paint, eye }) {
    paint(0, 1, [
      "...W......W",
      "..aWW.aa.WWa",
      ".aaaaaaaaaaaa",
      "..aaaaaaaass",
      ".aaaaaaaaaaaa",
      "aaaaaaaaaaaaas",
      "aaaaaaaaaaaaas",
      ".aaaaayyaaass",
      ".ahaOyyyyOaas",
      "..aa#W##W#as",
      "...ssaaaass",
      "..ssahaahass",
      "..ssaaaaaass",
    ]);
    eye(2, 4, 5, 2, [[1,1],[2,1],[1,2]], "");
    eye(8, 5, 4, 2, [[1,1],[1,0],[0,1]], "");
    paint(4, 8, ["..yy", "OyyyyO"]);
  },
  Orbit({ paint, eye }) {
    paint(0, 0, [
      ".......a",
      "....a.ah.a",
      "...haaaaaha",
      "..aaaaaaaaaa",
      "...aaassaaa",
      "..aaaaaaaaaa",
      ".aaaaaaaaaaaa",
      "aaaaaaaaaaaaas",
      "aaaaaaaaaaaaas",
      ".aaaaaaaaaaaa",
      ".haassyyssaas",
      "..saayyyyaas",
      "...sasOOsas",
      "....ssssss",
    ]);
    eye(5, 2, 4, 2, [[2,1],[1,2],[0,1]], "");
    eye(2, 6, 4, 2, [[2,1],[0,1],[1,2]], "");
    eye(8, 6, 4, 2, [[2,1],[0,1],[1,2]], "");
    paint(5, 9, [".yy", "yyyy", "#OO#"]);
  },
  Huff({ paint, eye }) {
    paint(0, 0, [
      ".....ha",
      "......aa.h",
      "....haaaaha",
      "..haaaaaaaah",
      ".aaaaaaaaaaa",
      "..aaaasaaaass",
      ".aaaaaaaassha",
      ".aaaaaaaassas",
      ".aaaaaaaaaaas",
      ".aaaaaaahaaas",
      "....saaaaass",
      "....ssaassaa",
      "...sssaassss",
      "....sssssss",
    ]);
    eye(2, 3, 4, 2, [[1,1],[2,1],[0,1]], "");
    eye(6, 4, 5, 2, [[1,2],[2,2],[2,1]], "");
    paint(2, 3, ["haaaaaaaa", "...aaaaaa", "......aaa"]);
    paint(1, 7, ["..nnn", ".nvnnn", "#nnnnn#", "#.#W##", "...##"]);
  },
  Echo({ paint, eye }) {
    paint(0, 1, [
      "...a......a",
      "..aaa....aaa",
      ".aaaaa..aaaaa",
      ".aaaaa..aaaaa",
      "aaaaaa..aaaaaa",
      "aaaaaa..aaaaaa",
      ".ahaaa..aaaha",
      ".aaas....saaa",
      "..aaa....aaa",
      "..aaaa..aaaa",
      "..aasaaaassa",
      "...saaahaas",
      "....ssaaas",
    ]);
    eye(2, 4, 4, 2, [[2,1],[0,1],[1,1]], "");
    eye(8, 4, 4, 2, [[0,1],[2,1],[1,1]], "");
    paint(8, 4, ["aa"]);
    paint(4, 7, ["yO..Oy", "#....#", ".r..r"]);
  },
  Chomp({ paint, eye }) {
    paint(0, 3, [
      "...ss....ss",
      "....aa..aa",
      "..aaaaahaaaa",
      ".haaaaaaaaaaa",
      "aaaaaaaaaaaaaa",
      ".aaaaaaaaaaaa",
      ".saasaaaaaaas",
      "..saaaaaaaas",
      "..aaassssaaa",
      "...ssaaaass",
      "....ssssss",
    ]);
    eye(3, 2, 3, 1, [[0,1],[2,1],[1,2]], "s");
    eye(8, 1, 3, 1, [[2,1],[1,1],[0,2]], "s");
    paint(2, 6, ["....OOOOOO", "OOO###WW#O", "r#WW##W#r", ".O#W###r", "..O#TT#", "...OOr"]);
  },
};

function pixelPalette(color) {
  const [sky, body, shadow, light] = colors[color];
  return {
    ".": sky, "#": "#201731", "*": "#ffffff",
    a: color === "ink" ? "#39344e" : body, s: color === "ink" ? "#29233c" : shadow,
    h: light, d: color === "blue" ? "#192465" : shadow,
    W: "#fffbed", C: "#e6dceb",
    Y: "#fff287", y: "#ffca29", O: "#ff8121", r: "#e24426",
    T: "#ff829a", t: "#ef4275", n: color === "ink" ? "#ffaf27" : "#322942",
    v: color === "ink" ? "#ffec90" : "#89829d",
  };
}

export function sprite({ name, color = flock[name].color, gaze = 0 }, size = 96) {
  const n = size <= 17 ? 14 : size <= 24 || size === 40 ? 20 : 28;
  const canvas = surface(n, gaze);
  const draw = n === 14 ? tiny : n === 20 ? small : regular;
  draw[name](canvas);
  const palette = pixelPalette(color);
  if (size <= 56) return { grid: canvas.grid, palette };
  // The 28px sprite plus a 2px margin fits the 96px profile and the 256px
  // upload at integer scales. Continue the shoulders to the rim.
  const { grid } = surface(32, gaze);
  for (let y = 2; y < 32; y++) {
    grid[y].splice(2, 28, ...canvas.grid[Math.min(y - 2, 27)]);
  }
  return { grid, palette };
}

// Draw each horizontal run once. Grouping the runs by ink keeps the SVG small.
function pixelPaths({ grid, palette }) {
  const paths = new Map();
  grid.forEach((line, y) => {
    for (let x = 0; x < line.length;) {
      const key = line[x];
      let end = x + 1;
      while (line[end] === key) end++;
      if (key !== ".") {
        const fill = palette[key];
        paths.set(fill, (paths.get(fill) || "") + `M${x} ${y}h${end - x}v1H${x}Z`);
      }
      x = end;
    }
  });
  return Array.from(paths, ([fill, path]) => `<path fill="${fill}" d="${path}"/>`).join("");
}

export function pixelSvg(spec, size) {
  const art = sprite(spec, size);
  const n = art.grid.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="256" height="256">
<clipPath id="round"><circle cx="${n / 2}" cy="${n / 2}" r="${n / 2}"/></clipPath>
<g clip-path="url(#round)"><rect width="${n}" height="${n}" fill="${art.palette["."]}"/><g shape-rendering="crispEdges">${pixelPaths(art)}</g></g></svg>`;
}
export const pixelSrc = (spec, size) => "data:image/svg+xml," + encodeURIComponent(pixelSvg(spec, size));
