// Iddaram — flat, palette-aware game illustrations.
// Every colour is a CSS custom property with a fallback, so art re-tints with
// [data-palette] and [data-mode="dark"] automatically when inlined in HTML.

const P0 = 'var(--p0,#E05A47)';
const P0D = 'var(--p0-dark,#C44634)';
const P0S = 'var(--p0-soft,#FCECE9)';
const P1 = 'var(--p1,#2A7B76)';
const P1D = 'var(--p1-dark,#1E5E5A)';
const P1S = 'var(--p1-soft,#E6F2F1)';
const G = 'var(--gold,#D99B26)';
const GS = 'var(--gold-soft,#FDF3DC)';
const INK = 'var(--ink,#1F2421)';
const SURF = 'var(--surface,#fff)';
const CREAM = 'var(--surface-soft,#F7F3EC)';
const PLUM = 'var(--plum,#7A5BA8)';

const NS = ' stroke="none"';
const FONT = `font-family="'Plus Jakarta Sans',system-ui,sans-serif" font-weight="800" text-anchor="middle"`;

/** 4-point sparkle */
const spark = (x, y, s = 5, c = G) =>
  `<path${NS} fill="${c}" d="M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z"/>`;
const dot = (x, y, r = 2, c = G) => `<circle${NS} cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const shadow = (cx, cy, rx, ry = 4) =>
  `<ellipse${NS} cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${INK}" fill-opacity=".08"/>`;
// Font attributes live on the root <g> and are inherited by every <text>.
const txt = (x, y, s, c, t) => `<text${NS} x="${x}" y="${y}" font-size="${s}" fill="${c}">${t}</text>`;
/** Thick coloured stroke with an ink outline underneath. */
const tube = (d, c, w = 8) =>
  `<path d="${d}" stroke-width="${w + 5}"/><path d="${d}" stroke="${c}" stroke-opacity="1" stroke-width="${w}"/>`;

const ART = {
  tictactoe() {
    const X = (x, y) =>
      `<path d="M${x - 9} ${y - 9}L${x + 9} ${y + 9}M${x + 9} ${y - 9}L${x - 9} ${y + 9}" stroke="${P0}" stroke-opacity="1" stroke-width="6"/>`;
    const O = (x, y) => `<circle cx="${x}" cy="${y}" r="9.5" stroke="${P1}" stroke-opacity="1" stroke-width="6"/>`;
    return `<path d="M45 16V104M75 16V104M16 45H104M16 75H104"/>${X(30, 30)}${X(60, 60)}${X(90, 90)}${O(90, 30)}${O(30, 60)}${O(30, 90)}${spark(60, 30, 6)}${dot(90, 60)}${spark(60, 92, 4)}`;
  },

  connect4() {
    const grid = [
      '.....',
      '..a..',
      '.aba.',
      'abbab',
    ];
    const fills = { '.': CREAM, a: P0, b: P1 };
    const by = { '.': '', a: '', b: '' };
    grid.forEach((row, r) => [...row].forEach((ch, c) => (by[ch] += `<circle cx="${30 + c * 15}" cy="${43 + r * 14}" r="5.2"/>`)));
    const holes = `<g stroke-width="2">${Object.keys(by).map((k) => `<g fill="${fills[k]}">${by[k]}</g>`).join('')}</g>`;
    return `${shadow(60, 104, 46)}<rect x="12" y="30" width="8" height="72" rx="3" fill="${P0}"/><rect x="100" y="30" width="8" height="72" rx="3" fill="${P0}"/><rect x="20" y="34" width="80" height="62" rx="6" fill="${SURF}"/>${holes}<circle cx="60" cy="16" r="6.5" fill="${P1}"/><path d="M50 10v6M70 10v6" stroke="${G}" stroke-opacity="1"/>${spark(94, 16, 5)}`;
  },

  dotsboxes() {
    const p = (i) => 22 + i * 26;
    const box = (c, r, fill) =>
      `<rect x="${p(c) + 4}" y="${p(r) + 4}" width="18" height="18" rx="4" fill="${fill}"/>`;
    let lines = '';
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        if (!(i === 0 && j < 2)) lines += `M${p(j)} ${p(i)}H${p(j + 1)}`;
        if (!(i === 0 && j === 0)) lines += `M${p(i)} ${p(j)}V${p(j + 1)}`;
      }
    let dots = '';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) dots += `<circle${NS} cx="${p(i)}" cy="${p(j)}" r="4" fill="${INK}"/>`;
    return `${box(2, 0, P0)}${box(1, 1, P0)}${box(2, 1, P1)}${box(0, 2, P0)}${box(1, 2, P1)}${box(2, 2, P1)}<path d="${lines}"/>${dots}<path d="M22 22H48" stroke="${G}" stroke-opacity="1" stroke-dasharray="2 6"/>${spark(35, 35, 6)}`;
  },

  battleship() {
    let g = '';
    for (let i = 1; i < 5; i++) g += `M${16 + i * 17.6} 16V104M16 ${16 + i * 17.6}H104`;
    return `<rect x="16" y="16" width="88" height="88" rx="10" fill="${P1S}"/><path d="${g}" stroke="${P1}" stroke-opacity=".35" stroke-width="1.5"/><path d="M58 50V34l12 4-12 4" fill="${G}"/><rect x="54" y="50" width="10" height="8" rx="2" fill="${SURF}"/><rect x="44" y="57" width="30" height="10" rx="3" fill="${P0}"/><path d="M26 66H94L86 80H36Z" fill="${SURF}"/><path d="M28 88q6-4 12 0t12 0 12 0 12 0 12 0" stroke="${P1}" stroke-opacity="1" stroke-width="2.5"/><circle cx="32" cy="32" r="5" fill="${P0}"/><circle cx="88" cy="30" r="4" fill="${SURF}"/><circle cx="90" cy="94" r="5" fill="${P0}"/><circle cx="30" cy="96" r="4" fill="${SURF}"/>${spark(76, 44, 5)}`;
  },

  chess() {
    let sq = '';
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if ((r + c) % 2 === 0) sq += `<rect${NS} x="${58 + c * 16}" y="${12 + r * 16}" width="16" height="16" fill="${GS}"/>`;
    return `${sq}${shadow(60, 100, 44)}<path d="M30 88L34 72C36 66 42 62 44 58C38 60 30 60 28 54C26 50 30 46 34 44L44 34C46 26 52 22 58 24L60 17L64 26C72 32 75 48 71 62L67 88Z" fill="${P1}"/><path d="M63 31C67 41 67 53 63 64" stroke-width="2"/><circle${NS} cx="51" cy="35" r="2.4" fill="${SURF}"/><rect x="24" y="86" width="48" height="11" rx="4" fill="${P1}"/><path d="M76 87C78 78 81 73 82 69H90C91 73 94 78 96 87Z" fill="${P0}"/><rect x="76" y="62" width="20" height="7" rx="3.5" fill="${P0}"/><circle cx="86" cy="53" r="9" fill="${P0}"/><rect x="70" y="86" width="32" height="11" rx="4" fill="${P0}"/>${spark(98, 30, 5)}`;
  },

  checkers() {
    let board = '';
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) if ((r + c) % 2) board += `M${14 + c * 23} ${70 + r * 17}h23v17h-23z`;
    const disc = (cx, y) => `<path d="M${cx - 17} ${y}v6a17 6.5 0 0 0 34 0v-6"/><ellipse cx="${cx}" cy="${y}" rx="17" ry="6.5" fill="currentColor"/>`;
    const stack = (cx, ys, top, side) =>
      `<g fill="${side}" color="${top}">${ys.map((y) => disc(cx, y)).join('')}<ellipse cx="${cx}" cy="${ys[ys.length - 1]}" rx="10" ry="3.6" fill="none" stroke="${side}" stroke-opacity="1" stroke-width="1.8"/></g>`;
    return `<rect x="14" y="70" width="92" height="34" rx="4" fill="${SURF}"/><path${NS} d="${board}" fill="${INK}" fill-opacity=".8"/><rect x="14" y="70" width="92" height="34" rx="4"/>${stack(40, [78, 70, 62, 54], P0, P0D)}${stack(80, [82, 74, 66], P1, P1D)}<path d="M30 32l4 6 6-9 6 9 4-6-2 10H32Z" fill="${G}" stroke-width="2.2"/>${spark(94, 40, 6)}${dot(102, 54)}`;
  },

  othello() {
    const b = [
      '.ab.',
      'abba',
      '.aab',
      '..b.',
    ];
    let discs = '';
    b.forEach((row, r) =>
      [...row].forEach((ch, c) => {
        if (ch !== '.') discs += `<circle cx="${30 + c * 20}" cy="${30 + r * 20}" r="7.5" fill="${ch === 'a' ? P0 : P1}" stroke-width="2.2"/>`;
      })
    );
    let g = '';
    for (let i = 1; i < 4; i++) g += `M${20 + i * 20} 20V100M20 ${20 + i * 20}H100`;
    return `<rect x="20" y="20" width="80" height="80" rx="8" fill="${CREAM}"/><path d="${g}" stroke-width="1.5" stroke-opacity=".3"/>${discs}<ellipse cx="30" cy="90" rx="3.5" ry="7.5" fill="${P0}" stroke-width="2.2"/><path d="M38 88a12 12 0 0 0 -2-14" stroke="${G}" stroke-opacity="1" stroke-dasharray="3 4"/><path d="M84 32a14 14 0 0 1 8 12" stroke="${G}" stroke-opacity="1" stroke-dasharray="3 4"/>${spark(104, 16, 6)}`;
  },

  mancala() {
    const cols = [40, 53, 67, 80];
    const stones = [P0, P1, G];
    let pits = '';
    const st = ['', '', ''];
    cols.forEach((x, i) =>
      [52, 72].forEach((y, j) => {
        pits += `<ellipse cx="${x}" cy="${y}" rx="5.6" ry="7"/>`;
        const n = (i + j) % 3 + 1;
        for (let k = 0; k < n; k++) st[(i + j + k) % 3] += `<circle cx="${x - 2 + k * 2.2}" cy="${y - 1.5 + (k % 2) * 3}" r="1.9"/>`;
      })
    );
    pits = `<g fill="${CREAM}" stroke-width="2">${pits}</g>` + st.map((c, i) => `<g${NS} fill="${stones[i]}">${c}</g>`).join('');
    return `${shadow(60, 94, 50)}<rect x="8" y="38" width="104" height="48" rx="24" fill="${G}"/><path d="M22 44H98" stroke="${SURF}" stroke-opacity=".5" stroke-width="2"/><g fill="${CREAM}" stroke-width="2"><ellipse cx="22" cy="62" rx="7" ry="15"/><ellipse cx="98" cy="62" rx="7" ry="15"/></g>${pits}${dot(20, 60, 2.2, P0)}${dot(23, 65, 2.2, P1)}${dot(97, 60, 2.2, P1)}${dot(99, 66, 2.2, G)}${spark(100, 24, 6)}${dot(90, 18)}`;
  },

  ludo() {
    const home = (x, y, c) =>
      `<rect x="${x}" y="${y}" width="34" height="34" fill="${c}" stroke="none"/><rect x="${x + 8}" y="${y + 8}" width="18" height="18" rx="5" fill="${SURF}" stroke-width="2"/><circle cx="${x + 17}" cy="${y + 17}" r="4.5" fill="${c}" stroke-width="2"/>`;
    return `<rect x="16" y="16" width="88" height="88" rx="10" fill="${CREAM}"/>${home(16, 16, P0)}${home(70, 16, G)}${home(16, 70, P1)}${home(70, 70, PLUM)}<path${NS} d="M50 50H70L60 60Z" fill="${G}"/><path${NS} d="M50 50V70L60 60Z" fill="${P0}"/><path${NS} d="M50 70H70L60 60Z" fill="${P1}"/><path${NS} d="M70 50V70L60 60Z" fill="${PLUM}"/><path d="M50 16V104M70 16V104M16 50H104M16 70H104" stroke-width="1.6" stroke-opacity=".4"/><rect x="16" y="16" width="88" height="88" rx="10"/><g transform="rotate(14 92 92)"><rect x="80" y="80" width="24" height="24" rx="6" fill="${SURF}"/>${dot(86.5, 86.5, 2.4, INK)}${dot(92, 92, 2.4, INK)}${dot(97.5, 97.5, 2.4, INK)}</g>${spark(10, 10, 5)}`;
  },

  snakesladders() {
    let sq = '';
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if ((r + c) % 2) sq += `<rect${NS} x="${16 + c * 22}" y="${16 + r * 22}" width="22" height="22" fill="${GS}"/>`;
    let rungs = '';
    for (let t = 0.12; t < 0.95; t += 0.16) {
      const y1 = 98 - 74 * t;
      const x1 = 68 + 14 * t;
      rungs += `M${x1.toFixed(1)} ${y1.toFixed(1)}H${(x1 + 14).toFixed(1)}`;
    }
    const snake = 'M34 96C18 82 52 72 40 58C28 44 56 36 46 26';
    return `<rect x="16" y="16" width="88" height="88" rx="10" fill="${SURF}"/>${sq}<rect x="16" y="16" width="88" height="88" rx="10"/><path d="${rungs}" stroke="${P0}" stroke-opacity="1" stroke-width="3.5"/><path d="M68 98L82 24M82 98L96 24" stroke="${P0D}" stroke-opacity="1" stroke-width="4"/>${tube(snake, P1, 8)}<path d="M34 96C18 82 52 72 40 58C28 44 56 36 46 26" stroke="${G}" stroke-opacity="1" stroke-width="2" stroke-dasharray="1 7"/><ellipse cx="47" cy="23" rx="8" ry="6.5" fill="${P1}"/><path d="M54 20l6-3m-6 3l6 1" stroke="${P0}" stroke-opacity="1" stroke-width="2"/>${dot(48, 21, 1.8, SURF)}${spark(28, 32, 5)}`;
  },

  sketch() {
    return `<path d="M46 48C46 34 26 32 24 47C22 62 42 72 46 84C50 72 72 62 68 46C64 32 46 36 46 48Z" stroke="${P0}" stroke-opacity="1" stroke-width="4.5" fill="${P0S}"/><path d="M46 84C46 94 30 98 22 92" stroke="${P0}" stroke-opacity="1" stroke-width="2.5" stroke-dasharray="3 5"/>${shadow(78, 100, 22, 3)}<g transform="translate(64 96) rotate(-55) translate(0 -7)"><path d="M0 7L14 0V14Z" fill="${GS}"/><path${NS} d="M1 7L5 5V9Z" fill="${INK}"/><rect x="14" y="0" width="36" height="14" fill="${G}"/><path d="M14 7H50" stroke-width="1.6" stroke-opacity=".35"/><rect x="50" y="0" width="7" height="14" fill="${P1}"/><path d="M57 0H63a4 4 0 0 1 4 4V10a4 4 0 0 1 -4 4H57Z" fill="${P0}"/></g>${spark(78, 26, 6)}${dot(90, 40)}${spark(18, 24, 4)}`;
  },

  memory() {
    return `${shadow(60, 100, 40)}<g transform="rotate(-10 42 60)"><rect x="22" y="32" width="40" height="56" rx="8" fill="${P1}"/><rect x="28" y="38" width="28" height="44" rx="5" stroke="${SURF}" stroke-opacity=".7" stroke-width="2" stroke-dasharray="3 4"/>${txt(42, 69, 22, SURF, '?')}</g><g transform="rotate(10 78 58)"><rect x="58" y="30" width="40" height="56" rx="8" fill="${SURF}"/><path d="M78 72C70 66 64 61 64 54C64 49 68 46 72 46C75 46 77 48 78 50C79 48 81 46 84 46C88 46 92 49 92 54C92 61 86 66 78 72Z" fill="${P0}" stroke-width="2.2"/></g>${spark(100, 22, 6)}${spark(18, 26, 4)}${dot(104, 36)}`;
  },

  sos() {
    let tiles = '';
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++)
        tiles += `<rect x="${17 + c * 30}" y="${17 + r * 30}" width="26" height="26" rx="6" fill="${r === 1 ? SURF : CREAM}" stroke-width="2"/>`;
    return `${tiles}${txt(30, 38, 18, P1, 'S')}${txt(90, 98, 18, P0, 'O')}${txt(60, 98, 18, P1, 'S')}${txt(30, 68, 20, P0, 'S')}${txt(60, 68, 20, P1, 'O')}${txt(90, 68, 20, P0, 'S')}<path d="M20 60H100" stroke="${G}" stroke-opacity=".9" stroke-width="4"/>${spark(90, 30, 6)}`;
  },

  airhockey() {
    const mallet = (x, y, c, d) =>
      `<circle cx="${x}" cy="${y}" r="11" fill="${c}"/><circle cx="${x}" cy="${y}" r="5" fill="${d}" stroke-width="2"/>`;
    return `${shadow(60, 100, 50)}<rect x="10" y="22" width="100" height="74" rx="16" fill="${P1S}"/><path d="M60 24V94" stroke-width="2" stroke-dasharray="4 5" stroke-opacity=".4"/><circle cx="60" cy="59" r="12" stroke-width="2" stroke-opacity=".4"/><path d="M10 46V72M110 46V72" stroke-width="5"/>${mallet(28, 70, P0, P0D)}${mallet(90, 46, P1, P1D)}<circle cx="64" cy="54" r="6" fill="${INK}" fill-opacity=".85"/><path d="M44 66l10-7M46 74l10-7" stroke="${G}" stroke-opacity="1" stroke-width="2.5"/>${spark(98, 14, 6)}`;
  },

  bingo() {
    let g = '';
    for (let i = 1; i < 4; i++) g += `M${24 + i * 14} 42V96M24 ${42 + i * 13.5}H80`;
    return `${shadow(58, 102, 34)}<g transform="rotate(-8 52 62)"><rect x="24" y="28" width="56" height="68" rx="6" fill="${SURF}"/><path d="M24 42V34a6 6 0 0 1 6-6H74a6 6 0 0 1 6 6V42Z" fill="${P0}"/><path d="${g}" stroke-width="1.5" stroke-opacity=".3"/><circle cx="45" cy="48.7" r="4.2" fill="${P1}" stroke="none"/><circle cx="59" cy="62.2" r="4.2" fill="${G}" stroke="none"/><circle cx="31" cy="75.7" r="4.2" fill="${P1}" stroke="none"/><circle cx="73" cy="89.2" r="4.2" fill="${P1}" stroke="none"/><circle cx="45" cy="89.2" r="4.2" fill="${G}" stroke="none"/></g><circle cx="88" cy="86" r="14" fill="${G}"/><circle cx="88" cy="86" r="7" fill="${SURF}" stroke-width="2"/>${txt(88, 89.5, 9, INK, '7')}<circle cx="94" cy="36" r="10" fill="${P1}"/><circle cx="94" cy="36" r="4.5" fill="${SURF}" stroke-width="2"/>${spark(100, 60, 5)}${spark(14, 22, 4)}`;
  },

  trivia() {
    return `<path d="M32 18H64a16 16 0 0 1 16 16V52a16 16 0 0 1-16 16H44L32 80V68A16 16 0 0 1 16 52V34A16 16 0 0 1 32 18Z" fill="${P1}"/>${txt(48, 56, 34, SURF, '?')}<path d="M76 58H92a12 12 0 0 1 12 12V78a12 12 0 0 1-12 12V100L82 90H76a12 12 0 0 1-12-12V70a12 12 0 0 1 12-12Z" fill="${P0}"/>${txt(84, 83, 22, SURF, '!')}${spark(96, 24, 7)}${dot(104, 40)}${spark(22, 96, 4)}`;
  },

  wordduel() {
    const tile = (x, y, ch, rot) =>
      `<g transform="rotate(${rot} ${x + 11} ${y + 11})"><rect x="${x}" y="${y}" width="22" height="22" rx="5"/><text${NS} x="${x + 11}" y="${y + 16}">${ch}</text></g>`;
    const row = (y, word, c, off) =>
      `<g fill="${c}">${[...word].map((ch, i) => tile(13 + i * 24, y, ch, (i % 2 ? 4 : -4) * off)).join('')}</g>`;
    return `${row(24, 'WORD', P0, 1)}<path d="M65 48L54 62H61L56 74L69 58H62Z" fill="${G}" stroke-width="2"/>${row(76, 'DUEL', P1, -1)}${spark(100, 60, 5)}${spark(18, 62, 4)}`.replace(/<text/g, `<text font-size="13" fill="${SURF}"`);
  },

  rps() {
    const fingers = (x0, ys, h, c) => ys.map((y, i) => `<rect x="${x0 + i * 9}" y="${y}" width="9" height="${h}" rx="4.5" fill="${c}"/>`).join('');
    return `${shadow(60, 104, 46)}<rect x="18" y="90" width="28" height="11" rx="3" fill="${SURF}"/>${fingers(14, [50, 47, 48, 51], 20, P0)}<rect x="14" y="60" width="36" height="34" rx="12" fill="${P0}"/><path d="M14 72H38a5 5 0 0 1 0 10H22" fill="${P0}"/><rect x="74" y="90" width="28" height="11" rx="3" fill="${SURF}"/><rect x="60" y="62" width="9" height="26" rx="4.5" fill="${P1}" transform="rotate(-32 64 84)"/>${fingers(70, [30, 24, 26, 34], 40, P1)}<rect x="70" y="58" width="36" height="36" rx="12" fill="${P1}"/><path d="M80 66v8M88 66v8M96 66v8" stroke-width="2" stroke-opacity=".5"/>${spark(56, 28, 8)}${dot(44, 22)}${dot(62, 46, 2.5)}${spark(108, 20, 4)}`;
  },

  carrom() {
    return `${shadow(60, 104, 46)}<rect x="14" y="14" width="92" height="92" rx="12" fill="${CREAM}" stroke-width="6"/><circle${NS} cx="24" cy="24" r="6" fill="${INK}"/><circle${NS} cx="96" cy="24" r="6" fill="${INK}"/><circle${NS} cx="24" cy="96" r="6" fill="${INK}"/><circle${NS} cx="96" cy="96" r="6" fill="${INK}"/><circle cx="60" cy="56" r="14" stroke="${G}" stroke-opacity=".8" stroke-width="2"/><path d="M36 36L46 46M84 36L74 46M36 84L46 74M84 84L74 74" stroke-opacity=".35" stroke-width="2"/><circle cx="60" cy="56" r="7" fill="${P0}"/><circle cx="48" cy="56" r="6" fill="${SURF}"/><circle cx="72" cy="56" r="6" fill="${INK}"/><circle cx="60" cy="84" r="8" fill="${P1}"/><path d="M30 84H50M70 84H90" stroke="${P1}" stroke-opacity=".7" stroke-width="2"/>${spark(84, 34, 5)}${dot(34, 44, 2.5, P0)}`;
  },

  cuppong() {
    const cup = (x, y, c) =>
      `<path d="M${x - 10} ${y}H${x + 10}L${x + 7.5} ${y + 22}H${x - 7.5}Z" fill="${c}"/><ellipse cx="${x}" cy="${y}" rx="10" ry="4" fill="${SURF}"/><ellipse${NS} cx="${x}" cy="${y}" rx="6.5" ry="2.2" fill="${G}" fill-opacity=".7"/>`;
    return `${shadow(60, 104, 44)}${cup(44, 52, P0)}${cup(76, 52, P0)}${cup(60, 62, P0)}${cup(36, 76, P1)}${cup(60, 76, P1)}${cup(84, 76, P1)}<path d="M26 24Q52 10 60 44" stroke="${G}" stroke-opacity="1" stroke-dasharray="3 4"/><circle cx="26" cy="24" r="8.5" fill="${SURF}"/><circle${NS} cx="23.5" cy="21.5" r="2.2" fill="${GS}"/>${spark(88, 28, 6)}${dot(48, 22, 2.5)}`;
  },

  mindsync() {
    return `${shadow(60, 102, 46)}<path d="M18 82A42 42 0 0 1 102 82Z" fill="${CREAM}"/><path d="M26 82A34 34 0 0 1 56 49L60 82Z" fill="${P0S}" stroke="none"/><path d="M64 49A34 34 0 0 1 94 82L60 82Z" fill="${P1S}" stroke="none"/><path d="M52 49A34 34 0 0 1 68 49L60 82Z" fill="${G}" stroke="none"/><path d="M60 82L45 36" stroke="${P0}" stroke-opacity="1" stroke-width="5"/><path d="M60 82L74 38" stroke="${P1}" stroke-opacity="1" stroke-width="5"/><circle cx="60" cy="82" r="9" fill="${INK}"/><circle${NS} cx="60" cy="82" r="3.5" fill="${SURF}"/>${spark(60, 22, 7)}${dot(28, 38, 2.5, P0)}${dot(92, 38, 2.5, P1)}`;
  },

  blindrank() {
    const row = (y, num, c, w) =>
      `<rect x="20" y="${y}" width="80" height="16" rx="5" fill="${CREAM}"/><rect${NS} x="24" y="${y + 3}" width="16" height="10" rx="3" fill="${c}"/>${txt(32, y + 11.5, 8.5, SURF, num)}<rect${NS} x="46" y="${y + 5.5}" width="${w}" height="5" rx="2.5" fill="${c}" fill-opacity=".65"/>`;
    return `${shadow(60, 106, 44)}${row(18, '1', G, 46)}${row(38, '2', P0, 38)}${row(58, '3', P1, 42)}${row(78, '4', PLUM, 28)}${spark(98, 20, 6)}${dot(14, 52, 2.5, P0)}`;
  },

  perfectcut() {
    return `${shadow(60, 104, 44)}<circle cx="60" cy="58" r="36" fill="${P0S}"/><circle cx="60" cy="58" r="34" stroke="${G}" stroke-opacity=".9" stroke-dasharray="5 5" stroke-width="2.5"/><path d="M36 34C64 16 96 42 84 74C74 96 34 94 28 66C24 48 30 38 36 34Z" stroke="${P1}" stroke-opacity="1" stroke-width="4.5"/><path d="M22 72L96 42" stroke="${P0}" stroke-opacity="1" stroke-width="3.5"/><circle${NS} cx="60" cy="58" r="3.5" fill="${INK}"/>${spark(92, 26, 6)}${dot(26, 26, 2.5, G)}`;
  },

  halfhalf() {
    return `${shadow(60, 106, 40)}<rect x="26" y="14" width="68" height="44" rx="10" fill="${P0S}"/><rect x="26" y="62" width="68" height="44" rx="10" fill="${P1S}"/><circle cx="60" cy="36" r="14" fill="${SURF}"/><circle${NS} cx="55" cy="34" r="2.3" fill="${INK}"/><circle${NS} cx="65" cy="34" r="2.3" fill="${INK}"/><path d="M55 41Q60 45 65 41" stroke-width="2.2"/><path d="M50 50V58M70 50V58" stroke="${P0}" stroke-opacity="1" stroke-width="3.5"/><path d="M50 62V86H40M70 62V86H80" stroke="${P1}" stroke-opacity="1" stroke-width="3.5"/><path d="M16 60H104" stroke="${G}" stroke-opacity="1" stroke-dasharray="4 4" stroke-width="2.5"/>${spark(98, 22, 6)}${dot(18, 86, 2.5, PLUM)}`;
  },
};

const FALLBACK = () =>
  `${shadow(60, 96, 34)}<circle cx="46" cy="60" r="22" fill="${P0}"/><circle cx="74" cy="60" r="22" fill="${P1}" fill-opacity=".92"/>${spark(60, 26, 8)}${dot(86, 30)}${spark(30, 92, 4)}`;

/** Ids with bespoke artwork (all 24 Iddaram games). */
export const GAME_ART_IDS = Object.freeze(Object.keys(ART));

/**
 * Inline SVG illustration for a game card. Unknown ids get a generic fallback.
 * @param {string} gameId
 * @returns {string} `<svg …class="game-art">…</svg>` markup (viewBox 0 0 120 120, sizes via CSS)
 */
export function getGameArt(gameId) {
  const draw = Object.prototype.hasOwnProperty.call(ART, gameId) ? ART[gameId] : FALLBACK;
  const body = draw();
  const font = body.includes('<text') ? ` ${FONT}` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-hidden="true" class="game-art" fill="none" focusable="false"><g stroke="${INK}" stroke-opacity=".85" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"${font}>${body}</g></svg>`;
}

export default getGameArt;
