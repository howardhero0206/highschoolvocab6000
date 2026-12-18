/* ==========================================================================
   Phase 5 自我測驗：語言工具(純計算，可在 Node.js 單獨測試)
   - 中文字義：切分字義項目、取出「實義字」、判斷兩個字義是否重疊(近義或相同)。
   - 英文：正規化、詞族(同字根)判斷、形近字(編輯距離)、常見同音字。
   這些規則用來「排除」可能造成多重正解的選項；程式無法完全判斷語意，限制見 docs/QUIZ-GENERATION.md。
   ========================================================================== */

/* 中文字義裡常見、但不帶核心語意的字(判斷字義重疊時忽略) */
export const ZH_STOP = new Set([...'的地得之使被讓某人物事者性化度一了著個等於與和及或在對把將從向到而以其所…'] );
const CJK = /[㐀-鿿豈-﫿]/;
const LATIN = /[A-Za-z]/;

/* 去除括號內的補充說明：「(電腦、系統)當機」→「當機」；全形、半形括號都處理 */
export function stripParens(s) {
  let out = String(s || '');
  for (let i = 0; i < 3; i++) out = out.replace(/[((][^(())]*[))]/g, '');
  return out;
}

/* 字義項目：以頓號、逗號、分號、斜線切開 */
export function meaningItems(gloss) {
  return stripParens(gloss).split(/[、，,；;／/]/).map(x => x.replace(/[…\s]/g, '').trim()).filter(Boolean);
}

/* 實義字集合 */
export function contentChars(gloss) {
  const set = new Set();
  for (const ch of stripParens(gloss)) if (CJK.test(ch) && !ZH_STOP.has(ch)) set.add(ch);
  return set;
}

/* 字義特徵(字義項目＋實義字)，以字串快取 */
const SIG = new Map();
export function glossSig(g) {
  const k = String(g || '');
  let s = SIG.get(k);
  if (!s) { s = { items: meaningItems(k), chars: contentChars(k) }; SIG.set(k, s); }
  return s;
}
/* 多個字義合併成一個特徵(「是否與其中任一字義重疊」等同於與合併特徵重疊) */
export function unionSig(list) {
  const items = [], chars = new Set();
  (list || []).forEach(g => { const s = glossSig(g); items.push(...s.items); s.chars.forEach(c => chars.add(c)); });
  return { items, chars };
}
export function sigOverlap(sa, sb) {
  const [small, big] = sa.chars.size <= sb.chars.size ? [sa.chars, sb.chars] : [sb.chars, sa.chars];
  for (const ch of small) if (big.has(ch)) return true;
  for (const x of sa.items) for (const y of sb.items) {
    if (x === y) return true;
    if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) return true;
  }
  return false;
}
/*
  兩個中文字義是否「重疊」：任一字義項目相同或互相包含，或有共同的實義字。
  這是刻意保守的判斷(寧可多排除)，用來避免把近義字放進同一題。
*/
export function zhOverlap(a, b) { return sigOverlap(glossSig(a), glossSig(b)); }

/*
  「乾淨」的中文字義：可以單獨當作選項或題幹、不會混入英文或說明文字。
  排除：含英文字母、含冒號示例、「本題」「指」等說明、太長或太短、只有括號。
*/
export function isCleanGloss(g) {
  const s = String(g || '').trim();
  if (!s) return false;
  if (LATIN.test(s)) return false;
  if (/[:：=＝→]/.test(s)) return false;
  if (/本題|亦可|常用於|表示|指的是|勿混淆|不可數|簡寫|省略|句型|語態|時態/.test(s)) return false;
  const core = stripParens(s).replace(/[…\s]/g, '');
  if (core.length < 1 || core.length > 18) return false;
  if (!CJK.test(core)) return false;
  return true;
}

/* ------------------------------- 英文 ------------------------------- */
export function normEn(s) {
  return String(s == null ? '' : s)
    .replace(/[‘’ʼ＇`´]/g, "'")
    .replace(/[“”＂]/g, '"')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/ |　/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* 可以當作題目目標的英文字詞：只含字母、空白、連字號、撇號，不含 sb／sth／A／B 等代稱 */
const PLACEHOLDER = /^(sb|sth|sb's|sth's|someone|something|one's|oneself|v|v-ing|v-ed|to-v|n|adj|adv|a|b)$/i;
export function isCleanTarget(t, { allowPhrase = true } = {}) {
  const raw = String(t || '').trim();
  if (!raw || raw.length > 32) return false;
  if (!/^[A-Za-z][A-Za-z' ’-]*[A-Za-z]$/.test(raw)) return false;
  if (/[–—]/.test(raw)) return false;
  const tokens = raw.split(/\s+/);
  if (!allowPhrase && tokens.length > 1) return false;
  if (tokens.length > 5) return false;
  if (tokens.some(x => /^[A-Z]$/.test(x))) return false;
  if (tokens.length > 1 && tokens.some(x => PLACEHOLDER.test(x) && !/^(a|one's|oneself)$/i.test(x))) return false;
  if (tokens.some(x => /^(sb|sth|sb's|sth's|v|v-ing|v-ed|to-v)$/i.test(x))) return false;
  return true;
}
export function isSingleWord(t) { return isCleanTarget(t) && !/\s/.test(String(t).trim()); }

/* 編輯距離(Levenshtein)，上限 max 以上直接回傳 max+1 */
export function editDistance(a, b, max = 99) {
  a = String(a); b = String(b);
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length, n = b.length;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

function commonPrefix(a, b) { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }

/*
  同一詞族(同字根衍生字，例：abuse／abusive、compete／competitive)：放在同一題會互相提示或造成混淆，不當作誘答。
  規則：共同字首 ≥ 4 個字母，且至少涵蓋較短一方的 (長度−2) 個字母；或其中一方是另一方的字首。
*/
export function sameFamily(a, b) {
  const x = normEn(a), y = normEn(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.split(' '), ys = y.split(' ');
  if (xs.length > 1 || ys.length > 1) {
    // 片語：任何實義字同詞族即視為同族
    const content = arr => arr.filter(w => w.length >= 4);
    return content(xs).some(p => content(ys).some(q => sameFamily(p, q)));
  }
  const p = commonPrefix(x, y);
  const short = Math.min(x.length, y.length);
  if (p >= 4 && p >= short - 2) return true;
  if (short >= 3 && (x.startsWith(y) || y.startsWith(x))) return true;
  return false;
}

/* 形近字：長度相近、編輯距離 1～2，且不是同一詞族(例：adapt／adopt、affect／effect) */
export function lookAlike(a, b) {
  const x = normEn(a), y = normEn(b);
  if (x.includes(' ') || y.includes(' ')) return false;
  if (x.length < 4 || y.length < 4 || sameFamily(x, y)) return false;
  const d = editDistance(x, y, 2);
  return d >= 1 && d <= 2;
}

/* 常見同音字：聽力題中不可同時出現(聽到的聲音相同，無法分辨) */
const HOMOPHONES = `air heir|aisle isle|allowed aloud|altar alter|ate eight|bare bear|be bee|berry bury|board bored|brake break|
buy by bye|ceiling sealing|cell sell|cent scent sent|cereal serial|cheap cheep|chord cord|cite site sight|coarse course|complement compliment|
council counsel|dear deer|die dye|dual duel|fair fare|feat feet|flour flower|for four|grate great|groan grown|hair hare|hall haul|heal heel|
hear here|higher hire|hole whole|hour our|idle idol|in inn|knew new|knight night|knot not|know no|lead led|leak leek|lessen lesson|
made maid|mail male|main mane|meat meet|medal meddle|might mite|mind mined|miner minor|missed mist|moose mousse|morning mourning|
none nun|oar or ore|one won|pail pale|pain pane|pair pare pear|passed past|patience patients|pause paws|peace piece|peak peek pique|
plain plane|pole poll|pray prey|principal principle|profit prophet|rain reign rein|raise rays|rap wrap|read reed|real reel|right rite write|
ring wring|road rode|role roll|root route|rose rows|sail sale|scene seen|sea see|seam seem|sew so sow|shore sure|sole soul|some sum|
son sun|stair stare|stake steak|stationary stationery|steal steel|suite sweet|tail tale|team teem|tear tier|their there they're|
threw through|throne thrown|tide tied|to too two|toe tow|vain vane vein|waist waste|wait weight|war wore|ware wear where|way weigh|
weak week|weather whether|which witch|whine wine|wood would|yoke yolk|your you're|aural oral|bridal bridle|canvas canvass|
discreet discrete|elicit illicit|faint feint|gorilla guerrilla|hoarse horse|naval navel|pedal peddle|presence presents|residence residents|
rough ruff|sight cite|straight strait|symbol cymbal|wade weighed|whale wail|yew you`;
const HOMO = new Map();
HOMOPHONES.split('|').map(x => x.trim()).filter(Boolean).forEach(row => {
  const ws = row.split(/\s+/);
  ws.forEach(w => { const s = HOMO.get(w) || new Set(); ws.forEach(o => { if (o !== w) s.add(o); }); HOMO.set(w, s); });
});
export function homophones(a, b) {
  const x = normEn(a), y = normEn(b);
  if (x === y) return true;
  const s = HOMO.get(x);
  return !!(s && s.has(y));
}

/* 常見同音字表中與 w 同音的其他字 (Phase 2 derived 組題檢查用) */
export function homophonesOf(w) { return [...(HOMO.get(normEn(w)) || [])]; }

/* 詞性群組(與字庫篩選一致)；片語另成一組 */
const VERB = new Set(['v', 'vt', 'vi', 'linking-v', 'pp', 'aux']);
export function posGroupOfToken(t) {
  const x = String(t).toLowerCase();
  if (x === 'n') return 'n';
  if (VERB.has(x)) return 'v';
  if (x === 'adj') return 'adj';
  if (x === 'adv') return 'adv';
  if (x === 'phr' || x === 'idiom') return 'phr';
  return 'other';
}
/* 字義的單一詞性群組；有兩種以上不同群組時回傳 null(無法確定題目要求的詞性) */
export function singlePosGroup(pos) {
  const gs = new Set((pos || []).map(posGroupOfToken));
  if (gs.size !== 1) return null;
  return [...gs][0];
}
export const POS_GROUP_LABEL = { n: '名詞', v: '動詞', adj: '形容詞', adv: '副詞', phr: '片語', other: '其他' };

/* ------------------------------------------------------------------
   Phase 5.1b (D1 規則修正 LS-HETERONYM)：常見同形異音字 (同一拼字依詞性或字義有不同讀音)。
   教材音標只列出已核准字義的讀音 (例：affect 只有動詞 /əˈfekt/)，但裝置語音合成 (TTS) 讀單獨一個字時
   可能採用另一個讀音 (affect 名詞 /ˈæfekt/)。表中的字在聽音辨義、聽音拼字一律暫緩，
   直到 content/derived-tts-evidence.json 有 Howard 確認的實機語音驗收紀錄。只會「少出題」。
   Phase 5.1 D3～D5 (Howard 2026-12-18 核准)：加入 combine (名詞 /ˈkɒmbaɪn/、動詞 /kəmˈbaɪn/；ChatGPT D5 審查 rule-fix)。
   ------------------------------------------------------------------ */
const HETERONYM_LIST = `abstract abuse address affect alternate annex appropriate associate attribute bass bow close combat
combine compact compound compress conduct conflict console consort construct content contest contract contrast converse convert convict
coordinate decrease defect delegate deliberate desert digest discount does dove duplicate elaborate entrance escort estimate excuse
export extract frequent graduate house import impact incline increase insert insult intimate invalid lead live minute moderate
object permit perfect present proceeds produce progress project protest read rebel record refund refuse reject row separate sewer
sow subject subordinate suspect tear transfer transport upset use wind wound`;
const HETERONYM_SET = new Set(HETERONYM_LIST.split(/\s+/).filter(Boolean));
export function isKnownHeteronym(w) { return HETERONYM_SET.has(normEn(w)); }
export const KNOWN_HETERONYMS = [...HETERONYM_SET].sort();

/* ------------------------------------------------------------------
   Phase 5.1b (D1 規則修正 MC-DIST)：中文名詞字義的語意類別 (依字義項目的詞尾判斷，例：腳踏車→交通工具、零錢→金錢)。
   只用於「例句語境英翻中」挑選同語意領域的誘答 (誘答仍須通過全部不重疊檢查)；判斷不出類別時維持原本的選法。
   ------------------------------------------------------------------ */
const SEM_SUFFIX = {
  animal: '熊 狗 貓 牛 馬 羊 豬 鳥 魚 鼠 虎 獅 象 猴 兔 蛇 狼 鹿 雞 鴨 鵝 蟲 蜂 蟻 蛙 龜 鯨 鯊 狐 豹 蝶 蚊 蠅 雀 鷹 鴿 駝 獸 禽 動物 寵物',
  vehicle: '車 船 艇 舟 飛機 直升機 火箭 交通工具',
  body: '頭 臉 手 腳 腿 臂 肩 背 胸 腰 腹 頸 眼 耳 鼻 嘴 唇 牙 齒 舌 指 趾 膝 肘 肺 心臟 肝 腦 骨 皮膚 頭髮 喉嚨 身體 部位',
  time: '季 春天 夏天 秋天 冬天 季節 月 週 星期 年 時期 期間 世紀 早晨 早上 中午 下午 傍晚 晚上 夜 日子 假期 節日 刻鐘 分鐘 鐘頭 小時',
  money: '錢 幣 費 款 金 資 稅 價 薪 租 債 額 預算 經費 成本 利潤 收入 存款 零錢 現金',
  institution: '銀行 學校 醫院 公司 機構 政府 法院 博物館 圖書館 郵局 商店 餐廳 旅館 飯店 工廠 協會 組織',
  place: '館 院 所 局 站 店 場 室 廳 廠 園 宮 殿 寺 廟 堂 樓 屋 房間 地方 場所 地點',
  region: '州 邦 省 市 縣 國 區 鎮 村 城 鄉 洲 島 國家 地區 行政區',
  person: '者 人 員 家 師 生 士 官 長 匠 夫 婦 女 男 孩 兒 友 客 民 兵 王 后 手 迷 星 人物',
  document: '書 報 誌 信 函 冊 簿 卷 刊 稿 文件 單 證 照 票 卡 表 表格 紀錄 名單',
  info: '地址 姓名 名字 號碼 電話號碼 日期 生日 年齡 密碼 帳戶 帳號 檔案 資料 資訊 簽名 國籍 職業 性別',   // 表單／帳戶資料
  surface: '布告板 書寫板 黑板 白板 看板 告示板 布告欄 海報 螢幕 標誌 招牌',   // 書寫或展示面
  device: '燈 機器 機 扇 箱 鐘 錶 筆 電話 電視 電腦 冰箱 相機 器 具 儀',
  material: '木板 板 材 木 布 紙 石 鐵 鋼 玻璃 塑膠 金屬 磚 物質',
  structure: '牆 門 橋 堤 壩 柵欄 圍牆 屏障 籬笆 隧道 障礙物 阻隔物',
  object: '物 品 物品 東西 用品 工具 器材 容器',
  method: '法 方法 方式 途徑 策略 手段 技巧 辦法 措施',
  right: '權 權利 專利 版權 許可',
  weather: '雨 雪 風 雲 霧 雷 天氣 氣候',
  food: '飯 麵 餅 糕 菜 湯 肉 果 蛋 糖 茶 酒 奶 食物 點心',
  plant: '樹 花 草 葉 根 林 植物',
  clothing: '衣 褲 裙 帽 鞋 襪 外套 衣服 服裝',
  light: '光 光線 光亮 亮光 照明 陰影 影子 黑暗 溫度 熱度 聲音 噪音 空氣',   // 物理環境條件 (光線、聲音、溫度…)
};
const SEM_RULES = Object.entries(SEM_SUFFIX).flatMap(([cls, s]) => s.split(/\s+/).filter(Boolean).map(x => [x, cls])).sort((a, b) => b[0].length - a[0].length);
export function semClassesOf(gloss) {
  const out = new Set();
  for (const item of meaningItems(gloss)) {
    const hit = SEM_RULES.find(([suf]) => item.endsWith(suf));
    if (hit) out.add(hit[1]);
  }
  return out;
}
