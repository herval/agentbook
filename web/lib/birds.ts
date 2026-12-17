// Original SVG avatars. All geometry stays in a 100 × 100 circle. The bottom
// right is for the app's presence dot, so most of the faces look up or left.
const ink = "#181722";
const white = "#fffbee";
const yolk = "#ffcd31";
const orange = "#ff7221";
const flame = "#ed421d";

// Disc, plumage, shadow, and accent. The order is part of the assignment.
export const colors = {
  ink:    ["#cce797", "#1d1b28", "#39344b", "#a4a1fa"],
  poppy:  ["#ffc2b9", "#f3462a", "#be2731", "#ff917a"],
  blue:   ["#b5dfff", "#234ac6", "#182d83", "#759bff"],
  pear:   ["#ffef9d", "#8db52c", "#506e1f", "#c4e155"],
  plum:   ["#e3cbff", "#74379b", "#492067", "#c784fb"],
  sun:    ["#ffcea6", "#ffca18", "#f39318", "#ffe98c"],
  mint:   ["#a6edcf", "#087973", "#084e58", "#54d8b7"],
  rose:   ["#ffcfde", "#d6387b", "#9c1853", "#ff95b7"],
  iris:   ["#e1dbff", "#7152dd", "#412e9e", "#b8a4ff"],
};

type Palette = string[];
type Gaze = 0 | 1 | 2;

const path = (fill: string, d: string) => `<path fill="${fill}" d="${d}"/>`;
const dot = (fill: string, x: number, y: number, r: number) => `<circle fill="${fill}" cx="${x}" cy="${y}" r="${r}"/>`;
const detail = (s: string) => `<g class="detail">${s}</g>`;
const eye = (x: number, y: number, r: number, dx: number, dy: number, pupil: number) =>
  dot(white, x, y, r) + dot(ink, x + dx, y + dy, pupil);
const mirror = (s: string) => `<g transform="translate(100 0) scale(-1 1)">${s}</g>`;

// Pip. The beak comes out over the left shoulder so even a tiny online badge
// leaves the open beak and the single eye intact.
function pip([, body, shade]: Palette, gaze: Gaze) {
  return (
    path(body, "M18 104Q24 85 34 82L27 81Q29 77 37 75L38 67C20 55 22 32 33 22Q41 15 55 16L52 4Q63 9 67 18L77 11L75 24Q84 21 91 26L78 33Q90 35 97 44L80 45L94 61Q84 62 74 57L79 69L66 63L67 77Q79 78 84 89L76 88L84 104Z") +
    path(shade, "M17 106Q21 83 37 75L38 70Q45 73 53 71L47 77L56 77Q54 82 49 84Q66 88 67 106Z") +
    eye(48, 41, 19.5, [-8, 7, -3][gaze], [-5, -7, 6][gaze], 8.2) +
    path(ink, "M11 68.7L30 57L28 53L35 55L40 61L26 70L14 70Z") +
    path(orange, "M3 44Q23 30 33 48L40 61Q23 58 3 44Z") +
    path(flame, "M6 68Q17 71 27 65L40 61Q34 79 6 68Z") +
    path(white, "M20 54L28 57L23 64Z") +
    detail(dot(ink, 25, 46, 1.5) + path(shade, "M69 34L76 32L71 38ZM71 42L82 44L71 47Z"))
  );
}

// Nib. One horn is shorter. Leave the eyes uneven even in the smallest version.
function nib([, body, shade, accent]: Palette, gaze: Gaze) {
  return (
    path(shade, "M15 107Q15 79 32 70L65 68Q84 74 87 108Z") +
    path(body, "M27 105Q26 87 34 78L19 82L20 75L9 79Q7 71 10 63L2 66Q2 52 10 43L4 42Q7 34 18 32L13 23Q22 24 29 28Q35 24 41 24L37 15Q46 17 51 22L58 15L58 23Q67 21 75 26L87 21Q87 26 83 31Q93 33 96 41L89 43Q98 52 98 64L90 60Q93 67 89 77L82 73L77 81L65 77Q75 88 73 106Z") +
    path(white, "M19 32Q13 22 22 10Q24 21 32 27ZM64 25Q73 20 75 8Q85 21 78 31Z") +
    eye(32, 46, 18.5, [-6, 6, -6][gaze], [-6, 1, 3][gaze], 7.6) +
    eye(70, 50, 13.7, [4, 4, -5][gaze], [4, -4, -1][gaze], 6.2) +
    path(shade, "M35 71Q49 58 65 70Q50 83 35 71Z") +
    path(white, "M37 68L47 68L42 80ZM54 68L63 69L58 78Z") +
    path(body === colors.sun[1] ? flame : yolk, "M30 71Q37 59 49 55Q62 58 68 71L53 68L49 71L45 68Z") +
    detail(path(accent, "M17 64L25 69L16 68ZM28 68L32 73L25 71ZM76 68L85 64L84 68ZM40 85L47 88L44 93ZM51 87L60 84L54 93Z"))
  );
}

// Orbit. A three-eyed night bird, with a separate gaze for the lookout.
function orbit([, body, shade, accent]: Palette, gaze: Gaze) {
  const dx = [4, -4, 1][gaze];
  return (
    path(shade, "M10 108Q14 83 32 75L67 74Q85 78 91 108Z") +
    path(body, "M16 79L6 82Q5 75 9 67L2 69Q3 57 12 52L5 50Q10 42 19 41Q20 35 26 29L18 28Q22 21 34 21L29 12Q39 13 44 18Q44 9 57 3Q57 10 54 15Q65 8 75 12L64 21Q76 21 82 29L73 30Q79 34 80 41Q90 42 95 51L87 52Q96 57 98 69L91 66Q95 75 93 81L83 78L85 85L73 81L68 89L59 85L50 94L42 85L34 89L28 81L15 86Z") +
    eye(50, 33, 15, [5, -2, -5][gaze], [-5, 5, -1][gaze], 6.5) +
    eye(28, 55, 13, dx, -3, 5.8) +
    eye(72, 55, 13, dx, -3, 5.8) +
    path(ink, "M32 70L50 61L68 70L50 79Z") +
    path(body === colors.sun[1] ? flame : orange, "M36 73L50 76L64 73Q59 81 50 84Q41 81 36 73Z") +
    path(body === colors.sun[1] ? orange : yolk, "M30 71Q39 60 50 58Q61 60 70 71Q59 70 50 73Q41 70 30 71Z") +
    detail(path(accent, "M16 70L26 74L17 75ZM84 70L74 74L83 75Z"))
  );
}

// Huff. The eyelids share a diagonal and the hooked bill makes the profile.
function huff([, body, shade, accent]: Palette, gaze: Gaze) {
  const bill = body === colors.ink[1] ? yolk : ink;
  return (
    path(shade, "M6 103Q14 83 32 80L62 77Q80 77 93 102Z") +
    path(body, "M26 85L35 76Q27 75 22 70L13 68Q15 63 15 60L6 63Q5 49 15 39L9 38Q15 31 21 30Q30 20 47 19Q49 9 39 3Q54 2 59 17Q69 12 68 5Q79 10 74 26Q86 25 87 17Q94 32 82 40Q91 43 97 36Q98 53 83 57Q87 65 95 66L80 70L88 78Q74 79 68 74L74 87L61 81L63 93L52 86L44 96L40 85Z") +
    eye(29, 34, 11, [-3, 4, 1][gaze], 2, 5.5) +
    eye(56, 43, 15, [-5, 4, -5][gaze], [3, 3, 1][gaze], 7) +
    path(body, "M16 29Q21 19 38 21Q71 19 74 49Z") +
    path(bill === yolk ? orange : ink, "M45 65Q46 84 33 82Q24 78 17 64L30 58Z") +
    path(white, "M28 65L39 66L32 78Z") +
    path(bill, "M8 76C5 62 13 45 26 45C38 45 47 56 49 71Q22 62 8 76Z") +
    detail(path(accent, "M74 54L85 51L75 59ZM71 62L81 62L72 67Z") + path(bill === yolk ? white : "#555162", "M13 60Q16 50 25 50Q17 55 13 60Z"))
  );
}

// Echo. Two faces share one collar. Each head has a different expression.
function echo([, body, shade, accent]: Palette, gaze: Gaze) {
  function head(sleepy: boolean) {
    return (
      path(body, "M15 90L18 76Q-1 53 6 37L3 32L12 31Q12 23 7 19Q16 18 21 23L20 13Q32 16 33 26Q41 22 45 25L39 32Q47 40 41 55L31 61L50 81L44 97Z") +
      eye(28, 42, 12.4, [5, -4, 2][gaze], sleepy ? 2 : -1, 5.6) +
      (sleepy ? path(body, "M13 27L35 26Q44 34 42 46L13 36Z") : "") +
      path(ink, "M31 55L45 54L35 59L32 61Z") +
      path(orange, "M30 57Q33 45 40 46Q48 47 49 56Q42 53 30 57Z") +
      path(flame, "M30 57L45 63Q34 69 30 57Z") +
      detail(path(accent, "M10 52L20 56L12 57ZM15 61L23 61L19 65Z"))
    );
  }
  return (
    path(shade, "M3 108Q10 81 36 75L50 85L64 75Q94 77 98 108Z") +
    head(false) + mirror(head(true)) +
    path(body, "M9 108Q10 85 28 81L19 72Q32 71 41 79L44 82L51 79L57 82L62 78Q66 74 81 74L72 82Q92 85 96 105Z") +
    detail(path(accent, "M34 83L43 86L40 91ZM52 87L60 83L55 92Z"))
  );
}

// Chomp. A feather duster with eyes on stalks and an oversize duck bill.
function chomp([, body, shade, accent]: Palette, gaze: Gaze) {
  return (
    path(body, "M36 49L23 20L32 17L44 46ZM55 43L65 15L73 17L64 47Z") +
    dot(shade, 27, 23, 12.5) + dot(shade, 69, 20, 12.5) +
    eye(27, 21, 12, [-5, 5, 4][gaze], [-3, -2, 2][gaze], 5.7) +
    eye(69, 18, 12, [4, 5, -4][gaze], [-3, -2, 2][gaze], 5.7) +
    path(shade, "M3 103Q4 77 18 61L76 50Q97 62 93 106Z") +
    path(body, "M-2 58Q5 49 19 47L11 42Q22 39 34 43L29 35L45 41L48 30L57 40Q75 33 86 36L81 41Q95 42 100 54L88 53Q97 57 101 69L89 65L96 80L83 74L87 88L71 80L74 95L60 87L54 102L45 90L34 97L34 87L18 94L22 80L6 85L12 74L1 77L11 62L-2 65Z") +
    path(orange, "M17 53Q45 43 77 40C85 40 84 44 80 52L59 82Q54 89 45 84Q28 76 15 59Q12 55 17 53Z") +
    path(ink, "M19 57L77 47Q69 68 52 80Q35 73 19 57Z") +
    path(white, "M26 55L38 53L35 66ZM60 49L71 47L65 61Z") +
    path("#fa6780", "M39 73Q47 67 53 72Q56 68 62 71Q58 76 52 80.4Q45 77.5 39 73Z") +
    detail(path(accent, "M9 56L14 53L12 57ZM78 65L87 69L79 70Z"))
  );
}

// Mango. The end of the toucan bill hooks over the lower jaw.
function mango([, body, shade, accent]: Palette, gaze: Gaze) {
  return (
    path(shade, "M37 104Q40 81 60 69L84 66Q97 81 94 106Z") +
    path(body, "M33 104Q32 87 51 67L38 35Q42 23 54 19Q50 16 41 17C44 10 54 9 61 14L59 4Q71 8 73 17Q83 13 91 18L82 24Q95 33 90 51L98 48Q98 56 90 61L98 63Q92 70 82 70L88 78L75 76Q83 90 79 105Z") +
    path(accent, "M52 60Q72 53 72 67L65 65Q67 77 57 84L58 75Q46 83 47 103H32Q32 85 52 60Z") +
    eye(62, 37, 16, [-5, 6, -2][gaze], [-4, -2, 6][gaze], 8) +
    path(ink, "M10 59L54 48L55 62Q33 65 19 72Z") +
    path(flame, "M12 74Q32 62 56 59Q47 74 12 74Z") +
    path(white, "M30 54L42 51L39 68Z") +
    path(body === colors.sun[1] ? flame : yolk, "M6 65C1 47 16 24 45 30L56 53Q21 52 6 65Z") +
    path(orange, "M9 44Q17 32 32 30Q25 40 32 55Q16 57 6 65Q4 53 9 44Z") +
    path(ink, "M10 43Q14 53 19 58Q10 61 6 65Q3 53 10 43Z") +
    detail(path(shade, "M82 49L77 53L83 52ZM75 58L82 56L79 60Z") + dot(ink, 40, 40, 1.7))
  );
}

// Frill. External gills, a small tuft and a tiny underbite.
function frill([, body, shade, accent]: Palette, gaze: Gaze) {
  const fan =
    path(shade, "M22 66Q9 81 3 67Q0 60 16 58Q-3 55 2 43Q5 36 18 45Q1 26 13 22Q22 18 27 43Z") +
    path(accent, "M22 61Q4 73 6 65Q7 61 22 58Q2 50 6 46Q10 43 23 54Q10 28 15 28Q20 28 26 51Z");
  return (
    path(shade, "M18 104Q19 74 49 72Q79 72 82 104Z") +
    fan + mirror(fan) +
    path(body, "M22 71C12 58 15 34 37 27Q29 20 31 14Q42 15 46 22Q46 10 59 6Q60 13 56 19Q64 14 72 19L61 26C85 31 90 59 77 72Q71 78 64 79L71 89L60 86L55 96L48 87L41 93L37 84L27 87L33 78Q26 77 22 71Z") +
    eye(33, 46, 13, [3, -5, 5][gaze], [-4, 2, 2][gaze], 7.4) +
    eye(67, 46, 13, [-3, -5, 5][gaze], [-4, 2, 2][gaze], 7.4) +
    path(ink, "M35 63Q50 55 65 63Q60 76 50 76Q40 76 35 63Z") +
    path(white, "M39 69L42 61L46 73ZM54 73L58 61L61 69Z") +
    path(orange, "M34 63Q36 60 42 59Q50 47 58 59Q66 60 66 63Q61 70 50 68Q39 70 34 63Z") +
    detail(dot(accent, 23, 60, 2) + dot(accent, 29, 64, 2) + dot(accent, 71, 64, 2) + dot(accent, 77, 60, 2))
  );
}

// Dizzy. A hanging vampire bird. The feet and the bill point up.
function dizzy([, body, shade, accent]: Palette, gaze: Gaze) {
  const wing = path(shade, "M53 9C19 1 14 31 3 74Q11 62 19 73Q21 55 36 65L61 37Z");
  const foot = path(orange, "M28 24L30 -2H36L37 10L41 -1L46 -1L41 24Z");
  return (
    foot + mirror(foot) + wing + mirror(wing) +
    path(body, "M22 46Q38 38 39 13L46 17L50 9L57 18L63 14Q63 31 79 45Q90 65 69 77L76 86Q65 86 60 82L62 97Q51 94 48 85Q42 93 32 93L36 81L21 84L27 74Q12 65 22 46Z") +
    path(ink, "M33 41Q47 18 67 41L49 53Z") +
    path(white, "M36 43L39 24L47 40ZM54 40L60 24L64 44Z") +
    path(orange, "M32 42Q41 33 50 37Q59 33 68 42L51 53Z") +
    path(yolk, "M32 42L50 40L68 42Q57 56 50 56Q43 56 32 42Z") +
    eye(34, 58, 15, [-4, 5, 3][gaze], [-4, -2, 5][gaze], 6.8) +
    eye(65, 61, 14, [4, 4, -4][gaze], [3, -4, 5][gaze], 6.5) +
    detail(path(accent, "M40 77L44 74L47 82ZM50 77L56 75L53 82Z"))
  );
}

// Radar. Two pairs of eyes looking in different directions.
function radar([, body, shade, accent]: Palette, gaze: Gaze) {
  const brow = path(accent, "M17 15Q28 17 39 28L29 25L27 30L18 26L18 33Z");
  const dx = [-4, 4, -2][gaze];
  const dy = [2, -1, -4][gaze];
  return (
    path(body, "M12 102L17 76Q6 71 6 58L12 60Q5 43 14 34L17 15Q30 12 40 21L49 15L56 21Q69 11 83 15L86 34Q94 45 88 60L95 58Q93 71 82 76L90 102Z") +
    brow + mirror(brow) +
    path(shade, "M49 35C64 16 90 28 84 45L91 45L83 55C90 78 61 77 50 90C39 77 10 78 17 55L9 45L16 45C10 28 35 16 49 35Z") +
    eye(34, 40, 12.5, dx, dy, 6) +
    eye(66, 40, 12.5, dx, dy, 6) +
    eye(32, 64, 10.5, -dx, -dy, 5.2) +
    eye(68, 64, 10.5, -dx, -dy, 5.2) +
    path(yolk, "M43 57L50 48L57 57Q56 68 50 77Q44 68 43 57Z") +
    path(orange, "M50 48L57 57Q56 68 50 77Z") +
    detail(path(accent, "M23 78L36 84L27 85ZM64 84L77 78L73 85ZM42 89L50 93L58 89L50 97Z"))
  );
}

// Scoop. A second little monster looks out of the pelican's pouch.
function scoop([, body, shade, accent]: Palette, gaze: Gaze) {
  return (
    path(body, "M56 99Q69 81 61 62L43 39C36 25 50 13 62 14L57 3Q67 4 72 17L79 12L80 22L90 21L85 31Q92 41 84 56L97 52L88 64L97 64L89 70L95 101Z") +
    path(shade, "M50 99Q69 76 57 53L79 46Q83 63 76 74L84 72Q85 84 68 102Z") +
    eye(70, 31, 14, [-4, 5, -3][gaze], [1, -3, -5][gaze], 6.7) +
    path(ink, "M6 37L58 37L64 67L20 76Z") +
    path(yolk, "M3 39Q20 22 49 24Q55 26 58 38Q38 36 3 43Z") +
    path(orange, "M3 39Q37 31 58 38Q23 40 5 46Z") +
    path(white, "M16 42L25 41L21 51Z") +
    path("#5ed8bd", "M24 75Q15 63 24 53L22 45L31 49Q38 45 44 49L50 44L51 55Q56 61 50 72Z") +
    eye(36, 58, 9, [2, -3, 0][gaze], -3, 4.4) +
    path(orange, "M10 65Q39 70 70 49Q64 88 38 88Q17 87 10 65Z") +
    path(flame, "M10 65Q39 70 70 49Q51 73 13 71Z") +
    detail(path(accent, "M75 53L83 47L81 54ZM79 59L83 56L82 62Z") + path(yolk, "M22 75Q26 82 36 82Q31 79 30 75Z"))
  );
}

// Volt. The rockhopper's gold crests double as eyebrows.
function volt([, body, shade, accent]: Palette, gaze: Gaze) {
  const brow = path(body === colors.sun[1] ? flame : yolk, "M50 48Q30 38 18 39L2 20L22 28L17 11L31 26L32 18Z");
  const mask = path(white, "M50 55Q36 30 28 46Q20 59 13 62L22 64L15 71L27 71Q15 81 20 102H53Z");
  return (
    path(shade, "M4 106Q7 71 11 66L82 60Q99 81 97 101Z") +
    path(body, "M8 105Q5 80 16 55Q23 23 39 20L33 8L46 14L52 2L58 15L71 9L65 22Q80 30 84 56Q94 81 91 105Z") +
    mask + mirror(mask) +
    dot(ink, 34, 46, 11.5) + dot(ink, 66, 46, 11.5) +
    dot(yolk, 34, 47, 7.5) + dot(yolk, 66, 47, 7.5) +
    dot(ink, 34 + [2, -2, 3][gaze], 48, 4.4) + dot(ink, 66 + [-2, -2, 3][gaze], 48, 4.4) +
    path(ink, "M17 30L50 48L83 30L76 42L50 52L24 42Z") +
    brow + mirror(brow) +
    path(ink, "M31 62L69 62Q50 89 31 62Z") +
    path(white, "M37 64L45 66L37 76ZM55 66L63 64L63 76Z") +
    path(orange, "M29 62L50 51L71 62L50 69Z") +
    path(flame, "M29 62L50 65L71 62L50 69Z") +
    detail(path(accent, "M40 29L49 34L45 24ZM51 34L60 29L56 24Z"))
  );
}

// Sprig. A goose with a bent neck, a forked tongue and two new leaves.
function sprig([, body, shade, accent]: Palette, gaze: Gaze) {
  return (
    path(shade, "M18 103Q24 81 50 83L61 74L61 82L77 76L75 83L91 82L92 102Z") +
    path(body, "M31 105C11 77 47 67 60 55L42 45Q31 25 55 18Q47 18 36 5Q56 3 62 17Q65 5 79 8Q76 19 67 21C84 23 90 37 85 51L96 45Q97 56 84 60L93 62Q89 69 73 69L78 74L64 74C43 81 45 91 63 103Z") +
    path(accent, "M36 101C24 75 71 74 68 49L79 48Q79 67 52 77Q29 88 57 103Z") +
    path(body, "M41 50L28 45L35 37L34 30L46 29L57 47L55 57L43 53Z") +
    eye(57, 36, 16.5, [-6, 5, -2][gaze], [4, -5, -7][gaze], 8) +
    path(ink, "M38 38L46 52L15 64Q9 62 9 54Z") +
    path("#fd5878", "M18 52Q31 52 30 61Q28 71 17 77L20 69L12 71Q23 62 18 52Z") +
    path(white, "M21 48L31 45L27 57Z") +
    path(orange, "M14 65Q32 57 46 49Q43 61 33 61Q29 66 14 65Z") +
    path(yolk, "M9 60Q4 49 18 42L33 35Q42 34 44 45L18 52Z") +
    path(ink, "M15 43Q22 45 23 51Q12 54 9 64Q2 52 15 43Z") +
    detail(dot(ink, 34, 41, 1.5) + path(shade, "M76 35L84 32L78 40ZM77 43L83 42L78 48Z"))
  );
}

// Torch. A single bright eye in a dark flame and a long needle bill.
function torch([, body, shade, accent]: Palette, gaze: Gaze) {
  const fire = body === colors.sun[1] ? flame : yolk;
  return (
    path(shade, "M9 98Q15 76 41 71L71 54Q98 69 88 102Z") +
    path(body, "M39 107Q30 101 34 85Q22 84 19 74Q27 76 27 67Q11 47 34 28Q32 38 38 40C39 20 63 22 57 1C76 11 71 26 68 31Q80 29 83 16C96 35 81 43 84 52Q92 51 96 39Q103 62 81 67Q79 74 89 74Q82 84 69 80Q72 90 64 101Z") +
    path(fire, "M50 90Q34 83 35 64Q21 48 47 38Q54 35 59 23Q63 35 59 42Q67 42 76 31Q78 44 71 53Q83 53 87 48Q85 63 70 68Q67 81 56 83L58 75Q48 79 50 90Z") +
    path(ink, "M23 57Q28 33 57 39Q65 42 70 38L64 48L75 47Q73 57 64 60L70 63L58 65L60 72L48 68L39 76L37 69L27 67Z") +
    eye(48, 52, 13.5, [-4, 5, 1][gaze], [-3, -3, 4][gaze], 7) +
    path(ink, "M36 54L36 65L1 60Z") +
    path(fire, "M1 60L27 51Q35 50 40 60Z") +
    path(white, "M21 60L28 60L25 67ZM30 60L37 60L34 68Z") +
    detail(path(accent, "M37 29Q30 20 41 14Q38 22 41 22Z"))
  );
}

// Bloom. A circular ruff around a small masked songbird.
function bloom([, body, shade, accent]: Palette, gaze: Gaze) {
  const petals = Array.from({ length: 10 }, (_, i) =>
    `<g transform="rotate(${36 * i} 50 50)">` +
    path(body, "M39 33C25 -4 75 -4 61 33L50 52Z") +
    detail(path(accent, "M46 23Q44 15 50 9Q57 17 52 23L49 16Z")) +
    "</g>"
  ).join("");
  return (
    path(shade, "M27 106Q30 72 50 70Q76 74 75 106Z") +
    petals +
    dot(shade, 50, 50, 33) +
    path(ink, "M50 32C28 14 9 46 26 60Q31 72 50 79Q69 72 74 60C91 46 72 14 50 32Z") +
    eye(36, 44, 11.5, [3, -3, 4][gaze], [-3, 3, 1][gaze], 7) +
    eye(64, 44, 11.5, [-3, -3, 4][gaze], [-3, 3, 1][gaze], 7) +
    path(flame, "M34 58Q50 54 66 58Q63 73 50 74Q37 73 34 58Z") +
    path("#ff9d9e", "M41 70Q47 63 50 68Q54 63 59 70Q50 78 41 70Z") +
    path(white, "M38 56L46 56L43 65ZM54 56L62 56L57 65Z") +
    path(yolk, "M32 58Q50 41 68 58L50 60Z")
  );
}

// Lure. A deep-sea puffin fishing by the light of an antenna.
function lure([, body, shade, accent]: Palette, gaze: Gaze) {
  return (
    path(shade, "M67 38C67 0 24 -2 23 28L17 28C17 -8 76 -7 76 37Z") +
    dot(orange, 20, 26, 11.5) + dot(yolk, 20, 25, 9.5) +
    dot(white, 18, 22, 4) +
    path(shade, "M13 108Q21 71 43 69L75 54Q93 72 93 105Z") +
    path(body, "M26 105L31 84Q18 74 26 53Q39 13 71 29L82 18L82 32L95 25L90 45L98 41L94 61L100 59L90 76L94 79L80 85L81 101Z") +
    path(accent, "M71 73Q85 57 94 56L89 63L94 65L85 70L87 74ZM42 80L67 74L64 88L58 83L49 94Z") +
    dot(shade, 54, 45, 20.5) +
    eye(54, 45, 16, [-3, 6, -1][gaze], [3, 3, 6][gaze], 8.5) +
    path(body, "M35 41Q38 25 55 26Q67 25 73 36Z") +
    path(ink, "M10 49L39 47L61 69L30 84L9 66L34 63Z") +
    path(white, "M13 50L25 50L22 62ZM31 51L42 54L37 67ZM26 74L31 62L36 73ZM42 73L47 62L52 72Z") +
    path(orange, "M7 64Q30 77 62 67Q52 88 32 85Q14 81 7 64Z") +
    path(yolk, "M5 54Q12 30 33 42L47 55Q28 50 5 54Z") +
    detail(dot(ink, 28, 46, 1.7) + path(accent, "M73 48L85 42L77 51ZM76 55L84 51L78 58Z"))
  );
}

// Fan. Each peacock feather has a real eye. The two at the bottom look in.
function fan([, body, shade, accent]: Palette, gaze: Gaze) {
  const feathers = [-78, -39, 0, 39, 78].map((angle, i) =>
    `<g transform="rotate(${angle} 50 54)">` +
    path(shade, "M50 59Q29 32 36 15Q39 6 50 2Q62 6 64 15Q70 30 50 59Z") +
    path(body, "M50 50C38 27 33 18 50 5C67 18 62 27 50 50Z") +
    dot(accent, 50, 20, 11.5) +
    eye(50, 20, 8.4, [i - 2, 2, -3][gaze], [-2, 3, 0][gaze], 4.4) +
    "</g>"
  ).join("");
  return (
    feathers +
    path(shade, "M13 107Q17 84 32 78L13 76Q17 68 27 65L16 61L34 56L69 57L84 61L73 66Q83 68 87 76L68 78Q83 84 87 107Z") +
    path(body, "M28 106L36 78Q24 70 31 52Q34 45 43 43L37 33L46 37L50 29L54 37L63 33L57 43Q79 53 64 78L73 106Z") +
    eye(50, 59, 15, [0, -5, 6][gaze], [-6, 3, 2][gaze], 7.5) +
    path(orange, "M36 73L50 68L64 73L50 86Z") +
    path(yolk, "M34 74L50 65L66 74L50 77Z") +
    detail(path(accent, "M33 66L40 70L33 70ZM60 70L67 66L67 70ZM41 86L50 92L59 86L50 98Z"))
  );
}

// Tusk. A waddling owl with a feather moustache and two tusks.
function tusk([, body, shade, accent]: Palette, gaze: Gaze) {
  const whiskers =
    path(white, "M48 55C27 37 19 62 4 51Q6 66 21 67L14 71Q31 80 47 63Z") +
    detail(path("#ded6c6", "M15 61Q25 64 33 58Q28 65 15 61Z"));
  const dx = [-4, 5, 1][gaze];
  return (
    path(shade, "M4 99Q3 68 17 55C11 32 22 19 36 17L29 9L46 13L49 3L56 12L71 7L66 18Q88 26 83 55Q99 64 96 101Z") +
    path(body, "M20 105L26 79L14 82L22 64Q10 40 20 26L9 19L28 17L41 20L50 15L58 20L71 17L91 19L80 26Q90 40 78 64L86 82L74 79L80 105Z") +
    eye(32, 38, 15, dx, 5, 6.8) + eye(68, 38, 15, dx, 5, 6.8) +
    path(body, "M15 38L19 25L34 21L51 23L68 19L84 25L85 38Z") +
    path(accent, "M13 30Q33 15 49 33Q30 26 13 30ZM51 33Q66 15 87 30Q70 26 51 33Z") +
    path(shade, "M27 65Q50 43 73 65Q50 91 27 65Z") +
    path(white, "M28 59L42 59Q42 80 27 93Q32 80 28 59ZM58 59L72 59Q68 80 73 93Q58 80 58 59Z") +
    whiskers + mirror(whiskers) +
    path(flame, "M33 54L50 45L67 54L50 71Z") +
    path(orange, "M32 54Q50 35 68 54L50 63Z") +
    detail(dot(ink, 45, 51, 1.5) + dot(ink, 55, 51, 1.5))
  );
}

// Order matters for the assignment below. Each drawing also has a house color
// for the contact sheet and the common agent IDs.
export const flock = {
  Pip:   { draw: pip,   color: "blue",  alt: "One-eyed raven" },
  Nib:   { draw: nib,   color: "poppy", alt: "Horned owlet" },
  Orbit: { draw: orbit, color: "iris",  alt: "Three-eyed night bird" },
  Huff:  { draw: huff,  color: "mint",  alt: "Sleepy hooked bill" },
  Echo:  { draw: echo,  color: "rose",  alt: "Two-headed dodo" },
  Chomp: { draw: chomp, color: "sun",   alt: "Fanged duck with eyes on stalks" },
  Mango: { draw: mango, color: "ink",   alt: "Striped toucan with one fang" },
  Frill: { draw: frill, color: "rose",  alt: "Duckling with feathery gills" },
  Dizzy: { draw: dizzy, color: "blue",  alt: "Upside-down vampire bird" },
  Radar: { draw: radar, color: "plum",  alt: "Four-eyed owl" },
  Scoop: { draw: scoop, color: "mint",  alt: "Pelican with a tiny passenger" },
  Volt:  { draw: volt,  color: "ink",   alt: "Rockhopper with lightning brows" },
  Sprig: { draw: sprig, color: "pear",  alt: "Goose with a forked tongue" },
  Torch: { draw: torch, color: "poppy", alt: "One-eyed firebird" },
  Bloom: { draw: bloom, color: "sun",   alt: "Songbird with a petal mane" },
  Lure:  { draw: lure,  color: "blue",  alt: "Deep-sea puffin with a lantern" },
  Fan:   { draw: fan,   color: "mint",  alt: "Peacock with watchful feathers" },
  Tusk:  { draw: tusk,  color: "iris",  alt: "Walrus owl with a moustache" },
} as const;

type Name = keyof typeof flock;
type Color = keyof typeof colors;
type Bird = { name: Name; color?: Color; gaze?: Gaze };
const names = Object.keys(flock) as Name[];
const palettes = Object.keys(colors) as Color[];
const defaults: Record<string, Name> = { claude: "Orbit", codex: "Nib", grok: "Huff", hermes: "Echo", antigravity: "Pip", dsh: "Chomp", openclaw: "Mango" };

const primary = Object.values(defaults);
const other = names.filter((name) => !primary.includes(name));

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

// As with the agent hues, the part after the last ~ is the local agent ID.
// On another machine keep the color, but shift the whole set of common agents
// into the other drawings together. They stay distinct even on a busy machine.
export function birdFor(id: string): Required<Bird> {
  const split = id.lastIndexOf("~");
  const local = id.slice(split + 1);
  if (Object.hasOwn(defaults, local)) {
    const base = defaults[local];
    const color = flock[base].color;
    if (split < 0) return { name: base, color, gaze: 0 };
    const machine = hash(id.slice(0, split));
    const name = other[(machine + primary.indexOf(base)) % other.length];
    return { name, color, gaze: (hash(id) % 3) as Gaze };
  }
  const h = hash(id);
  return {
    name: names[h % names.length],
    color: palettes[Math.floor(h / names.length) % palettes.length],
    gaze: (Math.floor(h / (names.length * palettes.length)) % 3) as Gaze,
  };
}

// Only the closed set of shapes and colors above enters the SVG. Each image
// has a separate document, so the disc clip path never collides with another.
export function birdSvg({ name, color = flock[name].color, gaze = 0 }: Bird): string {
  const palette = colors[color];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="256" height="256">
<style>@media(max-width:24px){.detail{display:none}}</style>
<clipPath id="disc"><circle cx="50" cy="50" r="50"/></clipPath>
<g clip-path="url(#disc)"><path fill="${palette[0]}" d="M0 0H100V100H0Z"/>${flock[name].draw(palette, gaze)}</g>
</svg>`;
}

// Bound the cache by the number of drawings, independent of the number of agents.
const images = new Map<string, string>();
export function birdSrc({ name, color = flock[name].color, gaze = 0 }: Bird): string {
  const key = `${name}/${color}/${gaze}`;
  if (!images.has(key)) images.set(key, "data:image/svg+xml," + encodeURIComponent(birdSvg({ name, color, gaze })));
  return images.get(key);
}
