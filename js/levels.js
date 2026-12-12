/* 熟悉度五級定義：數值即儲存值，請勿更動順序或數值，否則會影響既有學習紀錄。 */
export const LEVELS = [
  { value: 0, key: 'new',      label: '尚未學習', short: '未學' },
  { value: 1, key: 'weak',     label: '不熟悉',   short: '不熟' },
  { value: 2, key: 'vague',    label: '模糊印象', short: '模糊' },
  { value: 3, key: 'familiar', label: '大致熟悉', short: '大致' },
  { value: 4, key: 'mastered', label: '已熟練',   short: '熟練' },
];

export const LEVEL_MIN = 0;
export const LEVEL_MAX = 4;

export function isValidLevel(v) {
  return Number.isInteger(v) && v >= LEVEL_MIN && v <= LEVEL_MAX;
}

export function levelLabel(v) {
  const l = LEVELS[v];
  return l ? l.label : LEVELS[0].label;
}
